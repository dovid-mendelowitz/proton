const React = require('react')
const { useState, useMemo } = React
const db = require('../db/index.js')
const { getDateColumn } = require('../db/index.js')
const { buildForecast } = require('../lib/forecast.js')
const { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ReferenceLine, CartesianGrid } = require('recharts')

const fmt = n => (n < 0 ? '−' : '') + '₪' + Math.abs(Math.round(n)).toLocaleString('he-IL')
const monthLabel = ym => new Date(`${ym}-01T00:00:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })

function Forecast() {
  const [months, setMonths] = useState(6)
  const [includeIncome, setIncludeIncome] = useState(true)
  const [includeVariable, setIncludeVariable] = useState(true)

  const forecast = useMemo(() => {
    try {
      return buildForecast(db, { months, includeIncome, includeVariable, dateCol: getDateColumn() })
    } catch (e) {
      console.error('forecast failed', e)
      return null
    }
  }, [months, includeIncome, includeVariable])

  if (!forecast) {
    return React.createElement('div', { style: styles.page }, 'לא ניתן לחשב תחזית כרגע.')
  }

  const chartData = forecast.rows.map(row => ({
    name: monthLabel(row.month).split(' ')[0],
    balance: Math.round(row.endBalance),
    net: Math.round(row.net),
  }))
  const negative = forecast.firstNegativeMonth

  return React.createElement('div', { style: styles.page },
    React.createElement('div', { style: styles.header },
      React.createElement('div', null,
        React.createElement('h1', { style: styles.title }, 'תחזית תזרים'),
        React.createElement('p', { style: styles.sub }, 'יתרת העו"ש והמזומן חודש אחרי חודש, לפי ההתחייבויות הידועות והממוצעים שלך'),
      ),
      React.createElement('div', { style: styles.segmented },
        [3, 6, 12].map(n =>
          React.createElement('button', {
            key: n,
            style: { ...styles.segBtn, ...(months === n ? styles.segBtnActive : {}) },
            onClick: () => setMonths(n),
          }, `${n} חודשים`)
        ),
      ),
    ),

    React.createElement('div', { style: styles.options },
      React.createElement('label', { style: styles.check },
        React.createElement('input', { type: 'checkbox', checked: includeIncome, onChange: e => setIncludeIncome(e.target.checked) }),
        ` כולל הכנסה ממוצעת (${fmt(forecast.avgIncome)} לחודש)`),
      React.createElement('label', { style: styles.check },
        React.createElement('input', { type: 'checkbox', checked: includeVariable, onChange: e => setIncludeVariable(e.target.checked) }),
        ` כולל הוצאה משתנה ממוצעת (${fmt(forecast.avgVariable)} לחודש)`),
    ),

    negative && React.createElement('div', { style: styles.warn },
      `⚠ לפי התחזית היתרה צפויה לרדת מתחת לאפס כבר ב${monthLabel(negative)}. כדאי לבדוק הוצאות או להקדים הכנסות.`),

    React.createElement('div', { style: styles.grid3 },
      kpi('יתרת פתיחה (עו"ש + מזומן)', fmt(forecast.startBalance), '#2563EB'),
      kpi(forecast.lowest ? `היתרה הנמוכה ביותר (${monthLabel(forecast.lowest.month)})` : 'היתרה הנמוכה ביותר',
        forecast.lowest ? fmt(forecast.lowest.balance) : '—', forecast.lowest && forecast.lowest.balance < 0 ? '#E11D48' : '#0F172A'),
      kpi(`יתרה בסוף התקופה`, fmt(forecast.endBalance), forecast.endBalance >= 0 ? '#10B981' : '#E11D48'),
    ),

    React.createElement('div', { style: styles.card },
      React.createElement('p', { style: styles.cardTitle }, 'יתרה צפויה בסוף כל חודש'),
      React.createElement(ResponsiveContainer, { width: '100%', height: 240 },
        React.createElement(ComposedChart, { data: chartData },
          React.createElement(CartesianGrid, { strokeDasharray: '3 3', stroke: '#E2E8F0' }),
          React.createElement(XAxis, { dataKey: 'name', tick: { fontSize: 11 } }),
          React.createElement(YAxis, { tick: { fontSize: 11 }, width: 64, tickFormatter: v => `${Math.round(v / 1000)}K` }),
          React.createElement(Tooltip, { formatter: (v, name) => [fmt(v), name === 'balance' ? 'יתרה' : 'שינוי בחודש'] }),
          React.createElement(ReferenceLine, { y: 0, stroke: '#E11D48', strokeDasharray: '4 4' }),
          React.createElement(Bar, { dataKey: 'net', fill: '#93C5FD', radius: [4, 4, 0, 0], name: 'net' }),
          React.createElement(Line, { type: 'monotone', dataKey: 'balance', stroke: '#2563EB', strokeWidth: 2, dot: true, name: 'balance' }),
        )
      ),
    ),

    React.createElement('div', { style: { ...styles.card, overflowX: 'auto' } },
      React.createElement('table', { style: styles.table },
        React.createElement('thead', null,
          React.createElement('tr', null,
            ['חודש', 'הכנסה צפויה', 'הלוואות', 'עסקאות תשלומים', 'הוראות קבע', 'הוצאה משתנה', 'שינוי בחודש', 'יתרה בסוף החודש'].map(h =>
              React.createElement('th', { key: h, style: styles.th }, h))
          )
        ),
        React.createElement('tbody', null,
          forecast.rows.map(row =>
            React.createElement('tr', { key: row.month, style: { borderBottom: '1px solid #F1F5F9' } },
              React.createElement('td', { style: { ...styles.td, fontWeight: '600' } }, monthLabel(row.month)),
              React.createElement('td', { style: { ...styles.td, color: '#10B981' } }, row.income ? fmt(row.income) : '—'),
              React.createElement('td', { style: styles.td }, row.loans ? fmt(row.loans) : '—'),
              React.createElement('td', { style: styles.td }, row.installments ? fmt(row.installments) : '—'),
              React.createElement('td', { style: styles.td }, row.recurring ? fmt(row.recurring) : '—'),
              React.createElement('td', { style: styles.td }, row.variable ? fmt(row.variable) : '—'),
              React.createElement('td', { style: { ...styles.td, color: row.net >= 0 ? '#10B981' : '#E11D48', fontWeight: '500' } }, fmt(row.net)),
              React.createElement('td', { style: { ...styles.td, fontWeight: 'bold', color: row.endBalance >= 0 ? '#0F172A' : '#E11D48' } }, fmt(row.endBalance)),
            )
          )
        )
      ),
    ),

    React.createElement('div', { style: styles.note },
      React.createElement('p', { style: { fontWeight: '600', marginBottom: 4 } }, 'איך מחושבת התחזית'),
      React.createElement('ul', { style: { margin: 0, paddingRight: 18, lineHeight: 1.7 } },
        React.createElement('li', null, 'נקודת המוצא היא היתרה הידנית של חשבונות העו"ש והמזומן. כדאי לעדכן אותה במסך "חשבונות".'),
        React.createElement('li', null, 'התחייבויות: הלוואות, הוראות קבע ועסקאות תשלומים שעוד לא נרשמו כתנועה. בחודש הנוכחי נספרות רק מהיום והלאה.'),
        React.createElement('li', null, 'הכנסה והוצאה משתנה הן ממוצע של עד שלושת החודשים המלאים האחרונים (בחודש הנוכחי — לפי הימים שנותרו). הוצאה שקשורה להלוואה, להו"ק או לחיוב אשראי לא נספרת פעמיים.'),
        React.createElement('li', null, 'הוראת קבע שאינה מקושרת לתנועות שכבר קיימות עלולה להיספר גם בממוצע וגם כהתחייבות. אם זה קורה — כבה את "הוצאה משתנה" או קשר את התנועות.'),
        React.createElement('li', null, 'תשלומי כרטיס אשראי נספרים בתאריך החיוב שלהם, לא בתאריך חיוב העו"ש. זו הערכה ולא התחייבות.'),
      ),
    ),
  )
}

function kpi(label, value, color) {
  return React.createElement('div', { style: styles.kpiCard },
    React.createElement('p', { style: styles.kpiLabel }, label),
    React.createElement('p', { style: { ...styles.kpiValue, color } }, value),
  )
}

const styles = {
  page: { padding: 24 },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12, gap: 12 },
  title: { fontSize: 22, fontWeight: 'bold', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  segmented: { display: 'flex', border: '1px solid #E2E8F0', borderRadius: 10, overflow: 'hidden', backgroundColor: '#F8FAFC' },
  segBtn: { padding: '8px 16px', border: 'none', fontSize: 13, cursor: 'pointer', backgroundColor: 'transparent', color: '#475569' },
  segBtnActive: { backgroundColor: '#2563EB', color: '#fff' },
  options: { display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 14 },
  check: { fontSize: 13, color: '#334155', cursor: 'pointer' },
  warn: { backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', borderRadius: 10, padding: '10px 14px', fontSize: 13, marginBottom: 14 },
  grid3: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14, marginBottom: 16 },
  kpiCard: { backgroundColor: '#fff', borderRadius: 14, border: '1px solid #E2E8F0', padding: 16 },
  kpiLabel: { fontSize: 11, color: '#94A3B8', marginBottom: 6 },
  kpiValue: { fontSize: 22, fontWeight: 'bold' },
  card: { backgroundColor: '#fff', borderRadius: 14, border: '1px solid #E2E8F0', padding: 18, marginBottom: 16 },
  cardTitle: { fontSize: 14, fontWeight: '600', color: '#0F172A', marginBottom: 10 },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { textAlign: 'right', padding: '8px 10px', fontSize: 11, color: '#64748B', fontWeight: '600', borderBottom: '1px solid #E2E8F0', whiteSpace: 'nowrap' },
  td: { padding: '8px 10px', color: '#334155', whiteSpace: 'nowrap' },
  note: { backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 12, padding: 14, fontSize: 12, color: '#475569' },
}

module.exports = Forecast
