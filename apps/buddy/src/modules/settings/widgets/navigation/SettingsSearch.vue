<script setup lang="ts">
import type { SettingsModuleNode } from '../../model/settingsRegistry'
import type { BuddyLocale } from '@/i18n/buddyI18n'
import { Dismiss16Regular, Search16Regular } from '@vicons/fluent'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'
import { searchSettings } from '../../model/settingsSearch'
import { useSettingsSearchNavigation } from '../../state/useSettingsSearchNavigation'

const props = defineProps<{ language: BuddyLocale, modules: readonly SettingsModuleNode[] }>()
const { t } = useBuddyI18n(() => props.language)
const navigate = useSettingsSearchNavigation()
const input = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const listId = useId()
const query = ref('')
const trimmed = computed(() => query.value.trim())
const results = computed(() => trimmed.value ? searchSettings(props.modules, props.language, trimmed.value) : [])
const active = ref(0)
const mac = /mac/i.test(navigator.platform || navigator.userAgent)
const highlight = computed(() => {
  const words = trimmed.value.split(/\s+/).sort((a, b) => b.length - a.length)
  return new RegExp(`(${words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'iu')
})

watch(results, () => {
  active.value = 0
  if (list.value)
    list.value.scrollTop = 0
})

function clear() {
  query.value = ''
  input.value?.focus()
  nextTick(() => input.value?.closest('nav')?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' }))
}

function choose(index: number) {
  const result = results.value[index]
  if (result) {
    active.value = index
    navigate(result)
  }
}

async function onKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229)
    return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (query.value)
      clear()
    else
      input.value?.blur()
    return
  }
  if (!results.value.length || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key))
    return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Enter') {
    choose(active.value)
    return
  }
  const count = results.value.length
  active.value = (active.value + (event.key === 'ArrowDown' ? 1 : -1) + count) % count
  await nextTick()
  list.value?.children[active.value]?.scrollIntoView?.({ block: 'nearest' })
}

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'f')
    return
  if (!(mac ? event.metaKey : event.ctrlKey) || !input.value?.isConnected || document.querySelector('dialog[open], [aria-modal="true"]'))
    return
  event.preventDefault()
  input.value.focus()
  input.value.select()
})
</script>

<template>
  <div class="search-field">
    <DesktopIcon :component="Search16Regular" />
    <input
      ref="input" v-model="query" role="combobox" autocomplete="off" :spellcheck="false"
      :aria-label="t('desktop.settings.search.placeholder')" :placeholder="t('desktop.settings.search.placeholder')"
      aria-autocomplete="list" :aria-expanded="!!trimmed" :aria-controls="trimmed ? listId : undefined"
      :aria-activedescendant="results.length ? `${listId}-${active}` : undefined" @keydown="onKey"
    >
    <button v-if="query" type="button" :aria-label="t('desktop.settings.search.clear')" @click="clear">
      <DesktopIcon :component="Dismiss16Regular" />
    </button>
    <kbd v-else>{{ mac ? '⌘ F' : 'Ctrl F' }}</kbd>
  </div>
  <slot v-if="!trimmed" />
  <template v-else>
    <div class="summary" role="status">
      {{ results.length ? t('desktop.settings.search.count', { count: results.length }) : t('desktop.settings.search.empty') }}
    </div>
    <div v-if="!results.length" class="empty">
      {{ t('desktop.settings.search.hint') }}
      <button type="button" @click="clear">
        {{ t('desktop.settings.search.clear') }}
      </button>
    </div>
    <div :id="listId" ref="list" class="matches" role="listbox" :aria-label="t('desktop.settings.search.placeholder')">
      <div
        v-for="(result, index) in results" :id="`${listId}-${index}`" :key="result.id"
        role="option" :aria-selected="active === index" @mousedown.prevent @click="choose(index)"
      >
        <span>
          <template v-for="(part, i) in result.title.split(highlight)" :key="i">
            <mark v-if="i % 2">{{ part }}</mark><template v-else>{{ part }}</template>
          </template>
        </span>
        <small>{{ result.path }}</small>
      </div>
    </div>
  </template>
</template>

<style scoped>
.search-field {
  display: flex;
  align-items: center;
  flex: none;
  gap: 0.35rem;
  min-height: 2rem;
  margin: 0.75rem 0.75rem 0;
  padding: 0 0.45rem;
  border: 1px solid var(--buddy-border-subtle);
  border-radius: 0.45rem;
  background: var(--buddy-nav-hover);
  color: var(--buddy-text-secondary);
}
.search-field:focus-within {
  border-color: var(--buddy-focus-ring);
}
input {
  min-width: 0;
  flex: 1;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--buddy-text-primary);
  font-size: var(--buddy-sidebar-item-font-size);
}
input::placeholder, kbd, .summary, small {
  color: var(--buddy-text-secondary);
}
kbd, small, .summary, .empty {
  font: inherit;
  font-size: var(--buddy-sidebar-section-font-size);
}
kbd { white-space: nowrap; }
button {
  display: grid;
  place-items: center;
  min-height: 1.5rem;
  min-width: 1.5rem;
  border: none;
  border-radius: 0.3rem;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.summary { padding: 0.9rem 1.35rem 0.35rem; }
.empty { padding: 0 1.35rem; color: var(--buddy-text-secondary); }
.empty button { margin-top: 0.5rem; color: var(--buddy-text-primary); }
.matches {
  overflow-y: auto;
  flex: 1;
  padding: 0 0.7rem 0.75rem;
}
[role='option'] {
  display: grid;
  gap: 0.12rem;
  padding: 0.45rem 0.65rem;
  border-radius: 0.45rem;
  cursor: pointer;
  overflow-wrap: anywhere;
  color: var(--buddy-text-primary);
  font-size: var(--buddy-sidebar-item-font-size);
  line-height: 1.45;
}
button:hover, [role='option']:hover { background: var(--buddy-nav-hover); }
[aria-selected='true'] {
  background: var(--buddy-nav-selected);
  color: var(--buddy-nav-foreground);
}
mark { background: var(--buddy-accent-surface-subtle); color: inherit; font-weight: 650; }
</style>
