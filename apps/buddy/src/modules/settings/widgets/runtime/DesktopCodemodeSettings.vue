<script setup lang="ts">
import type { LocalRuntimeModelOption } from '@buddy-shared/providers/providerApi'
import type { CodemodeMode, CodemodeWorkerLimit, RuntimePreferences } from '@buddy-shared/runtime/runtimePreferences'
import type { ApplicationSettingsProps } from '../app/typing'
import { DEFAULT_CODEMODE_WORKER_LIMIT } from '@buddy-shared/runtime/runtimePreferences'
import { NInputNumber, NSelect, useMessage } from 'naive-ui'
import { computed, shallowRef } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { classifierSupportsImageInput } from '@/modules/models'
import DesktopRiskConfirmationDialog from '@/shared/ui/confirmation/DesktopRiskConfirmationDialog.vue'
import DesktopSegmentedControl from '@/shared/ui/segmented-control/DesktopSegmentedControl.vue'
import { useSettingMutation } from '../../state/useSettingMutation'
import DesktopSettingRow from '../shared/DesktopSettingRow.vue'

type Field = 'codemode' | 'codemodeWorkerLimit' | 'codemodeOverflow' | 'codemodeClassifierModel' | 'codemodeTextModel'
type LimitMode = 'limited' | 'unlimited'
const props = defineProps<ApplicationSettingsProps>()
const MODEL_OPTION_SEPARATOR = '\0'

function modelOptionKey(providerId: string, modelId: string): string {
  return `${providerId}${MODEL_OPTION_SEPARATOR}${modelId}`
}

function parseModelOptionKey(key: string): { providerId: string, modelId: string } | null {
  const separator = key.indexOf(MODEL_OPTION_SEPARATOR)
  if (separator <= 0 || separator >= key.length - 1)
    return null
  return {
    providerId: key.slice(0, separator),
    modelId: key.slice(separator + 1),
  }
}

const { t } = useBuddyI18n(() => props.language)
const message = useMessage()
const { pending, save } = useSettingMutation<Field>(patch => props.updateSettings(patch), () => message.error(t('desktop.settings.saveFailed')))
const confirming = shallowRef(false)
const pendingLimit = shallowRef<CodemodeWorkerLimit | null>(null)
const limit = computed(() => pendingLimit.value ?? props.config?.runtime.codemodeWorkerLimit ?? DEFAULT_CODEMODE_WORKER_LIMIT)
const limitMode = computed<LimitMode>(() => limit.value === 'unlimited' ? 'unlimited' : 'limited')
const count = computed(() => typeof limit.value === 'number' ? limit.value : DEFAULT_CODEMODE_WORKER_LIMIT)
const limitModes = computed(() => [
  { label: t('desktop.settings.runtime.codemodeLimited'), value: 'limited' as const },
  { label: t('desktop.settings.runtime.codemodeUnlimited'), value: 'unlimited' as const },
])
const codemodeOptions = computed(() => [
  { label: t('desktop.settings.runtime.codemodeOff'), value: 'off' as const },
  { label: t('desktop.settings.runtime.codemodeOn'), value: 'on' as const },
  { label: t('desktop.settings.runtime.codemodeOnly'), value: 'only' as const },
])
const description = computed(() => {
  const descriptions = {
    off: 'desktop.settings.runtime.codemodeOffDescription',
    on: 'desktop.settings.runtime.codemodeOnDescription',
    only: 'desktop.settings.runtime.codemodeOnlyDescription',
  } as const
  return `${t(descriptions[props.config?.runtime.codemode ?? 'on'])} ${t('desktop.settings.runtime.codemodeApplyNextRun')}`
})
const overflowModes = computed(() => [
  { label: t('desktop.settings.runtime.codemodeWait'), value: 'wait' as const },
  { label: t('desktop.settings.runtime.codemodeReject'), value: 'reject' as const },
])
const confirmation = computed(() => ({
  title: t('desktop.settings.runtime.codemodeUnlimitedTitle'),
  description: t('desktop.settings.runtime.codemodeUnlimitedDescription'),
  acknowledgement: t('desktop.settings.runtime.codemodeUnlimitedAcknowledgement'),
  confirmLabel: t('desktop.settings.runtime.codemodeUnlimitedConfirm'),
  cancelLabel: t('common.cancel'),
}))

async function updateLimit(value: CodemodeWorkerLimit) {
  if (pending.value.has('codemodeWorkerLimit') || value === props.config?.runtime.codemodeWorkerLimit)
    return
  pendingLimit.value = value
  try {
    await save('codemodeWorkerLimit', { runtime: { codemodeWorkerLimit: value } })
  }
  finally {
    pendingLimit.value = null
  }
}

function updateMode(value: LimitMode) {
  if (value === limitMode.value || pending.value.has('codemodeWorkerLimit'))
    return
  if (value === 'unlimited')
    confirming.value = true
  else
    void updateLimit(DEFAULT_CODEMODE_WORKER_LIMIT)
}

function updateCount(value: number | null) {
  if (value !== null)
    void updateLimit(value)
}

function updateOverflow(value: RuntimePreferences['codemodeOverflow']) {
  void save('codemodeOverflow', { runtime: { codemodeOverflow: value } })
}

function updateCodemode(value: CodemodeMode) {
  void save('codemode', { runtime: { codemode: value } })
}

const configuredClassifier = computed(() => props.config?.runtime.codemodeClassifierModel ?? null)
const classifierValue = computed(() => {
  const configured = configuredClassifier.value
  return configured ? modelOptionKey(configured.providerId, configured.modelId) : null
})
const catalogLoading = computed(() => props.providerSettings?.isLoadingModelCatalog.value === true)
const catalogError = computed(() => Boolean(props.providerSettings?.modelProviderError?.value))
const catalogReady = computed(() => {
  const settings = props.providerSettings
  return Boolean(settings && !settings.isLoadingModelCatalog.value && !catalogError.value)
})
const classifierDisabled = computed(() => !props.providerSettings || catalogLoading.value || catalogError.value || pending.value.has('codemodeClassifierModel'))
// `models` only exposes chat models. Classifier candidates live on the full registered catalog.
const availableClassifiers = computed(() => {
  const settings = props.providerSettings
  if (!settings || catalogError.value)
    return []
  const providers = new Map(settings.providers.value.map(provider => [provider.id, provider]))
  return settings.registeredModels.value.flatMap((model) => {
    const provider = providers.get(model.providerId)
    if (!provider?.enabled || provider.status !== 'available' || model.type !== 'classifier' || !model.enabled || !model.available)
      return []
    return [{ provider, model, key: modelOptionKey(model.providerId, model.modelId) }]
  })
})
const classifierUnavailable = computed(() => {
  const key = classifierValue.value
  if (!configuredClassifier.value || !key || !catalogReady.value)
    return false
  return !availableClassifiers.value.some(item => item.key === key)
})
const classifierEmpty = computed(() => catalogReady.value && availableClassifiers.value.length === 0)

function classifierOptionLabel(providerName: string, model: LocalRuntimeModelOption): string {
  const image = classifierSupportsImageInput(model)
    ? ` · ${t('desktop.settings.runtime.codemodeClassifierModelImageSupport')}`
    : ''
  return `${providerName} · ${model.displayName}${image}`
}

const classifierSelectOptions = computed(() => {
  const options: { label: string, value: string, disabled?: boolean }[] = availableClassifiers.value.map(item => ({
    label: classifierOptionLabel(item.provider.displayName, item.model),
    value: item.key,
  }))
  const configured = configuredClassifier.value
  const key = classifierValue.value
  if (configured && key && !availableClassifiers.value.some(item => item.key === key)) {
    options.unshift({
      label: `${configured.providerId} / ${configured.modelId}`,
      value: key,
      disabled: true,
    })
  }
  return options
})

function updateClassifierModel(value: string | null) {
  if (pending.value.has('codemodeClassifierModel'))
    return
  if (!value) {
    if (configuredClassifier.value === null)
      return
    void save('codemodeClassifierModel', { runtime: { codemodeClassifierModel: null } })
    return
  }
  const parsed = parseModelOptionKey(value)
  const chosen = parsed
    ? availableClassifiers.value.find(item => item.model.providerId === parsed.providerId && item.model.modelId === parsed.modelId)
    : undefined
  if (!parsed || !chosen)
    return
  const current = configuredClassifier.value
  if (current?.providerId === parsed.providerId && current.modelId === parsed.modelId)
    return
  void save('codemodeClassifierModel', {
    runtime: { codemodeClassifierModel: { providerId: parsed.providerId, modelId: parsed.modelId } },
  })
}

const configuredTextModel = computed(() => props.config?.runtime.codemodeTextModel ?? null)
const textModelValue = computed(() => {
  const configured = configuredTextModel.value
  return configured ? modelOptionKey(configured.providerId, configured.modelId) : null
})
const textModelDisabled = computed(() => !props.providerSettings || catalogLoading.value || catalogError.value || pending.value.has('codemodeTextModel'))
const availableTextModels = computed(() => {
  const settings = props.providerSettings
  if (!settings || catalogError.value)
    return []
  const providers = new Map(settings.providers.value.map(provider => [provider.id, provider]))
  return settings.registeredModels.value.flatMap((model) => {
    const provider = providers.get(model.providerId)
    if (!provider?.enabled || provider.status !== 'available' || model.type !== 'chat' || !model.enabled || !model.available)
      return []
    return [{ provider, model, key: modelOptionKey(model.providerId, model.modelId) }]
  })
})
const textModelUnavailable = computed(() => {
  const key = textModelValue.value
  if (!configuredTextModel.value || !key || !catalogReady.value)
    return false
  return !availableTextModels.value.some(item => item.key === key)
})
const textModelEmpty = computed(() => catalogReady.value && availableTextModels.value.length === 0)
const textModelSelectOptions = computed(() => {
  const options: { label: string, value: string, disabled?: boolean }[] = availableTextModels.value.map(item => ({
    label: `${item.provider.displayName} · ${item.model.displayName}`,
    value: item.key,
  }))
  const configured = configuredTextModel.value
  const key = textModelValue.value
  if (configured && key && !availableTextModels.value.some(item => item.key === key)) {
    options.unshift({
      label: `${configured.providerId} / ${configured.modelId}`,
      value: key,
      disabled: true,
    })
  }
  return options
})

function updateTextModel(value: string | null) {
  if (pending.value.has('codemodeTextModel'))
    return
  if (!value) {
    if (configuredTextModel.value === null)
      return
    void save('codemodeTextModel', { runtime: { codemodeTextModel: null } })
    return
  }
  const parsed = parseModelOptionKey(value)
  const chosen = parsed
    ? availableTextModels.value.find(item => item.model.providerId === parsed.providerId && item.model.modelId === parsed.modelId)
    : undefined
  if (!parsed || !chosen)
    return
  const current = configuredTextModel.value
  if (current?.providerId === parsed.providerId && current.modelId === parsed.modelId)
    return
  void save('codemodeTextModel', {
    runtime: { codemodeTextModel: { providerId: parsed.providerId, modelId: parsed.modelId } },
  })
}
</script>

<template>
  <template v-if="config">
    <DesktopSettingRow v-slot="{ controlAttrs }" :label="t('desktop.settings.runtime.codemode')" :description="description" toggle data-testid="codemode-setting">
      <DesktopSegmentedControl v-bind="controlAttrs" :model-value="config.runtime.codemode" :options="codemodeOptions" :disabled="pending.has('codemode')" @update:model-value="updateCodemode" />
    </DesktopSettingRow>
    <template v-if="config.runtime.codemode !== 'off'">
      <DesktopSettingRow v-slot="{ controlAttrs }" :label="t('desktop.settings.runtime.codemodeConcurrency')" :description="t('desktop.settings.runtime.codemodeConcurrencyDescription')" toggle data-testid="codemode-concurrency-setting">
        <DesktopSegmentedControl v-bind="controlAttrs" :model-value="limitMode" :options="limitModes" :disabled="pending.has('codemodeWorkerLimit')" @update:model-value="updateMode" />
      </DesktopSettingRow>
      <DesktopSettingRow v-if="limitMode === 'limited'" v-slot="{ controlAttrs }" :label="t('desktop.settings.runtime.codemodeWorkerLimit')" :description="t('desktop.settings.runtime.codemodeWorkerLimitDescription')" toggle data-testid="codemode-worker-limit-setting">
        <NInputNumber v-bind="controlAttrs" class="w-32" :value="count" :min="1" :max="Number.MAX_SAFE_INTEGER" :precision="0" :update-value-on-input="false" :disabled="pending.has('codemodeWorkerLimit')" @update:value="updateCount" />
      </DesktopSettingRow>
      <DesktopSettingRow v-if="limitMode === 'limited'" v-slot="{ controlAttrs }" :label="t('desktop.settings.runtime.codemodeOverflow')" :description="t('desktop.settings.runtime.codemodeOverflowDescription')" toggle data-testid="codemode-overflow-setting">
        <DesktopSegmentedControl v-bind="controlAttrs" :model-value="config.runtime.codemodeOverflow" :options="overflowModes" :disabled="pending.has('codemodeOverflow')" @update:model-value="updateOverflow" />
      </DesktopSettingRow>
      <DesktopSettingRow data-testid="codemode-classifier-model-setting" :label="t('desktop.settings.runtime.codemodeClassifierModel')" :description="t('desktop.settings.runtime.codemodeClassifierModelDescription')">
        <template #default="{ controlAttrs }">
          <NSelect
            v-bind="controlAttrs"
            :value="classifierValue"
            :options="classifierSelectOptions"
            :placeholder="t('desktop.settings.runtime.codemodeClassifierModelPlaceholder')"
            :disabled="classifierDisabled"
            :loading="catalogLoading"
            clearable
            @update:value="updateClassifierModel"
          />
        </template>
        <template #hint>
          <p v-if="classifierUnavailable" class="desktop-codemode-classifier__notice" data-testid="codemode-classifier-unavailable" role="status">
            {{ t('desktop.settings.runtime.codemodeClassifierModelUnavailable') }}
          </p>
          <p v-if="classifierEmpty" class="desktop-codemode-classifier__empty" data-testid="codemode-classifier-empty">
            {{ t('desktop.settings.runtime.codemodeClassifierModelEmpty') }}
          </p>
        </template>
      </DesktopSettingRow>
      <DesktopSettingRow data-testid="codemode-text-model-setting" :label="t('desktop.settings.runtime.codemodeTextModel')" :description="t('desktop.settings.runtime.codemodeTextModelDescription')">
        <template #default="{ controlAttrs }">
          <NSelect
            v-bind="controlAttrs"
            :value="textModelValue"
            :options="textModelSelectOptions"
            :placeholder="t('desktop.settings.runtime.codemodeTextModelPlaceholder')"
            :disabled="textModelDisabled"
            :loading="catalogLoading"
            clearable
            @update:value="updateTextModel"
          />
        </template>
        <template #hint>
          <p v-if="textModelUnavailable" class="desktop-codemode-text__notice" data-testid="codemode-text-unavailable" role="status">
            {{ t('desktop.settings.runtime.codemodeTextModelUnavailable') }}
          </p>
          <p v-if="textModelEmpty" class="desktop-codemode-text__empty" data-testid="codemode-text-empty">
            {{ t('desktop.settings.runtime.codemodeTextModelEmpty') }}
          </p>
        </template>
      </DesktopSettingRow>
    </template>
    <DesktopRiskConfirmationDialog v-model:show="confirming" class="desktop-codemode-confirmation" :text="confirmation" @confirm="updateLimit('unlimited')" />
  </template>
</template>

<style scoped>
.desktop-codemode-classifier__notice,
.desktop-codemode-classifier__empty,
.desktop-codemode-text__notice,
.desktop-codemode-text__empty {
  margin: 0.15rem 0 0;
  font-size: 0.7rem;
  line-height: 1.5;
}

.desktop-codemode-classifier__notice,
.desktop-codemode-text__notice {
  color: var(--buddy-status-warning-text);
}

.desktop-codemode-classifier__empty,
.desktop-codemode-text__empty {
  color: var(--buddy-text-secondary);
}
</style>
