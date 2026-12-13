// טעינת התבנית האישית: עץ קטגוריות, כללי סיווג ודפוסי סוג כלכלי (אפיון טכני, סעיף 28).
// הקובץ personal-seed.json נשמר אצל המשתמש (תיקיית הנתונים או proton-data) ולא במאגר הקוד.
// הטעינה מוסיפה בלבד: קטגוריה או כלל שכבר קיימים בשם זהה לא נוצרים שוב, ושום דבר לא נמחק.
const { isEconomicType } = require('../core/economicTypes.js')

const VALID_CATEGORY_TYPES = ['Income', 'Expense', 'Savings']

function validateSeed(seed) {
  const errors = []
  if (!seed || typeof seed !== 'object') return ['הקובץ אינו JSON תקין של תבנית']
  if (!Array.isArray(seed.categories)) errors.push('חסר מערך categories')
  for (const c of seed.categories || []) {
    if (!c.name) errors.push('קטגוריה בלי שם')
    if (!VALID_CATEGORY_TYPES.includes(c.type)) errors.push(`סוג לא חוקי בקטגוריה "${c.name}": ${c.type}`)
    for (const ch of c.children || []) {
      if (!ch.name) errors.push(`תת-קטגוריה בלי שם תחת "${c.name}"`)
      if (ch.economic_type && !isEconomicType(ch.economic_type)) errors.push(`סוג כלכלי לא מוכר ב-"${ch.name}": ${ch.economic_type}`)
    }
  }
  for (const r of seed.rules || []) {
    if (!r.keyword || !r.category) errors.push(`כלל חסר keyword או category: ${JSON.stringify(r)}`)
  }
  for (const p of seed.economic_patterns || []) {
    if (!p.keyword || !isEconomicType(p.economic_type)) errors.push(`דפוס סוג לא תקין: ${JSON.stringify(p)}`)
  }
  return errors
}

function applySeed(db, seed) {
  const errors = validateSeed(seed)
  if (errors.length) throw new Error('התבנית לא תקינה:\n' + errors.join('\n'))
  const result = { categoriesAdded: 0, rulesAdded: 0, patternsAdded: 0, categoriesUpdated: 0 }

  const findTop = db.prepare('SELECT id FROM Categories WHERE name=? AND parent_id IS NULL')
  const findChild = db.prepare('SELECT id, economic_type FROM Categories WHERE name=? AND parent_id=?')
  const insertCat = db.prepare(`INSERT INTO Categories (name, parent_id, type, icon, color, sort_order, economic_type)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
  const setCatEconomic = db.prepare('UPDATE Categories SET economic_type=? WHERE id=?')
  const findCatByName = db.prepare('SELECT id FROM Categories WHERE name=? AND is_active=1 ORDER BY parent_id IS NULL, id LIMIT 1')
  const findRule = db.prepare("SELECT id FROM Automation_Rules WHERE original_string=? AND match_type='contains'")
  const insertRule = db.prepare(`INSERT INTO Automation_Rules (original_string, cleaned_name, category_id, match_type, priority, use_count)
    VALUES (?, ?, ?, 'contains', 10, 0)`)
  // ב-UNIQUE של SQLite ערכי NULL נחשבים שונים, ולכן בודקים קיום במפורש עם IS
  const findPattern = db.prepare(`SELECT id FROM economic_patterns
    WHERE keyword=? AND economic_type=? AND account_type IS ? AND direction IS ?`)
  const insertPattern = db.prepare(`INSERT INTO economic_patterns (keyword, economic_type, account_type, direction)
    VALUES (?, ?, ?, ?)`)

  db.transaction(() => {
    seed.categories.forEach((c, i) => {
      let top = findTop.get(c.name)
      if (!top) {
        const info = insertCat.run(c.name, null, c.type, c.icon || null, c.color || null, i + 1, c.economic_type || null)
        top = { id: info.lastInsertRowid }
        result.categoriesAdded++
      }
      ;(c.children || []).forEach((ch, j) => {
        const existing = findChild.get(ch.name, top.id)
        if (!existing) {
          insertCat.run(ch.name, top.id, ch.type || c.type, ch.icon || null, ch.color || c.color || null, j + 1, ch.economic_type || null)
          result.categoriesAdded++
        } else if (ch.economic_type && existing.economic_type !== ch.economic_type) {
          setCatEconomic.run(ch.economic_type, existing.id)
          result.categoriesUpdated++
        }
      })
    })

    for (const r of seed.rules || []) {
      const cat = findCatByName.get(r.category)
      if (!cat) throw new Error(`כלל "${r.keyword}" מפנה לקטגוריה שלא קיימת: ${r.category}`)
      if (findRule.get(r.keyword)) continue
      insertRule.run(r.keyword, r.display_name || r.keyword, cat.id)
      result.rulesAdded++
    }

    for (const p of seed.economic_patterns || []) {
      const args = [p.keyword, p.economic_type, p.account_type || null, p.direction || null]
      if (findPattern.get(...args)) continue
      insertPattern.run(...args)
      result.patternsAdded++
    }

    db.prepare(`INSERT INTO app_meta (key, value, updated_at) VALUES ('personal_seed', ?, datetime('now','localtime'))
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`)
      .run(JSON.stringify({ version: seed.version || 1, ...result }))
  })()
  return result
}

module.exports = { validateSeed, applySeed }
