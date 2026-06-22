import { app, shell, BrowserWindow, ipcMain, dialog, screen } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import {
  IpcChannels,
  type PipelineLinePayload,
  type PipelineExitPayload,
  type QueueAddPayload,
} from '../shared/ipc'
import { ProcessManager } from './process-manager'
import { PipelineTracker } from './pipeline-tracker'
import { QueueStore } from './queue-store'
import { writePauseSentinel, clearPauseSentinel } from './pause-control'
import { validateStartAt } from './start-opts'
import {
  atomicWriteJson,
  readJsonOrNull,
  deleteIfExists,
  lastRunPath,
  prefsPath,
  type LastRun,
  type Prefs,
} from './persistence'
import { isPidAlive, killTree } from './orphan-detect'
import { handleOrphanDetection, handleExitClear } from './index.persistence-helpers'
import {
  wireHistoryArchive,
  wireHistoryFinalize,
  handleListRuns,
  handleReadStepLog,
} from './index.history-helpers'
import { isBoundsValid, makeDebouncedSave, type Bounds } from './window-prefs'
import { makeResumeToast } from './resume-toast'
import icon from '../../resources/icon.png?asset'

function validateQueueAdd(raw: unknown): QueueAddPayload {
  if (typeof raw !== 'object' || raw === null) throw new Error('invalid payload')
  const p = raw as Record<string, unknown>
  const kind = p.kind
  if (kind !== 'model' && kind !== 'shell' && kind !== 'plain') throw new Error('invalid kind')
  const model = kind === 'model' ? p.model : null
  if (kind === 'model' && model !== 'opus' && model !== 'sonnet') throw new Error('invalid model')
  const prompt = typeof p.prompt === 'string' ? p.prompt.trim() : ''
  if (!prompt) throw new Error('prompt required')
  return { kind, model: model as 'opus' | 'sonnet' | null, prompt }
}

let mainWindow: BrowserWindow | null = null
let userDataDir: string | null = null

function lrp(): string {
  if (userDataDir == null) throw new Error('userDataDir not yet set')
  return lastRunPath(userDataDir)
}

function historyDir(): string {
  if (userDataDir == null) throw new Error('userDataDir not yet set')
  return join(userDataDir, 'history')
}

// Tracks the currently-active runId for finalize on exit.
// Set inside the pipelineStart onSpawned callback, cleared after finalizeRun.
let currentRunId: string | null = null

function send(channel: string, payload: unknown): void {
  mainWindow?.webContents.send(channel, payload)
  if (channel === IpcChannels.pipelineLine) {
    const p = payload as PipelineLinePayload
    if (p.stream === 'stdout') {
      tracker.onLine(p.line)
      queueStore.onLine(p.line)
    }
  } else if (channel === IpcChannels.pipelineExit) {
    const code = (payload as PipelineExitPayload).code
    tracker.onExit(code)
    queueStore.onExit(code)
    // Clear last-run on clean exit (code 0 or null);
    // keep it on non-zero so a future restart can detect the orphan.
    handleExitClear(code, {
      userDataDir: () => userDataDir,
      deleteLastRun: () => deleteIfExists(lrp()),
    })
    // Phase 8: finalize the history meta.json for ANY exit code
    wireHistoryFinalize(code, new Date().toISOString(), {
      historyDir,
      userDataDir: () => userDataDir,
      currentRunId: () => currentRunId,
      setCurrentRunId: (id) => { currentRunId = id },
    })
  }
}

const showResumeToast = makeResumeToast({ iconPath: icon })
const tracker = new PipelineTracker(send, showResumeToast)
const pm = new ProcessManager(send)
const queueStore = new QueueStore(send, undefined, () => pm.isRunning())

function createWindow(savedBounds?: Bounds): BrowserWindow {
  // Validate saved bounds against connected displays.
  // Accept bounds that have ANY overlap with a workArea — a window partially
  // on a secondary monitor is fine; only reject if fully off all displays.
  let usable: Bounds | null = null
  if (savedBounds && isBoundsValid(savedBounds)) {
    const displays = screen.getAllDisplays()
    const fits = displays.some((d) => {
      const wa = d.workArea
      return (
        savedBounds.x + savedBounds.width > wa.x &&
        savedBounds.y + savedBounds.height > wa.y &&
        savedBounds.x < wa.x + wa.width &&
        savedBounds.y < wa.y + wa.height
      )
    })
    if (fits) usable = savedBounds
  }

  const win = new BrowserWindow({
    width:  usable?.width  ?? 420,
    height: usable?.height ?? 640,
    x:      usable?.x,
    y:      usable?.y,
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

  // Debounced save on move/resize; direct save on close to capture exact position.
  if (userDataDir != null) {
    const save = makeDebouncedSave(userDataDir)
    const persist = (): void => save(win.getBounds() as Bounds)
    win.on('move', persist)
    win.on('resize', persist)
    // Bypass debounce on close — write directly so position is captured even
    // if the window is closed before the debounce timer fires.
    win.on('close', () => {
      try {
        atomicWriteJson(prefsPath(userDataDir!), { windowBounds: win.getBounds() } satisfies Prefs)
      } catch { /* ignore close-time errors */ }
    })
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

  app.whenReady().then(async () => {
    electronApp.setAppUserModelId('com.ilya.claude-session-manager')

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    ipcMain.handle(IpcChannels.ping, () => 'pong')

    ipcMain.handle(IpcChannels.pipelineStateGet, () => tracker.get())

    ipcMain.handle(IpcChannels.queueGet, () => queueStore.get())

    ipcMain.handle(IpcChannels.pipelineStart, (_event, raw: unknown) => {
      const opts = (raw ?? {}) as Record<string, unknown>
      const dryRun = opts.dryRun === true
      const workDir =
        typeof opts.workDir === 'string' && opts.workDir.length > 0
          ? opts.workDir
          : undefined
      const gitCommit = opts.gitCommit === true
      clearPauseSentinel()
      tracker.reset()
      queueStore.reset()
      const startAt = validateStartAt(opts.startAt, queueStore.get().total)
      // Capture startedAt BEFORE spawning so archive and last-run.json share the same timestamp
      const startedAtISO = new Date().toISOString()
      return pm.start({ dryRun, startAt, workDir, gitCommit }, (pid) => {
        // Phase 7: write last-run.json for orphan detection
        atomicWriteJson(lrp(), {
          pid,
          startedAt: startedAtISO,
          startAt: startAt ?? null,
          workDir: workDir ?? null,
        } satisfies LastRun)
        // Phase 8: archive prior C:/tmp/autopilot/logs/ to history, write meta.json upfront
        currentRunId = wireHistoryArchive(pid, startedAtISO, startAt ?? null, workDir ?? null, {
          historyDir,
          userDataDir: () => userDataDir,
        })
      })
    })

    ipcMain.handle(IpcChannels.pipelineStop, () => pm.stop())

    ipcMain.handle(IpcChannels.pipelinePause, () => {
      try {
        writePauseSentinel()
        return { ok: true }
      } catch (error) {
        return { ok: false, error: String(error) }
      }
    })

    ipcMain.handle(IpcChannels.queueAdd, (_event, raw: unknown) => {
      try {
        return queueStore.add(validateQueueAdd(raw))
      } catch (e) {
        return { ok: false, error: String(e) }
      }
    })

    ipcMain.handle(IpcChannels.queueDelete, (_event, raw: unknown) => {
      const p = raw as Record<string, unknown>
      const lineNo = typeof p?.lineNo === 'number' ? Math.floor(p.lineNo) : -1
      if (lineNo < 1) return { ok: false, error: 'invalid lineNo' }
      return queueStore.delete(lineNo)
    })

    ipcMain.handle(IpcChannels.queueReorder, (_event, raw: unknown) => {
      const p = raw as Record<string, unknown>
      const from = typeof p?.fromLineNo === 'number' ? Math.floor(p.fromLineNo) : -1
      const to   = typeof p?.toLineNo   === 'number' ? Math.floor(p.toLineNo)   : -1
      if (from < 1 || to < 1) return { ok: false, error: 'invalid lineNo' }
      return queueStore.reorder(from, to)
    })

    // Phase 8: history IPC handlers
    ipcMain.handle(IpcChannels.historyListRuns, () =>
      handleListRuns({ historyDir, userDataDir: () => userDataDir }),
    )

    ipcMain.handle(IpcChannels.historyReadStepLog, (_event, raw: unknown) =>
      handleReadStepLog(raw, { historyDir, userDataDir: () => userDataDir }),
    )

    // Orphan detection — BEFORE createWindow so dialog blocks app startup if needed
    userDataDir = app.getPath('userData')
    await handleOrphanDetection({
      readLastRun: () => readJsonOrNull<LastRun>(lrp()),
      isPidAlive,
      showDialog: (pid, startedAt, workDir, startAt) =>
        dialog.showMessageBoxSync({
          type: 'warning',
          title: 'Orphaned pipeline detected',
          message: `A previous run is still active (PID ${pid}).`,
          detail: `Started: ${startedAt}\nWorkDir: ${workDir ?? '(default)'}\nStartAt: ${startAt ?? 1}\n\nReattach is not supported in v1 — choose to kill the process tree or ignore.`,
          buttons: ['Kill tree', 'Ignore'],
          defaultId: 0,
          cancelId: 1,
        }),
      killTree,
      deleteLastRun: () => deleteIfExists(lrp()),
    })

    // Load saved window position AFTER orphan handling, BEFORE createWindow
    const prefs = readJsonOrNull<Prefs>(prefsPath(userDataDir))
    const savedBounds = prefs?.windowBounds

    mainWindow = createWindow(savedBounds)

    let quitting = false
    app.on('before-quit', async (event) => {
      if (quitting) return
      quitting = true
      event.preventDefault()
      await pm.stop()
      if (userDataDir != null) deleteIfExists(lrp())
      app.exit(0)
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
