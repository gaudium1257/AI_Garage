import { join } from 'node:path'
import { app, BrowserWindow, session } from 'electron'
import { ClaudeModule } from './claude'
import { claudeRunner } from './claude/cli'
import { claudePaths } from './claude/paths'
import { Garage } from './garage'
import { registerIpc } from './ipc'
import { Backups } from './safety/backups'

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1200,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  window.once('ready-to-show', () => window.show())
  // 받은 설명 속 링크가 앱 창을 다른 페이지로 바꾸거나 새 창을 열지 못하게 한다.
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void window.loadURL(devUrl)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
  return window
}

// 창이 두 개면 서로의 변경을 덮어쓸 수 있으므로 하나만 허용한다.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let window: BrowserWindow | undefined
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    const dataFolder = app.getPath('userData')
    const backups = new Backups(join(dataFolder, 'backups'))
    const claude = new ClaudeModule(claudePaths(), claudeRunner(dataFolder), backups)
    registerIpc(new Garage(claude, backups, dataFolder), backups.directory)
    window = createWindow()
  })
}
