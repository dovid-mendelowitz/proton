// זיהוי שורות חיוב כרטיס אשראי בדף העו"ש, וזיכרון הקישור בין שם החיוב לכרטיס.
const ISSUERS = [
  { key: 'isracard', words: ['ישראכרט', 'isracard'] },
  { key: 'cal', words: ['כאל', 'cal', 'ויזה כאל', 'visa cal'] },
  { key: 'max', words: ['מקס', 'max', 'לאומי קארד', 'leumi card'] },
  { key: 'visa', words: ['ויזה', 'visa'] },
  { key: 'amex', words: ['אמריקן אקספרס', 'אמקס', 'אמריקן', 'amex', 'american express'] },
  { key: 'diners', words: ['דיינרס', 'דיינרז', 'diners'] },
]
// שמות עסקים שמכילים את המילה "מקס" אך אינם חיוב כרטיס
const FALSE_POSITIVES = /(מקס\s*סטוק|max\s*stock|מקס\s*ברנר|max\s*brenner)/i

function normalize(value) {
  return String(value ?? '').toLowerCase().replace(/[^א-תa-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
}

function tokensMatch(text, phrase) {
  return (' ' + text + ' ').includes(' ' + phrase + ' ')
}

// מחזיר את מפתח המנפיק (isracard/cal/max/visa/amex/diners) או null
function detectCardIssuer(name) {
  const text = normalize(name)
  if (!text || FALSE_POSITIVES.test(text)) return null
  // "ויזה כאל" הוא כאל, לא ויזה גנרית — בודקים קודם את הצירופים הארוכים
  const hits = []
  for (const issuer of ISSUERS) {
    for (const word of issuer.words) {
      if (tokensMatch(text, normalize(word))) hits.push({ key: issuer.key, len: word.length })
    }
  }
  if (!hits.length) return null
  hits.sort((a, b) => b.len - a.len)
  return hits[0].key
}

// מפתח יציב לשם חיוב: בלי ספרות (מספר כרטיס/אסמכתא) ובלי סימנים
function chargeKey(name) {
  return normalize(String(name ?? '').replace(/\d+/g, ' '))
}

// מנחש כרטיס לפי שם החשבון (למשל כרטיס בשם "כאל 1234"). רק אם יש התאמה יחידה.
function suggestCardAccount(issuer, cardAccounts) {
  if (!issuer) return null
  const matches = cardAccounts.filter(acc => detectCardIssuer(acc.name) === issuer)
  return matches.length === 1 ? matches[0].id : null
}

function getLinkedCard(db, name) {
  const key = chargeKey(name)
  if (!key) return null
  const row = db.prepare('SELECT card_account_id FROM Card_Charge_Links WHERE charge_key=?').get(key)
  return row ? row.card_account_id : null
}

function rememberCardLink(db, name, cardAccountId) {
  const key = chargeKey(name)
  if (!key || !cardAccountId) return
  db.prepare('INSERT OR REPLACE INTO Card_Charge_Links (charge_key, card_account_id) VALUES (?, ?)').run(key, cardAccountId)
}

module.exports = { detectCardIssuer, chargeKey, suggestCardAccount, getLinkedCard, rememberCardLink }
