const test = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const { buildForecast, lastFullMonths } = require('../src/lib/forecast')

function makeDb() {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE Accounts (id INTEGER PRIMARY KEY, type TEXT, current_balance REAL, is_active INTEGER DEFAULT 1);
    CREATE TABLE Transactions (id INTEGER PRIMARY KEY, transaction_date TEXT, value_date TEXT, amount REAL, transaction_type TEXT,
      is_budgetary INTEGER DEFAULT 1, liability_id INTEGER, recurring_id INTEGER, settles_credit_card_id INTEGER);
    CREATE TABLE Liabilities (id INTEGER PRIMARY KEY, name TEXT, total_amount REAL, interest_rate REAL, first_payment_date TEXT,
      duration_months INTEGER, grace_period_months INTEGER DEFAULT 0, grace_type TEXT DEFAULT 'none', account_id INTEGER, is_active INTEGER DEFAULT 1);
    CREATE TABLE Recurring_Templates (id INTEGER PRIMARY KEY, name TEXT, type TEXT, amount REAL, frequency TEXT DEFAULT 'monthly',
      season_months TEXT, charge_day INTEGER, first_charge_date TEXT, account_id INTEGER, category_id INTEGER, insurance_id INTEGER,
      is_budgetary INTEGER DEFAULT 1, is_maaser_obligated INTEGER DEFAULT 1, num_installments INTEGER, installments_paid INTEGER DEFAULT 0,
      notes TEXT, is_active INTEGER DEFAULT 1, generate_forecast INTEGER DEFAULT 1);
  `)
  return db
}

const TODAY = new Date(2026, 5, 10) // 10 ביוני 2026

test('last full months are the three months before the current one', () => {
  assert.deepEqual(lastFullMonths(TODAY), ['2026-03', '2026-04', '2026-05'])
})

test('committed items reduce the balance month by month, from today onwards', () => {
  const db = makeDb()
  db.exec(`
    INSERT INTO Accounts (type, current_balance) VALUES ('Bank', 10000), ('Cash', 500), ('Credit_Card', 999);
    INSERT INTO Recurring_Templates (name, type, amount, frequency, charge_day, first_charge_date, account_id)
      VALUES ('חשמל', 'recurring', 300, 'monthly', 20, '2026-01-20', 1), ('עבר', 'recurring', 50, 'monthly', 5, '2026-01-05', 1);
    INSERT INTO Liabilities (name, total_amount, interest_rate, first_payment_date, duration_months, account_id)
      VALUES ('הלוואה', 1200, 0, '2026-06-15', 12, 1);
  `)
  const f = buildForecast(db, { months: 3, today: TODAY, includeIncome: false, includeVariable: false })
  assert.equal(f.startBalance, 10500) // כרטיס אשראי לא נספר
  const [june, july, august] = f.rows
  assert.equal(june.recurring, 300) // 5 ביוני כבר עבר
  assert.equal(june.loans, 100)
  assert.equal(june.endBalance, 10500 - 400)
  assert.equal(july.recurring, 350) // שתי ההוראות
  assert.equal(august.endBalance, 10500 - 400 - 450 - 450)
  assert.equal(f.lowest.month, '2026-08')
  assert.equal(f.firstNegativeMonth, null)
})

test('averages use only months with data, exclude linked spending, and prorate the current month', () => {
  const db = makeDb()
  db.exec(`
    INSERT INTO Accounts (type, current_balance) VALUES ('Bank', 0);
    INSERT INTO Transactions (transaction_date, amount, transaction_type) VALUES
      ('2026-04-02', 9000, 'Income'), ('2026-05-02', 11000, 'Income'),
      ('2026-04-05', 1000, 'Expense'), ('2026-05-05', 3000, 'Expense');
    INSERT INTO Transactions (transaction_date, amount, transaction_type, recurring_id) VALUES ('2026-05-06', 5000, 'Expense', 1);
    INSERT INTO Transactions (transaction_date, amount, transaction_type, is_budgetary) VALUES ('2026-05-07', 7777, 'Expense', 0);
  `)
  const f = buildForecast(db, { months: 2, today: TODAY })
  assert.equal(f.avgIncome, 10000) // שני חודשים עם נתונים, לא שלושה
  assert.equal(f.avgVariable, 2000) // בלי הו"ק ובלי לא-תקציבי
  const fraction = (30 - 10 + 1) / 30
  assert.ok(Math.abs(f.rows[0].income - 10000 * fraction) < 1e-6)
  assert.equal(f.rows[1].income, 10000)
  assert.equal(f.rows[1].net, 8000)
})

test('reports the first month the balance goes negative', () => {
  const db = makeDb()
  db.exec(`
    INSERT INTO Accounts (type, current_balance) VALUES ('Bank', 500);
    INSERT INTO Recurring_Templates (name, type, amount, frequency, charge_day, first_charge_date, account_id)
      VALUES ('שכירות', 'recurring', 400, 'monthly', 20, '2026-01-20', 1);
  `)
  const f = buildForecast(db, { months: 4, today: TODAY, includeIncome: false, includeVariable: false })
  assert.equal(f.firstNegativeMonth, '2026-07')
})
