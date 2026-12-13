const test = require('node:test')
const assert = require('node:assert/strict')
const { countsInBudget, legacyFieldsFor, fromLegacy, detectEconomicType } = require('../src/core/economicTypes')

test('רק הכנסות והוצאות נספרות בתקציב', () => {
  assert.equal(countsInBudget('EXPENSE'), true)
  assert.equal(countsInBudget('INCOME_ONE_TIME'), true)
  for (const t of ['CARD_SETTLEMENT', 'PREPAID_LOAD', 'TRANSFER', 'LOAN_RECEIVED', 'LOAN_REPAYMENT', 'SAVING_DEPOSIT', 'CASH_WITHDRAWAL']) {
    assert.equal(countsInBudget(t), false, t)
  }
})

test('תנועות מעבר מקבלות is_budgetary=0 ולא נכנסות למעשרות', () => {
  assert.deepEqual(legacyFieldsFor('CARD_SETTLEMENT'), { transaction_type: 'Transfer', is_budgetary: 0, is_maaser_obligated: 0 })
  assert.deepEqual(legacyFieldsFor('LOAN_RECEIVED'), { transaction_type: 'Transfer', is_budgetary: 0, is_maaser_obligated: 0 })
  assert.deepEqual(legacyFieldsFor('SAVING_DEPOSIT'), { transaction_type: 'Savings', is_budgetary: 0, is_maaser_obligated: 0 })
  assert.deepEqual(legacyFieldsFor('EXPENSE'), { transaction_type: 'Expense', is_budgetary: 1 })
  assert.throws(() => legacyFieldsFor('NOPE'))
})

test('מילוי ראשוני מהשדות הישנים', () => {
  assert.equal(fromLegacy({ transaction_type: 'Expense', settles_credit_card_id: 3 }), 'CARD_SETTLEMENT')
  assert.equal(fromLegacy({ transaction_type: 'Income' }), 'INCOME')
  assert.equal(fromLegacy({ transaction_type: 'Savings' }), 'SAVING_DEPOSIT')
})

test('זיהוי חיובי כרטיס, מזומן, פיקדון ו-MYMAX', () => {
  assert.equal(detectEconomicType({ name: 'ישראכרט בע"מ', accountType: 'Bank', direction: 'OUT' }), 'CARD_SETTLEMENT')
  assert.equal(detectEconomicType({ name: 'מקס איט פיננסים', accountType: 'Bank', direction: 'OUT' }), 'CARD_SETTLEMENT')
  assert.equal(detectEconomicType({ name: 'מקס סטוק אשדוד', accountType: 'Bank', direction: 'OUT' }), null)
  assert.equal(detectEconomicType({ name: 'דמי כרטיס ישראכרט', accountType: 'Bank', direction: 'OUT' }), null)
  assert.equal(detectEconomicType({ name: 'ישראכרט', accountType: 'Credit_Card', direction: 'OUT' }), null)
  assert.equal(detectEconomicType({ name: 'משיכה מבנקט', accountType: 'Bank', direction: 'OUT' }), 'CASH_WITHDRAWAL')
  assert.equal(detectEconomicType({ name: 'הפקדה לפיקדון', accountType: 'Bank', direction: 'OUT' }), 'SAVING_DEPOSIT')
  assert.equal(detectEconomicType({ name: 'MYMAX טעינה', accountType: 'Credit_Card', direction: 'OUT' }), 'PREPAID_LOAD')
  assert.equal(detectEconomicType({ name: 'אושר עד', accountType: 'Credit_Card', direction: 'OUT' }), null)
})

test('דפוסים אישיים קודמים לכלליים ומכבדים כיוון', () => {
  const extra = [
    { keyword: 'עוגן', direction: 'OUT', economic_type: 'LOAN_REPAYMENT' },
    { keyword: 'עוגן', direction: 'IN', economic_type: 'LOAN_RECEIVED' },
  ]
  assert.equal(detectEconomicType({ name: 'עוגן הקרן להלוואות', accountType: 'Bank', direction: 'OUT', extraPatterns: extra }), 'LOAN_REPAYMENT')
  assert.equal(detectEconomicType({ name: 'עוגן הקרן להלוואות', accountType: 'Bank', direction: 'IN', extraPatterns: extra }), 'LOAN_RECEIVED')
})
