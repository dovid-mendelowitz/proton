const test = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const { runMigrations } = require('../src/db/migrations')

function makeDatabase() {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE Accounts (id INTEGER PRIMARY KEY);
    CREATE TABLE Transactions (id INTEGER PRIMARY KEY, transaction_date TEXT, value_date TEXT, account_id INTEGER, transaction_type TEXT, amount REAL, business_entity TEXT, category_id INTEGER, is_budgetary INTEGER NOT NULL DEFAULT 1, is_maaser_obligated INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE Categories (id INTEGER PRIMARY KEY, parent_id INTEGER);
    CREATE TABLE Assets (id INTEGER PRIMARY KEY);
    CREATE TABLE Automation_Rules (id INTEGER PRIMARY KEY, original_string TEXT, cleaned_name TEXT, category_id INTEGER, match_type TEXT, priority INTEGER, use_count INTEGER);
    CREATE TABLE Insurance_Policies (id INTEGER PRIMARY KEY);
    CREATE TABLE Liabilities (id INTEGER PRIMARY KEY);
    CREATE TABLE Recurring_Templates (id INTEGER PRIMARY KEY);
    CREATE TABLE Savings_Goals (id INTEGER PRIMARY KEY);\n    CREATE TABLE Informal_Debts (id INTEGER PRIMARY KEY, name TEXT NOT NULL, amount REAL NOT NULL, direction TEXT NOT NULL DEFAULT 'borrowed', due_date TEXT, notes TEXT, is_active INTEGER NOT NULL DEFAULT 1);
  `)
  return db
}

test('repairs missing columns in a fresh/minimal schema', () => {
  const db = makeDatabase()
  try {
    runMigrations(db)
    const txColumns = db.prepare('PRAGMA table_info(Transactions)').all().map(c => c.name)
    const accountColumns = db.prepare('PRAGMA table_info(Accounts)').all().map(c => c.name)
    const assetColumns = db.prepare('PRAGMA table_info(Assets)').all().map(c => c.name)
    const ruleColumns = db.prepare('PRAGMA table_info(Automation_Rules)').all().map(c => c.name)
    const recurringColumns = db.prepare('PRAGMA table_info(Recurring_Templates)').all().map(c => c.name)

    for (const column of ['value_date', 'import_id', 'settles_credit_card_id', 'parent_id', 'offset_group_id', 'insurance_id', 'liability_id', 'recurring_id', 'savings_goal_id']) {
      assert.ok(txColumns.includes(column), `Transactions.${column} should exist`)
    }
    assert.ok(recurringColumns.includes('season_months'), 'Recurring_Templates.season_months should exist')
    assert.ok(recurringColumns.includes('minimum_commitment'), 'Recurring_Templates.minimum_commitment should exist')
    assert.ok(recurringColumns.includes('generate_forecast'), 'Recurring_Templates.generate_forecast should exist')
    for (const column of ['account_id', 'min_amount', 'max_amount', 'valid_from', 'valid_to', 'enabled']) {
      assert.ok(ruleColumns.includes(column), `Automation_Rules.${column} should exist`)
    }
    for (const column of ['billing_day', 'settlement_account_id', 'current_balance', 'balance_updated_at']) {
      assert.ok(accountColumns.includes(column), `Accounts.${column} should exist`)
    }
    for (const column of ['exchange', 'last_api_price', 'price_currency', 'price_override', 'price_updated_at', 'purchase_price', 'purchase_date']) {
      assert.ok(assetColumns.includes(column), `Assets.${column} should exist`)
    }
    assert.equal(db.prepare('SELECT name FROM Schema_Migrations WHERE name=?').get('repair_missing_columns_v1').name, 'repair_missing_columns_v1')
    assert.ok(db.prepare('SELECT name FROM sqlite_master WHERE type=? AND name=?').get('table', 'Informal_Debt_Payments'))
    assert.ok(db.prepare('SELECT name FROM sqlite_master WHERE type=? AND name=?').get('table', 'Indirect_Savings'))
    assert.ok(db.prepare('SELECT name FROM sqlite_master WHERE type=? AND name=?').get('table', 'Budget_Recurring_Imports'))
    for (const index of [
      'idx_transactions_date_id',
      'idx_transactions_value_date',
      'idx_transactions_account_type_date_amount',
      'idx_transactions_liability_date',
      'idx_transactions_recurring_date',
      'idx_transactions_duplicate_lookup',
      'idx_automation_rules_match_category',
    ]) {
      assert.ok(db.prepare('SELECT name FROM sqlite_master WHERE type=? AND name=?').get('index', index), `Index ${index} should exist`)
    }
  } finally {
    db.close()
  }
})

test('can safely run the schema repair more than once', () => {
  const db = makeDatabase()
  try {
    runMigrations(db)
    assert.doesNotThrow(() => runMigrations(db))
    const names = db.prepare('PRAGMA table_info(Transactions)').all().map(c => c.name)
    assert.equal(names.filter(name => name === 'import_id').length, 1)
  } finally {
    db.close()
  }
})

test('category flags are applied to new and re-categorized transactions, including sub-categories', () => {
  const db = makeDatabase()
  try {
    runMigrations(db)
    runMigrations(db) // idempotent
    db.exec(`
      INSERT INTO Categories (id, parent_id, exclude_budget, exclude_maaser) VALUES (1, NULL, 1, 1), (2, 1, 0, 0), (3, NULL, 0, 0);
      INSERT INTO Transactions (id, category_id, is_budgetary, is_maaser_obligated) VALUES (10, 1, 1, 1), (11, 2, 1, 1), (12, 3, 1, 1);
    `)
    const get = id => db.prepare('SELECT is_budgetary b, is_maaser_obligated m FROM Transactions WHERE id=?').get(id)
    assert.deepEqual({ ...get(10) }, { b: 0, m: 0 })
    assert.deepEqual({ ...get(11) }, { b: 0, m: 0 }) // sub-category inherits parent's flags
    assert.deepEqual({ ...get(12) }, { b: 1, m: 1 })
    db.prepare('UPDATE Transactions SET category_id=1 WHERE id=12').run()
    assert.deepEqual({ ...get(12) }, { b: 0, m: 0 })
    // manual override with an unchanged category is respected
    db.prepare('UPDATE Transactions SET category_id=1, is_budgetary=1 WHERE id=12').run()
    assert.equal(get(12).b, 1)
  } finally {
    db.close()
  }
})

test('value_date is never empty and follows transaction_date while they were equal', () => {
  const db = makeDatabase()
  try {
    db.exec("INSERT INTO Transactions (id, transaction_date, value_date) VALUES (1, '2026-01-05', NULL), (2, '2026-01-06', '2026-01-09')")
    runMigrations(db)
    const get = id => db.prepare('SELECT value_date v FROM Transactions WHERE id=?').get(id).v
    assert.equal(get(1), '2026-01-05') // backfilled
    db.exec("INSERT INTO Transactions (id, transaction_date) VALUES (3, '2026-02-01')")
    assert.equal(get(3), '2026-02-01') // filled on insert
    db.prepare("UPDATE Transactions SET transaction_date='2026-01-07' WHERE id=1").run()
    assert.equal(get(1), '2026-01-07') // followed
    db.prepare("UPDATE Transactions SET transaction_date='2026-01-08' WHERE id=2").run()
    assert.equal(get(2), '2026-01-09') // independent value date untouched
    db.prepare('UPDATE Transactions SET value_date=NULL WHERE id=2').run()
    assert.equal(get(2), '2026-01-08') // cleared -> falls back
  } finally {
    db.close()
  }
})

test('net worth snapshots are deduplicated to one per day', () => {
  const db = makeDatabase()
  try {
    db.exec(`CREATE TABLE Net_Worth_Snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, snapshot_date TEXT NOT NULL, total_assets REAL, total_liabilities REAL, net_worth REAL);
      INSERT INTO Net_Worth_Snapshots (snapshot_date, net_worth) VALUES ('2026-01-01', 1), ('2026-01-01', 2), ('2026-01-02', 3);`)
    runMigrations(db)
    assert.equal(db.prepare('SELECT COUNT(*) c FROM Net_Worth_Snapshots').get().c, 2)
    assert.equal(db.prepare("SELECT net_worth n FROM Net_Worth_Snapshots WHERE snapshot_date='2026-01-01'").get().n, 2)
    db.prepare("INSERT INTO Net_Worth_Snapshots (snapshot_date, net_worth) VALUES ('2026-01-02', 9) ON CONFLICT DO UPDATE SET net_worth=excluded.net_worth").run()
    assert.equal(db.prepare('SELECT COUNT(*) c FROM Net_Worth_Snapshots').get().c, 2)
  } finally {
    db.close()
  }
})
