const test = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const { deleteTransactions } = require('../src/lib/transactionOps')

function makeDb() {
  const db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE Recurring_Templates (id INTEGER PRIMARY KEY, type TEXT, installments_paid INTEGER);
    CREATE TABLE Transactions (
      id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES Transactions(id), recurring_id INTEGER,
      offset_group_id INTEGER, is_budgetary INTEGER NOT NULL DEFAULT 1);
  `)
  return db
}

test('deleting a split parent keeps the children and does not hit the foreign key', () => {
  const db = makeDb()
  db.exec('INSERT INTO Transactions (id, is_budgetary) VALUES (1, 0); INSERT INTO Transactions (id, parent_id) VALUES (2, 1), (3, 1)')
  deleteTransactions(db, [1])
  assert.equal(db.prepare('SELECT COUNT(*) c FROM Transactions').get().c, 2)
  assert.equal(db.prepare('SELECT COUNT(*) c FROM Transactions WHERE parent_id IS NOT NULL').get().c, 0)
})

test('deleting the last split child makes the parent budgetary again', () => {
  const db = makeDb()
  db.exec('INSERT INTO Transactions (id, is_budgetary) VALUES (1, 0); INSERT INTO Transactions (id, parent_id) VALUES (2, 1), (3, 1)')
  deleteTransactions(db, [2])
  assert.equal(db.prepare('SELECT is_budgetary b FROM Transactions WHERE id=1').get().b, 0)
  deleteTransactions(db, [3])
  assert.equal(db.prepare('SELECT is_budgetary b FROM Transactions WHERE id=1').get().b, 1)
})

test('deleting one side of an offset releases the other', () => {
  const db = makeDb()
  db.exec('INSERT INTO Transactions (id, offset_group_id, is_budgetary) VALUES (1, 7, 0), (2, 7, 0)')
  deleteTransactions(db, [1])
  assert.deepEqual({ ...db.prepare('SELECT offset_group_id g, is_budgetary b FROM Transactions WHERE id=2').get() }, { g: null, b: 1 })
})

test('deleting an installment payment decrements the paid counter, never below zero', () => {
  const db = makeDb()
  db.exec(`INSERT INTO Recurring_Templates VALUES (1, 'installment', 1), (2, 'recurring', 5);
    INSERT INTO Transactions (id, recurring_id) VALUES (10, 1), (11, 1), (12, 2)`)
  deleteTransactions(db, [10, 11, 12])
  assert.equal(db.prepare('SELECT installments_paid p FROM Recurring_Templates WHERE id=1').get().p, 0)
  assert.equal(db.prepare('SELECT installments_paid p FROM Recurring_Templates WHERE id=2').get().p, 5)
})
