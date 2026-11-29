// גיבוי אוטומטי יומי של מסד הנתונים. מריצים בהפעלה, לפני פתיחת החלון.
const fs = require('fs')
const path = require('path')

function dateStamp(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

// יוצר גיבוי אחד ליום ושומר את ה-`keep` האחרונים. הגיבוי נעשה דרך API הגיבוי של SQLite,
// כך שהוא עקבי גם כשיש קובץ WAL פעיל. מחזיר את נתיב הגיבוי שנוצר, או null אם לא נדרש/נכשל.
async function runAutoBackup(Database, dbFile, backupDir, { keep = 14, today = new Date() } = {}) {
  try {
    if (!fs.existsSync(dbFile)) return null
    fs.mkdirSync(backupDir, { recursive: true })
    const target = path.join(backupDir, `proton-${dateStamp(today)}.db`)
    if (fs.existsSync(target)) return null

    const source = new Database(dbFile, { readonly: true, fileMustExist: true })
    try {
      await source.backup(target)
    } finally {
      source.close()
    }

    const old = fs.readdirSync(backupDir)
      .filter(name => /^proton-\d{4}-\d{2}-\d{2}\.db$/.test(name))
      .sort()
    for (const name of old.slice(0, Math.max(0, old.length - keep))) {
      fs.rmSync(path.join(backupDir, name), { force: true })
    }
    return target
  } catch (error) {
    console.error('גיבוי אוטומטי נכשל:', error)
    return null
  }
}

module.exports = { runAutoBackup, dateStamp }
