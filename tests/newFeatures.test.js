const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Database = require('better-sqlite3')
const { runAutoBackup } = require('../src/lib/autoBackup')
const { estimateBalance } = require('../src/lib/balanceEstimate')
const { ensureMonthlySnapshot } = require('../src/lib/monthlySnapshot')

test('auto backup creates one copy per day and keeps only the latest N', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proton-bk-'))
  try {
    const dbFile = path.join(dir, 'proton.db')
    const db = new Database(dbFile)
    db.exec('CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (42)')
    db.close()
    const backups = path.join(dir, 'auto')
    const first = await runAutoBackup(Database, dbFile, backups, { keep: 2, today: new Date(2026, 0, 1) })
    assert.ok(first && fs.existsSync(first))
    assert.equal(await runAutoBackup(Database, dbFile, backups, { keep: 2, today: new Date(2026, 0, 1) }), null) // same day
    await runAutoBackup(Database, dbFile, backups, { keep: 2, today: new Date(2026, 0, 2) })
    await runAutoBackup(Database, dbFile, backups, { keep: 2, today: new Date(2026, 0, 3) })
    assert.deepEqual(fs.readdirSync(backups).sort(), ['proton-2026-01-02.db', 'proton-2026-01-03.db'])
    const copy = new Database(path.join(backups, 'proton-2026-01-03.db'), { readonly: true })
    assert.equal(copy.prepare('SELECT x FROM t').get().x, 42)
    copy.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function balanceDb() {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE Transactions (id INTEGER PRIMARY KEY, transaction_date TEXT, transaction_type TEXT, amount REAL,
    account_id INTEGER, settles_credit_card_id INTEGER);`)
  return db
}

test('bank balance estimate counts income, expenses and card settlements after the last update', () => {
  const db = balanceDb()
  db.exec(`INSERT INTO Transactions (transaction_date, transaction_type, amount, account_id, settles_credit_card_id) VALUES
    ('2026-05-01','Expense',999,1,NULL),
    ('2026-05-11','Income',1000,1,NULL), ('2026-05-12','Expense',200,1,NULL), ('2026-05-13','Transfer',300,1,9), ('2026-05-14','Expense',50,2,NULL)`)
  const e = estimateBalance(db, { id: 1, type: 'Bank', current_balance: 5000, balance_updated_at: '2026-05-10 09:00:00' })
  assert.equal(e.delta, 1000 - 200 - 300)
  assert.equal(e.expected, 5500)
  assert.equal(e.count, 3)
})

test('credit card estimate adds expenses and subtracts settlements', () => {
  const db = balanceDb()
  db.exec(`INSERT INTO Transactions (transaction_date, transaction_type, amount, account_id, settles_credit_card_id) VALUES
    ('2026-05-11','Expense',400,9,NULL), ('2026-05-12','Income',50,9,NULL), ('2026-05-13','Transfer',300,1,9)`)
  const e = estimateBalance(db, { id: 9, type: 'Credit_Card', current_balance: 1000, balance_updated_at: '2026-05-10 09:00:00' })
  assert.equal(e.expected, 1000 + 400 - 50 - 300)
})

test('estimate is neutral when the balance was never updated', () => {
  const e = estimateBalance(balanceDb(), { id: 1, type: 'Bank', current_balance: 10, balance_updated_at: null })
  assert.deepEqual({ ...e }, { base: 10, delta: 0, expected: 10, since: null, count: 0 })
})

test('monthly net worth snapshot is taken once per month and skipped for an empty database', () => {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE Accounts (id INTEGER PRIMARY KEY, type TEXT, current_balance REAL, is_active INTEGER DEFAULT 1);
    CREATE TABLE Net_Worth_Snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, snapshot_date TEXT, total_assets REAL, total_liabilities REAL, net_worth REAL);
  `)
  assert.equal(ensureMonthlySnapshot(db, new Date(2026, 4, 3)), false) // empty
  db.exec("INSERT INTO Accounts (type, current_balance) VALUES ('Bank', 100)")
  assert.equal(ensureMonthlySnapshot(db, new Date(2026, 4, 3)), true)
  assert.equal(ensureMonthlySnapshot(db, new Date(2026, 4, 20)), false)
  assert.equal(ensureMonthlySnapshot(db, new Date(2026, 5, 1)), true)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM Net_Worth_Snapshots').get().c, 2)
})
