const test = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const { computeNetWorth, assetValueIls } = require('../src/lib/netWorth')
const { getOutstandingPrincipal } = require('../src/lib/loanAmortization')

function makeDb() {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE Accounts (id INTEGER PRIMARY KEY, type TEXT, current_balance REAL, is_active INTEGER DEFAULT 1);
    CREATE TABLE Assets (id INTEGER PRIMARY KEY, current_value REAL, quantity REAL, ticker_symbol TEXT, last_api_price REAL,
      price_currency TEXT, price_override REAL, is_active INTEGER DEFAULT 1);
    CREATE TABLE Liabilities (id INTEGER PRIMARY KEY, total_amount REAL, interest_rate REAL, first_payment_date TEXT,
      duration_months INTEGER, grace_period_months INTEGER DEFAULT 0, grace_type TEXT DEFAULT 'none', is_active INTEGER DEFAULT 1);
    CREATE TABLE Informal_Debts (id INTEGER PRIMARY KEY, amount REAL, direction TEXT, is_active INTEGER DEFAULT 1);
    CREATE TABLE Price_Cache (ticker TEXT PRIMARY KEY, price REAL);
  `)
  return db
}

test('net worth counts overdraft, credit card debt, informal debts and priced assets', () => {
  const db = makeDb()
  db.exec(`
    INSERT INTO Accounts (type, current_balance) VALUES ('Bank', 1000), ('Bank', -200), ('Cash', 50), ('Credit_Card', 300);
    INSERT INTO Assets (current_value, quantity) VALUES (500, 2);
    INSERT INTO Assets (current_value, quantity, ticker_symbol, last_api_price, price_currency) VALUES (0, 10, 'AAPL', 100, 'USD');
    INSERT INTO Informal_Debts (amount, direction) VALUES (400, 'borrowed'), (999, 'lent');
    INSERT INTO Price_Cache VALUES ('USDILS=X', 4);
  `)
  const w = computeNetWorth(db, new Date(2026, 5, 15))
  assert.equal(w.bankTotal, 1050)
  assert.equal(w.assetsTotal, 1000 + 4000)
  assert.equal(w.totalAssets, 6050)
  assert.equal(w.overdraft, 200)
  assert.equal(w.totalLiabilities, 200 + 300 + 400)
  assert.equal(w.netWorth, 6050 - 900)
})

test('asset value prefers manual override, then live price, then stored value', () => {
  assert.equal(assetValueIls({ price_override: 7, quantity: 3, current_value: 1 }), 21)
  assert.equal(assetValueIls({ ticker_symbol: 'T', last_api_price: 250, price_currency: 'ILA', quantity: 2 }), 5)
  assert.equal(assetValueIls({ current_value: 10 }), 10)
})

test('an ended loan has no outstanding principal; a running loan does', () => {
  const loan = { total_amount: 1200, interest_rate: 0, first_payment_date: '2026-01-10', duration_months: 12, grace_period_months: 0, grace_type: 'none' }
  assert.equal(getOutstandingPrincipal(loan, new Date(2027, 0, 1)), 0)
  assert.ok(getOutstandingPrincipal(loan, new Date(2026, 5, 15)) > 0)
  assert.equal(getOutstandingPrincipal(loan, new Date(2025, 11, 1)), 1200)
})
