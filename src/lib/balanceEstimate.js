// הערכת יתרה: מה אמורה להיות היתרה לפי התנועות שנרשמו אחרי העדכון הידני האחרון.
// עוזר לזהות פער מול היתרה האמיתית בבנק, ולדעת מתי כדאי לעדכן.
//
// עו"ש/מזומן:  + הכנסות  − הוצאות  − העברות שמסלקות כרטיס אשראי (יוצאות מהחשבון)
// כרטיס אשראי (יתרה = כמה חייבים): + הוצאות  − זיכויים  − חיובים שנסלקו מהעו"ש אל הכרטיס
function estimateBalance(db, account) {
  const base = account.current_balance ?? 0
  const since = String(account.balance_updated_at || '').slice(0, 10)
  if (!since) return { base, delta: 0, expected: base, since: null, count: 0 }

  const rows = db.prepare(`
    SELECT transaction_type AS type, amount, account_id, settles_credit_card_id AS card_id
    FROM Transactions
    WHERE transaction_date > ? AND (account_id = ? OR settles_credit_card_id = ?)
  `).all(since, account.id, account.id)

  let delta = 0
  for (const tx of rows) {
    if (account.type === 'Credit_Card') {
      if (tx.account_id === account.id && tx.type === 'Expense') delta += tx.amount
      else if (tx.account_id === account.id && tx.type === 'Income') delta -= tx.amount
      else if (tx.card_id === account.id && tx.type === 'Transfer') delta -= tx.amount
    } else if (tx.account_id === account.id) {
      if (tx.type === 'Income') delta += tx.amount
      else if (tx.type === 'Expense') delta -= tx.amount
      else if (tx.type === 'Transfer' && tx.card_id) delta -= tx.amount
    }
  }
  return { base, delta, expected: base + delta, since, count: rows.length }
}

module.exports = { estimateBalance }
