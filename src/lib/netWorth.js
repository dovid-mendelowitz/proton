// חישוב שווי נקי משותף לדשבורד (מבוסס על הערכים השמורים במסד).
// מסך "שווי נקי" מחשב באותה שיטה, עם מחירי שוק חיים מעל הערכים השמורים.
const { getOutstandingPrincipal } = require('./loanAmortization.js')

const DEFAULT_USD_RATE = 3.7

function priceToIls(price, currency, usdRate) {
  if (currency === 'ILA') return price / 100
  if (currency === 'ILS' || !currency) return price
  if (currency === 'USD') return price * usdRate
  return price * usdRate // מטבע אחר: אין המרה ייעודית — מוצג כדולר (כמו במסך שווי נקי)
}

// ערך נכס בשקלים: דריסה ידנית > מחיר API אחרון > ערך ידני
function assetValueIls(asset, usdRate = DEFAULT_USD_RATE) {
  const qty = asset.quantity || 1
  if (asset.price_override != null) return asset.price_override * qty
  if (asset.ticker_symbol && asset.last_api_price != null) {
    return priceToIls(asset.last_api_price, asset.price_currency, usdRate) * qty
  }
  return (asset.current_value || 0) * qty
}

function getUsdRate(db) {
  try {
    const row = db.prepare("SELECT price FROM Price_Cache WHERE ticker='USDILS=X'").get()
    return row?.price > 0 ? row.price : DEFAULT_USD_RATE
  } catch { return DEFAULT_USD_RATE }
}

function computeNetWorth(db, today = new Date()) {
  const usdRate = getUsdRate(db)
  const accounts = db.prepare('SELECT type, current_balance FROM Accounts WHERE is_active=1').all()
  let bankTotal = 0, overdraft = 0, creditDebt = 0
  for (const acc of accounts) {
    const bal = acc.current_balance ?? 0
    if (acc.type === 'Credit_Card') creditDebt += Math.max(0, bal)
    else if (bal >= 0) bankTotal += bal
    else overdraft += -bal
  }
  let assetsTotal = 0
  try {
    for (const asset of db.prepare('SELECT * FROM Assets WHERE is_active=1').all()) assetsTotal += assetValueIls(asset, usdRate)
  } catch {}
  let loansTotal = 0
  try {
    for (const loan of db.prepare('SELECT * FROM Liabilities WHERE is_active=1').all()) loansTotal += getOutstandingPrincipal(loan, today)
  } catch {}
  let informal = 0
  try {
    informal = db.prepare("SELECT COALESCE(SUM(amount),0) AS v FROM Informal_Debts WHERE is_active=1 AND direction='borrowed'").get().v
  } catch {}
  const totalAssets = bankTotal + assetsTotal
  const totalLiabilities = loansTotal + creditDebt + informal + overdraft
  return { bankTotal, assetsTotal, totalAssets, loansTotal, creditDebt, informal, overdraft, totalLiabilities, netWorth: totalAssets - totalLiabilities }
}

module.exports = { assetValueIls, computeNetWorth, getUsdRate, DEFAULT_USD_RATE }
