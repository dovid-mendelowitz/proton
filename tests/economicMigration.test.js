const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// מסד אמיתי בתיקייה זמנית, דרך אותו קוד פתיחה שהתוכנה משתמשת בו
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pruton-test-'))
process.env.PROTON_DB_PATH = dir
const db = require('../src/db/index.js')
const { runMigrations } = require('../src/db/migrations/index.js')
const { applySeed, validateSeed } = require('../src/services/personalSeedService.js')
const { classifyImportedTransaction, setEconomicType } = require('../src/services/economicService.js')

const seed = {
  version: 1,
  categories: [
    { name: 'מזון וצריכה שוטפת', type: 'Expense', children: [{ name: 'סופרמרקט ומכולת' }] },
    { name: 'העברות פנימיות', type: 'Expense', children: [
      { name: 'חיוב כרטיס אשראי', economic_type: 'CARD_SETTLEMENT' },
      { name: 'טעינת כרטיס נטען', economic_type: 'PREPAID_LOAD' },
    ] },
  ],
  rules: [{ keyword: 'אושר עד', category: 'סופרמרקט ומכולת' }],
  economic_patterns: [{ keyword: 'עוגן', direction: 'OUT', economic_type: 'LOAN_REPAYMENT' }],
}

function addTx(fields) {
  const f = { transaction_date: '2026-11-01', amount: 100, transaction_type: 'Expense', business_entity: 'x', account_id: 1, ...fields }
  return db.prepare(`INSERT INTO Transactions (transaction_date, amount, transaction_type, business_entity, account_id, category_id)
    VALUES (?, ?, ?, ?, ?, ?)`).run(f.transaction_date, f.amount, f.transaction_type, f.business_entity, f.account_id, f.category_id ?? null).lastInsertRowid
}
const get = id => db.prepare('SELECT * FROM Transactions WHERE id=?').get(id)
const cat = name => db.prepare('SELECT id FROM Categories WHERE name=?').get(name).id

db.prepare("INSERT INTO Accounts (id, name, type) VALUES (1, 'עו\"ש', 'Bank'), (2, 'מקס', 'Credit_Card')").run()

test('מיגרציות רצות פעם אחת בלבד', () => {
  const versions = db.prepare('SELECT version FROM pruton_migrations ORDER BY version').all().map(r => r.version)
  assert.deepEqual(versions, [1, 2])
  assert.deepEqual(runMigrations(db).applied, [])
})

test('התבנית נטענת, ופעם שנייה לא מכפילה', () => {
  assert.deepEqual(validateSeed(seed), [])
  const first = applySeed(db, seed)
  assert.equal(first.categoriesAdded, 5)
  assert.equal(first.rulesAdded, 1)
  assert.equal(first.patternsAdded, 1)
  const second = applySeed(db, seed)
  assert.deepEqual([second.categoriesAdded, second.rulesAdded, second.patternsAdded], [0, 0, 0])
  assert.ok(validateSeed({ categories: [{ name: 'א', type: 'Bad' }] }).length > 0)
})

test('שיוך לקטגוריית "חיוב כרטיס" מוציא את התנועה מהתקציב, ויציאה ממנה מחזירה', () => {
  const id = addTx({ business_entity: 'ישראכרט' })
  db.prepare('UPDATE Transactions SET category_id=? WHERE id=?').run(cat('חיוב כרטיס אשראי'), id)
  let t = get(id)
  assert.equal(t.economic_type, 'CARD_SETTLEMENT')
  assert.equal(t.is_budgetary, 0)
  assert.equal(t.transaction_type, 'Transfer')
  db.prepare('UPDATE Transactions SET category_id=? WHERE id=?').run(cat('סופרמרקט ומכולת'), id)
  t = get(id)
  assert.equal(t.economic_type, 'EXPENSE')
  assert.equal(t.is_budgetary, 1)
  assert.equal(t.transaction_type, 'Expense')
})

test('סוג שנקבע ידנית לא נדרס בהחלפת קטגוריה', () => {
  const id = addTx({})
  setEconomicType(db, id, 'LOAN_GIVEN', 'manual')
  db.prepare('UPDATE Transactions SET category_id=? WHERE id=?').run(cat('חיוב כרטיס אשראי'), id)
  assert.equal(get(id).economic_type, 'LOAN_GIVEN')
})

test('סיווג בייבוא: חיוב כרטיס בבנק, החזר הלוואה מדפוס אישי, והוצאה רגילה', () => {
  const card = addTx({ business_entity: 'מקס איט פיננסים', account_id: 1 })
  const loan = addTx({ business_entity: 'עוגן הקרן להלוואות', account_id: 1 })
  const shop = addTx({ business_entity: 'אושר עד קרית גת', account_id: 2 })
  assert.equal(classifyImportedTransaction(db, card), 'CARD_SETTLEMENT')
  assert.equal(classifyImportedTransaction(db, loan), 'LOAN_REPAYMENT')
  assert.equal(classifyImportedTransaction(db, shop), 'EXPENSE')
  assert.equal(get(card).is_budgetary, 0)
  assert.equal(get(loan).is_budgetary, 0)
  assert.equal(get(shop).is_budgetary, 1)
})

test('גיבוי נוצר לפני מיגרציות על מסד עם נתונים', () => {
  db.prepare('DELETE FROM pruton_migrations WHERE version=2').run()
  const backupDir = path.join(dir, 'b')
  const r = runMigrations(db, { backupDir })
  assert.deepEqual(r.applied, [2])
  assert.ok(fs.existsSync(r.backup))
})
