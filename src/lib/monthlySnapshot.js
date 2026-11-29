// צילום שווי נקי אוטומטי: פעם בחודש, כדי שגרף המגמה יתמלא גם כשלא זוכרים ללחוץ.
const { computeNetWorth } = require('./netWorth.js')
const { formatLocalDate } = require('./dateUtils.js')

function ensureMonthlySnapshot(db, today = new Date()) {
  try {
    const ym = formatLocalDate(today).slice(0, 7)
    const exists = db.prepare("SELECT 1 FROM Net_Worth_Snapshots WHERE substr(snapshot_date,1,7)=? LIMIT 1").get(ym)
    if (exists) return false
    const w = computeNetWorth(db, today)
    // בלי שום נתון (מסד ריק) אין טעם בצילום
    if (!w.totalAssets && !w.totalLiabilities) return false
    db.prepare('INSERT INTO Net_Worth_Snapshots (snapshot_date, total_assets, total_liabilities, net_worth) VALUES (?, ?, ?, ?)')
      .run(formatLocalDate(today), w.totalAssets, w.totalLiabilities, w.netWorth)
    return true
  } catch {
    return false
  }
}

module.exports = { ensureMonthlySnapshot }
