import type { RuntimeRequestHandler } from '../../../../shared/runtime/rpcPeer'
import type { FileSearch, FileSearchResult } from '../../../../shared/spaces/spaceFileApi'
import type { NativeFileEngine } from '../../files/NativeFileEngine'
import type { RuntimeRequestRegistrar } from '../../rpc/runtimeRequest'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Emitter } from '../../../../shared/events/Emitter'
import { BuddyDataPaths } from '../../storage/BuddyDataPaths'
import { createConversationDirectoryGrantRepository } from '../../storage/conversationDirectoryGrantRepository'
import { createConversationRepository } from '../../storage/conversationRepository'
import { openBuddyDatabase } from '../../storage/database'
import { createSpaceRepository } from '../../storage/spaceRepository'
import { ConversationFileRoots } from '../ConversationFileRoots'
import { registerSpaceFileRpc } from '../registerSpaceFileRpc'
import { SpaceFileService } from '../SpaceFileService'
import { SpaceService } from '../SpaceService'

const conversationId = 'conversation-search'
const createdAt = '2026-12-23T00:00:00.000Z'
const cleanup: Array<() => Promise<void>> = []

afterEach(async () => {
  vi.unstubAllEnvs()
  for (const dispose of cleanup.splice(0).reverse())
    await dispose()
})

const queryOptions = {
  session: randomUUID(),
  query: 'needle',
  names: false,
  caseSensitive: false,
  regexp: false,
}

async function fixture(searchImpl: (root: string, input: FileSearch, excluded: string[]) => Promise<FileSearchResult>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lexora-space-search-')))
  const workspace = join(root, 'workspace')
  const external = join(root, 'external')
  await Promise.all([mkdir(workspace), mkdir(external)])
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  const repository = createSpaceRepository(database)
  const spaces = new SpaceService(repository)
  const space = await spaces.create({ name: 'Files', memoryScope: 'space_only', primaryDirectory: { id: null, root: workspace }, primaryDirectorySelectionVerified: true })
  const conversations = createConversationRepository(database)
  conversations.create({ id: conversationId, branchId: 'branch-1', spaceId: null, title: 'Task', approvalPolicy: 'policy', executionProfile: 'workspace_write', createdAt })
  const conversationGrants = createConversationDirectoryGrantRepository(database)
  conversationGrants.grant({ id: 'grant-1', conversationId, root: external, canonicalRoot: external, createdAt })
  const paths = new BuddyDataPaths(join(root, 'data'))

  const events = new Emitter<{ event: 'changed', roots: string[] }>(() => {})
  const engine = {
    onDidChange: events.event,
    register: vi.fn(async (_key: string, path: string) => ({ identity: 'identity', path })),
    revoke: vi.fn(async () => null),
    search: vi.fn(searchImpl),
  }
  const files = new SpaceFileService(repository, engine as unknown as NativeFileEngine, undefined, new ConversationFileRoots({ conversations, conversationGrants, spaces: repository, paths }))
  cleanup.push(async () => {
    await files.dispose()
    events.dispose()
    database.close()
    await rm(root, { recursive: true, force: true })
  })
  const directory = space.primaryDirectory!
  return {
    database,
    workspace,
    external,
    files,
    engine,
    events,
    conversationGrants,
    target: { spaceId: space.id, directoryId: directory.id, revision: directory.revision, path: '' as const },
    grantTarget: { conversationId, root: external, path: '' as const },
  }
}

describe('space file service search', () => {
  it('excludes sensitive absolute paths natively and filters sensitive or escaping hits from results', async () => {
    const hits = [
      { path: 'src/keep.ts', line: 2, column: 4, length: 6, text: 'needle here', offset: 0 },
      { path: 'protected/credentials', line: 1, column: 1 },
      { path: '../outside.txt', line: 1 },
      { path: '/absolute.txt', line: 1 },
      { path: 'nested\\windows.txt', line: 1 },
    ]
    const f = await fixture(async () => ({ hits, limited: false }))
    const workspaceSecret = join(f.workspace, 'protected')
    await mkdir(workspaceSecret)
    vi.stubEnv('LEXORA_BUDDY_STORAGE_PROTECTION', JSON.stringify([workspaceSecret]))

    const result = await f.files.search({ ...f.target, ...queryOptions, wholeWord: true, include: '*.ts', exclude: 'dist', disregardIgnore: true })

    expect(result).toEqual({ hits: [hits[0]], limited: false })
    expect(f.engine.search).toHaveBeenCalledTimes(1)
    const [rootKey, , excluded] = f.engine.search.mock.calls[0]!
    expect(typeof rootKey).toBe('string')
    expect(excluded.every(path => isAbsolute(path))).toBe(true)
    expect(excluded).toContain(workspaceSecret)
  })

  it('rechecks directory binding before dispatching and after the native query returns', async () => {
    const f = await fixture(async () => ({ hits: [{ path: 'note.txt' }], limited: false }))
    await expect(f.files.search({ ...f.target, revision: f.target.revision + 1, ...queryOptions })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    expect(f.engine.search).not.toHaveBeenCalled()

    f.engine.search.mockImplementationOnce(async () => {
      f.database.prepare('UPDATE space_directory_bindings SET revision = revision + 1 WHERE id = ?').run(f.target.directoryId)
      return { hits: [{ path: 'note.txt' }], limited: false }
    })
    await expect(f.files.search({ ...f.target, ...queryOptions })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    expect(f.engine.search).toHaveBeenCalledTimes(1)
  })

  it('searches granted directories and denies results once the grant is revoked', async () => {
    let revokeDuringSearch = false
    const f = await fixture(async () => {
      if (revokeDuringSearch)
        f.conversationGrants.revokeAll(conversationId, createdAt)
      return { hits: [{ path: 'report.md', line: 1, column: 1 }], limited: false }
    })
    const input = { ...f.grantTarget, ...queryOptions }
    await expect(f.files.search(input)).resolves.toMatchObject({ hits: [{ path: 'report.md' }] })

    revokeDuringSearch = true
    await expect(f.files.search(input)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    expect(f.engine.search).toHaveBeenCalledTimes(2)
    await expect(f.files.search(input)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    expect(f.engine.search).toHaveBeenCalledTimes(2)
  })

  it('routes spaceFiles.search through the registered RPC handler and removes it on dispose', async () => {
    const f = await fixture(async () => ({ hits: [{ path: 'match.txt' }], limited: true }))
    const handlers = new Map<string, RuntimeRequestHandler>()
    const rpc: RuntimeRequestRegistrar = {
      onRequest: (method, handler) => {
        handlers.set(method, handler)
        return () => {
          handlers.delete(method)
        }
      },
    }
    const dispose = registerSpaceFileRpc(rpc, f.files)
    const handler = handlers.get('spaceFiles.search')
    expect(handler).toBeDefined()
    const input = { ...f.target, ...queryOptions }
    await expect(handler!(input)).resolves.toEqual({ hits: [{ path: 'match.txt' }], limited: true })
    expect(f.engine.search.mock.calls[0]?.[1]).toMatchObject({ query: 'needle', session: input.session })
    expect(() => handler!({ ...input, session: 'not-a-uuid' })).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }))
    dispose()
    expect(handlers.has('spaceFiles.search')).toBe(false)
  })
})
