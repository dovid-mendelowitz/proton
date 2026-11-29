const test = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const { detectCardIssuer, chargeKey, suggestCardAccount, getLinkedCard, rememberCardLink } = require('../src/lib/cardCharges')

test('detects Israeli card issuers in bank charge lines', () => {
  assert.equal(detectCardIssuer('ישראכרט בע"מ 4580'), 'isracard')
  assert.equal(detectCardIssuer('כאל - חיוב כרטיס'), 'cal')
  assert.equal(detectCardIssuer('ויזה כאל'), 'cal')
  assert.equal(detectCardIssuer('מקס איט פיננסים'), 'max')
  assert.equal(detectCardIssuer('MAX'), 'max')
  assert.equal(detectCardIssuer('ויזה'), 'visa')
  assert.equal(detectCardIssuer('אמריקן אקספרס'), 'amex')
  assert.equal(detectCardIssuer('דיינרס קלאב'), 'diners')
})

test('does not flag ordinary merchants', () => {
  assert.equal(detectCardIssuer('שופרסל דיל'), null)
  assert.equal(detectCardIssuer('מקס סטוק'), null)
  assert.equal(detectCardIssuer('כאלה בע"מ'), null)
  assert.equal(detectCardIssuer(''), null)
})

test('charge key ignores digits so card numbers do not matter', () => {
  assert.equal(chargeKey('ישראכרט 4580'), chargeKey('ישראכרט 1234'))
})

test('suggests a card only when exactly one account matches the issuer', () => {
  const cards = [{ id: 5, name: 'כאל 1234' }, { id: 6, name: 'מקס' }]
  assert.equal(suggestCardAccount('cal', cards), 5)
  assert.equal(suggestCardAccount('isracard', cards), null)
  assert.equal(suggestCardAccount('max', [...cards, { id: 7, name: 'מקס משפחתי' }]), null)
})

test('remembers the link between a charge name and a card', () => {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE Card_Charge_Links (charge_key TEXT PRIMARY KEY, card_account_id INTEGER NOT NULL)')
  assert.equal(getLinkedCard(db, 'ישראכרט 4580'), null)
  rememberCardLink(db, 'ישראכרט 4580', 9)
  assert.equal(getLinkedCard(db, 'ישראכרט 7777'), 9)
  rememberCardLink(db, 'ישראכרט 4580', 3)
  assert.equal(getLinkedCard(db, 'ישראכרט'), 3)
})
