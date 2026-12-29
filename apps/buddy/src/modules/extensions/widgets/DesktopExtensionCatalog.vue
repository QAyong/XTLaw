<script setup lang="ts">
import type { ExtensionCatalogKind, ExtensionCatalogListing, ExtensionCatalogSnapshot, ExtensionCatalogSource } from '@buddy-shared/extensions/extensionCatalog'
import type { PackMember } from '@buddy-shared/extensions/extensionPacks'
import { connectorSetupState, isBuiltinCapability } from '@buddy-shared/extensions/extensionCapabilities'
import { EXTENSION_CATALOG_KINDS, EXTENSION_CATALOG_SOURCES } from '@buddy-shared/extensions/extensionCatalog'
import { resolvePack } from '@buddy-shared/extensions/extensionPacks'
import { NAlert, NButton, NEmpty, NInput, NSelect, NSpin, NTag } from 'naive-ui'
import { gt } from 'semver'
import { computed, onMounted, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { useSettingsContext } from '@/modules/settings'
import { desktopRouteLocations } from '@/shared/navigation/desktopRoutes'
import { useExtensionContext } from '../extensionContext'
import { extensionLabels } from '../extensionLabels'
import DesktopExtensionCatalogCard from './DesktopExtensionCatalogCard.vue'
import DesktopExtensionCompatibilityHint from './DesktopExtensionCompatibilityHint.vue'
import DesktopExtensionPackCard from './DesktopExtensionPackCard.vue'
import DesktopExtensionPackDetail from './DesktopExtensionPackDetail.vue'

const props = defineProps<{ busy: boolean, snapshot: ExtensionCatalogSnapshot | null, loading: boolean, error: boolean }>()
const emit = defineEmits<{ install: [entry: ExtensionCatalogListing], installPack: [entries: ExtensionCatalogListing[]], applyUpdate: [id: string], configure: [id: string], refresh: [] }>()
const { state, language, capabilityStatus } = useExtensionContext()
const query = shallowRef('')
const category = shallowRef<string | null>(null)
const kind = shallowRef<ExtensionCatalogKind | null>(null)
const source = shallowRef<ExtensionCatalogSource | null>(null)
const en = computed(() => language.value === 'en-US')
const labels = computed(() => extensionLabels(language.value))
const kindOptions = computed(() => EXTENSION_CATALOG_KINDS.map(value => ({ label: labels.value.kinds[value], value })))
const sourceOptions = computed(() => EXTENSION_CATALOG_SOURCES.map(value => ({ label: labels.value.sources[value], value })))
const detailPackId = shallowRef<string | null>(null)
const categories = computed(() => [...new Set(props.snapshot?.plugins.flatMap(item => item.manifest.categories) ?? [])].map(value => ({ label: value, value })))
// A pack keeps no record of its own, so where it stands is read off its members and the installed list on every change.
const installedIds = computed(() => new Set([...state.installed.value, ...state.unavailable.value.filter(item => !item.pending)].map(item => item.manifest.id)))
const packs = computed(() => (props.snapshot?.packs ?? []).filter((pack) => {
  const text = [pack.id, pack.name, pack.description, ...pack.tags].join(' ').toLocaleLowerCase()
  return !category.value && (!kind.value || kind.value === 'pack') && (!source.value || pack.source === source.value) && text.includes(query.value.trim().toLocaleLowerCase())
}).map(pack => resolvePack(pack, props.snapshot?.plugins ?? [], installedIds.value)))
const detailPack = computed(() => packs.value.find(resolved => resolved.pack.id === detailPackId.value) ?? null)
function installPack(entries: ExtensionCatalogListing[]) {
  detailPackId.value = null
  emit('installPack', entries)
}
function installMember(member: PackMember) {
  detailPackId.value = null
  if (member.listing)
    emit('install', member.listing)
}
const plugins = computed(() => (props.snapshot?.plugins ?? []).filter((item) => {
  const { manifest } = item
  const text = [manifest.id, manifest.author, manifest.name, manifest.description, ...manifest.tags].join(' ').toLocaleLowerCase()
  return (!category.value || manifest.categories.includes(category.value)) && (!kind.value || item.kind === kind.value) && (!source.value || item.source === source.value) && text.includes(query.value.trim().toLocaleLowerCase())
}).filter(item => !isBuiltinCapability(item)).map((item) => {
  const installed = state.installed.value.find(next => next.manifest.id === item.manifest.id)
  const retained = state.unavailable.value.find(next => next.manifest.id === item.manifest.id && !next.pending)
  const version = installed?.pending?.manifest.version ?? installed?.manifest.version ?? retained?.manifest.version
  // An installed MCP entry whose connection still lacks its token or sign-in is not finished: the card sends the user to settings.
  const needsSetup = !!installed?.manifest.contributes.mcpConnectors.some(connector => connectorSetupState(connector, capabilityStatus?.connectors.value.find(record => record.id === connector.id)) === 'needs-setup')
  return { ...item, installed, installedVersion: version, needsSetup, available: !version || gt(item.manifest.version, version) }
}))
const initialLoading = computed(() => props.loading && !props.snapshot)
const { applicationSettings } = useSettingsContext()
const router = useRouter()
const downloads = computed(() => applicationSettings.config.value?.downloads)
const mirrorsEnabled = computed(() => downloads.value?.enabled ?? true)
const canEnableMirrors = computed(() => !mirrorsEnabled.value && (downloads.value?.proxies.some(proxy => proxy.enabled) ?? false))
const hasCache = computed(() => props.snapshot?.cachedAt != null)
const noCacheFailure = computed(() => (props.error || !!props.snapshot?.error) && !hasCache.value)
const refreshWarning = computed(() => hasCache.value && !!props.snapshot?.stale && (!!props.snapshot?.error || props.error))
const enablingMirrors = shallowRef(false)
const enableMirrorsFailed = shallowRef(false)
async function enableMirrorsAndRetry() {
  if (enablingMirrors.value)
    return
  enablingMirrors.value = true
  enableMirrorsFailed.value = false
  try {
    if (await applicationSettings.updateSettings({ downloads: { enabled: true } }))
      emit('refresh')
    else
      enableMirrorsFailed.value = true
  }
  finally {
    enablingMirrors.value = false
  }
}
function openNetworkSettings() {
  void router.push({ ...desktopRouteLocations.settings('proxy'), query: { target: 'proxy.downloadsEnabled' } })
}
onMounted(() => void capabilityStatus?.loadConnectors())
</script>

<template>
  <section class="extension-catalog" data-testid="extension-catalog">
    <div class="extension-catalog__search">
      <NInput v-model:value="query" clearable :placeholder="en ? 'Search the market' : '搜索名称、描述或标签'" :aria-label="en ? 'Search the market' : '搜索市场'" />
      <NSelect v-model:value="kind" clearable :options="kindOptions" :placeholder="labels.kindFilter" :aria-label="labels.kindFilter" data-testid="catalog-kind-filter" />
      <NSelect v-model:value="source" clearable :options="sourceOptions" :placeholder="labels.sourceFilter" :aria-label="labels.sourceFilter" data-testid="catalog-source-filter" />
      <NSelect v-if="categories.length" v-model:value="category" clearable :options="categories" :placeholder="en ? 'Category' : '分类'" :aria-label="en ? 'Category' : '分类'" />
      <NButton :loading="loading" @click="emit('refresh')">
        {{ en ? 'Refresh' : '刷新' }}
      </NButton>
    </div>
    <NAlert v-if="noCacheFailure" type="warning" :title="labels.catalogLoadFailed" data-testid="catalog-load-error">
      <div class="extension-catalog__notice">
        <p>{{ mirrorsEnabled ? labels.catalogLoadFailedHint : labels.catalogLoadFailedMirrorsOffHint }}</p>
        <div class="extension-catalog__actions">
          <NButton size="small" :type="canEnableMirrors ? 'default' : 'primary'" :loading="loading" data-testid="catalog-retry" @click="emit('refresh')">
            {{ labels.catalogRetry }}
          </NButton>
          <NButton v-if="canEnableMirrors" size="small" type="primary" :loading="enablingMirrors" data-testid="catalog-enable-mirrors" @click="enableMirrorsAndRetry">
            {{ labels.enableMirrorsRetry }}
          </NButton>
          <NButton size="small" data-testid="catalog-network-settings" @click="openNetworkSettings">
            {{ labels.networkSettings }}
          </NButton>
        </div>
        <p v-if="enableMirrorsFailed" class="text-danger" role="alert">
          {{ labels.enableMirrorsFailed }}
        </p>
      </div>
    </NAlert>
    <NAlert v-if="refreshWarning" type="warning" data-testid="catalog-refresh-warning">
      {{ labels.catalogRefreshFailedHint }}
    </NAlert>
    <NAlert v-if="snapshot?.packsStale" type="warning" data-testid="catalog-packs-warning">
      {{ labels.packsRefreshFailedHint }}
    </NAlert>
    <NAlert v-if="snapshot?.invalidEntries" type="warning">
      {{ en ? 'Some plugin information could not be read. Other plugins remain available.' : '部分插件信息无法读取，其他插件仍可正常使用。' }}
    </NAlert>
    <NSpin :show="initialLoading">
      <div v-if="initialLoading" class="extension-catalog__loading" data-testid="catalog-loading" role="status">
        {{ labels.catalogLoading }}
      </div>
      <NEmpty v-else-if="!plugins.length && !packs.length && !noCacheFailure" class="extension-catalog__empty" :description="en ? 'Nothing to display' : '暂无可展示的内容'" />
      <template v-else>
        <section v-if="packs.length" class="extension-catalog__shelf" data-testid="catalog-packs">
          <header class="extension-catalog__heading">
            <h2>{{ labels.packShelf }}</h2>
            <p>{{ labels.packShelfHint }}</p>
          </header>
          <div class="extension-catalog__grid extension-catalog__grid--packs">
            <DesktopExtensionPackCard v-for="resolved in packs" :key="resolved.pack.id" :resolved="resolved" :language="language" :busy="busy" @install="installPack(resolved.remaining.flatMap(member => member.listing ? [member.listing] : []))" @details="detailPackId = resolved.pack.id" />
          </div>
        </section>
        <section v-if="plugins.length" class="extension-catalog__shelf">
          <header v-if="packs.length" class="extension-catalog__heading">
            <h2>{{ labels.allItems }}</h2>
          </header>
          <div class="extension-catalog__grid">
            <DesktopExtensionCatalogCard v-for="item in plugins" :key="item.manifest.id" :data-catalog-id="item.manifest.id" class="extension-catalog__card" :manifest="item.manifest" :icon-url="item.iconUrl" :repository="item.repository" :kind="item.kind" :source="item.source" :language="language">
              <template #actions>
                <template v-if="item.needsSetup && !item.available">
                  <NTag size="small" :bordered="false" type="warning" data-testid="catalog-needs-setup">
                    {{ labels.setupNeeded }}
                  </NTag>
                  <NButton size="small" type="primary" data-testid="catalog-configure" @click="emit('configure', item.manifest.id)">
                    {{ labels.setupConfigure }}
                  </NButton>
                </template>
                <NButton v-else-if="item.installed?.pending?.manifest.version === item.manifest.version && !item.available" size="small" type="primary" :disabled="busy || !item.compatible || !!item.installed.pending.incompatibility" data-testid="catalog-apply-update" @click="emit('applyUpdate', item.manifest.id)">
                  {{ labels.applyUpdate }}
                </NButton>
                <NButton v-else size="small" :type="item.available ? 'primary' : 'default'" :disabled="busy || !item.compatible || !item.available" @click="emit('install', item)">
                  {{ !item.available ? (en ? 'Installed' : '已安装') : item.installedVersion ? (en ? 'Update' : '更新') : (en ? 'Install' : '安装') }}
                </NButton>
                <DesktopExtensionCompatibilityHint v-if="item.incompatibility" :issue="item.incompatibility" :language="language" />
              </template>
            </DesktopExtensionCatalogCard>
          </div>
        </section>
      </template>
    </NSpin>
    <DesktopExtensionPackDetail v-if="detailPack" :resolved="detailPack" :language="language" :busy="busy" @close="detailPackId = null" @install="installPack(detailPack.remaining.flatMap(member => member.listing ? [member.listing] : []))" @install-member="installMember" />
  </section>
</template>

<style scoped>
.extension-catalog { display: grid; gap: 18px; }
.extension-catalog__search { display: flex; gap: 10px; align-items: center; }
.extension-catalog__search :deep(.n-select) { width: 130px; flex: none; }
.extension-catalog__loading { min-height: 240px; padding-top: 140px; box-sizing: border-box; text-align: center; color: var(--buddy-text-secondary); font-size: 13px; }
.extension-catalog__notice { display: grid; gap: 10px; }
.extension-catalog__notice p { margin: 0; }
.extension-catalog__actions { display: flex; flex-wrap: wrap; gap: 8px; }
.extension-catalog__empty { padding: 100px 0; }
.extension-catalog__shelf { display: grid; gap: 12px; }
.extension-catalog__shelf + .extension-catalog__shelf { margin-top: 28px; }
.extension-catalog__heading { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; }
.extension-catalog__heading h2 { margin: 0; color: var(--buddy-text-strong); font-size: 14px; font-weight: 600; line-height: 1.5; }
.extension-catalog__heading p { margin: 0; color: var(--buddy-text-secondary); font-size: 12px; line-height: 1.5; }
.extension-catalog__grid--packs { grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); }
.extension-catalog__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr)); gap: 12px; }
</style>
