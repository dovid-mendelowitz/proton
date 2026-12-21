const test = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const { validatePack, summarizePack, applyCategoryPack } = require('../src/lib/categoryPack')
const { computeInsights, applySuggestedBudget } = require('../src/lib/insights')

function makeDb() {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE Categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, parent_id INTEGER,
      type TEXT NOT NULL CHECK(type IN ('Income','Expense','Savings')), icon TEXT, color TEXT,
      is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE Automation_Rules (id INTEGER PRIMARY KEY AUTOINCREMENT, original_string TEXT, cleaned_name TEXT,
      category_id INTEGER, match_type TEXT, priority INTEGER, use_count INTEGER, account_id INTEGER,
      min_amount REAL, max_amount REAL, valid_from TEXT, valid_to TEXT, enabled INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE Budget_Goals (id INTEGER PRIMARY KEY AUTOINCREMENT, category_id INTEGER NOT NULL, budget_period TEXT NOT NULL,
      planned_amount REAL NOT NULL DEFAULT 0, UNIQUE(category_id, budget_period));
    CREATE TABLE Transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, transaction_date TEXT, value_date TEXT, account_id INTEGER,
      transaction_type TEXT, amount REAL, business_entity TEXT, category_id INTEGER, is_budgetary INTEGER NOT NULL DEFAULT 1);
  `)
  return db
}

const pack = {
  format: 'proton-category-pack',
  version: 1,
  categories: [
    { name: 'מזון', type: 'Expense', icon: '🛒', color: '#2f9e44', children: ['סופרמרקט', 'ירקות'] },
    { name: 'משכורת', type: 'Income', icon: '💼', children: [] },
  ],
  rules: [
    { pattern: 'שופרסל דיל', category: 'מזון', subcategory: 'סופרמרקט', uses: 5 },
    { pattern: 'ירקות השוק', category: 'מזון', subcategory: 'ירקות', uses: 2 },
    { pattern: 'מעסיק ראשי', category: 'משכורת', subcategory: null, uses: 3 },
    { pattern: 'לא קיים', category: 'אין כזו', subcategory: null },
  ],
  budget: [
    { category: 'מזון', subcategory: 'סופרמרקט', monthly: 2000 },
    { category: 'מזון', subcategory: 'ירקות', monthly: 500 },
    { category: 'משכורת', subcategory: null, monthly: 9000 },
  ],
}

test('validatePack rejects foreign files and accepts a valid pack', () => {
  assert.ok(validatePack({ foo: 1 }).length > 0)
  assert.ok(validatePack(null).length > 0)
  assert.deepEqual(validatePack(pack), [])
  assert.equal(summarizePack(pack).subcategories, 2)
  assert.equal(summarizePack(pack).budgetMonthly, 11500)
})

test('applyCategoryPack creates tree, rules, budget and categorizes', () => {
  const db = makeDb()
  db.prepare("INSERT INTO Categories (name, type) VALUES ('מזון','Expense')").run()
  const ins = db.prepare('INSERT INTO Transactions (transaction_date, transaction_type, amount, business_entity) VALUES (?,?,?,?)')
  ins.run('2026-05-03', 'Expense', 300, 'שופרסל דיל')
  ins.run('2026-05-04', 'Expense', 80, 'ירקות השוק')
  ins.run('2026-05-05', 'Income', 9000, 'מעסיק ראשי')
  ins.run('2026-05-06', 'Expense', 9000, 'מעסיק ראשי') // סוג לא תואם — לא יסווג
  ins.run('2026-05-07', 'Transfer', 100, 'שופרסל דיל')

  const s = applyCategoryPack(db, pack, { budgetPeriod: '2026-05', recategorize: true })
  assert.equal(s.categoriesCreated, 1) // מזון כבר קיים
  assert.equal(s.subcategoriesCreated, 2)
  assert.equal(s.rulesCreated, 3)
  assert.equal(s.rulesSkipped, 1)
  assert.equal(s.budgetSet, 1) // רק הוצאות, מסוכם להורה
  assert.equal(s.transactionsCategorized, 3)

  const food = db.prepare("SELECT id FROM Categories WHERE name='מזון' AND parent_id IS NULL").get().id
  assert.equal(db.prepare('SELECT COUNT(*) n FROM Categories WHERE name=? AND parent_id IS NULL').get('מזון').n, 1)
  assert.equal(db.prepare('SELECT planned_amount FROM Budget_Goals WHERE category_id=?').get(food).planned_amount, 2500)
  const sup = db.prepare("SELECT id FROM Categories WHERE name='סופרמרקט'").get().id
  assert.equal(db.prepare('SELECT category_id FROM Transactions WHERE id=1').get().category_id, sup)
  assert.equal(db.prepare('SELECT category_id FROM Transactions WHERE id=4').get().category_id, null)
  assert.equal(db.prepare('SELECT category_id FROM Transactions WHERE id=5').get().category_id, null)

  // הרצה חוזרת — אידמפוטנטית
  const again = applyCategoryPack(db, pack, {})
  assert.equal(again.categoriesCreated + again.subcategoriesCreated + again.rulesCreated, 0)
  assert.equal(again.rulesKept, 3)
})

test('overwriteRules re-points an existing rule', () => {
  const db = makeDb()
  db.prepare("INSERT INTO Categories (name, type) VALUES ('אחר','Expense')").run()
  db.prepare("INSERT INTO Automation_Rules (original_string, cleaned_name, category_id, match_type) VALUES ('שופרסל דיל','שופרסל דיל',1,'contains')").run()
  const kept = applyCategoryPack(db, pack, {})
  assert.equal(kept.rulesKept, 1)
  assert.equal(db.prepare('SELECT category_id FROM Automation_Rules WHERE id=1').get().category_id, 1)
  const s = applyCategoryPack(db, pack, { overwriteRules: true })
  assert.equal(s.rulesUpdated, 1)
  assert.notEqual(db.prepare('SELECT category_id FROM Automation_Rules WHERE id=1').get().category_id, 1)
})

test('computeInsights summarizes months, categories, recurring and budget', () => {
  const db = makeDb()
  applyCategoryPack(db, pack, {})
  const sup = db.prepare("SELECT id FROM Categories WHERE name='סופרמרקט'").get().id
  const sal = db.prepare("SELECT id FROM Categories WHERE name='משכורת'").get().id
  const ins = db.prepare('INSERT INTO Transactions (transaction_date, transaction_type, amount, business_entity, category_id) VALUES (?,?,?,?,?)')
  for (const m of ['01', '02', '03', '04', '05', '06']) {
    ins.run(`2026-${m}-10`, 'Income', 10000, 'מעסיק ראשי', sal)
    ins.run(`2026-${m}-12`, 'Expense', m === '06' ? 4000 : 2000, 'שופרסל דיל', sup)
    ins.run(`2026-${m}-15`, 'Expense', 500, 'חנות', null)
  }
  const d = computeInsights(db, { endMonth: '2026-06', months: 6 })
  assert.equal(d.activeMonths, 6)
  assert.equal(d.totals.income, 60000)
  assert.equal(d.totals.expense, 6 * 2500 + 2000)
  const food = d.categories.find(c => c.name === 'מזון')
  assert.equal(food.last, 4000)
  assert.equal(food.priorMedian, 2000)
  assert.equal(d.recurring.length, 2)
  assert.equal(d.uncategorized.cnt, 6)
  const titles = d.insights.map(i => i.title)
  assert.ok(titles.includes('מאזן חיובי'))
  assert.ok(titles.includes('קפיצה בחודש האחרון'))
  assert.ok(titles.includes('אין תקציב לחודש'))
  assert.ok(titles.includes('תנועות לא מסווגות'))

  const n = applySuggestedBudget(db, d.suggestedBudget, '2026-07')
  assert.equal(n, 1)
  assert.equal(applySuggestedBudget(db, d.suggestedBudget, '2026-07'), 0)
})

test('recategorize respects existing rule scopes (disabled / other account)', () => {
  const db = makeDb()
  db.prepare("INSERT INTO Categories (name, type) VALUES ('אחר','Expense')").run()
  db.prepare("INSERT INTO Automation_Rules (original_string, cleaned_name, category_id, match_type, account_id) VALUES ('שופרסל דיל','שופרסל דיל',1,'contains',10)").run()
  db.prepare("INSERT INTO Automation_Rules (original_string, cleaned_name, category_id, match_type, enabled) VALUES ('ירקות השוק','ירקות השוק',1,'contains',0)").run()
  const ins = db.prepare('INSERT INTO Transactions (transaction_date, account_id, transaction_type, amount, business_entity) VALUES (?,?,?,?,?)')
  ins.run('2026-05-03', 20, 'Expense', 300, 'שופרסל דיל')
  ins.run('2026-05-04', 10, 'Expense', 300, 'שופרסל דיל')
  ins.run('2026-05-05', 20, 'Expense', 80, 'ירקות השוק')
  const s = applyCategoryPack(db, pack, { recategorize: true })
  assert.equal(s.transactionsCategorized, 1)
  assert.equal(db.prepare('SELECT category_id FROM Transactions WHERE id=1').get().category_id, null)
  assert.equal(db.prepare('SELECT category_id FROM Transactions WHERE id=2').get().category_id, 1)
  assert.equal(db.prepare('SELECT category_id FROM Transactions WHERE id=3').get().category_id, null)
})

test('suggested budget skips inactive categories', () => {
  const db = makeDb()
  db.prepare("INSERT INTO Categories (name, type, is_active) VALUES ('ישן','Expense',0)").run()
  db.prepare("INSERT INTO Categories (name, type) VALUES ('פעיל','Expense')").run()
  const ins = db.prepare('INSERT INTO Transactions (transaction_date, transaction_type, amount, business_entity, category_id) VALUES (?,?,?,?,?)')
  for (const m of ['01', '02', '03']) { ins.run(`2026-${m}-05`, 'Expense', 100, 'א', 1); ins.run(`2026-${m}-06`, 'Expense', 200, 'ב', 2) }
  const d = computeInsights(db, { endMonth: '2026-03', months: 3 })
  assert.ok(d.categories.some(c => c.name === 'ישן'))
  assert.deepEqual(d.suggestedBudget.map(b => b.name), ['פעיל'])
})

test('computeInsights handles an empty database', () => {
  const d = computeInsights(makeDb(), { endMonth: '2026-06' })
  assert.equal(d.activeMonths, 0)
  assert.equal(d.insights[0].title, 'אין עדיין נתונים')
})
