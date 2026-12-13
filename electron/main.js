const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron')
const path = require('path')
const os = require('os')
const fs = require('fs')
const { autoUpdater } = require('electron-updater')
const { initCrashLogger } = require('../crashLogger')
const Database = require('better-sqlite3')
const { getDataDir, getDbPath, getLegacyDbPath } = require('../src/appPaths.js')

const DB_PATH = getDataDir()
process.env.PROTON_DB_PATH = DB_PATH
initCrashLogger(DB_PATH)

// הפעלה ראשונה של פרוטון אישי: אם אין עדיין מסד בתיקייה החדשה ויש מסד בתיקייה של פרוטון הקודם,
// מעתיקים אותו (לא מעבירים). המקור לא משתנה. ההעתקה נעשית דרך מנגנון הגיבוי של SQLite,
// כך שהעותק עקבי גם אם קיימים קובצי WAL פתוחים.
async function copyLegacyDataIfNeeded() {
  const target = getDbPath()
  const legacy = getLegacyDbPath()
  if (fs.existsSync(target) || !fs.existsSync(legacy) || path.resolve(target) === path.resolve(legacy)) return null
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const source = new Database(legacy, { readonly: true, fileMustExist: true })
  try {
    await source.backup(target)
  } finally {
    source.close()
  }
  return legacy
}

let mainWindow
let updateAvailable = false
let updateDownloaded = false

function createMenu() {
  const template = [
    {
      label: 'קובץ',
      submenu: [
        { role: 'quit', label: 'יציאה' }
      ]
    },
    {
      label: 'עריכה',
      submenu: [
        { role: 'undo', label: 'בטל' },
        { role: 'redo', label: 'בצע מחדש' },
        { type: 'separator' },
        { role: 'cut', label: 'גזור' },
        { role: 'copy', label: 'העתק' },
        { role: 'paste', label: 'הדבק' },
        { role: 'selectAll', label: 'בחר הכל' },
      ]
    },
    {
      label: 'תצוגה',
      submenu: [
        { role: 'reload', label: 'רענן' },
        { role: 'toggleDevTools', label: 'כלי מפתחים' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'איפוס תקריב' },
        { role: 'zoomIn', label: 'הגדל' },
        { role: 'zoomOut', label: 'הקטן' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'מסך מלא' },
      ]
    },
    {
      label: 'עזרה',
      submenu: [
        {
          label: 'מדריך למשתמש',
          click: () => {
            const guideWindow = new BrowserWindow({
              width: 1100,
              height: 800,
              title: 'מדריך למשתמש - פרוטון',
            })
            guideWindow.loadURL('https://excelnik.github.io/proton/guide.html')
          }
        }
      ]
    }
  ]

  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
}

function createWindow() {
  mainWindow = new BrowserWindow({
    icon: path.join(__dirname, '../assets/icon.ico'),
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
    title: 'פרוטון',
    backgroundColor: '#F8FAFC',
    show: false,
  })

  mainWindow.loadFile(path.join(__dirname, '../public/index.html'))

  // בדוק עדכונים כל שעה, לא באופן מיידי
  autoUpdater.checkForUpdatesAndNotify()
  setInterval(() => {
    autoUpdater.checkForUpdates()
  }, 60 * 60 * 1000) // כל שעה

  autoUpdater.on('update-available', () => {
    updateAvailable = true
    mainWindow.webContents.send('update-available')
  })

  autoUpdater.on('update-downloaded', () => {
    updateDownloaded = true
    mainWindow.webContents.send('update-downloaded')
  })

  autoUpdater.on('error', (error) => {
    console.error('עדכון שגיאה:', error)
    mainWindow.webContents.send('update-error', error.message)
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })
}

app.whenReady().then(async () => {
  let copiedFrom = null
  let copyError = null
  try {
    copiedFrom = await copyLegacyDataIfNeeded()
  } catch (e) {
    copyError = e
    try { fs.rmSync(getDbPath(), { force: true }) } catch {}
  }
  createMenu()
  createWindow()
  if (copiedFrom) {
    dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'פרוטון אישי',
      message: 'הנתונים הועתקו מפרוטון הקודם',
      detail: `עותק של הנתונים נוצר מתוך:\n${copiedFrom}\n\nהקובץ המקורי לא שונה. מעכשיו פרוטון אישי עובד על העותק בתיקייה:\n${DB_PATH}`,
    })
  } else if (copyError) {
    dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'פרוטון אישי',
      message: 'לא הצלחתי להעתיק את הנתונים מפרוטון הקודם',
      detail: `${copyError.message}\n\nהתוכנה נפתחה עם מסד ריק. הקובץ המקורי לא שונה.`,
    })
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

// ──── עדכון אוטומטי ────
ipcMain.on('restart-app', () => {
  if (updateDownloaded) {
    autoUpdater.quitAndInstall()
  } else {
    app.quit()
  }
})

// ──── ייצוא גיבוי ────
// ──── בחירת קובץ תבנית אישית ────
ipcMain.handle('pick-seed-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'בחר תבנית אישית',
    filters: [{ name: 'תבנית פרוטון', extensions: ['json'] }],
    properties: ['openFile'],
  })
  return result.canceled ? null : result.filePaths[0]
})

ipcMain.handle('export-db', async (event, srcPath) => {
  try {
    const { filePath } = await dialog.showSaveDialog({
      defaultPath: `proton-backup-${new Date().toISOString().slice(0,10)}.db`,
      filters: [{ name: 'Database', extensions: ['db'] }]
    })
    if (!filePath) return { success: false, cancelled: true }

    // לוודא שכל הנתונים מה-WAL נכתבו לקובץ הראשי לפני ההעתקה
    const liveDb = new Database(srcPath)
    liveDb.pragma('wal_checkpoint(TRUNCATE)')
    liveDb.close()

    fs.copyFileSync(srcPath, filePath)
    return { success: true, path: filePath }
  } catch(e) {
    return { success: false, error: e.message }
  }
})

// ──── ייבוא גיבוי ────
ipcMain.handle('import-db', async (event, destPath) => {
  try {
    const { filePaths } = await dialog.showOpenDialog({
      filters: [{ name: 'Database', extensions: ['db'] }],
      properties: ['openFile']
    })
    if (!filePaths || filePaths.length === 0) return { success: false, cancelled: true }
    fs.copyFileSync(filePaths[0], destPath)
    return { success: true }
  } catch(e) {
    return { success: false, error: e.message }
  }
})

// ──── מחיקת בטוחה של נתונים + סגירה (ללא הסרה אוטומטית) ────
ipcMain.handle('safe-delete-db', async (event, dbPath) => {
  try {
    // בדוק אם הקובץ קיים
    if (!fs.existsSync(dbPath)) {
      return { success: false, error: 'קובץ נתונים לא נמצא' }
    }

    // מחק את הקובץ הראשי וגם את WAL/SHM הנלווים
    fs.rmSync(dbPath, { force: true })
    fs.rmSync(dbPath + '-wal', { force: true })
    fs.rmSync(dbPath + '-shm', { force: true })

    // וודא שנמחק
    if (fs.existsSync(dbPath)) {
      return { success: false, error: 'לא הצלחנו למחוק את קובץ הנתונים' }
    }

    return { success: true, message: 'הנתונים נמחקו בהצלחה' }
  } catch (e) {
    return { success: false, error: e.message }
  }
})

// ──── סגירת אפליקציה נקייה (ללא הסרה אוטומטית) ────
ipcMain.on('quit-app', () => {
  // סגור את האפליקציה בלבד
  // לא נריץ Uninstall Pruton.exe — תן למשתמש להסיר באופן ידני
  app.quit()
})
