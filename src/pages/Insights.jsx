const React = require('react')
const { useState, useEffect } = React
const db = require('../db/index.js')
const { getDateColumn } = require('../db/index.js')
const { computeInsights, applySuggestedBudget } = require('../lib/insights.js')
const { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, CartesianGrid } = require('recharts')

const LEVEL = {
  bad:  { icon: '⛔', label: 'דורש טיפול', bg: '#FEF2F2', border: '#FECACA', ink: '#991B1B' },
  warn: { icon: '⚠️', label: 'לתשומת לב', bg: '#FFFBEB', border: '#FDE68A', ink: '#92400E' },
  good: { icon: '✅', label: 'חיובי',     bg: '#F0FDF4', border: '#BBF7D0', ink: '#166534' },
  info: { icon: '💡', label: 'מידע',      bg: '#F8FAFC', border: '#E2E8F0', ink: '#334155' },
}

const ils = n => `${Math.round(n || 0).toLocaleString('he-IL')} ₪`
const pct = n => `${Math.round((n || 0) * 100)}%`

function nextMonth(m) {
  const [y, mo] = m.split('-').map(Number)
  const d = new Date(y, mo, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function latestDataMonth() {
  // אותה עמודת תאריך כמו בחישוב התובנות (תאריך עסקה או תאריך ערך)
  const col = getDateColumn()
  const row = db.prepare(`SELECT MAX(substr(${col},1,7)) AS m FROM Transactions WHERE transaction_type IN ('Income','Expense')`).get()
  if (row && row.m) return row.m
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function Insights({ onNavigate }) {
  const [endMonth, setEndMonth] = useState(latestDataMonth)
  const [months, setMonths] = useState(12)
  const [data, setData] = useState(null)
  const [message, setMessage] = useState('')
  const [showAllCats, setShowAllCats] = useState(false)

  function load() {
    setData(computeInsights(db, { endMonth, months, dateCol: getDateColumn() }))
  }
  useEffect(load, [endMonth, months])

  function handleApplyBudget() {
    const target = nextMonth(endMonth)
    const n = applySuggestedBudget(db, data.suggestedBudget, target, false)
    setMessage(n ? `נקבעו ${n} יעדי תקציב ל-${target}. קטגוריות שכבר היה להן יעד לא שונו.` : `לכל הקטגוריות כבר מוגדר תקציב ל-${target}.`)
    load()
  }

  if (!data) return null
  const a = data.averages
  const net = a.income - a.expense
  const chartData = data.monthly.filter(m => m.income || m.expense).map(m => ({
    month: m.month.slice(2).replace('-', '/'), income: Math.round(m.income), expense: Math.round(m.expense),
  }))
  const cats = showAllCats ? data.categories : data.categories.slice(0, 12)
  const maxCat = Math.max(1, ...data.categories.map(c => c.total))

  return React.createElement('div', { style: styles.page },

    // כותרת ופילטרים
    React.createElement('div', { style: styles.header },
      React.createElement('div', null,
        React.createElement('h1', { style: styles.title }, 'תובנות ומסקנות'),
        React.createElement('p', { style: styles.subtitle }, `ניתוח ${data.activeMonths} חודשים עם נתונים, ${data.from} עד ${data.to}`),
      ),
      React.createElement('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
        React.createElement('select', { style: styles.select, value: months, onChange: e => setMonths(Number(e.target.value)) },
          [3, 6, 12, 24].map(n => React.createElement('option', { key: n, value: n }, `${n} חודשים`))),
        React.createElement('input', { type: 'month', style: styles.select, value: endMonth, onChange: e => e.target.value && setEndMonth(e.target.value) }),
      ),
    ),

    // KPI
    React.createElement('div', { style: styles.kpiRow },
      Kpi('הכנסה חודשית ממוצעת', ils(a.income), `חציון ${ils(a.incomeMedian)}`),
      Kpi('הוצאה חודשית ממוצעת', ils(a.expense), `חציון ${ils(a.expenseMedian)}`),
      Kpi('מאזן חודשי', ils(net), a.income ? `${pct(net / a.income)} מההכנסה` : '', net >= 0 ? '#166534' : '#B91C1C'),
      Kpi('הוצאות קבועות', ils(data.recurringMonthly), `${data.recurring.length} בתי עסק חוזרים`),
      Kpi('ללא קטגוריה', String(data.uncategorized.cnt), ils(data.uncategorized.total), data.uncategorized.cnt ? '#92400E' : undefined),
    ),

    // תובנות
    React.createElement('div', { style: styles.card },
      React.createElement('h2', { style: styles.cardTitle }, 'מה הנתונים אומרים'),
      React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 10 } },
        data.insights.map((ins, i) => {
          const lv = LEVEL[ins.level] || LEVEL.info
          return React.createElement('div', { key: i, style: { backgroundColor: lv.bg, border: `1px solid ${lv.border}`, borderRadius: 12, padding: '12px 14px' } },
            React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 } },
              React.createElement('span', { 'aria-label': lv.label, title: lv.label }, lv.icon),
              React.createElement('span', { style: { fontWeight: 700, fontSize: 13, color: lv.ink } }, ins.title),
            ),
            React.createElement('p', { style: { fontSize: 13, color: '#334155', lineHeight: 1.6, margin: 0 } }, ins.text),
          )
        })
      ),
      React.createElement('div', { style: { display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' } },
        data.uncategorized.cnt > 0 && onNavigate && React.createElement('button', { style: styles.btnSecondary, onClick: () => onNavigate('categorize') }, `🏷️ לסיווג ${data.uncategorized.cnt} תנועות`),
        data.suggestedBudget.length > 0 && React.createElement('button', { style: styles.btnPrimary, onClick: handleApplyBudget }, `📊 קבע תקציב מוצע ל-${nextMonth(endMonth)}`),
        onNavigate && React.createElement('button', { style: styles.btnSecondary, onClick: () => onNavigate('categories') }, '📦 ייבוא חבילת קטגוריות'),
      ),
      message && React.createElement('p', { style: { fontSize: 12, color: '#166534', marginTop: 8 } }, message),
    ),

    // גרף חודשי
    chartData.length > 0 && React.createElement('div', { style: styles.card },
      React.createElement('h2', { style: styles.cardTitle }, 'הכנסות מול הוצאות לפי חודש'),
      React.createElement('div', { style: { height: 260, direction: 'ltr' } },
        React.createElement(ResponsiveContainer, { width: '100%', height: '100%' },
          React.createElement(BarChart, { data: chartData, margin: { top: 8, right: 8, left: 8, bottom: 0 }, barGap: 2 },
            React.createElement(CartesianGrid, { strokeDasharray: '3 3', vertical: false, stroke: '#EEF2F7' }),
            React.createElement(XAxis, { dataKey: 'month', tick: { fontSize: 11, fill: '#64748B' }, axisLine: false, tickLine: false }),
            React.createElement(YAxis, { tick: { fontSize: 11, fill: '#64748B' }, axisLine: false, tickLine: false, width: 60, tickFormatter: v => `${Math.round(v / 1000)}K` }),
            React.createElement(Tooltip, { formatter: v => ils(v), cursor: { fill: 'rgba(148,163,184,0.12)' } }),
            React.createElement(Legend, { wrapperStyle: { fontSize: 12 } }),
            React.createElement(Bar, { dataKey: 'income', name: 'הכנסות', fill: '#10B981', radius: [4, 4, 0, 0], maxBarSize: 22 }),
            React.createElement(Bar, { dataKey: 'expense', name: 'הוצאות', fill: '#E11D48', radius: [4, 4, 0, 0], maxBarSize: 22 }),
          )
        )
      ),
    ),

    // קטגוריות
    React.createElement('div', { style: styles.card },
      React.createElement('h2', { style: styles.cardTitle }, 'הוצאות לפי קטגוריה'),
      React.createElement('table', { style: styles.table },
        React.createElement('thead', null,
          React.createElement('tr', null,
            ['קטגוריה', 'סה"כ בתקופה', 'נתח', 'ממוצע לחודש', 'חודש רגיל (חציון)', 'חודש אחרון', 'מגמה 3 ח׳'].map(h =>
              React.createElement('th', { key: h, style: styles.th }, h))
          )
        ),
        React.createElement('tbody', null,
          cats.map(c => {
            const spike = c.priorMedian > 0 && c.last > c.priorMedian * 1.4 && c.last - c.priorMedian >= 300
            return React.createElement('tr', { key: c.id ?? 'none' },
              React.createElement('td', { style: styles.td }, `${c.icon || '📁'} ${c.name}`),
              React.createElement('td', { style: styles.td },
                React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                  React.createElement('div', { style: { width: 90, height: 6, backgroundColor: '#F1F5F9', borderRadius: 3 } },
                    React.createElement('div', { style: { width: `${(c.total / maxCat) * 100}%`, height: 6, borderRadius: 3, backgroundColor: c.color || '#2563EB' } })),
                  ils(c.total))),
              React.createElement('td', { style: styles.td }, pct(c.share)),
              React.createElement('td', { style: styles.td }, ils(c.monthlyAvg)),
              React.createElement('td', { style: styles.td }, ils(c.monthlyMedian)),
              React.createElement('td', { style: { ...styles.td, color: spike ? '#B91C1C' : undefined, fontWeight: spike ? 600 : undefined } }, ils(c.last), spike ? ' ▲' : ''),
              React.createElement('td', { style: { ...styles.td, color: c.trend == null ? '#94A3B8' : c.trend > 0.1 ? '#B91C1C' : c.trend < -0.1 ? '#166534' : '#475569' } },
                c.trend == null ? '—' : `${c.trend > 0 ? '+' : ''}${pct(c.trend)}`),
            )
          })
        )
      ),
      data.categories.length > 12 && React.createElement('button', { style: { ...styles.btnSecondary, marginTop: 10 }, onClick: () => setShowAllCats(!showAllCats) },
        showAllCats ? 'הצג פחות' : `הצג את כל ${data.categories.length} הקטגוריות`),
    ),

    React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 } },
      // הוצאות קבועות
      React.createElement('div', { style: styles.card },
        React.createElement('h2', { style: styles.cardTitle }, 'הוצאות חוזרות'),
        data.recurring.length === 0
          ? React.createElement('p', { style: styles.empty }, 'לא זוהו בתי עסק שחוזרים ברוב החודשים.')
          : React.createElement('table', { style: styles.table },
            React.createElement('thead', null, React.createElement('tr', null,
              ['בית עסק', 'חודשים', 'לחודש (חציון)'].map(h => React.createElement('th', { key: h, style: styles.th }, h)))),
            React.createElement('tbody', null, data.recurring.slice(0, 15).map(r =>
              React.createElement('tr', { key: r.merchant },
                React.createElement('td', { style: styles.td }, r.merchant),
                React.createElement('td', { style: styles.td }, `${r.months}/${data.activeMonths}`),
                React.createElement('td', { style: styles.td }, ils(r.monthly)),
              )))
          ),
      ),
      // הוצאות גדולות
      React.createElement('div', { style: styles.card },
        React.createElement('h2', { style: styles.cardTitle }, `הוצאות גדולות (מעל ${ils(data.largeThreshold)})`),
        data.largeExpenses.length === 0
          ? React.createElement('p', { style: styles.empty }, 'אין הוצאות חריגות בתקופה.')
          : React.createElement('table', { style: styles.table },
            React.createElement('thead', null, React.createElement('tr', null,
              ['תאריך', 'בית עסק', 'קטגוריה', 'סכום'].map(h => React.createElement('th', { key: h, style: styles.th }, h)))),
            React.createElement('tbody', null, data.largeExpenses.map(x =>
              React.createElement('tr', { key: x.id },
                React.createElement('td', { style: styles.td }, (x.date || '').slice(0, 10)),
                React.createElement('td', { style: styles.td }, x.merchant || '—'),
                React.createElement('td', { style: { ...styles.td, color: x.category ? undefined : '#92400E' } }, x.category || 'ללא קטגוריה'),
                React.createElement('td', { style: styles.td }, ils(x.amount)),
              )))
          ),
      ),
    ),

    // תקציב מוצע
    data.suggestedBudget.length > 0 && React.createElement('div', { style: styles.card },
      React.createElement('h2', { style: styles.cardTitle }, 'תקציב מוצע לפי חודש רגיל'),
      React.createElement('p', { style: styles.empty }, 'הסכום לכל קטגוריה הוא החציון החודשי בתקופה — מה שהוצאת בחודש "רגיל", בלי שחודשים חריגים ינפחו אותו.'),
      React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
        data.suggestedBudget.map(b => React.createElement('span', { key: b.category_id, style: styles.chip }, `${b.icon || '📁'} ${b.name}: ${ils(b.amount)}`))),
      React.createElement('p', { style: { fontSize: 13, fontWeight: 600, color: '#0F172A', marginTop: 10 } },
        `סה"כ: ${ils(data.suggestedBudget.reduce((s, b) => s + b.amount, 0))} לחודש`),
    ),
  )
}

function Kpi(label, value, sub, color) {
  return React.createElement('div', { style: styles.kpi },
    React.createElement('p', { style: { fontSize: 12, color: '#64748B', margin: 0 } }, label),
    React.createElement('p', { style: { fontSize: 22, fontWeight: 700, color: color || '#0F172A', margin: '4px 0 2px' } }, value),
    sub ? React.createElement('p', { style: { fontSize: 11, color: '#94A3B8', margin: 0 } }, sub) : null,
  )
}

const styles = {
  page: { padding: 24, overflowY: 'auto' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  title: { fontSize: 22, fontWeight: 'bold', color: '#0F172A', margin: 0 },
  subtitle: { fontSize: 12, color: '#64748B', marginTop: 4 },
  select: { border: '1px solid #E2E8F0', borderRadius: 10, padding: '7px 10px', fontSize: 13, backgroundColor: '#fff' },
  kpiRow: { display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 12, marginBottom: 16 },
  kpi: { backgroundColor: '#fff', border: '1px solid #E2E8F0', borderRadius: 14, padding: '12px 14px' },
  card: { backgroundColor: '#fff', borderRadius: 14, border: '1px solid #E2E8F0', padding: 16, marginBottom: 16 },
  cardTitle: { fontSize: 15, fontWeight: 700, color: '#0F172A', margin: '0 0 12px' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { textAlign: 'right', fontWeight: 600, color: '#64748B', fontSize: 12, padding: '6px 8px', borderBottom: '1px solid #E2E8F0' },
  td: { textAlign: 'right', padding: '7px 8px', borderBottom: '1px solid #F1F5F9', color: '#0F172A' },
  empty: { fontSize: 12, color: '#64748B', margin: 0 },
  chip: { fontSize: 12, backgroundColor: '#F1F5F9', borderRadius: 8, padding: '4px 10px', color: '#334155' },
  btnPrimary: { backgroundColor: '#2563EB', color: '#fff', border: 'none', borderRadius: 10, padding: '8px 14px', fontSize: 13, fontWeight: 500, cursor: 'pointer' },
  btnSecondary: { backgroundColor: '#F1F5F9', color: '#475569', border: '1px solid #E2E8F0', borderRadius: 10, padding: '8px 14px', fontSize: 13, cursor: 'pointer' },
}

module.exports = Insights
