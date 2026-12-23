<script setup lang="ts">
import type {
  LexoraConfigPatch,
} from '@buddy-electron/shared/desktopApi'
import type { ApplicationSettingsProps } from './typing'
import { DESKTOP_CHAT_OUTLINE_POSITIONS, DESKTOP_CHAT_READING_WIDTHS } from '@buddy-electron/shared/desktopApi'
import { NSelect, useMessage } from 'naive-ui'
import { computed, shallowRef } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopFileIconSettings from './DesktopFileIconSettings.vue'
import DesktopThemeSettings from './DesktopThemeSettings.vue'
import DesktopTypographySettings from './DesktopTypographySettings.vue'
import DesktopWelcomeSettings from './DesktopWelcomeSettings.vue'

type AppearanceSettingField = 'outlinePosition' | 'readingWidth'

const props = defineProps<ApplicationSettingsProps>()

const { t } = useBuddyI18n(() => props.language)
const message = useMessage()
const pendingFields = shallowRef<ReadonlySet<AppearanceSettingField>>(new Set())
const outlinePositionOptions = computed(() => DESKTOP_CHAT_OUTLINE_POSITIONS.map(position => ({
  label: t(`desktop.settings.outlinePosition.${position}`),
  value: position,
})))

const readingWidthOptions = computed(() => DESKTOP_CHAT_READING_WIDTHS.map(width => ({
  label: t(`desktop.settings.readingWidth.${width}`),
  value: width,
})))

async function updateSetting(field: AppearanceSettingField, patch: LexoraConfigPatch) {
  if (pendingFields.value.has(field))
    return
  pendingFields.value = new Set([...pendingFields.value, field])
  try {
    if (!await props.updateSettings(patch))
      message.error(t('desktop.settings.saveFailed'))
  }
  finally {
    pendingFields.value = new Set([...pendingFields.value].filter(item => item !== field))
  }
}
</script>

<template>
  <section v-if="config" class="desktop-appearance-settings">
    <section class="desktop-appearance-settings__section">
      <h2>{{ t('desktop.settings.applicationAppearance') }}</h2>
      <DesktopThemeSettings :language="language" />
      <DesktopFileIconSettings :language="language" />
    </section>
    <slot name="after-application-appearance" />
    <section class="desktop-appearance-settings__section">
      <h2>{{ t('desktop.settings.conversationAppearance') }}</h2>
      <div class="desktop-appearance-settings__group">
        <div class="desktop-settings-row" data-testid="chat-reading-width" data-settings-target="appearance.readingWidth">
          <div>
            <strong id="chat-reading-width-label">{{ t('desktop.settings.readingWidth') }}</strong>
            <small id="chat-reading-width-description">{{ t('desktop.settings.readingWidthDescription') }}</small>
          </div>
          <div class="desktop-settings-row__control">
            <NSelect
              aria-labelledby="chat-reading-width-label"
              aria-describedby="chat-reading-width-description"
              :options="readingWidthOptions"
              :value="config.desktop.chat.readingWidth"
              :disabled="pendingFields.has('readingWidth')"
              :loading="pendingFields.has('readingWidth')"
              @update:value="updateSetting('readingWidth', { desktop: { chat: { readingWidth: $event } } })"
            />
          </div>
        </div>
        <div class="desktop-settings-row" data-settings-target="appearance.outlinePosition">
          <div>
            <strong>{{ t('desktop.settings.outlinePosition') }}</strong>
            <small>{{ t('desktop.settings.outlinePositionDescription') }}</small>
          </div>
          <div class="desktop-settings-row__control">
            <NSelect
              :options="outlinePositionOptions"
              :value="config.desktop.chat.outlinePosition"
              :disabled="pendingFields.has('outlinePosition')"
              :loading="pendingFields.has('outlinePosition')"
              @update:value="updateSetting('outlinePosition', { desktop: { chat: { outlinePosition: $event } } })"
            />
          </div>
        </div>
      </div>
    </section>
    <DesktopWelcomeSettings v-bind="props" />
    <DesktopTypographySettings v-bind="props" />
  </section>
  <!-- AI identity does not depend on desktop settings; keep it visible while they load. -->
  <slot v-else name="after-application-appearance" />
</template>

<style scoped lang="scss">
.desktop-appearance-settings {
  display: grid;
  gap: 1.8rem;
  container-type: inline-size;
}

.desktop-appearance-settings__section {
  display: grid;
  gap: 0.8rem;
}

.desktop-appearance-settings__section h2 {
  margin: 0;
  font-size: 0.92rem;
}

.desktop-appearance-settings__group {
  overflow: hidden;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: 0.65rem;
  background: var(--buddy-surface-base);
}

.desktop-settings-row {
  display: grid;
  min-height: 4rem;
  grid-template-columns: minmax(0, 1fr) minmax(10rem, 19rem);
  align-items: center;
  gap: 2rem;
  border-bottom: 1px solid var(--buddy-border-subtle);
  padding: 0.75rem 0.9rem;
}

.desktop-settings-row:last-child {
  border-bottom: 0;
}

.desktop-settings-row > div:first-child {
  display: grid;
  gap: 0.25rem;
}

.desktop-settings-row strong {
  color: var(--buddy-text-primary);
  font-size: 0.8rem;
  font-weight: 600;
}

.desktop-settings-row small {
  color: var(--buddy-text-secondary);
  font-size: 0.7rem;
  line-height: 1.5;
}

.desktop-settings-row__control {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  gap: 0.55rem;
}

@container (max-width: 560px) {
  .desktop-settings-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.7rem;
  }

}
</style>
