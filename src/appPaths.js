// נתיבי הנתונים של פרוטון אישי.
// משותף לתהליך הראשי (electron/main.js) ולממשק (src/), כדי שלא יהיו נתיבים קשיחים בכמה מקומות.
const path = require('path')
const os = require('os')

// תיקיית הנתונים של פרוטון אישי. שונה מהמקור כדי ששתי הגרסאות לא יעבדו על אותו קובץ.
const APP_DIR_NAME = 'pruton-personal'
// תיקיית הנתונים של פרוטון המקורי (וגם של הגרסאות 0.3.x/0.4.x הקודמות של המאגר האישי).
const LEGACY_DIR_NAME = 'proton'
const DB_FILE_NAME = 'proton.db'

function appDataRoot() {
  return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
}

// PROTON_DB_PATH מאפשר להפנות לתיקייה אחרת (בדיקות, נתוני דמו).
function getDataDir() {
  return process.env.PROTON_DB_PATH || path.join(appDataRoot(), APP_DIR_NAME)
}

function getDbPath() {
  return path.join(getDataDir(), DB_FILE_NAME)
}

function getLegacyDbPath() {
  return path.join(appDataRoot(), LEGACY_DIR_NAME, DB_FILE_NAME)
}

module.exports = { APP_DIR_NAME, LEGACY_DIR_NAME, DB_FILE_NAME, getDataDir, getDbPath, getLegacyDbPath }
