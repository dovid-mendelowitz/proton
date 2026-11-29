// זיהוי כפילויות בייבוא (פונקציות טהורות — ללא גישה למסד, לכן קלות לבדיקה).
//
// 1) אם בשורה יש מספר אסמכתא: כפילות = תנועה קיימת באותו חשבון עם אותה אסמכתא ואותו סכום.
//    אסמכתא שחוזרת פעמיים בתוך הקובץ — השנייה היא כפילות.
// 2) אם אין אסמכתא: לפי ספירה. אם בקובץ יש N שורות זהות (חשבון, סכום, בית עסק, תאריך)
//    ובמסד כבר קיימות M, רק N-M ייכנסו. שורות זהות בתוך הקובץ אינן כפילות זו של זו.

function cleanRef(value) {
  const ref = String(value ?? '').trim()
  return ref && ref !== '0' ? ref : ''
}

function norm(value) {
  return String(value ?? '').trim().toLowerCase()
}

function money(value) {
  return Number(value).toFixed(2)
}

function groupKey(accountId, amount, business, date) {
  return [accountId, money(amount), norm(business), date].join('|')
}

// rows: שורות הייבוא ({accountId, amount, rawBusiness, rawDate, reference})
// existingTx: תנועות קיימות ({account_id, amount, business_entity, transaction_date})
// existingRefs: אסמכתאות קיימות ({account_id, amount, reference})
function markDuplicates(rows, existingTx = [], existingRefs = []) {
  const existingCount = new Map()
  for (const tx of existingTx) {
    const key = groupKey(tx.account_id, tx.amount, tx.business_entity, tx.transaction_date)
    existingCount.set(key, (existingCount.get(key) || 0) + 1)
  }
  const knownRefs = new Set(existingRefs.map(r => `${r.account_id}|${cleanRef(r.reference)}|${money(r.amount)}`))
  const seenRefs = new Map()
  const groups = new Map()

  rows.forEach((row, index) => {
    row.isDuplicate = false
    row.duplicateMatch = null
    if (!row.accountId || !row.amount || !row.rawDate || row.dateInvalid) return
    const ref = cleanRef(row.reference)
    if (ref) {
      const key = `${row.accountId}|${ref}|${money(row.amount)}`
      if (knownRefs.has(key)) {
        row.isDuplicate = true
        row.duplicateMatch = { source: 'db', reason: 'reference' }
      } else if (seenRefs.has(key)) {
        row.isDuplicate = true
        row.duplicateMatch = { source: 'file', reason: 'reference', rowNumber: seenRefs.get(key) }
      }
      if (!seenRefs.has(key)) seenRefs.set(key, index + 1)
      return
    }
    const key = groupKey(row.accountId, row.amount, row.rawBusiness, row.rawDate)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  })

  for (const [key, list] of groups) {
    const existing = existingCount.get(key) || 0
    for (let i = 0; i < Math.min(existing, list.length); i++) {
      list[i].isDuplicate = true
      list[i].duplicateMatch = { source: 'db', reason: 'count' }
    }
  }
  return rows
}

module.exports = { markDuplicates, cleanRef }
