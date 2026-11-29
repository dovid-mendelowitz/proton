const test = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const { markDuplicates } = require('../src/lib/importDedup')

function makeDb() {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE Transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER, amount REAL, business_entity TEXT,
    transaction_date TEXT, external_ref TEXT)`)
  return db
}
const coffee = (extra = {}) => ({ accountId: 1, amount: 18, rawBusiness: 'קפה גרג', rawDate: '2026-11-01', reference: '', ...extra })
function importRows(db, rows) {
  markDuplicates(db, rows)
  const ins = db.prepare('INSERT INTO Transactions (account_id, amount, business_entity, transaction_date, external_ref) VALUES (?,?,?,?,?)')
  let n = 0
  for (const r of rows) if (!r.isDuplicate) { ins.run(r.accountId, r.amount, r.rawBusiness, r.rawDate, r.reference || null); n++ }
  return n
}

test('two identical coffees both import the first time and none import again', () => {
  const db = makeDb()
  assert.equal(importRows(db, [coffee(), coffee()]), 2)
  assert.equal(importRows(db, [coffee(), coffee()]), 0)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM Transactions').get().c, 2)
})

test('imports only N-M when the file has more identical rows than the database', () => {
  const db = makeDb()
  importRows(db, [coffee(), coffee()])
  assert.equal(importRows(db, [coffee(), coffee(), coffee()]), 1)
})

test('identical rows inside one file are not duplicates of each other', () => {
  const db = makeDb()
  const rows = [coffee(), coffee(), coffee()]
  markDuplicates(db, rows)
  assert.deepEqual(rows.map(r => r.isDuplicate), [false, false, false])
})

test('different amount, date or account are not duplicates', () => {
  const db = makeDb()
  importRows(db, [coffee()])
  const rows = [coffee({ amount: 19 }), coffee({ rawDate: '2026-11-02' }), coffee({ accountId: 2 })]
  markDuplicates(db, rows)
  assert.deepEqual(rows.map(r => r.isDuplicate), [false, false, false])
})

test('reference number takes priority: same reference is a duplicate, different is new', () => {
  const db = makeDb()
  importRows(db, [coffee({ reference: 'A1' }), coffee({ reference: 'A2' })])
  const again = [coffee({ reference: 'A1' }), coffee({ reference: 'A3' }), coffee({ reference: 'A3' })]
  markDuplicates(db, again)
  assert.deepEqual(again.map(r => r.isDuplicate), [true, false, true])
})
