import { app, BrowserWindow, protocol, safeStorage, shell } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { MEDIA_PROTOCOL } from '@shared/constants'
import { getDatabase } from './db/database'
import { configureSecretCrypto } from './db/secrets'
import { registerIpcHandlers } from './ipc/handlers'
import { getAppPaths, isAllowedMediaPath } from './paths'

// Ensure smooth rendering even on machines with HIPS / restricted GPU sandboxes
app.commandLine.appendSwitch('no-sandbox')

protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_PROTOCOL,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

function guessImageMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.avif') return 'image/avif'
  if (ext === '.gif') return 'image/gif'
  return 'image/jpeg'
}

function createMainWindow(): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 1340,
    height: 860,
    minWidth: 1024,
    minHeight: 660,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0c0d10',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('anishelf:window-maximized', true)
  })

  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('anishelf:window-maximized', false)
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//i.test(details.url)) {
      void shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : ''
    const isAllowedLocal =
      targetUrl.startsWith('file://') ||
      (devUrl && targetUrl.startsWith(devUrl))
    if (!isAllowedLocal) {
      event.preventDefault()
      if (/^https?:\/\//i.test(targetUrl)) {
        void shell.openExternal(targetUrl)
      }
    }
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}

const gotSingleLock = app.requestSingleInstanceLock()

if (!gotSingleLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(() => {
    configureSecretCrypto(safeStorage)
    const appPaths = getAppPaths()

    protocol.handle(MEDIA_PROTOCOL, async (request) => {
      try {
        const parsed = new URL(request.url)
        const rawPath = parsed.searchParams.get('path')
        if (!rawPath) {
          return new Response('Missing path', { status: 400 })
        }
        const resolved = path.resolve(rawPath)
        const libraryDirs = getDatabase().getSettings().libraryDirs
        if (!isAllowedMediaPath(resolved, appPaths.dataRoot, libraryDirs)) {
          return new Response('Forbidden path', { status: 403 })
        }
        const bytes = await fs.readFile(resolved)
        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': guessImageMime(resolved),
            'Cache-Control': 'public, max-age=31536000'
          }
        })
      } catch {
        return new Response('Not Found', { status: 404 })
      }
    })

    const { syncEngine } = registerIpcHandlers()
    createMainWindow()

    // Background retry timer for offline Bangumi sync queue (every 3 minutes)
    const retryInterval = setInterval(() => {
      void syncEngine.flushQueue()
    }, 3 * 60 * 1000)

    app.on('before-quit', () => {
      clearInterval(retryInterval)
      try {
        getDatabase().close()
      } catch {
        // Ignore close error
      }
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
