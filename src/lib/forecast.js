// תחזית תזרים מזומנים: יתרת העו"ש/מזומן חודש אחרי חודש.
//
// מה נכלל:
//  • התחייבויות ידועות — הלוואות, הוראות קבע ועסקאות תשלומים שעוד לא נרשמו כתנועה (מהן נגזרות התנועות הווירטואליות).
//  • הכנסה ממוצעת (אופציונלי) — ממוצע ההכנסות התקציביות ב-3 החודשים המלאים האחרונים.
//  • הוצאה משתנה ממוצעת (אופציונלי) — ממוצע ההוצאות התקציביות באותם חודשים, בלי מה שקשור להלוואה / הו"ק / חיוב אשראי.
// בחודש הנוכחי נספרות רק התחייבויות מהיום והלאה, והממוצעים מחושבים יחסית לימים שנותרו.
const { generateVirtualTransactions } = require('./virtualTransactions.js')
const { formatLocalDate, addMonthsClamped } = require('./dateUtils.js')

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

// שלושת החודשים המלאים שקדמו לחודש הנוכחי
function lastFullMonths(today, count = 3) {
  const keys = []
  for (let i = count; i >= 1; i--) keys.push(monthKey(addMonthsClamped(new Date(today.getFullYear(), today.getMonth(), 1), -i)))
  return keys
}

function averageOverMonths(db, dateCol, whereExtra, monthKeys) {
  const marks = monthKeys.map(() => '?').join(',')
  const row = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS total, COUNT(DISTINCT substr(${dateCol}, 1, 7)) AS months
    FROM Transactions
    WHERE is_budgetary = 1 AND ${whereExtra} AND substr(${dateCol}, 1, 7) IN (${marks})
  `).get(...monthKeys)
  // מחלקים במספר החודשים שיש בהם נתונים (לא ב-3 קבוע), כדי לא לדלל כשהמערכת חדשה
  return row.months > 0 ? row.total / row.months : 0
}

function buildForecast(db, {
  months = 12,
  today = new Date(),
  includeIncome = true,
  includeVariable = true,
  dateCol = 'transaction_date',
} = {}) {
  const todayStr = formatLocalDate(today)
  const startBalance = db.prepare(
    "SELECT COALESCE(SUM(current_balance), 0) AS v FROM Accounts WHERE is_active = 1 AND type IN ('Bank', 'Cash')"
  ).get().v

  const keys = []
  for (let i = 0; i < months; i++) keys.push(monthKey(addMonthsClamped(new Date(today.getFullYear(), today.getMonth(), 1), i)))
  const rows = new Map(keys.map(key => [key, { month: key, income: 0, loans: 0, installments: 0, recurring: 0, variable: 0 }]))

  const history = lastFullMonths(today)
  const avgIncome = includeIncome ? averageOverMonths(db, dateCol, "transaction_type = 'Income'", history) : 0
  const avgVariable = includeVariable
    ? averageOverMonths(db, dateCol, "transaction_type = 'Expense' AND recurring_id IS NULL AND liability_id IS NULL AND settles_credit_card_id IS NULL", history)
    : 0

  for (const tx of generateVirtualTransactions(db, today)) {
    const key = String(tx.transaction_date).slice(0, 7)
    const row = rows.get(key)
    if (!row || tx.transaction_date < todayStr) continue
    const field = tx.virtual_source === 'loan' ? 'loans' : tx.virtual_source === 'installment' ? 'installments' : 'recurring'
    row[field] += tx.amount
  }

  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()
  const remainingFraction = (daysInMonth - today.getDate() + 1) / daysInMonth
  let balance = startBalance
  const result = keys.map((key, index) => {
    const row = rows.get(key)
    const factor = index === 0 ? remainingFraction : 1
    row.income = avgIncome * factor
    row.variable = avgVariable * factor
    row.committed = row.loans + row.installments + row.recurring
    row.net = row.income - row.committed - row.variable
    balance += row.net
    row.endBalance = balance
    return row
  })

  const lowest = result.reduce((min, row) => (row.endBalance < min.endBalance ? row : min), result[0])
  return {
    startBalance,
    avgIncome,
    avgVariable,
    rows: result,
    lowest: lowest ? { month: lowest.month, balance: lowest.endBalance } : null,
    endBalance: result.length ? result[result.length - 1].endBalance : startBalance,
    firstNegativeMonth: (result.find(row => row.endBalance < 0) || {}).month || null,
  }
}

module.exports = { buildForecast, lastFullMonths }
