// חישוב תובנות תקציביות מתוך הנתונים — פונקציות טהורות מעל מסד הנתונים (ללא UI), כדי שיהיו ניתנות לבדיקה.

function monthKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function monthRange(endMonth, count) {
  const [y, m] = endMonth.split('-').map(Number)
  const out = []
  for (let i = count - 1; i >= 0; i--) out.push(monthKey(new Date(y, m - 1 - i, 1)))
  return out
}

function median(values) {
  const v = values.filter(x => Number.isFinite(x)).sort((a, b) => a - b)
  if (!v.length) return 0
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

function avg(values) {
  return values.length ? values.reduce((s, x) => s + x, 0) / values.length : 0
}

const round = n => Math.round(n || 0)
const fmt = n => `${round(n).toLocaleString('he-IL')} ₪`
const pct = n => `${Math.round((n || 0) * 100)}%`

const CHARITY_RE = /מעשר|צדקה|תרומ/

/**
 * computeInsights(db, { endMonth: 'YYYY-MM', months: 12, dateCol: 'transaction_date' })
 * מחזיר נתונים מסוכמים + רשימת תובנות מנוסחות.
 */
function computeInsights(db, options = {}) {
  const dateCol = options.dateCol === 'value_date' ? 'value_date' : 'transaction_date'
  const monthsCount = Math.max(2, Math.min(36, Number(options.months) || 12))
  const endMonth = options.endMonth || monthKey(new Date())
  const range = monthRange(endMonth, monthsCount)
  const from = range[0]
  const to = range[range.length - 1]
  const monthExpr = `substr(t.${dateCol},1,7)`

  // ── סיכום חודשי ──
  const monthlyRows = db.prepare(`
    SELECT ${monthExpr} AS month, t.transaction_type AS type, SUM(t.amount) AS total
    FROM Transactions t
    WHERE ${monthExpr} BETWEEN ? AND ? AND t.transaction_type IN ('Income','Expense','Savings')
      AND (t.is_budgetary=1 OR t.transaction_type='Savings')
    GROUP BY month, type
  `).all(from, to)
  const monthly = range.map(month => ({ month, income: 0, expense: 0, savings: 0 }))
  const byMonth = new Map(monthly.map(m => [m.month, m]))
  for (const r of monthlyRows) {
    const m = byMonth.get(r.month)
    if (!m) continue
    if (r.type === 'Income') m.income = r.total
    else if (r.type === 'Expense') m.expense = r.total
    else m.savings = r.total
  }
  // חודשים "פעילים" — שיש בהם נתונים; מתעלמים מחודשים ריקים בקצוות
  const active = monthly.filter(m => m.income || m.expense)
  const activeMonths = active.length
  const totals = {
    income: active.reduce((s, m) => s + m.income, 0),
    expense: active.reduce((s, m) => s + m.expense, 0),
    savings: active.reduce((s, m) => s + m.savings, 0),
  }
  const averages = {
    income: activeMonths ? totals.income / activeMonths : 0,
    expense: activeMonths ? totals.expense / activeMonths : 0,
    savings: activeMonths ? totals.savings / activeMonths : 0,
    incomeMedian: median(active.map(m => m.income)),
    expenseMedian: median(active.map(m => m.expense)),
  }

  // ── הוצאות לפי קטגוריית-על ──
  const catRows = db.prepare(`
    SELECT COALESCE(p.id, c.id) AS id, COALESCE(p.name, c.name, 'ללא קטגוריה') AS name,
           COALESCE(p.icon, c.icon) AS icon, COALESCE(p.color, c.color) AS color,
           COALESCE(p.is_active, c.is_active, 1) AS is_active,
           ${monthExpr} AS month, SUM(t.amount) AS total, COUNT(*) AS cnt
    FROM Transactions t
    LEFT JOIN Categories c ON c.id = t.category_id
    LEFT JOIN Categories p ON p.id = c.parent_id
    WHERE t.transaction_type='Expense' AND t.is_budgetary=1 AND ${monthExpr} BETWEEN ? AND ?
    GROUP BY COALESCE(p.id, c.id), month
  `).all(from, to)
  const catMap = new Map()
  for (const r of catRows) {
    const key = r.id ?? 0
    if (!catMap.has(key)) catMap.set(key, { id: r.id, name: r.name, icon: r.icon, color: r.color, isActive: r.is_active !== 0, total: 0, count: 0, byMonth: {} })
    const c = catMap.get(key)
    c.total += r.total
    c.count += r.cnt
    c.byMonth[r.month] = (c.byMonth[r.month] || 0) + r.total
  }
  const activeKeys = active.map(m => m.month)
  const lastMonth = activeKeys[activeKeys.length - 1] || to
  const categories = [...catMap.values()].map(c => {
    const series = activeKeys.map(k => c.byMonth[k] || 0)
    const prior = series.slice(0, -1)
    const recent3 = series.slice(-3)
    const earlier = series.slice(0, -3)
    return {
      ...c,
      share: totals.expense ? c.total / totals.expense : 0,
      monthlyAvg: activeMonths ? c.total / activeMonths : 0,
      monthlyMedian: median(series),
      last: c.byMonth[lastMonth] || 0,
      priorMedian: median(prior),
      trend: earlier.length && avg(earlier) > 0 ? avg(recent3) / avg(earlier) - 1 : null,
      activeIn: series.filter(x => x > 0).length,
      series,
    }
  }).sort((a, b) => b.total - a.total)

  // ── הוצאות קבועות/חוזרות לפי בית עסק ──
  const merchantRows = db.prepare(`
    SELECT TRIM(t.business_entity) AS merchant, ${monthExpr} AS month, SUM(t.amount) AS total, COUNT(*) AS cnt
    FROM Transactions t
    WHERE t.transaction_type='Expense' AND t.is_budgetary=1 AND ${monthExpr} BETWEEN ? AND ?
      AND t.business_entity IS NOT NULL AND TRIM(t.business_entity) <> ''
    GROUP BY LOWER(TRIM(t.business_entity)), month
  `).all(from, to)
  const merchMap = new Map()
  for (const r of merchantRows) {
    const key = r.merchant.toLowerCase()
    if (!merchMap.has(key)) merchMap.set(key, { merchant: r.merchant, months: 0, total: 0, count: 0, amounts: [] })
    const m = merchMap.get(key)
    m.months++
    m.total += r.total
    m.count += r.cnt
    m.amounts.push(r.total)
  }
  const merchants = [...merchMap.values()].sort((a, b) => b.total - a.total)
  const recurringMinMonths = Math.max(3, Math.ceil(activeMonths * 0.5))
  const recurring = merchants
    .filter(m => m.months >= recurringMinMonths)
    .map(m => ({ merchant: m.merchant, months: m.months, total: m.total, monthly: median(m.amounts) }))
    .sort((a, b) => b.monthly - a.monthly)
  const recurringMonthly = recurring.reduce((s, r) => s + r.monthly, 0)

  // ── לא מסווג ──
  const uncategorized = db.prepare(`
    SELECT COUNT(*) AS cnt, COALESCE(SUM(t.amount),0) AS total FROM Transactions t
    WHERE t.category_id IS NULL AND t.transaction_type IN ('Income','Expense') AND ${monthExpr} BETWEEN ? AND ?
  `).get(from, to)

  // ── הוצאות גדולות ──
  const largeThreshold = Math.max(500, averages.expense * 0.1)
  const largeExpenses = db.prepare(`
    SELECT t.id, t.${dateCol} AS date, t.business_entity AS merchant, t.amount, c.name AS category
    FROM Transactions t LEFT JOIN Categories c ON c.id=t.category_id
    WHERE t.transaction_type='Expense' AND t.is_budgetary=1 AND ${monthExpr} BETWEEN ? AND ? AND t.amount >= ?
    ORDER BY t.amount DESC LIMIT 10
  `).all(from, to, largeThreshold)

  // ── עמידה בתקציב בחודש האחרון ──
  const budget = db.prepare(`
    SELECT bg.category_id, bg.planned_amount AS planned, c.name, c.icon,
      (SELECT COALESCE(SUM(t.amount),0) FROM Transactions t
        WHERE t.category_id IN (SELECT id FROM Categories WHERE id=bg.category_id OR parent_id=bg.category_id)
          AND t.transaction_type='Expense' AND t.is_budgetary=1 AND substr(t.${dateCol},1,7)=?) AS spent
    FROM Budget_Goals bg JOIN Categories c ON c.id=bg.category_id
    WHERE substr(bg.budget_period,1,7)=?
    ORDER BY bg.planned_amount DESC
  `).all(endMonth, endMonth).map(b => ({ ...b, ratio: b.planned ? b.spent / b.planned : null }))

  // ── הצעת תקציב: חציון חודשי לכל קטגוריה ──
  const suggestedBudget = categories
    // מסך התקציב מציג רק קטגוריות פעילות — יעד לקטגוריה מושבתת היה נשאר בלתי נראה
    .filter(c => c.id != null && c.isActive && c.monthlyMedian > 0)
    .map(c => ({ category_id: c.id, name: c.name, icon: c.icon, amount: Math.ceil(c.monthlyMedian / 10) * 10 }))

  const data = { range, from, to, endMonth, activeMonths, monthly, totals, averages, categories, merchants: merchants.slice(0, 15), recurring, recurringMonthly, uncategorized, largeExpenses, largeThreshold, budget, suggestedBudget }
  data.insights = buildInsights(data)
  return data
}

function buildInsights(d) {
  const out = []
  const add = (level, title, text) => out.push({ level, title, text })
  if (!d.activeMonths) {
    add('info', 'אין עדיין נתונים', 'לא נמצאו הכנסות או הוצאות בתקופה שנבחרה. ייבא תנועות כדי לקבל תובנות.')
    return out
  }
  const { averages: a, totals: t } = d
  const net = a.income - a.expense

  // מאזן חודשי
  if (a.income > 0) {
    const rate = net / a.income
    if (rate >= 0.1) add('good', 'מאזן חיובי', `בממוצע נשארים ${fmt(net)} בחודש (${pct(rate)} מההכנסה). מומלץ להעביר חלק קבוע לחיסכון מיד עם כניסת המשכורת.`)
    else if (rate >= 0) add('warn', 'מאזן גבולי', `העודף החודשי הממוצע הוא ${fmt(net)} בלבד (${pct(rate)} מההכנסה). כלל אצבע מקובל: לשאוף ל-10%–20% עודף.`)
    else add('bad', 'גירעון חודשי', `ההוצאות עולות על ההכנסות ב-${fmt(-net)} בחודש בממוצע (${pct(-rate)} מההכנסה). כדאי לזהות 2–3 קטגוריות לקיצוץ ולבדוק את מקור המימון של הפער.`)
  } else {
    add('warn', 'אין הכנסות מתועדות', 'בתקופה לא נרשמו הכנסות תקציביות — בדוק שהמשכורות מסווגות כהכנסה.')
  }

  const deficitMonths = d.monthly.filter(m => (m.income || m.expense) && m.expense > m.income)
  if (deficitMonths.length && deficitMonths.length < d.activeMonths) {
    add('info', 'חודשים בגירעון', `${deficitMonths.length} מתוך ${d.activeMonths} חודשים הסתיימו בגירעון: ${deficitMonths.map(m => m.month).join(', ')}.`)
  }

  // חודש חריג
  if (d.activeMonths >= 4) {
    const active = d.monthly.filter(m => m.income || m.expense)
    const top = active.reduce((x, y) => (y.expense > x.expense ? y : x))
    if (a.expenseMedian > 0 && top.expense > a.expenseMedian * 1.3) {
      const drivers = d.categories
        .map(c => ({ name: c.name, diff: (c.byMonth[top.month] || 0) - c.monthlyMedian }))
        .filter(x => x.diff > 0).sort((x, y) => y.diff - x.diff).slice(0, 3)
      add('info', 'החודש היקר בתקופה', `${top.month}: ${fmt(top.expense)} — ${pct(top.expense / a.expenseMedian - 1)} מעל חודש רגיל.` +
        (drivers.length ? ` עיקר החריגה: ${drivers.map(x => `${x.name} (+${fmt(x.diff)})`).join(', ')}.` : ''))
    }
  }

  // ריכוזיות
  const top3 = d.categories.filter(c => c.id != null).slice(0, 3)
  if (top3.length && t.expense > 0) {
    const share = top3.reduce((s, c) => s + c.total, 0) / t.expense
    add('info', 'לאן הולך הכסף', `שלוש הקטגוריות הגדולות — ${top3.map(c => `${c.name} ${pct(c.share)}`).join(', ')} — הן ${pct(share)} מכלל ההוצאות. שם נמצא עיקר פוטנציאל החיסכון.`)
  }

  // קפיצות בחודש האחרון
  const spikes = d.categories
    .filter(c => c.id != null && c.priorMedian > 0 && c.last > c.priorMedian * 1.4 && c.last - c.priorMedian >= 300)
    .sort((x, y) => (y.last - y.priorMedian) - (x.last - x.priorMedian)).slice(0, 3)
  if (spikes.length) {
    add('warn', 'קפיצה בחודש האחרון', spikes.map(c => `${c.name}: ${fmt(c.last)} מול ${fmt(c.priorMedian)} בחודש רגיל`).join(' · '))
  }

  // מגמות
  const rising = d.categories.filter(c => c.id != null && c.trend != null && c.trend > 0.25 && c.monthlyAvg >= 200).slice(0, 3)
  if (rising.length) add('warn', 'מגמת עלייה', `ב-3 החודשים האחרונים חלה עלייה ב: ${rising.map(c => `${c.name} (+${pct(c.trend)})`).join(', ')}.`)
  const falling = d.categories.filter(c => c.id != null && c.trend != null && c.trend < -0.25 && c.monthlyAvg >= 200).slice(0, 3)
  if (falling.length) add('good', 'מגמת ירידה', `ירידה בהוצאה על: ${falling.map(c => `${c.name} (${pct(c.trend)})`).join(', ')}.`)

  // התחייבויות קבועות
  if (d.recurring.length && a.income > 0) {
    const ratio = d.recurringMonthly / a.income
    add(ratio > 0.6 ? 'warn' : 'info', 'הוצאות קבועות',
      `${d.recurring.length} בתי עסק חוזרים כמעט כל חודש, בסך ~${fmt(d.recurringMonthly)} בחודש (${pct(ratio)} מההכנסה). ` +
      (ratio > 0.6 ? 'נתח גבוה — פחות גמישות בחודשים קשים. כדאי לבדוק מנויים, ביטוחים ועמלות.' : 'כדאי לעבור עליהן פעם בשנה ולבדוק מחירים.'))
  }

  // תקציב
  const over = d.budget.filter(b => b.ratio != null && b.ratio > 1)
  const near = d.budget.filter(b => b.ratio != null && b.ratio > 0.85 && b.ratio <= 1)
  if (over.length) add('bad', 'חריגה מתקציב', over.map(b => `${b.name}: ${fmt(b.spent)} מתוך ${fmt(b.planned)}`).join(' · '))
  if (near.length) add('warn', 'קרוב לתקרה', near.map(b => `${b.name} ${pct(b.ratio)}`).join(' · '))
  if (!d.budget.length && d.suggestedBudget.length) {
    const sum = d.suggestedBudget.reduce((s, b) => s + b.amount, 0)
    add('info', 'אין תקציב לחודש', `לא הוגדר תקציב ל-${d.endMonth}. אפשר להחיל בלחיצה תקציב מוצע לפי החציון של כל קטגוריה (סה"כ ${fmt(sum)}).`)
  }

  // צדקה ומעשרות — נתון סטטיסטי בלבד
  const charity = d.categories.filter(c => CHARITY_RE.test(c.name || '')).reduce((s, c) => s + c.total, 0)
  if (charity > 0 && t.income > 0) {
    add('info', 'צדקה ומעשרות', `בתקופה ניתנו ${fmt(charity)} — ${pct(charity / t.income)} מסך ההכנסות התקציביות.`)
  }

  // חיסכון
  if (t.savings > 0 && t.income > 0) add('good', 'חיסכון', `הופקדו לחיסכון ${fmt(t.savings)} (${pct(t.savings / t.income)} מההכנסות).`)

  // איכות נתונים
  if (d.uncategorized.cnt > 0) {
    const share = t.expense ? d.uncategorized.total / (t.expense + t.income) : 0
    add(d.uncategorized.cnt > 20 ? 'warn' : 'info', 'תנועות לא מסווגות',
      `${d.uncategorized.cnt} תנועות בסך ${fmt(d.uncategorized.total)} ללא קטגוריה${share > 0.05 ? ` (${pct(share)} מהמחזור)` : ''}. מסך "סיווג" או ייבוא חבילת קטגוריות יסגרו אותן מהר.`)
  }

  const order = { bad: 0, warn: 1, good: 2, info: 3 }
  return out.sort((x, y) => order[x.level] - order[y.level])
}

/** מחיל תקציב מוצע לחודש נתון (רק לקטגוריות שעוד אין להן יעד, אלא אם overwrite) */
function applySuggestedBudget(db, suggested, month, overwrite = false) {
  const period = `${month}-01`
  const sql = overwrite
    ? `INSERT INTO Budget_Goals (category_id, budget_period, planned_amount) VALUES (?, ?, ?)
       ON CONFLICT(category_id, budget_period) DO UPDATE SET planned_amount=excluded.planned_amount`
    : 'INSERT OR IGNORE INTO Budget_Goals (category_id, budget_period, planned_amount) VALUES (?, ?, ?)'
  const stmt = db.prepare(sql)
  let n = 0
  db.transaction(() => {
    for (const s of suggested) n += stmt.run(s.category_id, period, s.amount).changes
  })()
  return n
}

module.exports = { computeInsights, buildInsights, applySuggestedBudget, monthRange, median }
