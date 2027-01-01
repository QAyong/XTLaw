import type { BuddyComposerResource } from '@buddy-shared/conversation/composerResource'
import type { Editor } from '@tiptap/core'
import type { UseChatComposerOptions } from './typing'
import type { useChatComposerSuggestions } from './useChatComposerSuggestions'
import type { ChatPromptContextOption } from '@/modules/prompt-input'
import { composerReferencePath } from '@buddy-shared/conversation/composerReferencePath'
import { NodeSelection } from '@tiptap/pm/state'
import { onScopeDispose, watch } from 'vue'
import { getChatComposerResourceIds, shouldSubmitChatComposerKey } from '@/modules/prompt-input'
import { replaceChatComposerRangeWithResources } from '@/modules/prompt-input/ui'
import { useContextMenu } from '@/shared/ui/useContextMenu'

interface ResourceEdit {
  editor: Editor
  from: number
  resourceId: string
  path: string
  directory: boolean
  fromSpace: boolean
  initial: string
}

export function composerResourcePath(resource: Pick<BuddyComposerResource, 'localReference' | 'sourcePath'>) {
  return resource.localReference?.path ?? resource.sourcePath
}

export function composerDirectoryQuery(path: string, workingDirectory?: string) {
  const relative = composerReferencePath(path, workingDirectory)
  return relative === '.' ? '' : `${relative.replace(/[\\/]+$/u, '')}/`
}

export function composerDirectoryInput(path: string, workingDirectory?: string) {
  const relative = composerDirectoryQuery(path, workingDirectory)
  return /[\s"\\]/u.test(relative) ? `@${JSON.stringify(relative).slice(0, -1)}` : `@${relative}`
}

export function useComposerResourceReedit(options: UseChatComposerOptions, query: ReturnType<typeof useChatComposerSuggestions>) {
  const menu = useContextMenu<() => void>()
  let current: ResourceEdit | undefined
  onScopeDispose(() => {
    current = undefined
  })

  watch([options.draftId, options.editorKey, options.isSending], () => cancel(), { flush: 'sync' })

  function target(editor: Editor, from: number): ResourceEdit | undefined {
    if (current || editor.isDestroyed || !editor.isEditable || options.isSending.value)
      return
    const node = editor.state.doc.nodeAt(from)
    if (node?.type.name !== 'chatResourceReference')
      return
    const resource = options.resources.value.find(entry => entry.resource.resourceId === node.attrs.resourceId)?.resource
    if (!resource || resource.state !== 'ready' || resource.draftId !== options.draftId.value)
      return
    const path = composerResourcePath(resource)
    if (!path)
      return
    const directory = resource.kind === 'directory' || resource.localReference?.kind === 'directory'
    const source = 'source' in resource ? resource.source : undefined
    const origin = source && 'localReference' in source ? source.origin : source
    const fromSpace = Boolean(origin && 'spaceId' in origin)
    return { editor, from, path, directory, fromSpace, resourceId: resource.resourceId, initial: '' }
  }

  function openMenu(editor: Editor, from: number, x: number, y: number) {
    if (!target(editor, from))
      return false
    const { state, view } = editor
    view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, from)))
    view.focus()
    menu.open({ x, y }, () => start(editor))
    return true
  }

  function start(editor: Editor) {
    menu.close()
    const { selection } = editor.state
    if (!(selection instanceof NodeSelection))
      return false
    const edit = target(editor, selection.from)
    if (!edit)
      return false
    current = edit
    query.editingResourceId.value = edit.resourceId
    if (edit.fromSpace && !query.contextOptions.value.directory?.workingDirectory)
      void query.loadContextOptions('').then(() => initialize(edit))
    else
      initialize(edit)
    return true
  }

  function initialize(edit: ResourceEdit) {
    if (current !== edit || edit.editor.isDestroyed)
      return
    const root = query.contextOptions.value.directory?.workingDirectory
    edit.initial = edit.directory ? composerDirectoryQuery(edit.path, root) : composerReferencePath(edit.path, root)
    update(edit.initial)
  }

  function update(value: string) {
    if (current)
      query.activeTrigger.value = { kind: 'mention', query: value }
  }

  function cancel(focus = false) {
    menu.close()
    const edit = current
    if (!edit)
      return
    current = undefined
    query.closeSuggestions()
    query.editingResourceId.value = undefined
    if (focus && !edit.editor.isDestroyed)
      edit.editor.view.focus()
  }

  function confirm(resourceIds: readonly string[]) {
    const edit = current
    if (!edit)
      return
    cancel(true)
    if (resourceIds.length && !(resourceIds.length === 1 && resourceIds[0] === edit.resourceId))
      replaceChatComposerRangeWithResources(edit.editor, { from: edit.from, to: edit.from + 1 }, resourceIds)
  }

  function retainedIds() {
    if (current) {
      const { editor, from } = current
      return getChatComposerResourceIds(editor.state.tr.delete(from, from + 1).doc.toJSON())
    }
  }

  function originalId(option: ChatPromptContextOption) {
    if (!current || option.resourceId || !option.path || (option.entryKind === 'directory') !== current.directory)
      return
    if (composerReferencePath(option.path, current.path) === '.')
      return current.resourceId
  }

  function handleKeydown(editor: Editor, event: KeyboardEvent) {
    if (current) {
      if (event.key === 'Escape')
        cancel(true)
      return true
    }
    const { selection } = editor.state
    if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'chatResourceReference' || event.altKey || event.ctrlKey || event.metaKey)
      return false
    if (menu.target.value && event.key === 'Escape') {
      menu.close()
      return true
    }
    if ((!event.shiftKey && event.key === 'F2') || (menu.target.value && shouldSubmitChatComposerKey(event)))
      return start(editor)
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const rect = editor.view.coordsAtPos(selection.from)
      return openMenu(editor, selection.from, rect.left, rect.bottom)
    }
    return false
  }

  return {
    menu,
    openMenu,
    update,
    cancel,
    confirm,
    retainedIds,
    originalId,
    handleKeydown,
    get current() { return current },
  }
}
