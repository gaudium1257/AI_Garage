import { join } from 'node:path'
import { app, BrowserWindow, net, safeStorage, session } from 'electron'
import { autoUpdater } from 'electron-updater'
import { ClaudeModule } from './claude'
import { claudeRunner } from './claude/cli'
import { McpShelf, type Cipher } from './claude/mcp-shelf'
import { claudePaths } from './claude/paths'
import { CodexModule } from './codex'
import { codexPaths } from './codex/paths'
import { codexServer } from './codex/server'
import { realPrograms } from './cli/programs'
import { McpRegistry } from './explore/registry'
import { Garage } from './garage'
import { GitHub } from './install/github'
import { registerIpc } from './ipc'
import { Backups } from './safety/backups'
import { SelfUpdate } from './self-update'

/** Windows 계정에 묶인 키로 잠근다. 다른 계정이나 다른 PC에서는 풀 수 없다. */
const cipher: Cipher = {
  encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
  decrypt: (text) => safeStorage.decryptString(Buffer.from(text, 'base64'))
}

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
    const shelf = safeStorage.isEncryptionAvailable() ? new McpShelf(join(dataFolder, 'mcp.json'), cipher) : undefined
    const claude = new ClaudeModule(claudePaths(), claudeRunner(dataFolder), backups, shelf)
    const codexShelf = shelf && new McpShelf(join(dataFolder, 'codex-mcp.json'), cipher)
    const codex = new CodexModule(codexPaths(), codexServer(dataFolder), backups, dataFolder, codexShelf)
    // Windows의 프록시 설정을 따르도록 Electron의 통신 기능을 쓴다.
    const fetch = (url: string, init?: RequestInit) => net.fetch(url, init)
    const garage = new Garage(claude, backups, dataFolder, new GitHub(fetch), () => net.isOnline(), new McpRegistry(fetch), realPrograms(dataFolder, fetch), codex)
    // 지난번에 비정상으로 꺼졌으면 남아 있을 수 있다.
    void garage.dispose().catch(() => undefined)
    registerIpc(garage, backups.directory, new SelfUpdate(autoUpdater))
    app.once('will-quit', (event) => {
      event.preventDefault()
      void garage.dispose().finally(() => app.quit())
    })
    window = createWindow()
  })
}
