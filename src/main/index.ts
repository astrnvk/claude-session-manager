import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { IpcChannels } from '../shared/ipc'
import { ProcessManager } from './process-manager'
import icon from '../../resources/icon.png?asset'

let mainWindow: BrowserWindow | null = null

const pm = new ProcessManager((channel, payload) => {
  mainWindow?.webContents.send(channel, payload)
})

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 420,
    height: 640,
    minWidth: 360,
    minHeight: 480,
    title: 'Claude Session Manager',
    show: false,
    autoHideMenuBar: true,
    resizable: true,
    frame: true,
    alwaysOnTop: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  win.setAlwaysOnTop(true, 'screen-saver')

  win.on('ready-to-show', () => {
    win.show()
  })

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

const gotTheLock = app.requestSingleInstanceLock()

if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    electronApp.setAppUserModelId('com.ilya.claude-session-manager')

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    ipcMain.handle(IpcChannels.ping, () => 'pong')

    ipcMain.handle(IpcChannels.pipelineStart, (_event, raw: unknown) => {
      const opts = (raw ?? {}) as Record<string, unknown>
      const dryRun = opts.dryRun === true
      const startAt =
        typeof opts.startAt === 'number' &&
        Number.isFinite(opts.startAt) &&
        opts.startAt > 0
          ? Math.floor(opts.startAt)
          : undefined
      const workDir =
        typeof opts.workDir === 'string' && opts.workDir.length > 0
          ? opts.workDir
          : undefined
      const gitCommit = opts.gitCommit === true
      return pm.start({ dryRun, startAt, workDir, gitCommit })
    })

    ipcMain.handle(IpcChannels.pipelineStop, () => pm.stop())

    mainWindow = createWindow()

    app.on('before-quit', () => {
      void pm.stop()
    })

    app.on('activate', function () {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
