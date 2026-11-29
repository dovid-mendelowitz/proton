// זיהוי כפילויות בייבוא.
// 1) אם יש מספר אסמכתא — משווים לפיו.
// 2) אחרת — לפי ספירה: N שורות זהות בקובץ, M כבר במסד => רק N-M נכנסות.
//    שורות זהות בתוך אותו קובץ אינן כפילות זו של זו.
function cleanRef(value) {
  const ref = String(value ?? '').trim()
  return ref && ref !== '0' ? ref : ''
}

function countExisting(db, row) {
  return db.prepare(`
    SELECT COUNT(*) AS c FROM Transactions
    WHERE account_id=? AND ROUND(amount,2)=ROUND(?,2)
      AND TRIM(COALESCE(business_entity,''))=? AND transaction_date=?
  `).get(row.accountId, row.amount, String(row.rawBusiness ?? '').trim(), row.rawDate).c
}

function refExists(db, row) {
  return !!db.prepare('SELECT 1 FROM Transactions WHERE account_id=? AND external_ref=? LIMIT 1')
    .get(row.accountId, cleanRef(row.reference))
}

// מעדכן row.isDuplicate לכל שורה (ללא שינוי סדר)
function markDuplicates(db, rows) {
  const seenRefs = new Set()
  const groups = new Map()
  for (const row of rows) {
    row.isDuplicate = false
    if (!row.accountId || !row.amount || !row.rawDate) continue
    const ref = cleanRef(row.reference)
    if (ref) {
      const key = `${row.accountId}|${ref}`
      if (seenRefs.has(key) || refExists(db, row)) row.isDuplicate = true
      seenRefs.add(key)
      continue
    }
    const gKey = [row.accountId, Number(row.amount).toFixed(2), String(row.rawBusiness ?? '').trim(), row.rawDate].join('|')
    if (!groups.has(gKey)) groups.set(gKey, [])
    groups.get(gKey).push(row)
  }
  for (const list of groups.values()) {
    const existing = countExisting(db, list[0])
    for (let i = 0; i < Math.min(existing, list.length); i++) list[i].isDuplicate = true
  }
  return rows
}

module.exports = { markDuplicates, cleanRef }
