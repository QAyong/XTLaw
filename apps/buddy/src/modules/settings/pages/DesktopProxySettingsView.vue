<script setup lang="ts">
import { computed, watchPostEffect } from 'vue'
import { useRoute } from 'vue-router'
import DesktopSettingsModuleLayout from '../layouts/DesktopSettingsModuleLayout.vue'
import { useSettingsContext } from '../settingsContext'
import { settingsSearchHighlightClass } from '../state/useSettingsSearchNavigation'
import DesktopProxySettings from '../widgets/app/DesktopProxySettings.vue'

const { applicationSettings } = useSettingsContext()
const { config, settingsError, language, updateSettings } = applicationSettings
const route = useRoute()

// Locate on arrival, after the settings have loaded and the market page has unmounted.
const locateMirrors = computed(() => route.query.target === 'proxy.downloadsEnabled' && !!config.value)
watchPostEffect((cleanup) => {
  if (!locateMirrors.value)
    return
  const target = document.querySelector<HTMLElement>('.desktop-proxy-settings [data-settings-target="proxy.downloadsEnabled"]')
  if (!target)
    return
  target.scrollIntoView?.({ block: 'center' })
  target.classList.add(settingsSearchHighlightClass)
  const timer = setTimeout(() => target.classList.remove(settingsSearchHighlightClass), 1600)
  cleanup(() => {
    clearTimeout(timer)
    target.classList.remove(settingsSearchHighlightClass)
  })
})
</script>

<template>
  <DesktopSettingsModuleLayout>
    <DesktopProxySettings :config="config" :error="settingsError" :language="language" :update-settings="updateSettings" />
  </DesktopSettingsModuleLayout>
</template>
