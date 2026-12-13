// התקנת הרכיבים המקוריים (native) לגרסת Electron של הפרויקט.
// better-sqlite3 צריך קובץ בינארי שתואם ל-Electron ולא ל-Node, ולכן ההתקנה נעשית כך:
//   npm ci --ignore-scripts
//   npm run setup
// מאחורי נטפרי: להגדיר קודם NODE_EXTRA_CA_CERTS לקובץ PEM עם תעודות השורש של נטפרי.
const { execFileSync } = require('node:child_process')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const electronVersion = require(path.join(root, 'node_modules', 'electron', 'package.json')).version

console.log(`[setup] מוריד את Electron ${electronVersion}`)
execFileSync(process.execPath, [path.join(root, 'node_modules', 'electron', 'install.js')], { stdio: 'inherit', cwd: root })

console.log(`[setup] מתקין better-sqlite3 עבור Electron ${electronVersion}`)
const prebuild = path.join(root, 'node_modules', 'prebuild-install', 'bin.js')
try {
  execFileSync(process.execPath, [prebuild, '--runtime', 'electron', '--target', electronVersion, '--arch', process.arch], {
    stdio: 'inherit',
    cwd: path.join(root, 'node_modules', 'better-sqlite3'),
  })
} catch {
  console.log('[setup] אין קובץ מוכן, בונה מהמקור עם @electron/rebuild')
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', '@electron/rebuild', '-f', '-w', 'better-sqlite3'], { stdio: 'inherit', cwd: root, shell: process.platform === 'win32' })
}
console.log('[setup] הסתיים')
