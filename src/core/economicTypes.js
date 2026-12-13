// סוגי תנועה כלכליים (אפיון טכני, סעיף 11.1).
// הקטגוריה אומרת "על מה", הסוג הכלכלי אומר "האם זו בכלל הכנסה או הוצאה".
// הכנסות והוצאות בדוחות, בתקציב ובמעשרות נספרות רק מסוגים שמסומנים counts.
//
// כדי שהמסכים הקיימים (שמסננים לפי transaction_type ו-is_budgetary) יכבדו את הסוג בלי לשכתב אותם,
// כל סוג ממופה לשדות הישנים: תנועה שאינה הכנסה/הוצאה מקבלת is_budgetary=0.

const TYPES = {
  INCOME:             { label: 'הכנסה',                 group: 'income',   counts: 'income' },
  INCOME_ONE_TIME:    { label: 'הכנסה חד-פעמית',        group: 'income',   counts: 'income' },
  REFUND:             { label: 'החזר / זיכוי',          group: 'income',   counts: 'expense_reduction' },
  EXPENSE:            { label: 'הוצאה',                 group: 'expense',  counts: 'expense' },
  FEE:                { label: 'עמלה',                  group: 'expense',  counts: 'expense' },
  INTEREST:           { label: 'ריבית',                 group: 'expense',  counts: 'expense' },
  CASH_UNSPECIFIED:   { label: 'מזומן לא מפורט',        group: 'expense',  counts: 'expense' },
  TRANSFER:           { label: 'העברה בין חשבונות',     group: 'transfer', counts: null },
  CARD_SETTLEMENT:    { label: 'חיוב כרטיס אשראי',      group: 'transfer', counts: null },
  CASH_WITHDRAWAL:    { label: 'משיכת מזומן',           group: 'transfer', counts: null },
  CASH_DEPOSIT:       { label: 'הפקדת מזומן',           group: 'transfer', counts: null },
  PREPAID_LOAD:       { label: 'טעינת כרטיס נטען',      group: 'transfer', counts: null },
  LOAN_RECEIVED:      { label: 'קבלת הלוואה',           group: 'capital',  counts: null },
  LOAN_REPAYMENT:     { label: 'החזר הלוואה',           group: 'capital',  counts: null },
  LOAN_GIVEN:         { label: 'הלוואה שנתתי',          group: 'capital',  counts: null },
  LOAN_COLLECTED:     { label: 'גביית הלוואה שנתתי',    group: 'capital',  counts: null },
  SAVING_DEPOSIT:     { label: 'הפקדה לחיסכון',         group: 'capital',  counts: null },
  SAVING_WITHDRAWAL:  { label: 'משיכה מחיסכון',         group: 'capital',  counts: null },
  BALANCE_ADJUSTMENT: { label: 'תיאום יתרה',            group: 'capital',  counts: null },
  UNCLASSIFIED:       { label: 'לא מסווג',              group: 'unknown',  counts: null },
}

const GROUP_LABELS = {
  income: 'הכנסות',
  expense: 'הוצאות',
  transfer: 'העברות פנימיות',
  capital: 'הלוואות וחסכונות',
  unknown: 'לבדיקה',
}

function isEconomicType(value) {
  return Object.prototype.hasOwnProperty.call(TYPES, value)
}

// האם התנועה נספרת כהכנסה או כהוצאה בדוחות ובתקציב.
function countsInBudget(economicType) {
  return Boolean(TYPES[economicType]?.counts)
}

// מיפוי לשדות הישנים של Transactions. direction: 'IN' או 'OUT' (לסוגים שהכיוון שלהם לא קבוע).
function legacyFieldsFor(economicType, direction) {
  const t = TYPES[economicType]
  if (!t) throw new Error(`סוג כלכלי לא מוכר: ${economicType}`)
  if (t.counts === 'income') return { transaction_type: 'Income', is_budgetary: 1 }
  if (t.counts === 'expense') return { transaction_type: 'Expense', is_budgetary: 1 }
  if (t.counts === 'expense_reduction') return { transaction_type: 'Income', is_budgetary: 1 }
  if (economicType === 'SAVING_DEPOSIT' || economicType === 'SAVING_WITHDRAWAL') {
    return { transaction_type: 'Savings', is_budgetary: 0, is_maaser_obligated: 0 }
  }
  if (economicType === 'UNCLASSIFIED') {
    return { transaction_type: direction === 'IN' ? 'Income' : 'Expense', is_budgetary: 1 }
  }
  return { transaction_type: 'Transfer', is_budgetary: 0, is_maaser_obligated: 0 }
}

// הסוג שנגזר מהשדות הישנים (למילוי ראשוני של תנועות קיימות).
function fromLegacy({ transaction_type, settles_credit_card_id }) {
  if (settles_credit_card_id) return 'CARD_SETTLEMENT'
  switch (transaction_type) {
    case 'Income': return 'INCOME'
    case 'Expense': return 'EXPENSE'
    case 'Transfer': return 'TRANSFER'
    case 'Savings': return 'SAVING_DEPOSIT'
    default: return 'UNCLASSIFIED'
  }
}

// זיהוי סוג כלכלי מתוך שם בית העסק. מחזיר null כשאין ודאות (אפיון, עיקרון 6: לא לנחש).
// הדפוסים כאן כלליים בלבד. דפוסים אישיים (שמות גמ"חים, מוסדות) מגיעים מהתבנית האישית.
const CARD_ISSUER_PATTERNS = [/ישראכרט/, /מסטרקרד/, /מקס איט/, /כרטיסי אשראי/, /\bכאל\b/, /ויזה/, /אמריקן אקספרס/, /דיינרס/]
const CARD_ISSUER_EXCLUDE = [/מקס סטוק/, /מקס ברנר/, /דמי כרטיס/]

function detectEconomicType({ name, accountType, direction, extraPatterns = [] }) {
  const text = String(name || '').trim()
  if (!text) return null
  for (const p of extraPatterns) {
    if (p.account_type && p.account_type !== accountType) continue
    if (p.direction && p.direction !== direction) continue
    if (text.includes(p.keyword)) return p.economic_type
  }
  if (accountType === 'Bank') {
    if (direction === 'OUT' && CARD_ISSUER_PATTERNS.some(r => r.test(text)) && !CARD_ISSUER_EXCLUDE.some(r => r.test(text))) return 'CARD_SETTLEMENT'
    if (direction === 'OUT' && /משיכה מבנקט|משיכת מזומן|כספומט/.test(text)) return 'CASH_WITHDRAWAL'
    if (direction === 'OUT' && /הפקדה לפיקדון|הפקדה לפקדון/.test(text)) return 'SAVING_DEPOSIT'
    if (direction === 'IN' && /פירעון פיקדון|פרעון פקדון|משיכה מפיקדון/.test(text)) return 'SAVING_WITHDRAWAL'
  }
  if (/MYMAX/i.test(text)) return 'PREPAID_LOAD'
  return null
}

module.exports = { TYPES, GROUP_LABELS, isEconomicType, countsInBudget, legacyFieldsFor, fromLegacy, detectEconomicType }
