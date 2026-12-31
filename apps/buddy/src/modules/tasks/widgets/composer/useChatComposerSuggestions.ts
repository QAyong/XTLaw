import type { ComputedRef } from 'vue'
import type { UseChatComposerOptions } from './typing'
import type { ChatComposerContextOptions, ChatComposerSessionScope, ChatComposerTrigger, ChatPromptContextOption } from '@/modules/prompt-input'
import { isBrowserTabQuote } from '@buddy-shared/browser/browserTabReference'
import { BUDDY_CHAT_COMMANDS } from '@buddy-shared/conversation/buddyChatCommands'
import { buddyInputMaterialKey, getBuddyInputMaterials } from '@buddy-shared/conversation/buddyInputMaterial'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { useBuddyI18n } from '@/i18n/buddyI18n'
import { chatComposerDocumentToUserContent, createChatComposerSourceOptions, createChatComposerSuggestions, getChatComposerResourceIds, shouldSubmitChatComposerKey } from '@/modules/prompt-input'
import { useWorkbenchCommands } from '@/shared/ui/contributions/workbenchCommands'
import { inputMaterialLabel } from '../../model/materials/inputMaterialView'
import { useBrowserMentions } from './useBrowserMentions'

function directoryPrefix(query: string) {
  return query.slice(0, Math.max(query.lastIndexOf('/'), query.lastIndexOf('\\')) + 1)
}

export function useChatComposerSuggestions(
  options: Pick<UseChatComposerOptions, 'browserMentions' | 'composerContent' | 'deepSearch' | 'draftId' | 'editorKey' | 'isSending' | 'language' | 'loadContextOptions' | 'resources'>,
  onSelect: (option: ChatPromptContextOption | undefined, action?: 'complete' | 'select') => void,
  getImageLabel: (resourceId: string) => string | undefined,
) {
  const commands = useWorkbenchCommands()
  const { t } = useBuddyI18n(options.language)
  const contextOptions = shallowRef<ChatComposerContextOptions>({ files: [], skills: [] })
  const activeTrigger = shallowRef<ChatComposerTrigger | null>(null)
  const activeSuggestionIndex = shallowRef(0)
  const isLoadingContext = shallowRef(false)
  const contextLoadFailed = shallowRef(false)
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  const sessionScope = shallowRef<ChatComposerSessionScope>()
  const browsingPages = shallowRef(false)
  let contextRequestId = 0
  let loadedSkillDraftId: string | null = null

  function resetBrowserNavigation() {
    activeSuggestionIndex.value = 0
  }

  const browser = useBrowserMentions({
    context: options.browserMentions,
    active: () => browsingPages.value && !options.isSending.value,
    query: () => activeTrigger.value?.kind === 'mention' ? activeTrigger.value.query : '',
    resetNavigation: resetBrowserNavigation,
    t,
  })
  const browserEntryOption = computed<ChatPromptContextOption>(() => ({
    kind: 'browser',
    browserEntry: true,
    category: 'browser',
    label: t('desktop.chat.browserEntryLabel'),
    description: t('desktop.chat.browserEntryHint'),
    path: null,
    value: 'browser:original-tabs',
  }))

  const fileQuery = shallowRef('')
  const currentOptions = computed<ChatPromptContextOption[]>(() => {
    const resources = new Map(options.resources.value.map(({ resource }) => [resource.resourceId, resource]))
    return getChatComposerResourceIds(options.composerContent.value).flatMap((id) => {
      const resource = resources.get(id)
      return resource?.draftId === options.draftId.value && resource.state === 'ready'
        ? [{
            category: 'current',
            description: resource.localReference?.path ?? resource.sourcePath ?? null,
            entryKind: resource.kind === 'directory' ? 'directory' : 'file',
            fileName: resource.name,
            fileMetadata: { mimeType: resource.mimeType, sizeBytes: resource.sizeBytes, nameSource: resource.nameSource },
            kind: 'file',
            label: getImageLabel(resource.resourceId) ?? resource.name,
            path: resource.localReference?.path ?? null,
            resourceId: resource.resourceId,
            value: resource.resourceId,
          }]
        : []
    })
  })
  const sourceOptions = computed(() => sessionScope.value ? [] : [...createChatComposerSourceOptions(currentOptions.value, fileQuery.value), ...createChatComposerSourceOptions(contextOptions.value.files)])
  const quoteOptions = computed<ChatPromptContextOption[]>(() => getBuddyInputMaterials(chatComposerDocumentToUserContent(options.composerContent.value)).flatMap((material) => {
    if (material.kind !== 'message_quote' && material.kind !== 'resource_quote')
      return []
    if (material.kind === 'resource_quote' && isBrowserTabQuote(material.quote))
      return []
    return [{
      kind: 'quoteReference',
      category: 'current',
      label: inputMaterialLabel(material, options.language.value),
      description: material.quote.text,
      path: null,
      value: buddyInputMaterialKey(material),
      quoteReference: { type: 'quote_ref', quoteKind: material.kind === 'message_quote' ? 'message' : 'resource', quoteId: material.id },
    }]
  }))
  const builtinCommandIds = new Set(BUDDY_CHAT_COMMANDS.flatMap(command => command.kind === 'action' && command.action === 'workbench' ? [command.commandId] : []))
  const commandOptions = computed<ChatPromptContextOption[]>(() => (commands?.entries.value ?? []).filter(command => !builtinCommandIds.has(command.id)).map((command) => {
    const origin = command.origin
    const repeated = origin && commands?.entries.value.some(other => other.id !== command.id && other.name === command.name && other.origin?.name === origin.name && (other.origin.author || '') === (origin.author || ''))
    const identity = origin ? [origin.name, origin.author || (options.language.value === 'en-US' ? 'Unsigned' : '未署名'), origin.version, ...(repeated ? [origin.source ? new URL(origin.source).host : (options.language.value === 'en-US' ? 'Local' : '本地'), origin.id] : [])] : []
    return { commandId: command.id, description: [...identity, command.description ?? command.title].join(' · '), kind: 'slashCommand', label: `/${command.name}`, value: `/${command.name}`, path: null }
  }))
  const suggestions: ComputedRef<Array<{ option: ChatPromptContextOption }>> = computed(() => {
    const trigger = activeTrigger.value
    if (trigger?.kind === 'mention' && browsingPages.value)
      return browser.rows.value.map(row => ({ option: row.option }))
    const results = createChatComposerSuggestions(trigger, { ...contextOptions.value, files: [...sourceOptions.value, ...(sessionScope.value ? [] : quoteOptions.value)], commands: commandOptions.value }, key => t(key))
    if (trigger?.kind !== 'mention' || sessionScope.value)
      return results
    const entry = browserEntryOption.value
    const query = trigger.query.trim().toLocaleLowerCase()
    const matchesEntry = Boolean(query) && !query.includes('/') && !query.includes('\\') && (
      [entry.label, entry.description ?? '', entry.value].some(text => text.toLocaleLowerCase().includes(query))
      || ['web', 'page', 'pages', 'browser', 'tab', '网页', '浏览器', '标签页'].some(keyword => keyword.includes(query))
    )
    return matchesEntry ? [...results, { option: entry }] : results
  })
  const needsCommandChoice = computed(() => activeTrigger.value?.kind === 'slash' && suggestions.value.filter(({ option }) => option.value === `/${activeTrigger.value?.query}`).length > 1)

  function invalidateQuery() {
    clearTimeout(refreshTimer)
    contextRequestId += 1
    isLoadingContext.value = false
  }

  function enterBrowserPages() {
    invalidateQuery()
    sessionScope.value = undefined
    browsingPages.value = true
    activeSuggestionIndex.value = 0
    contextLoadFailed.value = false
    contextOptions.value = { files: [], skills: [] }
    fileQuery.value = ''
  }

  function leaveBrowserPages() {
    if (!browsingPages.value)
      return
    browsingPages.value = false
    activeSuggestionIndex.value = 0
  }

  watch(activeTrigger, (trigger, previous) => {
    if (trigger?.kind === 'mention' && previous?.kind === 'mention' && trigger.query === previous.query)
      return
    activeSuggestionIndex.value = needsCommandChoice.value ? -1 : 0
    if (trigger?.kind !== 'mention')
      sessionScope.value = undefined
    if (!trigger || trigger.kind === 'slash') {
      loadedSkillDraftId = null
      invalidateQuery()
      return
    }
    const draftId = options.draftId.value
    const reusesSkillCatalog = trigger.kind === 'skill' && loadedSkillDraftId === draftId
    if (reusesSkillCatalog && !contextLoadFailed.value)
      return
    loadedSkillDraftId = trigger.kind === 'skill' ? draftId : null
    void loadContextOptions(trigger.kind === 'mention' ? trigger.query : null)
  }, { flush: 'sync' })
  watch(needsCommandChoice, (required) => {
    if (required)
      activeSuggestionIndex.value = -1
  }, { flush: 'sync' })
  watch([options.draftId, options.editorKey], () => {
    activeTrigger.value = null
    browsingPages.value = false
    contextOptions.value = { files: [], skills: [] }
    loadedSkillDraftId = null
    invalidateQuery()
  }, { flush: 'sync' })
  onScopeDispose(invalidateQuery)

  async function loadContextOptions(query: string | null): Promise<void> {
    clearTimeout(refreshTimer)
    const requestId = ++contextRequestId
    if (browsingPages.value && activeTrigger.value?.kind === 'mention') {
      fileQuery.value = ''
      contextOptions.value = { files: [], skills: [] }
      contextLoadFailed.value = false
      isLoadingContext.value = false
      return
    }
    const directory = query !== null && !sessionScope.value && directoryPrefix(query) === directoryPrefix(fileQuery.value)
      ? contextOptions.value.directory
      : undefined
    fileQuery.value = query ?? ''
    isLoadingContext.value = true
    contextLoadFailed.value = false
    contextOptions.value = { files: [], skills: [], directory }
    try {
      const deep = activeTrigger.value?.kind === 'mention' && options.deepSearch.value
      const context = await options.loadContextOptions(query, deep, sessionScope.value)
      if (requestId === contextRequestId)
        applyContext(context, requestId)
    }
    catch {
      if (requestId === contextRequestId) {
        contextLoadFailed.value = true
        contextOptions.value = { files: [], skills: [] }
      }
    }
    finally {
      if (requestId === contextRequestId)
        isLoadingContext.value = false
    }
  }

  function applyContext(context: ChatComposerContextOptions, requestId: number) {
    const highlighted = activeSuggestionIndex.value > 0 ? suggestions.value[activeSuggestionIndex.value]?.option : undefined
    contextOptions.value = context
    if (highlighted)
      activeSuggestionIndex.value = Math.max(0, suggestions.value.findIndex(({ option }) => option.kind === highlighted.kind && option.value === highlighted.value))
    const refresh = context.refreshDirectory
    if (!refresh)
      return
    refreshTimer = setTimeout(async () => {
      try {
        const next = await refresh()
        if (requestId === contextRequestId)
          applyContext(next, requestId)
      }
      catch {
        if (requestId === contextRequestId) {
          contextLoadFailed.value = true
          contextOptions.value = { files: [], skills: [] }
        }
      }
    }, 65)
  }

  watch(options.deepSearch, () => {
    const trigger = activeTrigger.value
    if (trigger?.kind !== 'mention' || !trigger.query || sessionScope.value || browsingPages.value)
      return
    activeSuggestionIndex.value = 0
    void loadContextOptions(trigger.query)
  }, { flush: 'sync' })

  function handleKeydown(event: KeyboardEvent): boolean {
    if (event.isComposing || event.keyCode === 229)
      return false
    if (event.key === 'Escape' && activeTrigger.value) {
      event.preventDefault()
      if (browsingPages.value) {
        leaveBrowserPages()
        void loadContextOptions(activeTrigger.value.query)
        return true
      }
      activeTrigger.value = null
      return true
    }
    if (!suggestions.value.length) {
      if (activeTrigger.value?.kind === 'mention' && shouldSubmitChatComposerKey(event)) {
        event.preventDefault()
        return true
      }
      return false
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      activeSuggestionIndex.value = activeSuggestionIndex.value < 0
        ? (delta === 1 ? 0 : suggestions.value.length - 1)
        : (activeSuggestionIndex.value + delta + suggestions.value.length) % suggestions.value.length
      return true
    }
    if ((event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || shouldSubmitChatComposerKey(event)) {
      event.preventDefault()
      if (activeSuggestionIndex.value < 0)
        return true
      onSelect(suggestions.value[activeSuggestionIndex.value]?.option, event.key === 'Tab' ? 'complete' : 'select')
      return true
    }
    return false
  }

  return {
    activeSuggestionIndex,
    activeTrigger,
    closeSuggestions: () => {
      browsingPages.value = false
      activeTrigger.value = null
    },
    contextOptions,
    sessionScope,
    browsingPages,
    browser,
    enterBrowserPages,
    leaveBrowserPages,
    contextLoadFailed,
    handleKeydown,
    isLoadingContext: computed(() => isLoadingContext.value || browser.pending.value),
    loadContextOptions,
    sourceOptions,
    suggestions,
  }
}
