const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron')
const path = require('path')
const os = require('os')
const fs = require('fs')
const { autoUpdater } = require('electron-updater')
const { initCrashLogger } = require('../crashLogger')
const Database = require('better-sqlite3')
const cloudSync = require('./cloudSync')
const { runAutoBackup } = require('../src/lib/autoBackup')

const DB_PATH = process.env.PROTON_DB_PATH || path.join(os.homedir(), 'AppData', 'Roaming', 'proton')
initCrashLogger(DB_PATH)
process.env.PROTON_DB_PATH = DB_PATH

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

  // עדכונים: מורידים ברקע, אך ההתקנה מתבצעת רק לאחר אישור המשתמש.
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowPrerelease = true

  autoUpdater.on('update-available', () => {
    updateAvailable = true
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-available')
  })

  autoUpdater.on('update-not-available', () => {
    console.info('Pruton is up to date.')
  })

  autoUpdater.on('update-downloaded', () => {
    updateDownloaded = true
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-downloaded')
  })

  autoUpdater.on('error', (error) => {
    const rawMessage = error?.message || String(error)
    const message = /No published versions on GitHub/i.test(rawMessage)
      ? 'לא נמצאה גרסה שפורסמה ב-GitHub Releases. העדכון האוטומטי יפעל לאחר פרסום גרסה רשמית.'
      : rawMessage
    console.error('עדכון שגיאה:', rawMessage)
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-error', message)
  })

  if (app.isPackaged) {
    autoUpdater.checkForUpdates().catch(error => console.error('בדיקת עדכונים נכשלה:', error))
    setInterval(() => {
      autoUpdater.checkForUpdates().catch(error => console.error('בדיקת עדכונים נכשלה:', error))
    }, 60 * 60 * 1000)
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })
}

let startupSyncResult = null
app.whenReady().then(async () => {
  createMenu()
  applyPendingImport()
  // גיבוי אוטומטי יומי (14 אחרונים) לתיקיית auto-backups שליד מסד הנתונים
  await runAutoBackup(Database, path.join(DB_PATH, 'proton.db'), path.join(DB_PATH, 'auto-backups'))
  startupSyncResult = await cloudSync.syncAtStartup()
  createWindow()
  if (startupSyncResult && startupSyncResult.success === false) {
    mainWindow.once('ready-to-show', () => {
      dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'סנכרון נתונים',
        message: 'לא הצלחנו להשלים סנכרון נתונים מול GitHub.',
        detail: (startupSyncResult.message || 'הנתונים המקומיים נשארו ללא שינוי.') + '\n\nהתוכנה תמשיך לפעול עם הנתונים המקומיים.',
        buttons: ['הבנתי'],
      })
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


// ──── ייצוא דוח אבחון לשיתוף ────
ipcMain.handle('save-diagnostic-report', async (event, report) => {
  try {
    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: `Pruton-diagnostic-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
      filters: [{ name: 'דוח אבחון (JSON)', extensions: ['json'] }]
    })
    if (canceled || !filePath) return { success: false, cancelled: true }

    const crashLogPath = path.join(os.homedir(), 'AppData', 'Roaming', 'proton', 'crash.log')
    let crashLog = null
    try {
      if (fs.existsSync(crashLogPath)) {
        const raw = fs.readFileSync(crashLogPath, 'utf8')
        crashLog = raw.slice(-100000)
      }
    } catch {}

    const completeReport = {
      ...report,
      system: {
        appVersion: app.getVersion(),
        electronVersion: process.versions.electron,
        nodeVersion: process.version,
        platform: process.platform,
        architecture: process.arch,
        crashLog,
      },
      exportedAt: new Date().toISOString(),
    }
    fs.writeFileSync(filePath, JSON.stringify(completeReport, null, 2), 'utf8')
    return { success: true, path: filePath }
  } catch (error) {
    return { success: false, error: error.message }
  }
})

// ──── ייצוא גיבוי ────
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
// לא כותבים מעל מסד פתוח. הקובץ נבדק (חייב להיות SQLite תקין), נשמר בצד,
// ומוחל בהפעלה הבאה — לפני שהמסד נפתח — כשהמסד הנוכחי נשמר קודם לגיבוי.
const PENDING_IMPORT = () => path.join(DB_PATH, 'proton.db.import-pending')

function isValidSqliteFile(file) {
  try {
    const fd = fs.openSync(file, 'r')
    const header = Buffer.alloc(16)
    fs.readSync(fd, header, 0, 16, 0)
    fs.closeSync(fd)
    if (header.toString('latin1', 0, 15) !== 'SQLite format 3') return false
    const probe = new Database(file, { readonly: true, fileMustExist: true })
    try {
      return probe.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE name IN ('Accounts','Transactions')").get().c >= 2
    } finally { probe.close() }
  } catch { return false }
}

function applyPendingImport() {
  const pending = PENDING_IMPORT()
  if (!fs.existsSync(pending)) return
  try {
    if (!isValidSqliteFile(pending)) throw new Error('קובץ הגיבוי שנשמר אינו תקין')
    const live = path.join(DB_PATH, 'proton.db')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backupDir = path.join(DB_PATH, 'backups-before-import', stamp)
    fs.mkdirSync(backupDir, { recursive: true })
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(live + suffix)) fs.copyFileSync(live + suffix, path.join(backupDir, 'proton.db' + suffix))
    }
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(live + suffix, { force: true })
    fs.renameSync(pending, live)
  } catch (e) {
    console.error('החלת ייבוא גיבוי נכשלה:', e)
    try { fs.rmSync(pending, { force: true }) } catch {}
  }
}

ipcMain.handle('import-db', async () => {
  try {
    const { filePaths } = await dialog.showOpenDialog({
      filters: [{ name: 'Database', extensions: ['db'] }],
      properties: ['openFile']
    })
    if (!filePaths || filePaths.length === 0) return { success: false, cancelled: true }
    if (!isValidSqliteFile(filePaths[0])) {
      return { success: false, error: 'הקובץ שנבחר אינו גיבוי תקין של פרוטון (לא מסד SQLite עם חשבונות ותנועות). שום דבר לא שונה.' }
    }
    fs.mkdirSync(DB_PATH, { recursive: true })
    fs.copyFileSync(filePaths[0], PENDING_IMPORT())
    return { success: true, pending: true }
  } catch(e) {
    return { success: false, error: e.message }
  }
})

ipcMain.on('relaunch-app', () => {
  allowQuitAfterSync = true
  app.relaunch()
  app.exit(0)
})

// ──── מחיקת בטוחה של נתונים + סגירה (ללא הסרה אוטומטית) ────
ipcMain.handle('safe-delete-db', async (event, dbPath) => {
  let backupDir = null
  try {
    // הגנה: הפעולה מיועדת רק למסד הנתונים של פרוטון.
    if (path.basename(dbPath) !== 'proton.db' || path.basename(path.dirname(dbPath)) !== 'proton') {
      return { success: false, error: 'נתיב מסד הנתונים אינו הנתיב המוכר של פרוטון' }
    }
    const dbDir = path.dirname(dbPath)

    if (fs.existsSync(dbDir)) {
      // לא מוחקים: מעבירים את כל התיקייה (DB, WAL, SHM וקובצי עזר) לגיבוי מתוארך.
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      backupDir = path.join(path.dirname(dbDir), 'proton_backup_' + stamp)
      let suffix = 1
      while (fs.existsSync(backupDir)) {
        backupDir = path.join(path.dirname(dbDir), 'proton_backup_' + stamp + '_' + suffix++)
      }
      fs.renameSync(dbDir, backupDir)
    }

    fs.mkdirSync(dbDir, { recursive: true })

    // Create a real, initialized empty database before quitting. Startup sync
    // runs before the renderer initializes SQLite; without this file it would
    // mistake the intentional reset for a new device and restore the old cloud DB.
    const dbModulePath = require.resolve('../src/db/index.js')
    delete require.cache[dbModulePath]
    const freshDb = require(dbModulePath)
    try {
      freshDb.pragma('wal_checkpoint(TRUNCATE)')
    } finally {
      freshDb.close()
      delete require.cache[dbModulePath]
    }

    // Persist reset intent outside the database directory. If GitHub is
    // temporarily unavailable, startup/exit sync will retry without restoring
    // the previous cloud database over this intentional reset.
    cloudSync.markIntentionalReset()

    return {
      success: true,
      backupPath: backupDir,
      message: 'הנתונים הישנים נשמרו בגיבוי ונוצר מסד נתונים חדש ומוכן לסנכרון',
    }
  } catch (e) {
    // If initialization of the new DB fails, restore the old directory instead
    // of leaving the user with an unusable empty data folder.
    try {
      const dbDir = path.dirname(dbPath)
      if (fs.existsSync(dbDir)) fs.rmSync(dbDir, { recursive: true, force: true })
      if (backupDir && fs.existsSync(backupDir)) fs.renameSync(backupDir, dbDir)
    } catch (restoreError) {
      return { success: false, error: e.message + '; שחזור הגיבוי נכשל: ' + restoreError.message }
    }
    return { success: false, error: e.message }
  }
})

// ──── סגירת אפליקציה נקייה (ללא הסרה אוטומטית) ────
ipcMain.on('quit-app', () => {
  // סגור את האפליקציה בלבד
  // לא נריץ Uninstall Pruton.exe — תן למשתמש להסיר באופן ידני
  app.quit()
})


// ──── סנכרון GitHub ────
ipcMain.handle('cloud-sync-status', () => cloudSync.getStatus())

ipcMain.handle('cloud-sync-save-token', async (event, token) => {
  try {
    await cloudSync.saveToken(token)
    return { success: true, status: cloudSync.getStatus() }
  } catch (error) {
    return { success: false, error: error.message }
  }
})

let cloudQuitStarted = false
let allowQuitAfterSync = false
app.on('before-quit', event => {
  if (allowQuitAfterSync || !cloudSync.hasSavedToken()) return
  event.preventDefault()
  if (cloudQuitStarted) return
  cloudQuitStarted = true

  const finishQuit = async () => {
    const result = await cloudSync.syncOnExit()
    if (!result.success) {
      await dialog.showMessageBox({
        type: 'warning',
        title: 'סנכרון לא הושלם',
        message: 'לא הצלחנו לסנכרן את הנתונים ל-GitHub.',
        detail: (result.message || 'הנתונים נשארו במחשב הזה ולא נמחקו.') + '\\n\\nאפשר להפעיל שוב את פרוטון ולנסות שנית.',
        buttons: ['סגור את התוכנה'],
      })
    }
    allowQuitAfterSync = true
    app.quit()
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    const timeout = setTimeout(() => {
      ipcMain.removeListener('cloud-sync-db-closed', onDatabaseClosed)
      finishQuit()
    }, 5000)
    const onDatabaseClosed = () => {
      clearTimeout(timeout)
      finishQuit()
    }
    ipcMain.once('cloud-sync-db-closed', onDatabaseClosed)
    mainWindow.webContents.send('prepare-for-cloud-sync')
  } else {
    finishQuit()
  }
})
