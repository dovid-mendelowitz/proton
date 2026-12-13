const test = require('node:test')
const assert = require('node:assert/strict')
const { markDuplicates } = require('../src/core/importDedup')

const coffee = (extra = {}) => ({ accountId: 1, amount: 18, rawBusiness: 'קפה גרג', rawDate: '2026-11-01', reference: '', ...extra })

// מדמה "מסד": רשימת תנועות קיימות שמתעדכנת אחרי כל ייבוא
function makeStore() {
  const tx = []
  const refs = []
  return {
    import(rows) {
      markDuplicates(rows, tx, refs)
      let n = 0
      for (const r of rows) {
        if (r.isDuplicate) continue
        tx.push({ account_id: r.accountId, amount: r.amount, business_entity: r.rawBusiness, transaction_date: r.rawDate })
        if (r.reference) refs.push({ account_id: r.accountId, amount: r.amount, reference: r.reference })
        n++
      }
      return n
    },
  }
}

test('two identical coffees both import the first time and none import again', () => {
  const store = makeStore()
  assert.equal(store.import([coffee(), coffee()]), 2)
  assert.equal(store.import([coffee(), coffee()]), 0)
})

test('imports only N-M when the file has more identical rows than the database', () => {
  const store = makeStore()
  store.import([coffee(), coffee()])
  assert.equal(store.import([coffee(), coffee(), coffee()]), 1)
})

test('identical rows inside one file are not duplicates of each other', () => {
  const rows = [coffee(), coffee(), coffee()]
  markDuplicates(rows, [], [])
  assert.deepEqual(rows.map(r => r.isDuplicate), [false, false, false])
})

test('different amount, date, account or business are not duplicates', () => {
  const store = makeStore()
  store.import([coffee()])
  const rows = [coffee({ amount: 19 }), coffee({ rawDate: '2026-11-02' }), coffee({ accountId: 2 }), coffee({ rawBusiness: 'ארומה' })]
  markDuplicates(rows, [{ account_id: 1, amount: 18, business_entity: 'קפה גרג', transaction_date: '2026-11-01' }], [])
  assert.deepEqual(rows.map(r => r.isDuplicate), [false, false, false, false])
})

test('business name comparison ignores case and surrounding spaces', () => {
  const rows = [coffee({ rawBusiness: ' CAFE ' })]
  markDuplicates(rows, [{ account_id: 1, amount: 18, business_entity: 'cafe', transaction_date: '2026-11-01' }], [])
  assert.equal(rows[0].isDuplicate, true)
})

test('reference number takes priority: same reference is a duplicate, different is new', () => {
  const store = makeStore()
  store.import([coffee({ reference: 'A1' }), coffee({ reference: 'A2' })])
  const again = [coffee({ reference: 'A1' }), coffee({ reference: 'A3' }), coffee({ reference: 'A3' })]
  markDuplicates(again, [], [
    { account_id: 1, amount: 18, reference: 'A1' }, { account_id: 1, amount: 18, reference: 'A2' },
  ])
  assert.deepEqual(again.map(r => r.isDuplicate), [true, false, true])
})

test('rows with invalid dates or no account are never marked', () => {
  const rows = [coffee({ dateInvalid: true }), coffee({ accountId: null })]
  markDuplicates(rows, [{ account_id: 1, amount: 18, business_entity: 'קפה גרג', transaction_date: '2026-11-01' }], [])
  assert.deepEqual(rows.map(r => r.isDuplicate), [false, false])
})
