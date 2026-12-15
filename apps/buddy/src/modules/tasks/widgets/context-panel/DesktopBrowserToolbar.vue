<script setup lang="ts">
import type {
  DesktopBrowserState,
} from '@buddy-electron/shared/desktopApi'
import type { DropdownOption, TooltipInst } from 'naive-ui'

import type { Component } from 'vue'
import type {
  BrowserToolbarBusyAction,
  BrowserToolbarMenuActionKey,
} from './browserToolbarMenu'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import {
  ArrowClockwise16Regular,
  ArrowLeft16Regular,
  ArrowRight16Regular,
  Camera20Regular,
  Code20Regular,
  FolderOpen20Regular,
  Globe16Regular,
  LockClosed16Regular,
  MoreHorizontal20Regular,
  Open20Regular,
  PhoneDesktop20Regular,
  Stop16Regular,
  TabInPrivate20Regular,
  Warning16Regular,
} from '@vicons/fluent'
import { computed, h, shallowRef, useId, useTemplateRef } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { ContentWindowDropdown, ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { DetachWindowIcon } from '@/shared/ui/icon/windowTransferIcons'
import { getBrowserToolbarMenuActions } from './browserToolbarMenu'
import DesktopBrowserZoomControls from './DesktopBrowserZoomControls.vue'

const props = defineProps<{
  canDetach?: boolean
  picking?: boolean
  responsive?: boolean
  responsiveBusy?: boolean
  pickLabel?: string
  pickDisabled?: boolean
  busyAction: BrowserToolbarBusyAction | null
  language: BuddyLocale
  state: DesktopBrowserState | null
}>()
const emit = defineEmits<{
  pick: []
  back: []
  forward: []
  menu: [action: BrowserToolbarMenuActionKey]
  navigate: []
  reload: []
  stop: []
  zoom: [factor: number | null]
}>()
const address = defineModel<string>('address', { required: true })
const moreButton = useTemplateRef<HTMLButtonElement>('moreButton')
const menuOpen = shallowRef(false)
const addressId = useId()
const pickTooltip = useTemplateRef<TooltipInst>('pickTooltip')
const { t } = useBuddyI18n(() => props.language)

const securityIcon = computed(() => {
  const kind = props.state?.security.kind ?? 'blank'
  if (kind === 'certificate-error' || kind === 'insecure')
    return Warning16Regular
  if (kind === 'secure')
    return LockClosed16Regular
  return Globe16Regular
})
const securityLabel = computed(() => {
  const security = props.state?.security
  if (!security || security.kind === 'blank')
    return t('desktop.context.browserSecurityBlank')
  if (security.kind === 'certificate-error')
    return t('desktop.context.browserSecurityCertificateError')
  if (security.kind === 'insecure')
    return t('desktop.context.browserSecurityInsecure')
  if (security.kind === 'local') {
    return t(security.origin.startsWith('http://')
      ? 'desktop.context.browserSecurityLocalHttp'
      : 'desktop.context.browserSecurityLocal')
  }
  return t('desktop.context.browserSecuritySecure')
})
const isLoading = computed(() => props.state?.status === 'loading')
const isIncognito = computed(() => props.state?.profileMode === 'incognito')
const menuIconByAction: Record<BrowserToolbarMenuActionKey, Component> = {
  'capture-screenshot': Camera20Regular,
  'enter-incognito': TabInPrivate20Regular,
  'exit-incognito': TabInPrivate20Regular,
  'responsive-viewport': PhoneDesktop20Regular,
  'open-devtools': Code20Regular,
  'move-to-window': DetachWindowIcon,
  'open-external': Open20Regular,
  'show-file-in-folder': FolderOpen20Regular,
}
const actions = computed(() => getBrowserToolbarMenuActions({
  canDetach: props.canDetach,
  busyAction: props.busyAction,
  controller: props.state?.controller ?? 'human',
  profileMode: props.state?.profileMode ?? 'default',
  responsive: props.responsive,
  responsiveBusy: props.responsiveBusy,
  url: props.state?.url ?? 'about:blank',
}))
const menuOptions = computed<DropdownOption[]>(() => {
  return [{
    key: 'browser-zoom',
    type: 'render',
    render: () => h(DesktopBrowserZoomControls, {
      language: props.language,
      zoomFactor: props.state?.zoomFactor ?? 1,
      disabled: !props.state || props.busyAction !== null,
      onZoom: factor => emit('zoom', factor),
    }),
  }, { key: 'browser-zoom-divider', type: 'divider' }, ...actions.value.flatMap((action, index): DropdownOption[] => [
    ...(index === 1
      ? [{ key: 'browser-profile-divider', type: 'divider' as const }]
      : []),
    {
      disabled: action.disabled,
      icon: () => h(DesktopIcon, { 'aria-hidden': true, 'component': menuIconByAction[action.key] }),
      key: action.key,
      label: t(action.labelKey),
    },
  ])]
})

function handleMenuAction(value: string | number): void {
  const action = actions.value.find(action => action.key === value)
  if (action && !action.disabled)
    emit('menu', action.key)
}

function toggleLoading(): void {
  if (isLoading.value)
    emit('stop')
  else
    emit('reload')
}

function togglePick(): void {
  pickTooltip.value?.setShow(false)
  emit('pick')
}

function selectAddress(event: FocusEvent): void {
  ;(event.currentTarget as HTMLInputElement).select()
}
</script>

<template>
  <form
    class="desktop-browser-toolbar"
    :class="{ 'desktop-browser-toolbar--incognito': isIncognito }"
    :aria-label="t('desktop.context.browserToolbar')"
    novalidate
    @submit.prevent="emit('navigate')"
  >
    <span v-if="picking" class="flex flex-none items-center gap-1 px-1 text-[12px] text-accent-text" role="status">
      {{ t('desktop.context.browserPickHint') }}
      <kbd class="border border-solid border-accent-border rounded-[3px] px-1 text-[10px] leading-[16px] font-sans">Esc</kbd>
    </span>
    <ContentWindowTooltip v-if="!picking" placement="top">
      <template #trigger>
        <button
          class="desktop-browser-toolbar__action"
          data-testid="browser-back"
          type="button"
          :aria-label="t('desktop.context.browserBack')"
          :disabled="!state?.canGoBack"
          @click="emit('back')"
        >
          <DesktopIcon aria-hidden="true" :component="ArrowLeft16Regular" />
        </button>
      </template>
      <span role="tooltip">{{ t('desktop.context.browserBack') }}</span>
    </ContentWindowTooltip>
    <ContentWindowTooltip v-if="!picking" placement="top">
      <template #trigger>
        <button
          class="desktop-browser-toolbar__action"
          data-testid="browser-forward"
          type="button"
          :aria-label="t('desktop.context.browserForward')"
          :disabled="!state?.canGoForward"
          @click="emit('forward')"
        >
          <DesktopIcon aria-hidden="true" :component="ArrowRight16Regular" />
        </button>
      </template>
      <span role="tooltip">{{ t('desktop.context.browserForward') }}</span>
    </ContentWindowTooltip>
    <label class="desktop-browser-toolbar__label absolute w-[1px] h-[1px] overflow-hidden whitespace-nowrap" :for="addressId">
      {{ t('desktop.context.browserAddressLabel') }}
    </label>
    <div
      class="desktop-browser-toolbar__address-shell"
      :data-security-kind="state?.security.kind ?? 'blank'"
    >
      <ContentWindowTooltip placement="top">
        <template #trigger>
          <span
            class="desktop-browser-toolbar__security"
            data-testid="browser-security"
          >
            <DesktopIcon aria-hidden="true" :component="securityIcon" />
          </span>
        </template>
        <span role="tooltip">{{ securityLabel }}</span>
      </ContentWindowTooltip>
      <input
        :id="addressId"
        v-model="address"
        :disabled="!state"
        class="desktop-browser-toolbar__address"
        data-testid="browser-address"
        autocomplete="off"
        inputmode="url"
        name="browser-address"
        :placeholder="t('desktop.context.browserAddressPlaceholder')"
        spellcheck="false"
        type="text"
        @focus="selectAddress"
      >
    </div>
    <ContentWindowTooltip v-if="isIncognito" placement="top">
      <template #trigger>
        <span
          class="desktop-browser-toolbar__incognito"
          data-testid="browser-incognito-indicator"
        >
          <DesktopIcon aria-hidden="true" :component="TabInPrivate20Regular" />
          <span>{{ t('desktop.context.browserIncognito') }}</span>
        </span>
      </template>
      <span role="tooltip">{{ t('desktop.context.browserIncognitoHint') }}</span>
    </ContentWindowTooltip>
    <ContentWindowTooltip placement="top">
      <template #trigger>
        <button
          class="desktop-browser-toolbar__action"
          data-testid="browser-reload-stop"
          type="button"
          :aria-label="t(isLoading ? 'desktop.context.browserStop' : 'desktop.context.browserReload')"
          :disabled="!state || (!isLoading && state.url === 'about:blank')"
          @click="toggleLoading"
        >
          <DesktopIcon
            aria-hidden="true"
            :component="isLoading ? Stop16Regular : ArrowClockwise16Regular"
          />
        </button>
      </template>
      <span role="tooltip">
        {{ t(isLoading ? 'desktop.context.browserStop' : 'desktop.context.browserReload') }}
      </span>
    </ContentWindowTooltip>
    <ContentWindowTooltip ref="pickTooltip" placement="top">
      <template #trigger>
        <button
          class="desktop-browser-toolbar__action" :class="{ 'desktop-browser-toolbar__action--picking': picking }"
          data-testid="browser-pick-element" type="button" :disabled="pickDisabled"
          :aria-pressed="Boolean(picking)" :aria-label="picking ? t('desktop.context.browserCancelPick') : pickLabel || t('desktop.context.browserPickElement')"
          @click="togglePick"
        >
          <DesktopIcon name="browserPickElement" />
        </button>
      </template>
      <span role="tooltip">{{ picking ? t('desktop.context.browserCancelPick') : pickLabel || t('desktop.context.browserPickElement') }}</span>
    </ContentWindowTooltip>
    <ContentWindowDropdown
      v-slot="triggerProps"
      v-model:show="menuOpen"
      over-browser
      trigger="click"
      placement="bottom-end"
      size="small"
      :options="menuOptions"
      @escape.prevent.stop="moreButton?.focus({ preventScroll: true })"
      @select="handleMenuAction"
    >
      <button
        ref="moreButton" v-bind="triggerProps"
        class="desktop-browser-toolbar__action grid w-9 h-9 flex-none place-items-center border-0 rounded-icon bg-transparent text-muted cursor-pointer ui-focus-ring disabled:cursor-default disabled:opacity-40"
        data-testid="browser-more"
        type="button"
        :aria-label="t('desktop.context.browserMoreActions')"
        aria-haspopup="menu"
      >
        <DesktopIcon aria-hidden="true" :component="MoreHorizontal20Regular" />
      </button>
    </ContentWindowDropdown>
  </form>
</template>

<style scoped>
.desktop-browser-toolbar {
  position: relative;
  z-index: 2;
  display: flex;
  min-width: 0;
  width: 100%;
  height: var(--buddy-context-toolbar-height);
  flex: none;
  align-items: center;
  gap: 0.375rem;
  background: var(--buddy-surface-base);
  padding: 0.25rem 0.5rem;
}

.desktop-browser-toolbar--incognito {
  background: color-mix(in srgb, var(--buddy-surface-muted) 82%, #4d4267 18%);
}

.desktop-browser-toolbar__label {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

.desktop-browser-toolbar__action {
  display: grid;
  width: 2rem;
  height: 2rem;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: var(--buddy-icon-button-radius);
  background: transparent;
  color: var(--buddy-text-secondary);
  cursor: pointer;
}

.desktop-browser-toolbar__action:not(:disabled):hover {
  background: var(--buddy-state-hover);
  color: var(--buddy-text-strong);
}

.desktop-browser-toolbar__action:focus-visible,
.desktop-browser-toolbar__address-shell:focus-within {
  outline: 2px solid var(--buddy-focus-ring);
  outline-offset: -2px;
}

.desktop-browser-toolbar__action--picking { background: var(--buddy-accent-surface-subtle); color: var(--buddy-accent-text); }

.desktop-browser-toolbar__action:disabled {
  cursor: default;
  opacity: 0.4;
}

.desktop-browser-toolbar__address-shell {
  display: flex;
  min-width: 0;
  height: 2rem;
  flex: 1;
  align-items: center;
  border: 1px solid transparent;
  border-radius: 0.625rem;
  background: var(--buddy-surface-muted);
}

.desktop-browser-toolbar__address-shell:hover {
  border-color: var(--buddy-border-subtle);
}

.desktop-browser-toolbar__address-shell:focus-within {
  border-color: transparent;
  background: var(--buddy-surface-base);
}

.desktop-browser-toolbar__security {
  display: grid;
  width: 2rem;
  height: 100%;
  flex: none;
  place-items: center;
  color: var(--buddy-text-muted);
}

.desktop-browser-toolbar__address-shell[data-security-kind='certificate-error']
  .desktop-browser-toolbar__security,
.desktop-browser-toolbar__address-shell[data-security-kind='insecure']
  .desktop-browser-toolbar__security {
  color: var(--buddy-status-danger-text);
}

.desktop-browser-toolbar__address {
  min-width: 0;
  height: 100%;
  flex: 1;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--buddy-text-strong);
  font: inherit;
  font-size: 0.78rem;
  padding: 0 0.625rem 0 0;
}

.desktop-browser-toolbar__incognito {
  display: flex;
  height: 2rem;
  flex: none;
  align-items: center;
  gap: 0.3rem;
  border-radius: 0.375rem;
  color: var(--buddy-text-primary);
  font-size: 0.72rem;
  font-weight: 600;
  padding: 0 0.375rem;
  white-space: nowrap;
}

@media (max-width: 1180px) {
  .desktop-browser-toolbar__incognito span {
    display: none;
  }
}
</style>
