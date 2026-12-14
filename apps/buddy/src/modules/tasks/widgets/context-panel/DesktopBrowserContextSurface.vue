<script setup lang="ts">
import type { DesktopBrowserApi, DesktopBrowserState } from '@buddy-electron/shared/desktopApi'
import type { TaskBrowserContextTab } from '../../model/context-panel/taskContextPanel'
import type { BrowserToolbarBusyAction, BrowserToolbarMenuActionKey } from './browserToolbarMenu'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import type { DesktopBrowserGuestSurfaceHost } from '@/platform/browser/browserGuestSurface'
import { Dismiss16Regular, Pause16Regular, Play16Regular } from '@vicons/fluent'
import { useMessage } from 'naive-ui'
import { computed, shallowRef, toRef, useTemplateRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import ResourceSelectionQuoteMenu from '@/shared/ui/selection/ResourceSelectionQuoteMenu.vue'
import { useSelectionReferences } from '@/shared/ui/selection/workbenchSelectionReferences'
import WorkbenchPanelContent from '@/workbench/browser/WorkbenchPanelContent.vue'
import { browserErrorNotice, browserNoticeKey, downloadNotice } from './browserNotice'
import DesktopBrowserErrorPage from './DesktopBrowserErrorPage.vue'
import DesktopBrowserLoadingBar from './DesktopBrowserLoadingBar.vue'
import DesktopBrowserPresentationAnchor from './DesktopBrowserPresentationAnchor.vue'
import DesktopBrowserResponsiveViewport from './DesktopBrowserResponsiveViewport.vue'
import DesktopBrowserToolbar from './DesktopBrowserToolbar.vue'
import DesktopBrowserViewportControls from './DesktopBrowserViewportControls.vue'
import { useBrowserAddress } from './useBrowserAddress'
import { useBrowserContextSurface } from './useBrowserContextSurface'
import { browserElementPickMenuPosition, useBrowserElementReference } from './useBrowserElementReference'
import { useBrowserResponsiveViewport } from './useBrowserResponsiveViewport'

const props = defineProps<{
  tab: TaskBrowserContextTab | null
  api: DesktopBrowserApi
  guestHost: DesktopBrowserGuestSurfaceHost
  state: DesktopBrowserState | null
  updateState: (state: DesktopBrowserState) => void
  sessionReady: (state: DesktopBrowserState, key?: string) => void
  language: BuddyLocale
  visible: boolean
  canMoveTab?: boolean
}>()
const emit = defineEmits<{ presented: [tabId: string | null], detachTab: [] }>()
const { t } = useBuddyI18n(() => props.language)
const message = useMessage()
const browserTab = toRef(() => props.tab)
const controlBar = useTemplateRef<HTMLElement>('controlBar')
const surfaceElement = useTemplateRef<HTMLElement>('surfaceElement')
const presentations = computed(() => props.guestHost.presentations)
const location = computed(() => props.state ? presentations.value?.location(props.state.sessionId) ?? 'main' : 'main')
const moving = computed(() => Boolean(props.state && presentations.value?.isMoving(props.state.sessionId)))
const mainVisible = computed(() => props.visible && location.value === 'main')
const interactive = computed(() => mainVisible.value && !moving.value)
const browserView = useBrowserContextSurface({
  api: props.api,
  conversationId: computed(() => browserTab.value?.conversationId ?? null),
  tabId: computed(() => browserTab.value?.browserKey),
  enabled: computed(() => Boolean(browserTab.value)),
  visible: mainVisible,
  state: toRef(() => props.state),
  updateState: state => props.updateState(state),
  sessionReady: (state, key) => props.sessionReady(state, key),
  guestHost: props.guestHost,
  surfaceElement,
  controlBar,
})
const { address, openAddress, updateAddress } = useBrowserAddress(browserView.state, browserView.navigate)
const browserState = browserView.state
const quoteMenu = useTemplateRef<InstanceType<typeof ResourceSelectionQuoteMenu>>('quoteMenu')
const browserFailed = computed(() => browserView.failed.value || browserState.value?.status === 'error')
const canDetach = computed(() => Boolean(props.canMoveTab && interactive.value && browserView.presented.value))
const browserBlank = computed(() => browserState.value?.url === 'about:blank' && browserState.value.status === 'idle' && !browserView.isLoading.value)
const displayReady = computed(() => browserBlank.value || location.value === 'window' || location.value === 'error' || browserView.presented.value || browserFailed.value)
watch(() => displayReady.value ? browserTab.value?.id ?? null : null, id => emit('presented', id), { immediate: true, flush: 'sync' })
const selectionReferences = useSelectionReferences()
const browserViewId = computed(() => `browser:${browserTab.value?.id ?? ''}`)
const pickerOwner = computed(() => JSON.stringify([browserTab.value?.scope, browserState.value?.sessionId, browserState.value?.pageId, browserState.value?.documentVersion, browserState.value?.url]))
const picker = useBrowserElementReference({
  api: props.api,
  state: browserState,
  viewId: browserViewId,
  visible: interactive,
  document: computed(() => surfaceElement.value?.ownerDocument),
  feedback(result, title) {
    if (result === 'added')
      message.success(t('desktop.chat.quoteAddedToTarget', { title: title ?? '' }))
    else if (result === 'duplicate')
      message.info(t('desktop.chat.quoteDuplicate'))
    else if (result === 'limit')
      message.warning(t('desktop.chat.quoteLimit'))
    else if (result === 'no-target')
      message.warning(t('desktop.chat.quoteNoTarget'))
    else if (result === 'target-changed')
      message.warning(t('desktop.chat.quoteTargetChanged'))
    else
      message.warning(t('desktop.context.browserPickUnavailable'))
  },
  choose(request, anchor) {
    const rect = surfaceElement.value?.getBoundingClientRect()
    if (!rect?.width || !rect.height) {
      message.warning(t('desktop.chat.quoteTargetChanged'))
      return
    }
    const position = browserElementPickMenuPosition(anchor, rect)
    quoteMenu.value?.openRequest(request, position.x, position.y)
  },
})
watch(() => selectionReferences?.captureScope(browserViewId.value)?.sourceIdentity, () => picker.cancel(), { flush: 'sync' })
// Identity is host-issued: dismissing one event must not hide a later retry or another tab.
const dismissedNotices = shallowRef<ReadonlySet<string>>(new Set())
const notices = computed(() => {
  const state = browserState.value
  if (!state)
    return []
  const result = []
  // A failed page already shows the full error page with its own retry, so only interceptions (blocked popups, uploads, downloads) stay as notices.
  if (state.error && state.status !== 'error') {
    const key = browserNoticeKey(state.sessionId, state.error, null)!
    if (!dismissedNotices.value.has(key))
      result.push({ key, retry: state.error.action === undefined, reveal: false, text: browserErrorNotice(state.error, t) })
  }
  if (state.download) {
    const key = browserNoticeKey(state.sessionId, null, state.download)!
    if (!dismissedNotices.value.has(key))
      result.push({ key, retry: false, reveal: state.download.state === 'completed' && Boolean(state.download.path), text: downloadNotice(state.download, t) })
  }
  return result
})
const canvasSize = shallowRef({ width: 0, height: 0 })
const responsive = useBrowserResponsiveViewport({
  api: props.api,
  state: browserState,
  visible: interactive,
  canvas: canvasSize,
  updateState: state => props.updateState(state),
  onError: () => message.error(t('desktop.context.browserViewportFailed')),
})
watch(() => browserState.value?.sessionId, () => {
  dismissedNotices.value = new Set()
})
watch(responsive.viewport, () => props.guestHost.layout?.(), { flush: 'post' })
function dismissNotice(key: string): void {
  dismissedNotices.value = new Set([...dismissedNotices.value, key].slice(-64))
}
function revealDownload(): void {
  void browserView.revealDownload()
}
const controlAnnouncement = shallowRef('')
const controlState = computed(() => browserState.value?.workState ?? (browserState.value?.controller === 'agent' ? 'working' : null))
const paused = computed(() => controlState.value === 'user_controlled')
const controlLabel = computed(() => paused.value ? t('desktop.context.browserReturnControl') : browserView.isTakingControl.value ? t('desktop.context.browserTakingControl') : t('desktop.context.browserTakeControl'))
watch(controlState, (state, previous) => {
  if (state === 'working')
    controlAnnouncement.value = t('desktop.context.browserAgentControlling')
  else if (state === 'user_controlled' || (previous === 'working' && !browserState.value?.owner?.turn))
    controlAnnouncement.value = t('desktop.context.browserAgentPaused')
  else
    controlAnnouncement.value = ''
})
const busyAction = computed<BrowserToolbarBusyAction | null>(() => browserView.isSwitchingProfile.value
  ? 'profile'
  : browserView.isCapturingScreenshot.value
    ? 'screenshot'
    : browserView.isOpeningExternal.value
      ? 'external'
      : browserView.isShowingFileInFolder.value ? 'folder' : browserView.isSettingZoom.value ? 'zoom' : null)
async function captureScreenshot() {
  const result = await browserView.captureScreenshot()
  if (result === 'saved' || result === 'copied')
    message.success(t(result === 'saved' ? 'desktop.browser.screenshotSaved' : 'desktop.browser.screenshotCopied'))
  else if (result === 'failed')
    message.error(t('desktop.browser.screenshotFailed'))
}
async function setZoom(factor: number | null) {
  if (!await browserView.setZoomFactor(factor))
    message.error(t('desktop.browser.zoomFailed'))
}
async function focusWindow() {
  const state = browserState.value
  if (!props.visible || !state?.pageId)
    return
  try {
    await presentations.value?.move({ sessionId: state.sessionId, pageId: state.pageId, destination: 'focus' })
  }
  catch {
    if (props.visible && browserState.value?.sessionId === state.sessionId)
      message.error(t('desktop.context.browserWindowActionFailed'))
  }
}
function browserMenu(action: BrowserToolbarMenuActionKey) {
  if (!interactive.value)
    return
  if (action === 'move-to-window' && canDetach.value && !busyAction.value)
    emit('detachTab')
  else if (action === 'capture-screenshot')
    void captureScreenshot()
  else if (action === 'open-devtools')
    void browserView.openDevTools()
  else if (action === 'responsive-viewport')
    responsive.toggle()
  else if (action === 'enter-incognito')
    void browserView.setProfileMode('incognito')
  else if (action === 'exit-incognito')
    void browserView.setProfileMode('default')
  else if (action === 'open-external')
    void browserView.openExternal()
  else if (action === 'show-file-in-folder')
    void browserView.showFileInFolder()
}
</script>

<template>
  <DesktopBrowserPresentationAnchor
    v-if="browserTab && location !== 'main'" :location="location" :language="language" :busy="moving || !browserState?.pageId"
    :label="browserState?.title.trim() || browserState?.url || ''"
    @focus-window="focusWindow" @retry="presentations?.refresh()"
  />
  <WorkbenchPanelContent v-else-if="browserTab">
    <template #toolbar>
      <div v-if="displayReady" class="relative min-w-0 flex-1" :inert="moving">
        <DesktopBrowserToolbar :can-detach="canDetach" :responsive="responsive.active.value" :responsive-busy="responsive.busy.value" :picking="picker.picking.value" :pick-label="t('desktop.context.browserPickElement')" :pick-disabled="!selectionReferences || browserState?.status !== 'ready' || controlState === 'working' || busyAction !== null" :address="address" :busy-action="busyAction" :language="language" :state="browserState" @back="browserView.goBack" @forward="browserView.goForward" @navigate="openAddress" @reload="browserView.reload" @stop="browserView.stop" @update:address="updateAddress" @menu="browserMenu" @zoom="setZoom" @pick="picker.toggle" />
        <DesktopBrowserLoadingBar :key="browserTab.id" :loading="browserView.isLoading.value" :failed="browserFailed" :language="language" />
      </div>
    </template>
    <ResourceSelectionQuoteMenu ref="quoteMenu" :view-id="browserViewId" :owner-key="pickerOwner" :language="language" :visible="interactive" />
    <section class="desktop-browser-context-surface" data-testid="browser-context-surface">
      <DesktopBrowserViewportControls v-if="responsive.viewport.value" :language="language" :viewport="responsive.viewport.value" :zoom="responsive.zoom.value" :disabled="responsive.disabled.value" @resize="responsive.resize" @device="responsive.selectDevice" @zoom="responsive.setZoom" />
      <div v-for="notice in notices" :key="notice.key" class="desktop-browser-notice" data-testid="browser-notice">
        <span class="desktop-browser-notice__text" role="status" aria-live="polite">{{ notice.text }}</span>
        <button
          v-if="notice.retry"
          class="desktop-browser-notice__action"
          data-testid="browser-notice-retry"
          type="button"
          @click="browserView.reload"
        >
          {{ t('desktop.context.browserNoticeRetry') }}
        </button>
        <button
          v-if="notice.reveal"
          class="desktop-browser-notice__action"
          data-testid="browser-notice-reveal"
          type="button"
          @click="revealDownload"
        >
          {{ t('desktop.context.browserNoticeReveal') }}
        </button>
        <button
          class="desktop-browser-notice__action"
          data-testid="browser-notice-dismiss"
          type="button"
          :aria-label="t('desktop.context.browserNoticeDismiss')"
          @click="dismissNotice(notice.key)"
        >
          <DesktopIcon aria-hidden="true" :component="Dismiss16Regular" />
        </button>
      </div>
      <div v-if="controlState" class="desktop-browser-context-surface__control-anchor">
        <div
          ref="controlBar"
          class="desktop-browser-context-surface__control"
          data-testid="browser-agent-control"
        >
          <span class="desktop-browser-context-surface__control-state">
            <span class="desktop-browser-context-surface__control-indicator" aria-hidden="true" />
            {{ paused ? t('desktop.context.browserAgentPaused') : t('desktop.context.browserAgentControlling') }}
          </span>
          <button
            class="desktop-browser-context-surface__take-control"
            :data-testid="paused ? 'browser-return-control' : 'browser-take-control'"
            type="button"
            :aria-label="controlLabel"
            :aria-busy="browserView.isTakingControl.value"
            :disabled="browserView.isTakingControl.value"
            @click="browserView.takeControl"
          >
            <DesktopIcon aria-hidden="true" :component="paused ? Play16Regular : Pause16Regular" />
            <span>
              {{ controlLabel }}
            </span>
          </button>
        </div>
      </div>
      <span
        class="desktop-browser-context-surface__announcement"
        data-testid="browser-control-announcement"
        aria-atomic="true"
        aria-live="polite"
        role="status"
      >
        {{ controlAnnouncement }}
      </span>
      <DesktopBrowserResponsiveViewport :viewport="responsive.viewport.value" :disabled="responsive.disabled.value" :visible="interactive" :language="language" @resize="responsive.resize" @canvas="canvasSize = $event">
        <div
          class="desktop-browser-context-surface__viewport"
          data-testid="browser-guest-surface"
          :data-browser-viewport-width="responsive.viewport.value?.width"
          :data-browser-viewport-height="responsive.viewport.value?.height"
          role="group"
          :aria-label="t('desktop.context.browserViewport')"
          :aria-busy="browserView.isLoading.value"
        >
          <DesktopBrowserErrorPage v-if="browserFailed" :state="browserState" :initialization-failed="browserView.failed.value" :language="language" @retry="browserView.retry" />
          <div v-else ref="surfaceElement" class="absolute inset-0" />
          <div v-if="browserBlank && !browserFailed" class="desktop-browser-context-surface__empty">
            <p>{{ t('desktop.context.browserStartBrowsing') }}</p>
          </div>
        </div>
      </DesktopBrowserResponsiveViewport>
    </section>
  </WorkbenchPanelContent>
</template>

<style scoped>
.desktop-browser-notice {
  display: flex;
  min-width: 0;
  flex: none;
  align-items: center;
  gap: 0.5rem;
  border-bottom: 1px solid var(--buddy-border-subtle);
  background: var(--buddy-surface-raised, var(--buddy-surface-base));
  padding: 0.375rem 0.5rem 0.375rem 0.75rem;
}

.desktop-browser-notice__text {
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
  font-size: 0.75rem;
  color: var(--buddy-text-secondary, var(--buddy-text-muted));
}

.desktop-browser-notice__action {
  flex: none;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font-size: 0.75rem;
  padding: 0.125rem 0.375rem;
}

.desktop-browser-notice__action:focus-visible {
  outline: 2px solid var(--buddy-accent-solid);
  outline-offset: 1px;
}
.desktop-browser-context-surface {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  background: var(--buddy-surface-base);
}

.desktop-browser-context-surface__control-anchor {
  position: relative;
  flex: none;
  height: 0;
}

.desktop-browser-context-surface__control {
  position: absolute;
  inset: 0 0 auto;
  z-index: 2;
  display: flex;
  min-width: 0;
  min-height: 2.375rem;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  border-bottom: 1px solid var(--buddy-accent-border);
  background: var(--buddy-accent-surface-subtle);
  color: var(--buddy-accent-on-surface);
  padding: 0.25rem 0.5rem 0.25rem 0.75rem;
}

.desktop-browser-context-surface__control-state {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.75rem;
  font-weight: 600;
  white-space: nowrap;
}

.desktop-browser-context-surface__control-indicator {
  width: 0.5rem;
  height: 0.5rem;
  flex: none;
  border-radius: 50%;
  background: var(--buddy-accent-solid);
}

.desktop-browser-context-surface__take-control {
  display: flex;
  min-height: 1.875rem;
  flex: none;
  align-items: center;
  gap: 0.375rem;
  border: 0;
  border-radius: 0.375rem;
  background: var(--buddy-accent-solid);
  color: var(--buddy-text-on-accent);
  cursor: pointer;
  font: inherit;
  font-size: 0.75rem;
  font-weight: 600;
  padding: 0.25rem 0.625rem;
}

.desktop-browser-context-surface__take-control:not(:disabled):hover {
  background: var(--buddy-accent-solid-hover);
}

.desktop-browser-context-surface__take-control:not(:disabled):active {
  background: var(--buddy-accent-solid-pressed);
}

.desktop-browser-context-surface__take-control:focus-visible {
  outline: 2px solid var(--buddy-focus-ring);
  outline-offset: 2px;
}

.desktop-browser-context-surface__take-control:disabled {
  cursor: wait;
  opacity: 0.72;
}

.desktop-browser-context-surface__announcement {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

.desktop-browser-context-surface__viewport {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--buddy-surface-base);
}

.desktop-browser-context-surface__empty {
  position: absolute;
  z-index: 2;
  inset: 0;
  display: grid;
  place-items: center;
  background: var(--buddy-surface-base);
  color: var(--buddy-text-muted);
  padding: 24px;
  pointer-events: none;
  font-size: 13px;
  text-align: center;
}

.desktop-browser-context-surface__empty p {
  margin: 0;
}
</style>
