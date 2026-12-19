import type { LocalArtifact } from '@buddy-shared/artifacts/artifactApi'
import type { TaskFile } from '@buddy-shared/files/taskFileApi'
import type { LocalSpace } from '@buddy-shared/spaces/spaceApi'
import type { JSONContent } from '@tiptap/core'
import type { TaskCapability } from '../../../contracts'
import { imagePreviewItem } from '@buddy-shared/files/imagePreview'
import { describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createArtifactActions } from '../createArtifactActions'
import { createChatImageResolver } from '../createChatImageResolver'

const artifact = { artifactId: 'artifact', conversationId: 'conversation', runId: 'run', kind: 'file', path: '/workspace/report.md' } as LocalArtifact

function fixture(file?: TaskFile) {
  const importFileSnapshot = vi.fn(async (_file: File) => 'snapshot')
  const resolveTaskFile = vi.fn(async () => {
    if (!file)
      throw new Error('Unexpected task file')
    return file
  })
  const content = shallowRef<JSONContent>({ type: 'doc', attrs: { panelResourceIds: ['existing'], quotes: [{ id: 'quote' }] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'keep draft' }] }] })
  const draftId = shallowRef('draft')
  const editorKey = shallowRef('editor')
  const branchId = shallowRef('branch')
  const selected: unknown[] = []
  let resolve = async () => 'resource'
  const task = {
    workspace: {
      composer: {
        importFileSnapshot,
        draftId,
        editorKey,
        composerContent: content,
        draft: shallowRef('keep draft'),
        selectSource: async (source: unknown, id: string) => {
          selected.push({ source, draftId: id })
          return resolve()
        },
        updateComposerContent: (_text: string, document: JSONContent) => content.value = document,
      },
      session: {
        activeConversationId: shallowRef('conversation'),
        activeBranchId: branchId,
        activeSpace: shallowRef<LocalSpace | null>(null),
      },
      restoration: { state: shallowRef('ready') },
      status: { isClosing: shallowRef(false) },
      execution: { isSending: shallowRef(false), isMutatingBranch: shallowRef(false) },
    },
  }
  const locateArtifact = vi.fn(async (_artifact: LocalArtifact) => {})
  const actions = createArtifactActions({
    task: () => task as unknown as TaskCapability,
    resources: { locateArtifact },
    resolveTaskFile,
    revealFile: async () => {},
    writeClipboardText: async () => {},
  })
  return { actions, importFileSnapshot, resolveTaskFile, content, draftId, editorKey, branchId, locateArtifact, selected, pending: (promise: Promise<string>) => resolve = () => promise }
}

describe('artifact card actions', () => {
  it('references the exact artifact and branch while preserving the latest draft and quotes', async () => {
    const f = fixture()
    const pending = Promise.withResolvers<string>()
    f.pending(pending.promise)
    const request = f.actions.referenceArtifact(artifact)
    f.content.value = { ...f.content.value, attrs: { ...f.content.value.attrs, panelResourceIds: ['existing', 'newer'] } }
    pending.resolve('resource')
    expect(await request).toBe(true)
    expect(f.selected).toEqual([{ source: { artifactId: 'artifact', conversationId: 'conversation', branchId: 'branch' }, draftId: 'draft' }])
    expect(f.content.value).toEqual({
      type: 'doc',
      attrs: { panelResourceIds: ['existing', 'newer', 'resource'], quotes: [{ id: 'quote' }] },
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'keep draft' }] }],
    })
  })

  it.each(['draft', 'editor', 'branch'] as const)('does not attach a late reference to a changed %s', async (identity) => {
    const f = fixture()
    const pending = Promise.withResolvers<string>()
    f.pending(pending.promise)
    const request = f.actions.referenceArtifact(artifact)
    ;({ draft: f.draftId, editor: f.editorKey, branch: f.branchId })[identity].value = 'changed'
    pending.resolve('late')
    expect(await request).toBe(false)
    expect(f.content.value.attrs?.panelResourceIds).toEqual(['existing'])
  })

  it.each([{ attachmentId: 'attachment' }, { resourceId: 'message-resource' }])('references a message image without replacing the draft: %o', async (resource) => {
    const f = fixture()
    const source = { conversationId: 'conversation', branchId: 'branch', messageId: 'message', ...resource }
    const before = f.content.value
    expect(await f.actions.referenceSource('conversation', source)).toBe(true)
    expect(f.selected).toEqual([{ source, draftId: 'draft' }])
    expect(f.content.value).toEqual({ ...before, attrs: { ...before.attrs, panelResourceIds: ['existing', 'resource'] } })
    await expect(f.actions.referenceSource('other', { ...source, conversationId: 'other' })).rejects.toThrow('ARTIFACT_REFERENCE_UNAVAILABLE')
    expect(f.content.value.attrs?.panelResourceIds).toEqual(['existing', 'resource'])
  })

  it('binds resolved images to the displayed branch and rejects a stale preview callback', async () => {
    const f = fixture()
    const resolve = createChatImageResolver('conversation', async () => {
      throw new Error('Unexpected file lookup')
    }, 'branch')
    const image = await resolve('artifact-image:photo')
    if (!image || typeof image === 'string' || image.kind !== 'local')
      throw new Error('Missing inline image')
    const select = f.actions.chatImageReference(imagePreviewItem(image.src)!, 'conversation', 'branch')!
    f.branchId.value = 'other'
    expect(await select(0, async () => {
      throw new Error('Unexpected snapshot')
    })).toBe(false)
    expect(f.selected).toEqual([])
  })

  it('imports the displayed remote snapshot without replacing the existing draft', async () => {
    const f = fixture()
    const image = new File(['sample'], 'sample.png', { type: 'image/png' })
    const select = f.actions.chatImageReference(imagePreviewItem('https://example.test/sample.png')!, 'conversation', 'branch')!
    expect(await select(0, async () => image)).toBe(true)
    expect(f.importFileSnapshot).toHaveBeenCalledWith(image)
    expect(f.content.value.attrs?.panelResourceIds).toEqual(['existing', 'snapshot'])
  })

  it('resolves a task image again and rejects a different file at reference time', async () => {
    const path = '/workspace/photo #1.png'
    const target = { path, conversationId: 'conversation' }
    const f = fixture({ target, kind: 'file', mimeType: 'image/png' } as TaskFile)
    const item = imagePreviewItem(`lexora-file://task-media/?${new URLSearchParams(target)}`)!
    const select = f.actions.chatImageReference(item, 'conversation', 'branch')!
    const read = vi.fn()
    expect(await select(0, read)).toBe(true)
    expect(f.resolveTaskFile).toHaveBeenCalledWith({ conversationId: 'conversation', href: encodeURIComponent(path) })
    target.path = '/workspace/other.png'
    expect(await select(0, read)).toBe(false)
    expect(read).not.toHaveBeenCalled()
    expect(f.selected).toEqual([{ source: { localPath: path }, draftId: 'draft' }])
  })

  it('only references inline images from the viewed task and branch', async () => {
    const f = fixture()
    const reference = (conversationId: string, branchId: string) => f.actions.chatImageReference(
      imagePreviewItem(`lexora-artifact://inline-image/?conversationId=${conversationId}&branchId=${branchId}&artifactId=photo`)!,
      'conversation',
      'branch',
    )
    expect(reference('other', 'branch')).toBeUndefined()
    expect(reference('conversation', 'other')).toBeUndefined()
    const select = reference('conversation', 'branch')!
    expect(await select(0, () => Promise.reject(new Error('Expected an artifact reference')))).toBe(true)
    expect(f.selected).toEqual([{ draftId: 'draft', source: { artifactId: 'photo', conversationId: 'conversation', branchId: 'branch' } }])
  })

  it('does not import a remote preview into a draft opened while reading the snapshot', async () => {
    const f = fixture()
    const select = f.actions.chatImageReference(imagePreviewItem('https://example.test/photo.png')!, 'conversation', 'branch')!
    const snapshot = Promise.withResolvers<File>()
    const pending = select(0, () => snapshot.promise)
    f.draftId.value = 'next'
    snapshot.resolve(new File([], 'photo.png'))
    expect(await pending).toBe(false)
    expect(f.content.value.attrs?.panelResourceIds).toEqual(['existing'])
  })

  it('allows locating an output without a space through the shared artifact resolver', async () => {
    const f = fixture()
    const desktop = { ...artifact, path: '/desktop/report.md' }
    expect(f.actions.canLocate(desktop)).toBe(true)
    await f.actions.execute('locate', desktop)
    expect(f.locateArtifact).toHaveBeenCalledExactlyOnceWith(desktop)
  })

  it('propagates a failed artifact location instead of guessing a directory', async () => {
    const f = fixture()
    f.locateArtifact.mockRejectedValueOnce(new Error('DIRECTORY_NOT_AUTHORIZED'))
    await expect(f.actions.execute('locate', artifact)).rejects.toThrow('DIRECTORY_NOT_AUTHORIZED')
  })

  it('does not reference or locate an artifact in a different conversation', async () => {
    const f = fixture()
    const other = { ...artifact, conversationId: 'other' }
    expect(f.actions.canReference(other)).toBe(false)
    expect(f.actions.canLocate(other)).toBe(false)
    await expect(f.actions.execute('locate', other)).rejects.toThrow('ARTIFACT_FILE_TARGET_UNAVAILABLE')
    expect(f.locateArtifact).not.toHaveBeenCalled()
    await expect(f.actions.execute('reference', other)).rejects.toThrow('ARTIFACT_REFERENCE_UNAVAILABLE')
    expect(f.content.value.attrs?.panelResourceIds).toEqual(['existing'])
  })
})
