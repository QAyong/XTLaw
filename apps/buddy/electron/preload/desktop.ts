import type { ContextPanelCommand, ContextPanelState } from '../../shared/context-panel/contextPanel'
import type { ApplicationLogExport, ApplicationLogQuery } from '../../shared/diagnostics/applicationLog'
import type { ApplicationStartupState } from '../../shared/diagnostics/applicationStartup'
import type { CpuProfileRequest } from '../../shared/diagnostics/performanceDiagnostic'
import type { RendererDiagnosticReport } from '../../shared/diagnostics/rendererDiagnostic'
import type { RendererLifecycleReport } from '../../shared/lifecycle/serviceLifecycle'
import type { BackupOptions } from '../../shared/storage/backupScope'
import type { StorageProgress } from '../../shared/storage/storageApi'
import type { BackupConfiguration, SyncConnectionInput, SyncState } from '../../shared/sync/syncApi'
import type { ContentOverlayRegion, ContentWindowDragGeometry, ContentWindowDragMode, ContentWindowDragPoint, ContentWindowKind, ContentWindowOpenOptions, ContentWindowPlacement, ContentWindowPlacementChange, DesktopAppInfo, DesktopOpenTarget, DesktopOpenTargetRequest, DesktopOpenTargetResult, DesktopWindowState, LexoraConfigPatch, LexoraDesktopApi } from '../shared/desktopApi'
import type { DesktopCommandId } from '../shared/desktopCommands'
import type { DesktopUpdateAction, DesktopUpdateState } from '../shared/desktopUpdates'
import type { SiteFeedState } from '../shared/siteFeed'
import type { EmptyClipboardPngPasteEvent } from './emptyPngPaste'
import { ipcRenderer, webUtils } from 'electron'
import { DESKTOP_NOTIFICATION_CHANNEL } from '../../shared/notifications/desktopNotification'
import { NOTIFICATION_SOUND_CHANNEL } from '../../shared/notifications/notificationSound'
import { STORAGE_CHANGED, STORAGE_CHANNEL } from '../../shared/storage/storageApi'
import { SYNC_CHANGED, SYNC_CHANNEL } from '../../shared/sync/syncApi'
import { DESKTOP_IPC_CHANNELS } from '../shared/desktopApi'
import { createEmptyPngPasteCapture } from './emptyPngPaste'
import { subscribe } from './subscribe'

export function createDesktopApi(): Pick<LexoraDesktopApi, 'app' | 'imagePreview' | 'clipboard' | 'commands' | 'contentWindows' | 'contextPanel' | 'notifications' | 'notificationSounds' | 'settings' | 'storage' | 'sync' | 'window' | 'workbench'> {
  const emptyPngPaste = createEmptyPngPasteCapture(
    () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.clipboardReadPastedImage),
  )
  const pasteTarget = (globalThis as { document?: { addEventListener: (type: 'paste', listener: (event: EmptyClipboardPngPasteEvent) => void, capture: true) => void } }).document
  pasteTarget?.addEventListener('paste', (event) => {
    emptyPngPaste.onPaste(event)
  }, true)
  const quitListeners = new Set<(requestId: string) => Promise<boolean>>()
  async function prepareQuit(_event: Electron.IpcRendererEvent, input: { requestId?: unknown }) {
    const requestId = input?.requestId
    if (typeof requestId !== 'string' || !requestId)
      return
    const results = await Promise.allSettled([...quitListeners].map(async listener => listener(requestId)))
    const saved = results.every(result => result.status === 'fulfilled' && result.value === true)
    ipcRenderer.send(DESKTOP_IPC_CHANNELS.appPrepareQuitAck, { requestId, saved })
  }

  return {
    contentWindows: Object.freeze({
      reserveOverlay: (owner: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentOverlayReserve, owner),
      layoutOverlay: (ticket: string, regions: ContentOverlayRegion[]) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentOverlayLayout, ticket, regions),
      onOverlayDismiss: (listener: (ticket: string) => void) => subscribe(DESKTOP_IPC_CHANNELS.contentOverlayDismiss, listener),
      verifyTaskReturn: (source: string, release: ContentWindowDragPoint, target: string, enter: ContentWindowDragPoint) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowVerifyTaskReturn, source, { ...release }, target, { ...enter }),
      supportsCursorPreview: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowSupportsCursorPreview),
      supportsDragPlacement: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowSupportsDragPlacement),
      beginDragPreview: (geometry: ContentWindowDragGeometry, kind: ContentWindowDragMode) => kind === null || kind === 'task' || kind === 'task-window' || kind === 'task-cursor' || kind === 'task-native'
        ? ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowBeginDragPreview, { ...geometry }, kind)
        : Promise.resolve(null),
      waitForCursorDragPreview: (ticket: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowWaitForCursorDragPreview, ticket),
      attachDragWindow: (ticket: string, name: string, point: ContentWindowDragPoint) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowAttachDragWindow, ticket, name, { ...point }),
      updateDragPreview: (ticket: string, point: ContentWindowDragPoint | null, docked?: boolean, dockTargetName?: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowUpdateDragPreview, ticket, point && { ...point }, docked === true, typeof dockTargetName === 'string' ? dockTargetName : undefined),
      endDragPreview: (ticket: string, point?: ContentWindowDragPoint, overName?: string, commit?: boolean) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowEndDragPreview, ticket, point && { ...point }, overName, commit === true),
      reserve: (kind: ContentWindowKind, placement?: ContentWindowPlacement, options?: ContentWindowOpenOptions) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowReserve, kind, placement && { ...placement }, options && { inactive: options.inactive === true, dropInOpener: options.dropInOpener && { ...options.dropInOpener } }),
      focus: (name: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowFocus, name),
      getState: (name: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowGetState, name),
      minimize: (name: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowMinimize, name),
      toggleMaximize: (name: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowToggleMaximize, name),
      onStateChanged: (listener: (change: { name: string, state: DesktopWindowState }) => void) => subscribe(DESKTOP_IPC_CHANNELS.contentWindowStateChanged, listener),
      onPlacement: (listener: (change: ContentWindowPlacementChange) => void) => subscribe(DESKTOP_IPC_CHANNELS.contentWindowPlacement, listener),
      onCloseRequested: (listener: (name: string) => void) => subscribe(DESKTOP_IPC_CHANNELS.contentWindowCloseRequested, listener),
      release: (name: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contentWindowRelease, name),
    }),
    notifications: Object.freeze({
      test: () => ipcRenderer.invoke(DESKTOP_NOTIFICATION_CHANNEL, { action: 'test' }),
    }),
    notificationSounds: Object.freeze({
      import: () => ipcRenderer.invoke(NOTIFICATION_SOUND_CHANNEL, { action: 'import' }),
      remove: (id: string) => ipcRenderer.invoke(NOTIFICATION_SOUND_CHANNEL, { action: 'remove', id }),
      preview: (id: string) => ipcRenderer.invoke(NOTIFICATION_SOUND_CHANNEL, { action: 'preview', id }),
      stopPreview: () => ipcRenderer.invoke(NOTIFICATION_SOUND_CHANNEL, { action: 'stopPreview' }),
    }),
    sync: Object.freeze({
      selectAdapter: (adapter: 'webdav' | 's3') => ipcRenderer.invoke(SYNC_CHANNEL, { action: 'selectAdapter', adapter }),
      setFrequency: (frequency: 'hourly' | 'daily' | 'weekly') => ipcRenderer.invoke(SYNC_CHANNEL, { action: 'frequency', frequency }),
      backupNow: (options: BackupOptions, configuration?: BackupConfiguration) => ipcRenderer.invoke(SYNC_CHANNEL, { action: 'backupNow', options: { ...options, scopes: [...options.scopes] }, ...(configuration ? { configuration: { frequency: configuration.frequency, connection: { ...configuration.connection } } } : {}) }),
      testConnection: (connection: SyncConnectionInput) => ipcRenderer.invoke(SYNC_CHANNEL, { action: 'testConnection', connection: { ...connection } }),
      credential: (id: string) => ipcRenderer.invoke(SYNC_CHANNEL, { action: 'credential', id }),
      state: () => ipcRenderer.invoke(SYNC_CHANNEL, { action: 'state' }),
      setEnabled: (enabled: boolean) => ipcRenderer.invoke(SYNC_CHANNEL, { action: 'setEnabled', enabled }),
      onChanged: (listener: (state: SyncState) => void) => subscribe(SYNC_CHANGED, listener),
    }),
    storage: Object.freeze({
      prune: () => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'prune' }),
      delete: (id: string) => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'delete', id }),
      snapshots: () => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'snapshots' }),
      snapshot: (options?: BackupOptions) => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'snapshot', options }),
      restore: (id: string, options: BackupOptions) => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'restore', id, options }),
      import: () => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'import' }),
      export: (id: string) => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'export', id }),
      onProgress: (listener: (progress: StorageProgress | null) => void) => subscribe(STORAGE_CHANGED, listener),
      summary: () => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'summary' }),
      usage: () => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'usage' }),
      choose: () => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'choose' }),
      open: () => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'open' }),
      relocate: (target: string) => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'relocate', target }),
      cancel: () => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'cancel' }),
      restart: () => ipcRenderer.invoke(STORAGE_CHANNEL, { action: 'restart' }),
    }),
    workbench: Object.freeze({
      read: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.workbenchRead),
      write: (state: import('../../shared/workbench/workbenchState').WorkbenchState, options?: import('../../shared/workbench/workbenchState').WorkbenchWriteOptions) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.workbenchWrite, state, options),
    }),
    contextPanel: Object.freeze({
      getState: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contextPanelGetState),
      execute: (command: ContextPanelCommand) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.contextPanelExecute, {
        action: command.action,
        source: command.source ? { ...command.source } : null,
        ...(command.action === 'open' ? { target: command.target ? { kind: command.target.kind, source: { ...command.target.source } } : null } : {}),
      }),
      onStateChanged: (listener: (state: ContextPanelState) => void) => subscribe(DESKTOP_IPC_CHANNELS.contextPanelStateChanged, listener),
    }),
    app: Object.freeze({
      performance: Object.freeze({
        snapshot: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appPerformanceSnapshot),
        capture: (request: CpuProfileRequest) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appPerformanceCapture, { target: request.target, pid: request.pid }),
      }),
      logs: Object.freeze({
        report: (input: RendererDiagnosticReport) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appLogsReport, input),
        exportDiagnostics: (input: ApplicationLogExport) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appLogsExportDiagnostics, { launch: input.launch, anchor: input.anchor ? { ...input.anchor } : undefined }),
        query: (input: ApplicationLogQuery) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appLogsQuery, {
          ...input,
          anchor: input.anchor ? { launchId: input.anchor.launchId, sequence: input.anchor.sequence } : undefined,
        }),
      }),
      startup: Object.freeze({
        getState: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appStartupGetState),
        onStateChanged: (listener: (state: ApplicationStartupState) => void) => subscribe(DESKTOP_IPC_CHANNELS.appStartupStateChanged, listener),
        reportLifecycle: (report: RendererLifecycleReport) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appStartupReport, report),
      }),
      updates: Object.freeze({
        download: (version: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesDownload, { version }),
        cancelDownload: (version: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesCancelDownload, { version }),
        install: (version: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesInstall, { version }),
        openPackage: (version: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesOpenPackage, { version }),
        openDownloadDirectory: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesOpenDirectory),
        getCacheSummary: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesCacheSummary),
        clearCache: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesClearCache),
        getState: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesState),
        onChanged: (listener: (state: DesktopUpdateState) => void) => subscribe(DESKTOP_IPC_CHANNELS.appUpdatesChanged, listener),
        acknowledge: (input: DesktopUpdateAction) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesAcknowledge, { version: input.version, action: input.action, ...(input.action === 'snooze' ? { delay: input.delay } : {}) }),
        takeReminder: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appUpdatesTakeReminder),
      }),
      siteFeed: Object.freeze({
        getState: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appSiteFeedState),
        onChanged: (listener: (state: SiteFeedState) => void) => subscribe(DESKTOP_IPC_CHANNELS.appSiteFeedChanged, listener),
        markSeen: (itemId: string, revision: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appSiteFeedMarkSeen, { itemId, revision }),
        markAllSeen: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appSiteFeedMarkAllSeen),
        open: (itemId: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appSiteFeedOpen, { itemId }),
      }),
      checkForUpdates: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appCheckForUpdates),
      getInfo: (): Promise<DesktopAppInfo> => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appGetInfo),
      getSandboxStatus: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appGetSandboxStatus),
      setupSandbox: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appSetupSandbox),
      onQuitPreparationCancelled: (listener: (requestId: string) => void) => subscribe(DESKTOP_IPC_CHANNELS.appCancelQuitPreparation, (input: { requestId: string }) => listener(input.requestId)),
      onBeforeQuit: (listener: (requestId: string) => Promise<boolean>) => {
        if (!quitListeners.size)
          ipcRenderer.on(DESKTOP_IPC_CHANNELS.appPrepareQuit, prepareQuit)
        quitListeners.add(listener)
        return () => {
          quitListeners.delete(listener)
          if (!quitListeners.size)
            ipcRenderer.off(DESKTOP_IPC_CHANNELS.appPrepareQuit, prepareQuit)
        }
      },
      onOpenTarget: (listener: (target: DesktopOpenTarget) => Promise<DesktopOpenTargetResult>) => {
        let disposed = false
        let latestRequestId = 0
        async function dispatch(request: DesktopOpenTargetRequest | null) {
          if (!request || disposed || request.requestId <= latestRequestId)
            return
          latestRequestId = request.requestId
          const result = await listener({ conversationId: request.conversationId, runId: request.runId })
          if (!disposed)
            await ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appCompleteOpenTarget, { requestId: request.requestId, result })
        }
        const reportError = (error: unknown) => console.error('Desktop notification navigation failed', error)
        const stop = subscribe<DesktopOpenTargetRequest>(DESKTOP_IPC_CHANNELS.appOpenTarget, request => void dispatch(request).catch(reportError))
        void ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.appGetPendingOpenTarget).then(dispatch).catch(reportError)
        return () => {
          disposed = true
          stop()
        }
      },
      onHidden: (listener: () => void) => subscribe(DESKTOP_IPC_CHANNELS.appHidden, listener),
      openFeedbackIssue: (feedback: string) => ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.appOpenFeedbackIssue,
        { feedback },
      ),
      openReleasePage: (url: string) => ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.appOpenReleasePage,
        { url },
      ),
    }),
    imagePreview: Object.freeze({
      open: (token: string, src: string, name?: string, windowName?: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.imagePreviewOpen, { token, src, name, windowName }),
      release: (token: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.imagePreviewRelease, token),
      save: (token: string, png?: Uint8Array) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.imagePreviewSave, { token, png }),
    }),
    clipboard: Object.freeze({
      writeImage: (png: Uint8Array) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.clipboardWriteImage, { png }),
      getFilePath: (file: File) => webUtils.getPathForFile(file),
      takeEmptyPastedImage: (timeStamp: number) => emptyPngPaste.take(timeStamp),
      writeText: (text: string, html?: string) => ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.clipboardWriteText,
        { text, ...(html === undefined ? {} : { html }) },
      ),
    }),
    commands: Object.freeze({
      execute: (commandId: DesktopCommandId) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.commandExecute, commandId),
    }),
    settings: Object.freeze({
      onChanged: listener => subscribe(DESKTOP_IPC_CHANNELS.settingsChanged, listener),
      get: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.settingsGet),
      update: (patch: LexoraConfigPatch) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.settingsUpdate, patch),
    }),
    window: Object.freeze({
      // eslint-disable-next-line node/prefer-global/process -- sandboxed preloads expose process but cannot require node:process
      supportsNativeImagePreview: process.platform === 'win32',
      closeImagePreview: (sessionId: string, windowName?: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.windowCloseImagePreview, sessionId, windowName),
      getState: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.windowGetState),
      minimize: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.windowMinimize),
      onStateChanged: (listener: (state: DesktopWindowState) => void) =>
        subscribe(DESKTOP_IPC_CHANNELS.windowStateChanged, listener),
      openImagePreview: (sessionId: string, windowName?: string) => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.windowOpenImagePreview, sessionId, windowName),
      toggleMaximize: () => ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.windowToggleMaximize),
    }),
  }
}
