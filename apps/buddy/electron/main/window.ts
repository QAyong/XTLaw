import type { BrowserWindowConstructorOptions } from 'electron'
import type { DesktopWindowControls } from '../shared/desktopWindowControls'
import type { DesktopWindowPlacement } from './desktopWindowState'
import type { DesktopWindowColors } from './windowAppearance'
import { join } from 'node:path'
import process from 'node:process'
import { BrowserWindow, Menu, shell } from 'electron'
import { DESKTOP_IPC_CHANNELS, WORKBENCH_DOCUMENT_ARGUMENT } from '../shared/desktopApi'
import { resolveDesktopWindowControls } from '../shared/desktopWindowControls'
import { installContentWindows, updateContentWindowsAppearance } from './contentWindows'
import { createDesktopContextMenuTemplate } from './desktopContextMenu'
import { desktopRendererDocumentUrl, isAllowedExternalUrl, isAllowedRendererNavigation } from './security/navigationPolicy'
import { microphoneAllowed } from './speech/microphonePermission'
import { applyWindowFrameAppearance, desktopWindowFrame, electronThemeColor, readDesktopWindowState, windowsTitleBarOverlay } from './windowAppearance'

export { readDesktopWindowState } from './windowAppearance'

export interface CreateDesktopWindowOptions {
  appName: string
  iconPath: string
  isQuitting: () => boolean
  minimizeToTrayOnClose: () => boolean
  onCloseToQuit: () => void
  onHidden?: () => void
  onPlacementChanged?: (placement: DesktopWindowPlacement) => void
  placement?: DesktopWindowPlacement | null
  platform?: NodeJS.Platform
  rendererUrl: string | null
  backgroundColor?: string
  showOnReady?: boolean
}

export interface DesktopWindowHandle {
  load: () => Promise<void>
  window: BrowserWindow
}

const LIGHT_WINDOW_BACKGROUND = '#f5f4f1'
const DARK_TITLEBAR_SYMBOL_COLOR = '#aab1ab'
const LIGHT_TITLEBAR_SYMBOL_COLOR = '#666e69'
const windowControls = new WeakMap<BrowserWindow, DesktopWindowControls>()

export function resolveDesktopTitleBarOverlay(dark: boolean) {
  return windowsTitleBarOverlay(windowColors(dark))
}

function windowColors(dark: boolean, canvas = dark ? '#171816' : LIGHT_WINDOW_BACKGROUND): DesktopWindowColors {
  return { canvas, muted: dark ? DARK_TITLEBAR_SYMBOL_COLOR : LIGHT_TITLEBAR_SYMBOL_COLOR }
}

export function createDesktopWindow(options: CreateDesktopWindowOptions): DesktopWindowHandle {
  const platform = options.platform ?? process.platform
  const rendererDocument = desktopRendererDocumentUrl(options.rendererUrl)
  const controls = resolveDesktopWindowControls(platform)
  const colors = windowColors(false, options.backgroundColor)
  const windowOptions: BrowserWindowConstructorOptions = {
    width: options.placement?.width ?? 1280,
    height: options.placement?.height ?? 820,
    x: options.placement?.x,
    y: options.placement?.y,
    minWidth: 980,
    minHeight: 640,
    autoHideMenuBar: true,
    backgroundColor: electronThemeColor(colors.canvas),
    ...desktopWindowFrame(controls, colors),
    icon: options.iconPath,
    show: false,
    title: options.appName,
    webPreferences: {
      devTools: true,
      preload: join(__dirname, '../preload/index.cjs'),
      additionalArguments: [`${WORKBENCH_DOCUMENT_ARGUMENT}${rendererDocument}`],
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
    },
  }
  const window = new BrowserWindow(windowOptions)
  windowControls.set(window, controls)
  window.on('page-title-updated', (event) => {
    event.preventDefault()
    window.setTitle(options.appName)
  })
  let trustedRendererUrl = ''
  // Only the trusted renderer's main frame may enumerate installed fonts (typography settings); every other permission stays denied.
  window.webContents.session.setPermissionCheckHandler((webContents, permission, _origin, details) => {
    return (permission === 'local-fonts' || (permission === 'media' && details.mediaType === 'audio' && microphoneAllowed(window.webContents.id)))
      && webContents === window.webContents
      && details.isMainFrame
      && isAllowedRendererNavigation(details.requestingUrl ?? '', trustedRendererUrl)
  })
  window.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback((permission === 'local-fonts' || (permission === 'media' && 'mediaTypes' in details && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio' && microphoneAllowed(window.webContents.id)))
      && webContents === window.webContents
      && details.isMainFrame
      && isAllowedRendererNavigation(details.requestingUrl, trustedRendererUrl))
  })
  window.removeMenu()

  const publishWindowState = () => {
    if (!window.webContents.isDestroyed()) {
      window.webContents.send(
        DESKTOP_IPC_CHANNELS.windowStateChanged,
        readDesktopWindowState(window),
      )
    }
  }
  let placementTimer: ReturnType<typeof setTimeout> | null = null
  const publishPlacement = () => {
    if (!options.onPlacementChanged)
      return
    if (placementTimer)
      clearTimeout(placementTimer)
    placementTimer = setTimeout(() => {
      placementTimer = null
      if (window.isDestroyed())
        return
      options.onPlacementChanged?.({
        ...window.getNormalBounds(),
        maximized: window.isMaximized(),
      })
    }, 250)
  }

  window.on('maximize', publishWindowState)
  window.on('unmaximize', publishWindowState)
  window.on('maximize', publishPlacement)
  window.on('move', publishPlacement)
  window.on('resize', publishPlacement)
  window.on('unmaximize', publishPlacement)
  window.once('closed', () => {
    if (placementTimer)
      clearTimeout(placementTimer)
  })

  window.on('close', (event) => {
    if (options.isQuitting())
      return

    event.preventDefault()
    if (options.minimizeToTrayOnClose()) {
      window.hide()
      options.onHidden?.()
    }
    else {
      options.onCloseToQuit()
    }
  })

  window.once('ready-to-show', () => {
    if (options.placement?.maximized)
      window.maximize()
    if (options.showOnReady !== false)
      window.show()
  })

  installContentWindows(window, rendererDocument, options.isQuitting, { controls, colors, iconPath: options.iconPath })

  window.webContents.on('will-navigate', (event, url) => {
    if (isAllowedRendererNavigation(url, trustedRendererUrl))
      return

    event.preventDefault()
    if (isAllowedExternalUrl(url))
      void shell.openExternal(url)
  })

  // Side buttons are browser back/forward. Hash history would otherwise leave the current page, often the chat, for the previous route.
  window.on('app-command', (event, command) => {
    if (command === 'browser-backward' || command === 'browser-forward')
      event.preventDefault()
  })

  window.webContents.on('context-menu', (_event, params) => {
    const template = createDesktopContextMenuTemplate({
      isEditable: params.isEditable,
      selectionText: params.selectionText,
    })
    if (template.length > 0)
      Menu.buildFromTemplate(template).popup({ window })
  })

  return {
    window,
    async load() {
      trustedRendererUrl = rendererDocument
      await window.loadURL(`${trustedRendererUrl}#/tasks`)
    },
  }
}

export function applyDesktopWindowAppearance(window: BrowserWindow, dark: boolean, backgroundColor?: string): void {
  const controls = windowControls.get(window) ?? 'custom'
  const colors = windowColors(dark, backgroundColor)
  applyWindowFrameAppearance(window, colors, controls)
  updateContentWindowsAppearance(window, colors, controls)
}
