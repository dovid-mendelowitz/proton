// טבלת מצב פנימית של התוכנה (למשל: איזו תבנית אישית נטענה ומתי).
module.exports = {
  version: 2,
  name: 'app_meta',
  up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS app_meta (
      key        TEXT PRIMARY KEY,
      value      TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )`)
  },
}
