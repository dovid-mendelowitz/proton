// קביעת הסוג הכלכלי של תנועה ועדכון השדות הישנים בהתאם (אפיון טכני, סעיף 11).
const { isEconomicType, legacyFieldsFor, fromLegacy, detectEconomicType } = require('../core/economicTypes.js')

function loadPatterns(db) {
  try {
    return db.prepare('SELECT keyword, economic_type, account_type, direction FROM economic_patterns').all()
  } catch {
    return []
  }
}

// source: 'import' | 'manual' | 'category' | 'legacy'
function setEconomicType(db, txId, economicType, source) {
  if (!isEconomicType(economicType)) throw new Error(`סוג כלכלי לא מוכר: ${economicType}`)
  const tx = db.prepare('SELECT transaction_type FROM Transactions WHERE id=?').get(txId)
  if (!tx) return
  const direction = tx.transaction_type === 'Income' ? 'IN' : 'OUT'
  const legacy = legacyFieldsFor(economicType, direction)
  const sets = ['economic_type=?', 'classification_source=?', 'transaction_type=?', 'is_budgetary=?']
  const values = [economicType, source, legacy.transaction_type, legacy.is_budgetary]
  if (legacy.is_maaser_obligated !== undefined) { sets.push('is_maaser_obligated=?'); values.push(legacy.is_maaser_obligated) }
  db.prepare(`UPDATE Transactions SET ${sets.join(', ')} WHERE id=?`).run(...values, txId)
}

// אחרי ייבוא: תנועה שהקטגוריה שלה לא קבעה סוג מקבלת סוג מזוהה, ואם אין זיהוי, את הסוג שנגזר מהשדות הישנים.
function classifyImportedTransaction(db, txId, patterns = loadPatterns(db)) {
  const tx = db.prepare(`
    SELECT t.id, t.business_entity, t.transaction_type, t.settles_credit_card_id, t.economic_type, a.type AS account_type
    FROM Transactions t LEFT JOIN Accounts a ON a.id = t.account_id WHERE t.id=?`).get(txId)
  if (!tx || tx.economic_type) return tx?.economic_type ?? null
  const direction = tx.transaction_type === 'Income' ? 'IN' : 'OUT'
  const detected = detectEconomicType({ name: tx.business_entity, accountType: tx.account_type, direction, extraPatterns: patterns })
  if (detected) {
    setEconomicType(db, txId, detected, 'import')
    return detected
  }
  const fallback = fromLegacy(tx)
  db.prepare("UPDATE Transactions SET economic_type=?, classification_source='import' WHERE id=?").run(fallback, txId)
  return fallback
}

module.exports = { setEconomicType, classifyImportedTransaction, loadPatterns }
