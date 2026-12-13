// מנגנון מיגרציות ממוספרות (אפיון טכני, סעיף 6.1).
// כל מיגרציה רצה פעם אחת בלבד ונרשמת ב-pruton_migrations.
// (לא schema_migrations: מסדים מגרסאות 0.4.x של main כבר מכילים Schema_Migrations במבנה אחר,
//  ושמות טבלאות ב-SQLite לא תלויים באותיות גדולות/קטנות.)
// לפני שמריצים מיגרציות שעוד לא הוחלו, נוצר גיבוי של המסד (VACUUM INTO, עקבי וסינכרוני).
// כישלון = rollback של אותה מיגרציה וזריקת שגיאה, כדי שהממשק לא ייפתח על מסד במצב חלקי.
//
// את ה-ALTER הישנים שב-src/db/index.js (try/catch) לא מעבירים לכאן: הם כבר אידמפוטנטיים
// ומהווים את קו הבסיס. כל שינוי חדש במבנה המסד נכתב כמיגרציה כאן.
const fs = require('fs')
const path = require('path')

const MIGRATIONS = [
  require('./001_economic_type.js'),
  require('./002_app_meta.js'),
]

function ensureTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS pruton_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`)
}

function pendingMigrations(db) {
  ensureTable(db)
  const applied = new Set(db.prepare('SELECT version FROM pruton_migrations').all().map(r => r.version))
  return MIGRATIONS.filter(m => !applied.has(m.version))
}

function backupBeforeMigrations(db, backupDir, version) {
  fs.mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(backupDir, `pre-migration-v${version}-${stamp}.db`)
  db.prepare('VACUUM INTO ?').run(file)
  return file
}

// backupDir: null = בלי גיבוי (בדיקות). מחזיר את רשימת המיגרציות שהוחלו ואת קובץ הגיבוי.
function runMigrations(db, { backupDir = null } = {}) {
  const pending = pendingMigrations(db)
  if (!pending.length) return { applied: [], backup: null }
  const hasData = db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name='Transactions'").get().c > 0
  const backup = backupDir && hasData ? backupBeforeMigrations(db, backupDir, pending[0].version) : null
  const applied = []
  for (const m of pending) {
    db.transaction(() => {
      m.up(db)
      db.prepare('INSERT INTO pruton_migrations (version, name) VALUES (?, ?)').run(m.version, m.name)
    })()
    applied.push(m.version)
  }
  return { applied, backup }
}

module.exports = { runMigrations, pendingMigrations, MIGRATIONS }
