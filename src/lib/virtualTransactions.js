// תנועות וירטואליות (תחזית): הלוואות, הוראות קבע ועסקאות תשלומים שעדיין לא נרשמו כתנועה אמיתית.
// משותף למסך התנועות ולתחזית התזרים.
const { addMonthsClamped, parseLocalDate } = require('./dateUtils.js')
const { generateAmortization } = require('./loanAmortization.js')
const { generateRecurringDates } = require('./recurringSchedule.js')

function generateVirtualTransactions(db, today = new Date()) {
  const virtual = []
  const loans = db.prepare('SELECT * FROM Liabilities WHERE is_active=1').all()
  const recurring = db.prepare("SELECT * FROM Recurring_Templates WHERE is_active=1 AND type='recurring' AND COALESCE(generate_forecast,1)=1").all()
  const installments = db.prepare("SELECT * FROM Recurring_Templates WHERE is_active=1 AND type='installment' AND COALESCE(generate_forecast,1)=1").all()
  // Load all links once; never execute a SQL query inside a generated schedule loop.
  const linked = db.prepare(`
    SELECT liability_id, recurring_id, transaction_date, value_date, transaction_type
    FROM Transactions
    WHERE liability_id IS NOT NULL OR recurring_id IS NOT NULL
  `).all()
  const coveredLoans = new Set()
  const coveredRecurring = new Set()
  for (const row of linked) {
    const loanMonth = String(row.transaction_date || '').slice(0, 7)
    const recurringMonth = String(row.value_date || row.transaction_date || '').slice(0, 7)
    if (row.liability_id != null && row.transaction_type === 'Expense' && /^\d{4}-\d{2}$/.test(loanMonth)) coveredLoans.add(String(row.liability_id) + '|' + loanMonth)
    if (row.recurring_id != null && /^\d{4}-\d{2}$/.test(recurringMonth)) coveredRecurring.add(String(row.recurring_id) + '|' + recurringMonth)
  }

  for (const loan of loans) {
    const schedule = generateAmortization(loan)
    schedule.forEach((row, i) => {
      const month = row.date.slice(0, 7)
      if (!coveredLoans.has(`${loan.id}|${month}`) && row.monthly_payment > 0) {
        virtual.push({
          id: `virtual_loan_${loan.id}_${i}`, transaction_date: row.date,
          amount: Math.round(row.monthly_payment), transaction_type: 'Expense',
          business_entity: loan.name, category_name: 'החזר הלוואה',
          account_id: loan.account_id, liability_id: loan.id, is_virtual: true,
          is_budgetary: 0, description: `תשלום ${i + 1} מתוך ${loan.duration_months}`,
          virtual_source: 'loan',
        })
      }
    })
  }

  for (const template of recurring) {
    const schedule = generateRecurringDates(template, today, 12)
    schedule.forEach((date, i) => {
      const month = date.slice(0, 7)
      if (!coveredRecurring.has(`${template.id}|${month}`)) {
        virtual.push({
          id: `virtual_recurring_${template.id}_${i}`, transaction_date: date,
          amount: template.amount, transaction_type: 'Expense', business_entity: template.name,
          category_id: template.category_id, category_name: null, account_id: template.account_id,
          recurring_id: template.id, is_virtual: true, is_budgetary: template.is_budgetary,
          is_maaser_obligated: template.is_maaser_obligated ?? 1, insurance_id: template.insurance_id || null,
          description: template.notes || null, virtual_source: 'recurring',
        })
      }
    })
  }

  for (const template of installments) {
    const paid = template.installments_paid || 0
    const remaining = Math.max(0, (template.num_installments || 0) - paid)
    const startDate = template.first_charge_date ? parseLocalDate(template.first_charge_date) : today
    for (let i = 0; i < remaining; i++) {
      const date = addMonthsClamped(startDate, paid + i)
      const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      const month = dateStr.slice(0, 7)
      if (!coveredRecurring.has(`${template.id}|${month}`)) {
        virtual.push({
          id: `virtual_installment_${template.id}_${i}`, transaction_date: dateStr,
          amount: template.amount, transaction_type: 'Expense', business_entity: template.name,
          category_id: template.category_id, category_name: null, account_id: template.account_id,
          recurring_id: template.id, is_virtual: true, is_budgetary: template.is_budgetary,
          is_maaser_obligated: template.is_maaser_obligated ?? 1, insurance_id: template.insurance_id || null,
          description: `תשלום ${paid + i + 1} מתוך ${template.num_installments}`,
          virtual_source: 'installment',
        })
      }
    }
  }
  return virtual
}

module.exports = { generateVirtualTransactions }
