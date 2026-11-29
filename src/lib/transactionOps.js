// פעולות מחיקה בטוחות לתנועות: שומרות על עקביות של פיצול, קיזוז ומונה תשלומים.
// הכול רץ בטרנזקציה אחת (הכל או כלום).
function deleteTransactions(db, ids) {
  const list = [...new Set(ids)].filter(id => id != null)
  const run = db.transaction(() => {
    for (const id of list) {
      const tx = db.prepare('SELECT id, parent_id, recurring_id, offset_group_id FROM Transactions WHERE id=?').get(id)
      if (!tx) continue

      // תנועת אב של פיצול: הבנים נשארים כתנועות עצמאיות (אחרת מפתח זר חוסם את המחיקה)
      db.prepare('UPDATE Transactions SET parent_id=NULL WHERE parent_id=?').run(id)
      db.prepare('DELETE FROM Transactions WHERE id=?').run(id)

      // מחיקת הבן האחרון של פיצול — האב חוזר להיות תקציבי
      if (tx.parent_id != null) {
        const left = db.prepare('SELECT COUNT(*) AS c FROM Transactions WHERE parent_id=?').get(tx.parent_id).c
        if (left === 0) db.prepare('UPDATE Transactions SET is_budgetary=1 WHERE id=?').run(tx.parent_id)
      }

      // תנועה בקבוצת קיזוז: אם נשארה תנועה אחת בלבד בקבוצה — משחררים אותה
      if (tx.offset_group_id != null) {
        const rest = db.prepare('SELECT id FROM Transactions WHERE offset_group_id=?').all(tx.offset_group_id)
        if (rest.length <= 1) {
          for (const r of rest) db.prepare('UPDATE Transactions SET offset_group_id=NULL, is_budgetary=1 WHERE id=?').run(r.id)
        }
      }

      // תשלום מעסקת תשלומים: מורידים את המונה
      if (tx.recurring_id != null) {
        db.prepare(`UPDATE Recurring_Templates SET installments_paid = MAX(0, COALESCE(installments_paid,0) - 1)
                    WHERE id=? AND type='installment'`).run(tx.recurring_id)
      }
    }
  })
  run()
  return list.length
}

module.exports = { deleteTransactions }
