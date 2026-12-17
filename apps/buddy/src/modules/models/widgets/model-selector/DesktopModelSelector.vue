<script setup lang="ts">
import type {
  BuddyServiceTier,
  BuddyThinkingLevel,
} from '@buddy-shared/conversation/modelSelection'

import type { LocalProvider, LocalRuntimeModelOption } from '@buddy-shared/providers/providerApi'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import {
  ChevronLeft16Regular,
  ChevronRight16Regular,
  DismissCircle16Filled,
  Flash20Filled,
  Warning16Regular,
} from '@vicons/fluent'
import { NPopover } from 'naive-ui'
import { computed, useTemplateRef, watch } from 'vue'

import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopModelPicker from '@/modules/models/widgets/model-selector/DesktopModelPicker.vue'
import DesktopReasoningMeter from '@/modules/models/widgets/model-selector/DesktopReasoningMeter.vue'
import DesktopReasoningPicker from '@/modules/models/widgets/model-selector/DesktopReasoningPicker.vue'
import { ContentWindowTooltip } from '@/platform/desktop/contentWindowOverlays'
import { useContentWindowScope } from '@/platform/desktop/useContentWindowScope'
import WorkbenchControl from '@/shared/ui/contributions/WorkbenchControl.vue'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import ProviderIcon from '@/shared/ui/icon/ProviderIcon.vue'
import { useModelSelector } from './useModelSelector'

const props = withDefaults(defineProps<{
  busy?: boolean
  clearable?: boolean
  disabled: boolean
  language: BuddyLocale
  models: ReadonlyArray<LocalRuntimeModelOption>
  placement?: 'bottom-start' | 'top-end'
  placeholder?: string
  providers: ReadonlyArray<LocalProvider>
  selectedEffort: BuddyThinkingLevel | null
  selectedModel: LocalRuntimeModelOption | null
  selectedModelId: string | null
  selectedServiceTier: BuddyServiceTier | null
  showFastMode?: boolean
  surface?: 'compact' | 'field'
}>(), {
  busy: false,
  clearable: false,
  placement: 'top-end',
  placeholder: undefined,
  showFastMode: true,
  surface: 'compact',
})

const emit = defineEmits<{
  clearModel: []
  updateEffort: [value: BuddyThinkingLevel | null]
  updateModel: [value: string]
  updateServiceTier: [value: BuddyServiceTier | null]
}>()

const { t } = useBuddyI18n(() => props.language)
const modelLabel = computed(() => {
  if (props.selectedModel)
    return props.selectedModel.displayName
  if (props.selectedModelId !== null)
    return props.placeholder ?? t('desktop.chat.blocker.model.action')
  return props.placeholder ?? t('desktop.chat.noModels')
})
const selectedProviderIconId = computed(() => {
  const model = props.selectedModel
  if (!model)
    return ''
  const provider = props.providers.find(provider => provider.id === model.providerId)
  if (provider?.custom)
    return ''
  return provider?.builtinProviderId ?? model.providerId
})
const { overlayTarget } = useContentWindowScope()
const root = useTemplateRef<HTMLElement>('root')
const popover = useTemplateRef<InstanceType<typeof NPopover>>('popover')
const {
  isOpen,
  activePanel,
  secondaryPanel,
  isMeterDragging,
  effortTransitionDirection,
  canClearModel,
  canOpen,
  controlsDisabled,
  reasoningLevelOptions,
  selectedEffortValue,
  isEffortUnavailable,
  displayedEffort,
  selectedEffortLabel,
  displayedEffortLabel,
  supportsFastMode,
  isFastMode,
  close,
  open,
  toggle,
  clearModel,
  toggleFastMode,
  setPanel,
  toggleSecondaryPanel,
  selectModel,
  selectEffort,
  selectMeterEffort,
  previewMeterEffort,
  updateMeterDragging,
} = useModelSelector(props, root, {
  clearModel: () => emit('clearModel'),
  updateEffort: value => emit('updateEffort', value),
  updateModel: value => emit('updateModel', value),
  updateServiceTier: value => emit('updateServiceTier', value),
})
watch([activePanel, secondaryPanel], () => {
  if (isOpen.value)
    popover.value?.syncPosition()
}, { flush: 'post' })
function selectContributedEffort(value: string) {
  const option = reasoningLevelOptions.value.find(option => option.value === value)
  if (option && !props.disabled)
    selectMeterEffort(option.value)
}
const effortLabel = computed(() => isEffortUnavailable.value && selectedEffortLabel.value
  ? `${selectedEffortLabel.value} (${t('common.unavailable')})`
  : selectedEffortLabel.value)
const modelTriggerLabel = computed(() => effortLabel.value ? `${modelLabel.value} · ${effortLabel.value}` : modelLabel.value)

defineExpose({
  close,
  open,
  toggle,
})
</script>

<template>
  <div ref="root" class="desktop-model-selector" :aria-busy="busy">
    <NPopover
      ref="popover"
      class="buddy-raw-popover"
      raw
      trigger="manual"
      :to="overlayTarget ?? '.buddy-app'"
      :show="isOpen"
      :show-arrow="false"
      :animated="false"
      :placement="placement"
      :theme-overrides="{ space: placement === 'bottom-start' ? '0.55rem' : '0.65rem' }"
    >
      <template #trigger>
        <div
          class="desktop-model-selector__control"
          :class="{ 'is-clearable': canClearModel }"
        >
          <ContentWindowTooltip :disabled="isOpen">
            <template #trigger>
              <div
                class="desktop-model-selector__trigger"
                :class="[`is-${surface}`, { 'is-fast': isFastMode }]"
                role="group"
                :aria-label="modelTriggerLabel"
              >
                <button
                  class="desktop-model-selector__model-button"
                  type="button"
                  aria-haspopup="menu"
                  :aria-label="modelLabel"
                  :aria-expanded="isOpen && activePanel === 'advanced'"
                  :disabled="!canOpen"
                  @click="toggle('advanced')"
                >
                  <ProviderIcon class="desktop-model-selector__compact-icon" :provider-id="selectedProviderIconId" />
                  <DesktopIcon v-if="isFastMode" class="desktop-model-selector__flash" :component="Flash20Filled" />
                  <DesktopIcon v-if="isEffortUnavailable" class="desktop-model-selector__warning" :component="Warning16Regular" />
                  <span class="desktop-model-selector__model">
                    {{ modelLabel }}
                  </span>
                </button>
                <template v-if="selectedEffortLabel">
                  <span class="desktop-model-selector__separator" aria-hidden="true">·</span>
                  <button
                    class="desktop-model-selector__effort"
                    type="button"
                    aria-haspopup="menu"
                    :aria-label="`${t('desktop.chat.effort')} · ${effortLabel}`"
                    :aria-expanded="isOpen && activePanel === 'main'"
                    :disabled="!canOpen"
                    @click="toggle('main')"
                  >
                    {{ effortLabel }}
                  </button>
                </template>
              </div>
            </template>
            {{ modelTriggerLabel }}
          </ContentWindowTooltip>
          <button
            v-if="canClearModel"
            class="desktop-model-selector__clear"
            type="button"
            :aria-label="t('desktop.chat.clearModel')"
            @click="clearModel"
          >
            <DesktopIcon :component="DismissCircle16Filled" />
          </button>
        </div>
      </template>

      <div
        class="desktop-model-selector__popover"
        :class="`is-${placement}`"
        :aria-busy="busy"
        @pointerdown.stop
      >
        <section
          v-if="activePanel === 'main'"
          class="desktop-model-selector__panel desktop-model-selector__panel--spell"
        >
          <div class="desktop-model-selector__panel-heading">
            <button
              class="desktop-model-selector__advanced"
              type="button"
              @click="setPanel('advanced')"
            >
              <span>{{ t('desktop.chat.advanced') }}</span>
              <DesktopIcon :component="ChevronRight16Regular" />
            </button>
            <span class="desktop-model-selector__heading-status">
              <Transition name="desktop-model-selector__status" mode="out-in">
                <span
                  v-if="isMeterDragging"
                  key="reasoning-level"
                  class="desktop-model-selector__dragging-effort"
                  :class="`is-${effortTransitionDirection}`"
                >
                  <Transition :name="`desktop-model-selector__effort-${effortTransitionDirection}`">
                    <span
                      :key="displayedEffort ?? 'none'"
                      class="desktop-model-selector__dragging-effort-label"
                    >
                      {{ displayedEffortLabel }}
                    </span>
                  </Transition>
                </span>
                <button
                  v-else-if="supportsFastMode"
                  key="fast-toggle"
                  class="desktop-model-selector__fast-toggle"
                  :class="{ 'is-active': isFastMode }"
                  type="button"
                  :disabled="controlsDisabled"
                  role="switch"
                  :aria-checked="isFastMode"
                  :aria-label="t('desktop.chat.fastMode')"
                  @click="toggleFastMode"
                >
                  <DesktopIcon :component="Flash20Filled" />
                </button>
              </Transition>
            </span>
          </div>

          <div v-if="reasoningLevelOptions.length" class="desktop-model-selector__spell">
            <WorkbenchControl target="model.reasoning" :context-key="selectedModelId ?? ''" :value="selectedEffortValue" :options="reasoningLevelOptions" :disabled="controlsDisabled" @change="selectContributedEffort" @dismiss="close">
              <DesktopReasoningPicker
                v-if="isEffortUnavailable"
                :disabled="controlsDisabled"
                :language="language"
                :options="reasoningLevelOptions"
                :selected-effort="selectedEffortValue"
                @select="selectEffort"
              />
              <DesktopReasoningMeter
                v-else
                :disabled="controlsDisabled"
                :fast="isFastMode"
                :label="t('desktop.chat.effort')"
                :options="reasoningLevelOptions"
                :selected-effort="selectedEffortValue"
                @dragging="updateMeterDragging"
                @preview="previewMeterEffort"
                @select="selectMeterEffort"
              />
            </WorkbenchControl>
          </div>
          <div v-else class="desktop-model-selector__no-reasoning">
            {{ t('desktop.chat.noReasoningLevels') }}
          </div>
        </section>

        <section
          v-else-if="activePanel === 'advanced'"
          class="desktop-model-selector__panel desktop-model-selector__panel--advanced"
          role="menu"
        >
          <button class="desktop-model-selector__back" type="button" @click="setPanel('main')">
            <DesktopIcon :component="ChevronLeft16Regular" />
            <span>{{ t('desktop.chat.advanced') }}</span>
          </button>
          <span class="desktop-model-selector__divider" />
          <button
            class="desktop-model-selector__item"
            :class="{ 'is-active': secondaryPanel === 'model' }"
            type="button"
            @click="toggleSecondaryPanel('model')"
          >
            <span>{{ t('desktop.chat.model') }}</span>
            <strong>{{ modelLabel }}</strong>
            <DesktopIcon :component="ChevronRight16Regular" />
          </button>
          <button
            v-if="reasoningLevelOptions.length"
            class="desktop-model-selector__item"
            :class="{ 'is-active': secondaryPanel === 'reasoning' }"
            type="button"
            @click="toggleSecondaryPanel('reasoning')"
          >
            <span>{{ t('desktop.chat.effort') }}</span>
            <strong>{{ effortLabel }}</strong>
            <DesktopIcon :component="ChevronRight16Regular" />
          </button>
          <button
            v-if="supportsFastMode"
            class="desktop-model-selector__item"
            :class="{ 'is-fast': isFastMode }"
            type="button"
            role="menuitemcheckbox"
            :disabled="controlsDisabled"
            :aria-checked="isFastMode"
            @click="toggleFastMode"
          >
            <span>{{ t('desktop.chat.speed') }}</span>
            <strong>{{ t(isFastMode ? 'desktop.chat.fastMode' : 'desktop.chat.standardSpeed') }}</strong>
            <DesktopIcon :component="Flash20Filled" />
          </button>
        </section>

        <WorkbenchControl v-if="activePanel === 'advanced' && secondaryPanel === 'reasoning'" target="model.reasoning" :context-key="selectedModelId ?? ''" :value="selectedEffortValue" :options="reasoningLevelOptions" :disabled="controlsDisabled" @change="selectContributedEffort" @dismiss="close">
          <DesktopReasoningPicker
            :disabled="controlsDisabled"
            :language="language"
            :options="reasoningLevelOptions"
            :selected-effort="selectedEffortValue"
            @select="selectEffort"
          />
        </WorkbenchControl>

        <DesktopModelPicker
          v-else-if="activePanel === 'advanced' && secondaryPanel === 'model'"
          :disabled="controlsDisabled"
          :language="language"
          :models="models"
          :providers="providers"
          :selected-model-id="selectedModelId"
          @select="selectModel"
        />
      </div>
    </NPopover>
  </div>
</template>

<style scoped lang="scss">
.desktop-model-selector {
  position: relative;
  min-width: 0;
}

.desktop-model-selector__control {
  position: relative;
  min-width: 0;

  &.is-clearable {
    --model-trigger-padding-right: 2rem;
  }

  &.is-clearable .desktop-model-selector__trigger.is-field {
    padding-right: 2rem;
  }

  &.is-clearable:hover .desktop-model-selector__clear,
  &.is-clearable:has(.desktop-model-selector__clear:focus-visible) .desktop-model-selector__clear {
    opacity: 1;
    pointer-events: auto;
  }
}

.desktop-model-selector__trigger {
  display: inline-flex;
  min-width: 0;
  max-width: var(--composer-model-max-width, 22rem);
  height: var(--buddy-composer-control-height);
  align-items: center;
  gap: 0.35rem;
  border: 0;
  border-radius: var(--buddy-composer-control-radius);
  background: transparent;
  color: var(--buddy-text-secondary);
  font: inherit;
  font-size: 0.78rem;
  padding: 0 0.45rem 0 0.55rem;
  transition:
    background-color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing),
    color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing);

  &.is-compact {
    position: relative;
    width: var(--composer-model-width, auto);
    justify-content: center;
    gap: var(--composer-model-gap, 0.35rem);
    padding-left: var(--composer-model-padding, 0.55rem);
    padding-right: var(--composer-model-padding, var(--model-trigger-padding-right, 0.45rem));
    font-size: var(--composer-toolbar-font-size, 0.78rem);
  }

  &.is-fast {
    color: var(--buddy-accent-text);
  }

  &.is-field {
    width: 100%;
    max-width: none;
    height: 2.25rem;
    border: 1px solid var(--buddy-border-subtle);
    border-radius: 0.5rem;
    background: var(--buddy-surface-raised);
    padding-inline: 0.7rem 0.55rem;
  }
}

.desktop-model-selector__model-button,
.desktop-model-selector__effort {
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: var(--buddy-composer-control-radius);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;

  &:enabled:hover,
  &:focus-visible {
    background: var(--buddy-accent-surface-subtle);
    color: var(--buddy-text-strong);
  }

  &[aria-expanded='true'] {
    background: var(--buddy-accent-surface);
    color: var(--buddy-text-strong);
  }

  &:focus-visible {
    outline: 2px solid var(--buddy-focus-ring);
    outline-offset: -2px;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
}

.desktop-model-selector__model-button {
  display: flex;
  flex: auto;
  min-width: 0;
  align-items: center;
  gap: inherit;
}

.is-compact .desktop-model-selector__model-button {
  justify-content: center;
}

.desktop-model-selector__compact-icon {
  display: var(--composer-model-icon-display, none);
  width: 18px;
  height: 18px;
  flex: none;
  color: inherit;
}

.desktop-model-selector__model {
  display: var(--composer-model-label-display, inline);
  min-width: 0;
  overflow: hidden;
  font-weight: var(--composer-model-font-weight, 650);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.desktop-model-selector__effort,
.desktop-model-selector__separator {
  display: var(--composer-effort-display, inline);
  flex: none;
  color: var(--buddy-text-muted);
  font-size: var(--composer-effort-font-size, inherit);
  white-space: nowrap;
}

.desktop-model-selector__flash,
.desktop-model-selector__warning {
  position: var(--composer-model-badge-position, static);
  inset: var(--composer-model-badge-inset, auto);
  flex: none;
  font-size: var(--composer-model-badge-size, 1em);
}

.desktop-model-selector__flash {
  color: #3b82f6;
}

.desktop-model-selector__warning {
  color: var(--buddy-status-warning-text);
}

.desktop-model-selector__clear {
  position: absolute;
  top: 50%;
  right: 0.25rem;
  z-index: 1;
  display: grid;
  width: 1.5rem;
  height: 1.5rem;
  place-items: center;
  border: 0;
  border-radius: 0.375rem;
  background: transparent;
  color: var(--buddy-text-muted);
  cursor: pointer;
  opacity: 0;
  padding: 0;
  pointer-events: none;
  transform: translateY(-50%);
  transition: opacity 80ms ease;

  &:hover,
  &:focus-visible {
    background: var(--buddy-state-hover);
    color: var(--buddy-text-secondary);
    outline: 0;
  }
}

.desktop-model-selector__popover {
  --desktop-model-popover-radius: var(--buddy-menu-radius);

  display: flex;
  max-width: calc(100vw - 3rem);
  flex-direction: row-reverse;
  align-items: flex-end;
  gap: 0.5rem;

  &.is-bottom-start {
    flex-direction: row;
    align-items: flex-start;
  }
}

.desktop-model-selector__panel {
  flex: none;
  overflow: hidden;
  width: min(17rem, calc(100vw - 2rem));
  border: 1px solid var(--buddy-border-subtle);
  border-radius: var(--desktop-model-popover-radius);
  background: var(--buddy-surface-raised);
  box-shadow: var(--buddy-shadow-overlay);
  padding: 0.375rem;
}

.desktop-model-selector__panel--spell {
  --desktop-model-spell-glow:
    radial-gradient(ellipse at 42% 50%, rgb(59 130 246 / 18%), transparent 43%),
    radial-gradient(ellipse at 70% 50%, rgb(53 83 165 / 14%), transparent 46%);

  position: relative;
  background: linear-gradient(145deg, #fff, color-mix(in srgb, var(--buddy-surface-raised) 94%, #f0f6ff));
  padding: 0.375rem 0.5rem 0.5rem;
}

:global(:root[data-buddy-theme='dark'] .desktop-model-selector__panel--spell) {
  --desktop-model-spell-glow:
    radial-gradient(ellipse at 42% 50%, rgb(59 130 246 / 20%), transparent 43%),
    radial-gradient(ellipse at 72% 50%, rgb(51 80 174 / 24%), transparent 48%);

  border-color: rgb(255 255 255 / 13%);
  background: linear-gradient(145deg, #20242c, #171a21 76%);
  box-shadow:
    0 1px 2px rgb(0 0 0 / 28%),
    0 10px 24px rgb(0 0 0 / 36%);
}

.desktop-model-selector__panel--spell::after {
  position: absolute;
  right: 0.75rem;
  bottom: -1.4rem;
  left: 0.75rem;
  height: 2.7rem;
  border-radius: 50%;
  background: var(--desktop-model-spell-glow);
  content: '';
  filter: blur(0.75rem);
  pointer-events: none;
}

.desktop-model-selector__panel-heading {
  display: flex;
  min-height: var(--buddy-menu-row-height);
  align-items: center;
  justify-content: space-between;
}

.desktop-model-selector__heading-status {
  display: grid;
  min-width: 1.75rem;
  min-height: 1.75rem;
  align-items: center;
  justify-items: end;
}

.desktop-model-selector__dragging-effort {
  display: grid;
  color: var(--buddy-text-secondary);
  font-size: 0.76rem;
  line-height: 1;
  padding-inline: 0.4rem;
}

.desktop-model-selector__dragging-effort-label {
  grid-area: 1 / 1;
  justify-self: end;
  white-space: nowrap;
}

.desktop-model-selector__effort-increasing-enter-active,
.desktop-model-selector__effort-increasing-leave-active,
.desktop-model-selector__effort-decreasing-enter-active,
.desktop-model-selector__effort-decreasing-leave-active {
  transition:
    filter 100ms ease,
    opacity 90ms ease,
    transform 120ms cubic-bezier(0.2, 0.8, 0.2, 1);
  will-change: filter, opacity, transform;
}

.desktop-model-selector__effort-increasing-enter-from,
.desktop-model-selector__effort-decreasing-leave-to {
  filter: blur(1px);
  opacity: 0;
  transform: translateX(-0.22rem);
}

.desktop-model-selector__effort-increasing-leave-to,
.desktop-model-selector__effort-decreasing-enter-from {
  filter: blur(1px);
  opacity: 0;
  transform: translateX(0.22rem);
}

.desktop-model-selector__status-enter-active,
.desktop-model-selector__status-leave-active {
  transition:
    opacity 90ms ease,
    transform 120ms ease;
}

.desktop-model-selector__status-enter-from {
  opacity: 0;
  transform: translateY(0.2rem);
}

.desktop-model-selector__status-leave-to {
  opacity: 0;
  transform: translateY(-0.2rem);
}

@media (prefers-reduced-motion: reduce) {
  .desktop-model-selector__effort-increasing-enter-active,
  .desktop-model-selector__effort-increasing-leave-active,
  .desktop-model-selector__effort-decreasing-enter-active,
  .desktop-model-selector__effort-decreasing-leave-active {
    transition: none;
  }
}

.desktop-model-selector__advanced,
.desktop-model-selector__back {
  display: inline-flex;
  min-width: 3rem;
  height: 1.75rem;
  align-items: center;
  justify-content: center;
  gap: 0;
  border: 0;
  border-radius: var(--buddy-menu-item-radius);
  background: transparent;
  color: var(--buddy-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 0.74rem;
  line-height: 1;
  padding: 0.25rem 0.3rem;
}

.desktop-model-selector__advanced :deep(.n-icon),
.desktop-model-selector__back :deep(.n-icon) {
  flex: none;
  font-size: 1rem;
  margin-inline: -0.125rem;
  transform: translateY(-0.04rem);
}

.desktop-model-selector__advanced:hover,
.desktop-model-selector__advanced:focus-visible,
.desktop-model-selector__back:hover,
.desktop-model-selector__back:focus-visible {
  background: var(--buddy-state-hover);
  color: var(--buddy-text-strong);
  outline: 0;
}

.desktop-model-selector__fast-toggle {
  display: grid;
  width: 1.75rem;
  height: 1.75rem;
  place-items: center;
  border: 0;
  border-radius: var(--buddy-icon-button-radius);
  background: transparent;
  color: var(--buddy-text-muted);
  cursor: pointer;
  padding: 0;
  transition:
    background-color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing),
    color var(--buddy-motion-state-duration) var(--buddy-motion-state-easing);
}

.desktop-model-selector__fast-toggle:hover,
.desktop-model-selector__fast-toggle:focus-visible {
  background: var(--buddy-state-hover);
  color: var(--buddy-text-strong);
  outline: 0;
}

.desktop-model-selector__fast-toggle.is-active {
  background: color-mix(in srgb, #3b82f6 14%, transparent);
  color: #3b82f6;
  filter: drop-shadow(0 0 0.35rem color-mix(in srgb, #3b82f6 44%, transparent));
}

.desktop-model-selector__fast-toggle:disabled,
.desktop-model-selector__item:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.desktop-model-selector__spell {
  position: relative;
  z-index: 1;
}

.desktop-model-selector__no-reasoning {
  color: var(--buddy-text-muted);
  font-size: 0.72rem;
  padding: 0.55rem 0.35rem 0.45rem;
}

.desktop-model-selector__panel--advanced {
  display: grid;
  gap: var(--buddy-menu-row-gap);
}

.desktop-model-selector__back {
  justify-content: flex-start;
  justify-self: start;
  padding-inline: 0.15rem 0.45rem;
}

.desktop-model-selector__divider {
  height: 1px;
  margin: 0 0.2rem 0.125rem;
  background: var(--buddy-border-subtle);
}

.desktop-model-selector__item {
  display: grid;
  min-width: 0;
  min-height: var(--buddy-menu-row-height);
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  border: 0;
  border-radius: var(--buddy-menu-item-radius);
  background: transparent;
  color: var(--buddy-text-strong);
  cursor: pointer;
  font: inherit;
  padding: 0.3rem 0.5rem;
  text-align: left;

  &:hover,
  &:focus-visible,
  &.is-active {
    background: var(--buddy-state-hover);
    outline: 0;
  }

  > span {
    flex: none;
    font-size: 0.76rem;
    white-space: nowrap;
  }

  > strong {
    overflow: hidden;
    color: var(--buddy-text-secondary);
    font-size: 0.76rem;
    font-weight: 500;
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  > :deep(.n-icon) {
    color: var(--buddy-text-muted);
  }

  &.is-fast > :deep(.n-icon) {
    color: #3b82f6;
  }
}

@media (max-width: 680px) {
  .desktop-model-selector__popover {
    max-width: calc(100vw - 1.5rem);
    overflow-x: auto;
  }
}
</style>
