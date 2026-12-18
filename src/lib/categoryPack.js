// ייבוא "חבילת קטגוריות" — קובץ JSON שמכיל עץ קטגוריות, חוקי סיווג לפי בית עסק ויעדי תקציב חודשיים.
// החבילה נוצרת מחוץ לתוכנה (למשל ע"י כלי ניתוח של דפי בנק ואשראי) ומוחלת כאן בטרנזקציה אחת.
const { findScopedMerchantRule } = require('./transactionRules.js')

const PACK_FORMAT = 'proton-category-pack'
const PACK_VERSION = 1
const VALID_TYPES = ['Income', 'Expense', 'Savings']

function clean(s) {
  return String(s ?? '').trim()
}

function validatePack(pack) {
  const errors = []
  if (!pack || typeof pack !== 'object') return ['הקובץ אינו JSON תקין']
  if (pack.format !== PACK_FORMAT) errors.push('הקובץ אינו חבילת קטגוריות של פרוטון')
  if (Number(pack.version) > PACK_VERSION) errors.push(`גרסת חבילה ${pack.version} חדשה מדי לגרסת התוכנה`)
  if (!Array.isArray(pack.categories)) errors.push('חסרה רשימת קטגוריות')
  else {
    pack.categories.forEach((c, i) => {
      if (!clean(c?.name)) errors.push(`קטגוריה #${i + 1} ללא שם`)
      if (c && c.type && !VALID_TYPES.includes(c.type)) errors.push(`סוג לא חוקי בקטגוריה "${clean(c.name)}"`)
      if (c && c.children != null && !Array.isArray(c.children)) errors.push(`תתי-קטגוריות לא תקינות ב"${clean(c.name)}"`)
    })
  }
  if (pack.rules != null && !Array.isArray(pack.rules)) errors.push('רשימת חוקים לא תקינה')
  if (pack.budget != null && !Array.isArray(pack.budget)) errors.push('רשימת תקציב לא תקינה')
  return errors
}

function summarizePack(pack) {
  const cats = pack.categories || []
  return {
    categories: cats.length,
    subcategories: cats.reduce((s, c) => s + (c.children || []).length, 0),
    rules: (pack.rules || []).length,
    budgetLines: (pack.budget || []).length,
    budgetMonthly: Math.round((pack.budget || []).reduce((s, b) => s + (Number(b.monthly) || 0), 0)),
  }
}

function hasColumn(db, table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column)
}

// מחזיר מפה "הורה" / "הורה›ילד" -> id, ויוצר את מה שחסר
function ensureCategories(db, pack, summary) {
  const ids = new Map()
  const hasIcon = hasColumn(db, 'Categories', 'icon')
  const hasColor = hasColumn(db, 'Categories', 'color')
  const hasSort = hasColumn(db, 'Categories', 'sort_order')
  const hasActive = hasColumn(db, 'Categories', 'is_active')
  let nextSort = hasSort
    ? (db.prepare('SELECT COALESCE(MAX(sort_order),0) AS m FROM Categories').get().m || 0) + 1
    : 0

  const findTop = db.prepare('SELECT * FROM Categories WHERE parent_id IS NULL AND TRIM(name)=? ORDER BY (type=?) DESC, id LIMIT 1')
  const findChild = db.prepare('SELECT * FROM Categories WHERE parent_id=? AND TRIM(name)=? LIMIT 1')

  function insert(name, parentId, type, icon, color) {
    const cols = ['name', 'parent_id', 'type']
    const vals = [name, parentId, type]
    if (hasIcon) { cols.push('icon'); vals.push(icon || null) }
    if (hasColor) { cols.push('color'); vals.push(color || null) }
    if (hasSort) { cols.push('sort_order'); vals.push(nextSort++) }
    const info = db.prepare(`INSERT INTO Categories (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals)
    return Number(info.lastInsertRowid)
  }

  for (const c of pack.categories || []) {
    const name = clean(c.name)
    const type = VALID_TYPES.includes(c.type) ? c.type : 'Expense'
    let top = findTop.get(name, type)
    let topId
    if (top) {
      topId = top.id
      if (hasActive && top.is_active === 0) db.prepare('UPDATE Categories SET is_active=1 WHERE id=?').run(topId)
    } else {
      topId = insert(name, null, type, c.icon, c.color)
      summary.categoriesCreated++
    }
    const topType = top ? top.type : type
    ids.set(name, { id: topId, type: topType })
    for (const childRaw of c.children || []) {
      const child = clean(typeof childRaw === 'string' ? childRaw : childRaw?.name)
      if (!child) continue
      const existing = findChild.get(topId, child)
      let childId
      if (existing) {
        childId = existing.id
        if (hasActive && existing.is_active === 0) db.prepare('UPDATE Categories SET is_active=1 WHERE id=?').run(childId)
      } else {
        childId = insert(child, topId, topType, null, null)
        summary.subcategoriesCreated++
      }
      ids.set(`${name}›${child}`, { id: childId, type: topType, parentId: topId })
    }
  }
  return ids
}

function resolveCategory(ids, category, subcategory) {
  const parent = clean(category)
  const sub = clean(subcategory)
  if (sub && ids.has(`${parent}›${sub}`)) return ids.get(`${parent}›${sub}`)
  return ids.get(parent) || null
}

function applyRules(db, pack, ids, overwrite, summary) {
  const find = db.prepare(`SELECT * FROM Automation_Rules
    WHERE LOWER(TRIM(original_string))=? AND COALESCE(match_type,'contains') NOT IN ('mapping','setting')
    ORDER BY id LIMIT 1`)
  const insert = db.prepare(`INSERT INTO Automation_Rules (original_string, cleaned_name, category_id, match_type, priority, use_count)
    VALUES (?, ?, ?, 'contains', 0, ?)`)
  const update = db.prepare('UPDATE Automation_Rules SET category_id=? WHERE id=?')
  const created = []
  for (const r of pack.rules || []) {
    const pattern = clean(r.pattern)
    if (!pattern) continue
    const target = resolveCategory(ids, r.category, r.subcategory)
    if (!target) { summary.rulesSkipped++; continue }
    const key = pattern.toLowerCase()
    const existing = find.get(key)
    if (existing) {
      if (overwrite && Number(existing.category_id) !== target.id) {
        update.run(target.id, existing.id)
        summary.rulesUpdated++
      } else summary.rulesKept++
      created.push({ ...existing, category_id: overwrite ? target.id : existing.category_id })
    } else {
      const info = insert.run(key, pattern, target.id, Number(r.uses) || 0)
      summary.rulesCreated++
      created.push({ id: Number(info.lastInsertRowid), original_string: key, category_id: target.id, priority: 0, use_count: Number(r.uses) || 0 })
    }
  }
  return created
}

function applyBudget(db, pack, ids, period, summary) {
  const totals = new Map()
  for (const b of pack.budget || []) {
    const target = resolveCategory(ids, b.category, b.subcategory)
    const amount = Number(b.monthly)
    if (!target || !(amount > 0) || target.type !== 'Expense') continue
    // Budget.jsx מציג קטגוריות-על ומגלגל את הילדים — לכן מסכמים להורה
    const topId = target.parentId || target.id
    totals.set(topId, (totals.get(topId) || 0) + amount)
  }
  const upsert = db.prepare(`INSERT INTO Budget_Goals (category_id, budget_period, planned_amount) VALUES (?, ?, ?)
    ON CONFLICT(category_id, budget_period) DO UPDATE SET planned_amount=excluded.planned_amount`)
  for (const [catId, amount] of totals) {
    upsert.run(catId, `${period}-01`, Math.round(amount))
    summary.budgetSet++
  }
}

const TYPE_FOR_TX = { Income: 'Income', Expense: 'Expense', Savings: 'Savings' }

function recategorizeUncategorized(db, rules, summary) {
  if (!rules.length) return
  const catTypes = new Map(db.prepare('SELECT id, type FROM Categories').all().map(c => [c.id, c.type]))
  const hasAccount = hasColumn(db, 'Transactions', 'account_id')
  const rows = db.prepare(`SELECT id, business_entity, transaction_type, amount, transaction_date${hasAccount ? ', account_id' : ''} FROM Transactions
    WHERE category_id IS NULL AND COALESCE(transaction_type,'') <> 'Transfer'
      AND business_entity IS NOT NULL AND TRIM(business_entity) <> ''`).all()
  const upd = db.prepare('UPDATE Transactions SET category_id=? WHERE id=?')
  for (const tx of rows) {
    // אותה בדיקת היקף כמו במסך הייבוא: חוק מושבת או מוגבל לחשבון/סכום/תאריך לא יחול מחוץ להיקפו
    const context = { accountId: tx.account_id ?? null, amount: tx.amount, date: tx.transaction_date || null }
    const rule = findScopedMerchantRule(tx.business_entity, rules, context).rule
    if (!rule) continue
    const want = TYPE_FOR_TX[tx.transaction_type]
    if (want && catTypes.get(rule.category_id) !== want) continue
    upd.run(rule.category_id, tx.id)
    summary.transactionsCategorized++
  }
}

/**
 * options:
 *   applyRules (ברירת מחדל true) — יצירת חוקי סיווג
 *   overwriteRules — חוק קיים עם אותו בית עסק יקבל את הקטגוריה מהחבילה
 *   budgetPeriod — 'YYYY-MM' להגדרת יעדי תקציב לחודש זה (null = בלי תקציב)
 *   recategorize — סיווג תנועות קיימות ללא קטגוריה לפי חוקי החבילה
 */
function applyCategoryPack(db, pack, options = {}) {
  const errors = validatePack(pack)
  if (errors.length) throw new Error(errors.join('\n'))
  const opts = { applyRules: true, overwriteRules: false, budgetPeriod: null, recategorize: false, ...options }
  if (opts.budgetPeriod && !/^\d{4}-\d{2}$/.test(opts.budgetPeriod)) throw new Error('חודש תקציב לא תקין')

  const summary = {
    categoriesCreated: 0, subcategoriesCreated: 0,
    rulesCreated: 0, rulesUpdated: 0, rulesKept: 0, rulesSkipped: 0,
    budgetSet: 0, transactionsCategorized: 0,
  }
  db.transaction(() => {
    const ids = ensureCategories(db, pack, summary)
    const rules = opts.applyRules ? applyRules(db, pack, ids, opts.overwriteRules, summary) : []
    if (opts.budgetPeriod) applyBudget(db, pack, ids, opts.budgetPeriod, summary)
    if (opts.recategorize) recategorizeUncategorized(db, rules, summary)
  })()
  return summary
}

module.exports = { PACK_FORMAT, PACK_VERSION, validatePack, summarizePack, applyCategoryPack }
