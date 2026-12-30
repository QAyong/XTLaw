import type { DatabaseSync } from 'node:sqlite'
import type { SpaceCommit } from '../SpaceService'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Emitter } from '../../../../shared/events/Emitter'
import { BuddySessionRegistry } from '../../agent/sessions/BuddySessionRegistry'
import { prepareTestTurnRequest } from '../../storage/__tests__/composerDraftTestFixture'
import { MIGRATION_TEST_TIMEOUT, openMigrationFixtureDatabase } from '../../storage/__tests__/migrationFixture'
import { openBuddyDatabase } from '../../storage/database'
import { BUDDY_V1_INITIAL_SCHEMA_SQL } from '../../storage/migrations/v1Initial'
import { BUDDY_V2_CHANGE_SCHEMA_SQL } from '../../storage/migrations/v2Change'
import { BUDDY_V3_SPACE_SCHEMA_SQL } from '../../storage/migrations/v3Space'
import { createRunRepository } from '../../storage/runRepository'
import { createSpaceRepository } from '../../storage/spaceRepository'
import { SpaceDependents } from '../SpaceDependents'
import { SpaceService } from '../SpaceService'

const databases: DatabaseSync[] = []
const directories: string[] = []

afterEach(async () => {
  for (const database of databases.splice(0))
    database.close()
  await Promise.all(directories.splice(0).map(directory => (
    rm(directory, { force: true, recursive: true })
  )))
})

describe('spaceService', () => {
  it('adds selected directories without trusting resources, and revokes only explicit bindings without deleting files', async () => {
    const f = await createFixture()
    const extra = join(f.root, 'extra')
    await mkdir(extra)
    await writeFile(join(extra, 'keep.txt'), 'keep')
    const created = await f.service.create(spaceInput('Space', f.directory))
    const input = { ...spaceInput('Space', f.directory), spaceId: created.id, primaryDirectory: { id: created.primaryDirectory!.id, root: f.directory }, additionalDirectoryChanges: { add: [extra], remove: [] } }
    await expect(f.service.update(input)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    const added = await f.service.update({ ...input, additionalDirectorySelectionsVerified: true })
    const directory = added.additionalDirectories[0]!
    expect(added.primaryDirectory).toEqual(created.primaryDirectory)
    expect(f.database.prepare('SELECT resources_trusted_at FROM space_directory_bindings WHERE id = ?').get(directory.id)).toEqual({ resources_trusted_at: null })
    expect(await f.service.searchFiles(created.id, `${extra}/`)).toMatchObject([{ directoryId: directory.id, name: 'keep.txt' }])
    const concurrent = f.service.grantAdditionalDirectory({ spaceId: created.id, root: join(f.root, 'concurrent') })
    const removing = f.service.update({ ...input, additionalDirectoryChanges: { add: [], remove: [directory.id] } })
    const [grant, removed] = await Promise.all([concurrent, removing])
    expect(removed.additionalDirectories.map(directory => directory.id)).toEqual([grant.grant.id])
    expect(f.service.isGrantCurrent(created.id, directory.id)).toBe(false)
    expect(f.database.prepare('SELECT revoked_at, revision FROM space_directory_bindings WHERE id = ?').get(directory.id)).toMatchObject({ revoked_at: expect.any(String), revision: 2 })
    expect(await readFile(join(extra, 'keep.txt'), 'utf8')).toBe('keep')
    expect(await f.service.searchFiles(created.id, `${extra}/`)).toEqual([])
    await expect(f.service.update({ ...input, additionalDirectoryChanges: { add: [], remove: [created.primaryDirectory!.id] } })).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
  })

  it('rejects canonical duplicates and sensitive directory aliases while preserving the saved configuration', async () => {
    const f = await createFixture()
    const alias = join(f.root, 'alias')
    await symlink(f.directory, alias, 'junction')
    const input = { ...spaceInput('Space', f.directory), additionalDirectoryChanges: { add: [alias], remove: [] }, additionalDirectorySelectionsVerified: true }
    await expect(f.service.create(input)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    const secret = join(f.root, 'secret')
    await mkdir(secret)
    vi.stubEnv('LEXORA_BUDDY_STORAGE_PROTECTION', JSON.stringify([secret]))
    const secretAlias = join(f.root, 'secret-alias')
    await symlink(secret, secretAlias, 'junction')
    await expect(f.service.create({ ...input, additionalDirectoryChanges: { add: [secretAlias], remove: [] } })).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    expect(f.service.list()).toEqual([])
  })

  it('blocks addition and removal of additional directories while a run is queued', async () => {
    const f = await createFixture()
    const extra = join(f.root, 'extra')
    await mkdir(extra)
    const created = await f.service.create({ ...spaceInput('Space', f.directory), additionalDirectoryChanges: { add: [extra], remove: [] }, additionalDirectorySelectionsVerified: true })
    seedTurn(f.database, created.id)
    const input = { ...spaceInput('Space', f.directory), spaceId: created.id, primaryDirectory: { id: created.primaryDirectory!.id, root: f.directory } }
    await expect(f.service.update({ ...input, additionalDirectoryChanges: { add: [], remove: [created.additionalDirectories[0]!.id] } })).rejects.toMatchObject({ code: 'SPACE_HAS_ACTIVE_RUNS' })
    const another = join(f.root, 'another')
    await mkdir(another)
    await expect(f.service.update({ ...input, additionalDirectoryChanges: { add: [another], remove: [] }, additionalDirectorySelectionsVerified: true })).rejects.toMatchObject({ code: 'SPACE_HAS_ACTIVE_RUNS' })
    expect(f.service.list()[0]!.additionalDirectories).toEqual(created.additionalDirectories)
  })

  it('keeps consumers attached until an accepted asynchronous directory grant commits', async () => {
    const fixture = await createFixture()
    const space = await fixture.service.create(spaceInput('Space', fixture.directory))
    const sessions = new BuddySessionRegistry<{ shutdown: () => Promise<void> }>()
    let closed = 0
    await sessions.getOrCreate({ approvalPolicy: 'policy', branchId: 'branch', canonicalRoot: fixture.directory, conversationId: 'conversation', executionProfile: 'workspace_write', grantRevision: 'grant', resourceRevision: 'resources', scratchRoot: '/scratch', sessionMode: 'interactive', spaceId: space.id }, null, async () => ({ piSessionFile: '/session', session: { shutdown: async () => {
      closed++
    } } }))
    const consumer = new SpaceDependents({ source: fixture.service, grants: { onDidCommit: new Emitter<never>(() => {}).event, quiesce: async () => {} }, sessions, resources: { reconcileInvalidation: input => sessions.invalidateMatching(input.matches, { sessionIds: input.sessionIds ?? [] }), resync: async () => {}, snapshot: () => [] }, automations: { blockSpace: () => [] }, record: () => {} })
    const accepted = fixture.service.grantAdditionalDirectory({ spaceId: space.id, root: join(fixture.root, 'accepted-directory') })
    const stopping = consumer.dispose()
    const receipt = await accepted
    await stopping
    expect(fixture.service.list()[0]!.additionalDirectories.map(directory => directory.id)).toEqual([receipt.grant.id])
    expect(closed).toBe(1)
    expect(consumer.snapshot.status).toBe('stopped')
    await expect(fixture.service.delete(space.id)).rejects.toThrow('SPACE_SERVICE_STOPPED')
    await fixture.service.dispose()
    await sessions.dispose()
  })

  it('publishes only semantic committed changes and isolates observers from the stored Space', async () => {
    const fixture = await createFixture()
    const events: SpaceCommit[] = []
    fixture.service.onDidCommit(event => events.push(event))
    fixture.service.onDidCommit(() => {
      throw new Error('observer failure')
    })
    const created = await fixture.service.create(spaceInput('Private Space name', fixture.directory))
    const update = { ...spaceInput(created.name, fixture.directory), spaceId: created.id, primaryDirectory: { id: created.primaryDirectory!.id, root: fixture.directory } }
    await fixture.service.update(update)
    expect(events).toHaveLength(1)
    await fixture.service.update({ ...update, name: 'Renamed' })
    expect(events[1]).toMatchObject({ revision: 2, kind: 'updated', facets: ['presentation'] })
    expect(Object.isFrozen(events[0]?.directories[0])).toBe(true)
    expect(JSON.stringify(events)).not.toContain(fixture.directory)
    expect(JSON.stringify(events)).not.toContain('Private Space name')
    created.name = 'External mutation'
    expect(fixture.service.list()[0]?.name).toBe('Renamed')
    await fixture.service.delete(created.id)
    expect(events[2]).toMatchObject({ kind: 'deleted', revokedDirectoryIds: [created.primaryDirectory!.id], directories: [] })
  })

  it('serializes a configuration update behind a pending directory grant without losing the grant', async () => {
    const fixture = await createFixture()
    const created = await fixture.service.create(spaceInput('Space', fixture.directory))
    const grant = fixture.service.grantAdditionalDirectory({ spaceId: created.id, root: join(fixture.root, 'new-directory') })
    const update = fixture.service.update({ ...spaceInput('Renamed', fixture.directory), spaceId: created.id, primaryDirectory: { id: created.primaryDirectory!.id, root: fixture.directory } })
    const [mutation, updated] = await Promise.all([grant, update])
    expect(updated.additionalDirectories.map(directory => directory.id)).toEqual([mutation.grant.id])
    expect(updated.name).toBe('Renamed')
  })

  it('queues observer reentry after the committed event snapshot', async () => {
    const fixture = await createFixture()
    const events: SpaceCommit[] = []
    let reentered: Promise<unknown> | undefined
    fixture.service.onDidCommit((event) => {
      if (event.kind === 'created')
        reentered = fixture.service.delete(event.spaceId)
    })
    fixture.service.onDidCommit(event => events.push(event))
    const created = await fixture.service.create(spaceInput('Space', fixture.directory))
    await reentered
    expect(events.map(event => [event.revision, event.kind])).toEqual([[1, 'created'], [2, 'deleted']])
    expect(events[0]?.directories).toHaveLength(1)
    expect(fixture.service.list()[0]).toMatchObject({ id: created.id, revokedAt: expect.any(String) })
  })

  it('creates independent Spaces that bind the same real directory', async () => {
    const fixture = await createFixture()

    const first = await fixture.service.create(spaceInput('First', fixture.directory))
    const second = await fixture.service.create({
      ...spaceInput('Second', fixture.directory),
      memoryScope: 'space_only',
    })

    expect(second.id).not.toBe(first.id)
    expect(first.primaryDirectory?.resourcesTrustedAt).toBe(first.createdAt)
    expect(first).toMatchObject({ icon: 'folder', iconColor: 'default' })
    expect(fixture.service.list()).toMatchObject([
      {
        memoryScope: 'personal_and_space',
        name: 'First',
        primaryDirectory: { canonicalRoot: fixture.directory },
      },
      {
        memoryScope: 'space_only',
        name: 'Second',
        primaryDirectory: { canonicalRoot: fixture.directory },
      },
    ])
  })

  it('blocks directory changes and deletion during active runs while allowing metadata updates', async () => {
    const fixture = await createFixture()
    const nextDirectory = join(fixture.root, 'next-workspace')
    await mkdir(nextDirectory)
    const space = await fixture.service.create(spaceInput('Running', fixture.directory))
    seedTurn(fixture.database, space.id)

    expect(fixture.service.list()[0]?.activeRunCount).toBe(1)
    await expect(fixture.service.delete(space.id))
      .rejects
      .toMatchObject({ code: 'SPACE_HAS_ACTIVE_RUNS' })
    await expect(fixture.service.update({
      memoryScope: 'personal_and_space',
      name: 'Running',
      primaryDirectory: { id: null, root: nextDirectory },
      primaryDirectorySelectionVerified: true,
      spaceId: space.id,
    })).rejects.toMatchObject({ code: 'SPACE_HAS_ACTIVE_RUNS' })
    const update = {
      memoryScope: 'space_only' as const,
      name: 'Renamed while running',
      primaryDirectory: {
        id: space.primaryDirectory!.id,
        root: space.primaryDirectory!.root,
      },
      primaryDirectorySelectionVerified: false,
      spaceId: space.id,
    }
    const appearance = { icon: 'star-filled' as const, iconColor: 'blue-bright' as const }
    await expect(fixture.service.update({ ...update, ...appearance })).resolves.toMatchObject({
      ...appearance,
      memoryScope: 'space_only',
      name: 'Renamed while running',
      primaryDirectory: space.primaryDirectory,
    })
    await expect(fixture.service.update(update)).resolves.toMatchObject(appearance)
  })

  it('revokes a Space without deleting its external directory or conversation history', async () => {
    const fixture = await createFixture()
    const space = await fixture.service.create(spaceInput('Completed', fixture.directory))
    seedTurn(fixture.database, space.id)
    const runs = createRunRepository(fixture.database)
    runs.markRunning('run-1', '2026-08-19T00:00:01.000Z')
    runs.reconcileTerminal('run-1', 'completed', '2026-08-19T00:00:02.000Z', null)

    await fixture.service.delete(space.id)

    await expect(stat(fixture.directory)).resolves.toMatchObject({})
    expect(fixture.database.prepare(`
      SELECT COUNT(*) AS count FROM conversations WHERE space_id = ?
    `).get(space.id)).toEqual({ count: 1 })
    expect(fixture.service.list()).toMatchObject([{
      name: 'Completed',
      primaryDirectory: null,
      revokedAt: expect.any(String),
    }])
  })

  it('replaces covered additional grants when a broader directory is authorized', async () => {
    const fixture = await createFixture()
    const externalRoot = join(fixture.root, 'external')
    const memoryRoot = join(externalRoot, 'data', 'memory')
    await mkdir(memoryRoot, { recursive: true })
    const appearance = { icon: 'heart-filled' as const, iconColor: 'red-deep' as const }
    const space = await fixture.service.create({ ...spaceInput('Space', fixture.directory), ...appearance })

    const first = await fixture.service.grantAdditionalDirectory({
      root: memoryRoot,
      spaceId: space.id,
    })
    const expanded = await fixture.service.grantAdditionalDirectory({
      root: externalRoot,
      spaceId: space.id,
    })

    expect(expanded).toMatchObject({
      changed: true,
      coveredGrantIds: [first.grant.id],
      grant: { canonicalRoot: externalRoot },
    })
    expect(fixture.service.list()[0]).toMatchObject({
      ...appearance,
      additionalDirectories: [{ canonicalRoot: externalRoot, id: expanded.grant.id }],
    })
    expect(fixture.database.prepare(`
      SELECT revoked_at FROM space_directory_bindings WHERE id = ?
    `).get(first.grant.id)).toMatchObject({ revoked_at: expect.any(String) })
    const event = fixture.database.prepare(`
      SELECT payload_json FROM space_events
      WHERE space_id = ? AND json_extract(payload_json, '$.authorization.root') = ?
    `).get(space.id, externalRoot) as { payload_json: string }
    expect(JSON.parse(event.payload_json)).toMatchObject({
      authorization: {
        coveredGrantIds: [first.grant.id],
        root: externalRoot,
      },
    })
    await expect(fixture.service.grantAdditionalDirectory({ root: memoryRoot, spaceId: space.id }))
      .resolves
      .toMatchObject({ changed: false, grant: { id: expanded.grant.id } })
  })

  it('creates an approved additional directory that does not exist yet', async () => {
    const fixture = await createFixture()
    const approvedRoot = join(fixture.root, 'new', 'output')
    const space = await fixture.service.create(spaceInput('Space', fixture.directory))

    await expect(fixture.service.grantAdditionalDirectory({
      root: approvedRoot,
      spaceId: space.id,
    })).resolves.toMatchObject({
      changed: true,
      grant: { canonicalRoot: approvedRoot, root: approvedRoot },
    })
    await expect(stat(approvedRoot)).resolves.toMatchObject({})
  })

  it('keeps concurrent directory grants after asynchronous path resolution', async () => {
    const fixture = await createFixture()
    const firstRoot = join(fixture.root, 'external-a')
    const secondRoot = join(fixture.root, 'external-b')
    await Promise.all([mkdir(firstRoot), mkdir(secondRoot)])
    const space = await fixture.service.create(spaceInput('Space', fixture.directory))

    const grants = await Promise.all([
      fixture.service.grantAdditionalDirectory({ root: firstRoot, spaceId: space.id }),
      fixture.service.grantAdditionalDirectory({ root: secondRoot, spaceId: space.id }),
    ])

    expect(grants.every(grant => grant.changed)).toBe(true)
    expect(fixture.service.list()[0]?.additionalDirectories.map(
      directory => directory.canonicalRoot,
    ).sort()).toEqual([firstRoot, secondRoot].sort())
  })

  it('trusts an existing primary directory while removing space instructions', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'lexora-buddy-space-migration-'))
    directories.push(directory)
    const databasePath = join(directory, 'buddy.sqlite3')
    const legacy = openMigrationFixtureDatabase(databasePath)
    legacy.exec(BUDDY_V1_INITIAL_SCHEMA_SQL)
    legacy.exec(BUDDY_V2_CHANGE_SCHEMA_SQL)
    legacy.exec(BUDDY_V3_SPACE_SCHEMA_SQL)
    legacy.exec(`
      INSERT INTO spaces (
        id, name, memory_scope, instructions, revoked_at, created_at, updated_at
      ) VALUES (
        'space-1', 'Writing', 'personal_and_project', 'Remove me', NULL,
        '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z'
      );
      INSERT INTO space_directory_bindings (
        id, space_id, root, canonical_root, access_granted_at,
        resources_trusted_at, is_primary, revision, revoked_at, created_at, updated_at
      ) VALUES (
        'directory-1', 'space-1', '/workspace', '/workspace',
        '2026-09-01T00:00:00.000Z', NULL, 1, 1, NULL,
        '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z'
      );
    `)
    legacy.exec('PRAGMA user_version = 3')
    legacy.close()

    const migrated = openBuddyDatabase({ databasePath })
    databases.push(migrated)
    const binding = migrated.prepare(`
      SELECT resources_trusted_at FROM space_directory_bindings
      WHERE space_id = 'space-1' AND is_primary = 1
    `).get() as { resources_trusted_at: string | null }

    expect(binding.resources_trusted_at).toBe('2026-09-01T00:00:00.000Z')
  }, MIGRATION_TEST_TIMEOUT)

  it('archives and restores with persisted archivedAt, space_events and updated availability commits while keeping directories', async () => {
    const fixture = await createFixture()
    const extra = join(fixture.root, 'extra-archive')
    await mkdir(extra)
    const created = await fixture.service.create({
      ...spaceInput('Archive me', fixture.directory),
      additionalDirectoryChanges: { add: [extra], remove: [] },
      additionalDirectorySelectionsVerified: true,
      icon: 'star-filled',
      iconColor: 'blue-bright',
    })
    expect(created.archivedAt).toBeNull()
    const events: SpaceCommit[] = []
    fixture.service.onDidCommit(event => events.push(event))

    const archived = await fixture.service.archive(created.id)
    expect(archived).toMatchObject({
      id: created.id,
      name: 'Archive me',
      archivedAt: expect.any(String),
      revokedAt: null,
      primaryDirectory: created.primaryDirectory,
      additionalDirectories: created.additionalDirectories,
    })
    expect(fixture.database.prepare('SELECT archived_at, revoked_at FROM spaces WHERE id = ?').get(created.id))
      .toEqual({ archived_at: archived.archivedAt, revoked_at: null })
    expect(createSpaceRepository(fixture.database).findById(created.id)?.archivedAt).toBe(archived.archivedAt)
    expect(fixture.service.list()).toMatchObject([{ id: created.id, archivedAt: archived.archivedAt }])
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: 'updated', spaceId: created.id, facets: ['availability'], revokedDirectoryIds: [] })
    expect(events[0]?.directories).toHaveLength(2)

    const again = await fixture.service.archive(created.id)
    expect(again.archivedAt).toBe(archived.archivedAt)
    expect(events).toHaveLength(1)

    const updateInput = {
      ...spaceInput('Should not apply', fixture.directory),
      spaceId: created.id,
      primaryDirectory: { id: created.primaryDirectory!.id, root: fixture.directory },
    }
    await expect(fixture.service.update(updateInput)).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })
    await expect(fixture.service.update({ ...updateInput, name: 'Archive me' })).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })
    await expect(fixture.service.grantAdditionalDirectory({
      spaceId: created.id,
      root: join(fixture.root, 'blocked-grant'),
    })).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })

    const repository = createSpaceRepository(fixture.database)
    expect(() => repository.update({
      additionalDirectories: [],
      event: {
        createdAt: '2026-11-10T00:00:00.000Z',
        eventType: 'space.config.updated',
        id: 'direct-archived-update',
        payload: {},
        spaceId: created.id,
      },
      id: created.id,
      memoryScope: 'space_only',
      name: 'Direct write',
      primaryDirectory: null,
      updatedAt: '2026-11-10T00:00:00.000Z',
    })).toThrowError(expect.objectContaining({ code: 'SPACE_ARCHIVED' }))

    const afterBlocked = repository.findById(created.id)!
    expect(afterBlocked).toMatchObject({
      name: 'Archive me',
      memoryScope: 'personal_and_space',
      archivedAt: archived.archivedAt,
      additionalDirectories: created.additionalDirectories,
      primaryDirectory: created.primaryDirectory,
    })

    const restored = await fixture.service.restore(created.id)
    expect(restored).toMatchObject({
      archivedAt: null,
      primaryDirectory: created.primaryDirectory,
      additionalDirectories: created.additionalDirectories,
    })
    expect(fixture.database.prepare('SELECT archived_at FROM spaces WHERE id = ?').get(created.id)).toEqual({ archived_at: null })
    expect(events).toHaveLength(2)
    expect(events[1]).toMatchObject({ kind: 'updated', spaceId: created.id, facets: ['availability'], revokedDirectoryIds: [] })

    const restoredAgain = await fixture.service.restore(created.id)
    expect(restoredAgain.archivedAt).toBeNull()
    expect(events).toHaveLength(2)

    const persistedEvents = fixture.database.prepare('SELECT event_type, payload_json FROM space_events WHERE space_id = ? ORDER BY rowid').all(created.id) as Array<{ event_type: string, payload_json: string }>
    expect(persistedEvents.map(row => ({ eventType: row.event_type, payload: JSON.parse(row.payload_json) }))).toEqual([
      { eventType: 'space.config.updated', payload: { changes: { archivedAt: { from: null, to: archived.archivedAt } } } },
      { eventType: 'space.config.updated', payload: { changes: { archivedAt: { from: archived.archivedAt, to: null } } } },
    ])

    const renamed = await fixture.service.update({ ...updateInput, name: 'Editable after restore' })
    expect(renamed).toMatchObject({ name: 'Editable after restore', archivedAt: null })
    expect(events).toHaveLength(3)
  })

  it('rejects archive and restore for missing or deleted spaces with SPACE_UNAVAILABLE', async () => {
    const fixture = await createFixture()
    await expect(fixture.service.archive('missing')).rejects.toMatchObject({ code: 'SPACE_UNAVAILABLE' })
    await expect(fixture.service.restore('missing')).rejects.toMatchObject({ code: 'SPACE_UNAVAILABLE' })

    const deleted = await fixture.service.create(spaceInput('Deleted', fixture.directory))
    await fixture.service.delete(deleted.id)
    await expect(fixture.service.archive(deleted.id)).rejects.toMatchObject({ code: 'SPACE_UNAVAILABLE' })
    await expect(fixture.service.restore(deleted.id)).rejects.toMatchObject({ code: 'SPACE_UNAVAILABLE' })
  })

  it('blocks archive while runs are active and allows archive after runs finish', async () => {
    const fixture = await createFixture()
    const space = await fixture.service.create(spaceInput('Busy', fixture.directory))
    const events: SpaceCommit[] = []
    fixture.service.onDidCommit(event => events.push(event))
    seedTurn(fixture.database, space.id)

    await expect(fixture.service.archive(space.id)).rejects.toMatchObject({ code: 'SPACE_HAS_ACTIVE_RUNS' })
    expect(fixture.service.list()[0]?.archivedAt).toBeNull()
    expect(events).toEqual([])
    expect(fixture.database.prepare('SELECT COUNT(*) AS count FROM space_events WHERE space_id = ?').get(space.id)).toEqual({ count: 0 })

    const runs = createRunRepository(fixture.database)
    runs.markRunning('run-1', '2026-08-19T00:00:01.000Z')
    runs.reconcileTerminal('run-1', 'completed', '2026-08-19T00:00:02.000Z', null)
    await expect(fixture.service.archive(space.id)).resolves.toMatchObject({ archivedAt: expect.any(String) })
    expect(events).toHaveLength(1)
  })

  it('rejects archive for enabled associated automations while ignoring paused, blocked, deleted or unrelated automations', async () => {
    const fixture = await createFixture()
    const target = await fixture.service.create(spaceInput('Target', fixture.directory))
    const unrelated = await fixture.service.create(spaceInput('Unrelated', fixture.root))
    seedAutomation(fixture.database, { id: 'auto-active', spaceId: target.id, status: 'active' })
    seedAutomation(fixture.database, { id: 'auto-paused', spaceId: unrelated.id, status: 'paused' })
    seedAutomation(fixture.database, { id: 'auto-blocked', spaceId: unrelated.id, status: 'blocked' })
    seedAutomation(fixture.database, { id: 'auto-completed', spaceId: unrelated.id, status: 'completed' })
    seedAutomation(fixture.database, { id: 'auto-deleted', spaceId: unrelated.id, status: 'active', deletedAt: '2026-08-19T01:00:00.000Z' })

    await expect(fixture.service.archive(target.id)).rejects.toMatchObject({ code: 'SPACE_HAS_ENABLED_AUTOMATIONS' })
    expect(fixture.database.prepare('SELECT archived_at FROM spaces WHERE id = ?').get(target.id)).toEqual({ archived_at: null })

    fixture.database.prepare('UPDATE automations SET status = \'paused\', next_run_at = NULL WHERE id = \'auto-active\'').run()
    await expect(fixture.service.archive(target.id)).resolves.toMatchObject({ archivedAt: expect.any(String) })
    await expect(fixture.service.archive(unrelated.id)).resolves.toMatchObject({ archivedAt: expect.any(String) })

    const runningAutomation = await createFixture()
    const runningSpace = await runningAutomation.service.create(spaceInput('Running automation', runningAutomation.directory))
    seedAutomation(runningAutomation.database, { id: 'auto-running-enabled', spaceId: runningSpace.id, status: 'active' })
    seedTurn(runningAutomation.database, runningSpace.id)
    await expect(runningAutomation.service.archive(runningSpace.id)).rejects.toMatchObject({ code: 'SPACE_HAS_ENABLED_AUTOMATIONS' })
  })

  it('blocks archive for running or queued automation occurrences even when the parent automation is paused', async () => {
    const fixture = await createFixture()
    const space = await fixture.service.create(spaceInput('Queued automation', fixture.directory))
    seedAutomation(fixture.database, { id: 'auto-paused-queue', spaceId: space.id, status: 'paused' })
    seedQueuedAutomationOccurrence(fixture.database, 'auto-paused-queue', 'occ-queued')

    const repository = createSpaceRepository(fixture.database)
    expect(repository.hasActiveRuns(space.id)).toBe(false)
    expect(repository.hasRunningAutomations(space.id)).toBe(true)
    await expect(fixture.service.archive(space.id)).rejects.toMatchObject({ code: 'SPACE_HAS_ACTIVE_RUNS' })

    fixture.database.prepare('UPDATE automation_occurrences SET status = \'cancelled\' WHERE id = \'occ-queued\'').run()
    expect(repository.hasRunningAutomations(space.id)).toBe(false)
    await expect(fixture.service.archive(space.id)).resolves.toMatchObject({ archivedAt: expect.any(String) })
  })

  it('serializes concurrent update, archive and restore operations per space', async () => {
    const fixture = await createFixture()
    const created = await fixture.service.create(spaceInput('Concurrent', fixture.directory))
    const input = {
      ...spaceInput('Concurrent', fixture.directory),
      spaceId: created.id,
      primaryDirectory: { id: created.primaryDirectory!.id, root: fixture.directory },
    }

    const firstUpdate = fixture.service.update({ ...input, name: 'Renamed before archive' })
    const firstArchive = fixture.service.archive(created.id)
    const [updated, archived] = await Promise.all([firstUpdate, firstArchive])
    expect(updated.name).toBe('Renamed before archive')
    expect(archived).toMatchObject({ name: 'Renamed before archive', archivedAt: expect.any(String) })

    const blockedUpdate = fixture.service.update({ ...input, name: 'Blocked while queued' })
    const restoring = fixture.service.restore(created.id)
    await expect(blockedUpdate).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })
    await expect(restoring).resolves.toMatchObject({ archivedAt: null })

    const secondArchive = fixture.service.archive(created.id)
    const updateAfterArchive = fixture.service.update({ ...input, name: 'After archive' })
    await expect(secondArchive).resolves.toMatchObject({ archivedAt: expect.any(String) })
    await expect(updateAfterArchive).rejects.toMatchObject({ code: 'SPACE_ARCHIVED' })
  })
})

async function createFixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lexora-buddy-spaces-')))
  directories.push(root)
  const directory = join(root, 'workspace')
  await mkdir(directory)
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  databases.push(database)
  return {
    database,
    directory,
    root,
    service: new SpaceService(createSpaceRepository(database), () => {}),
  }
}

function spaceInput(name: string, root: string) {
  return {
    memoryScope: 'personal_and_space' as const,
    name,
    primaryDirectory: { id: null, root },
    primaryDirectorySelectionVerified: true,
  }
}

function seedTurn(database: DatabaseSync, spaceId: string): void {
  prepareTestTurnRequest(database, {
    attachmentBindings: [],
    branchId: 'branch-1',
    conversationId: 'conversation-1',
    createdAt: '2026-08-19T00:00:00.000Z',
    approvalPolicy: 'policy' as const,
    executionProfile: 'workspace_write',
    model: 'model-1',
    provider: 'provider-1',
    requestFingerprint: 'fingerprint-1',
    requestId: 'request-1',
    runId: 'run-1',
    runInput: {
      attachmentIds: [],
      contextItems: [],
      prompt: 'hello',
      reasoning: null,
      serviceTier: null,
    },
    spaceId,
    title: 'Conversation',
    userMessageContent: { text: 'hello' },
    userMessageId: 'message-1',
  })
}

function seedAutomation(
  database: DatabaseSync,
  input: { id: string, spaceId: string, status: 'active' | 'paused' | 'blocked' | 'completed', deletedAt?: string },
): void {
  database.prepare(`
    INSERT INTO automations (
      id, actor_id, name, prompt, space_id, execution_profile, model_mode, provider_id, model_id, reasoning,
      schedule_kind, schedule_json, timezone, active_from, active_until,
      status, blocked_reason, next_run_at, last_run_at, deleted_at, revision, created_at, updated_at
    ) VALUES (
      ?, NULL, 'Automation', 'Run prompt', ?, 'workspace_write', 'default', NULL, NULL, NULL,
      'calendar', '{"kind":"calendar","time":"09:00"}', 'UTC', NULL, NULL,
      ?, ?, ?, NULL, ?, 1, '2026-08-19T00:00:00.000Z', '2026-08-19T00:00:00.000Z'
    )
  `).run(
    input.id,
    input.spaceId,
    input.status,
    input.status === 'blocked' ? 'AUTOMATION_SPACE_UNAVAILABLE' : null,
    input.status === 'active' ? '2026-08-20T00:00:00.000Z' : null,
    input.deletedAt ?? null,
  )
}

function seedQueuedAutomationOccurrence(database: DatabaseSync, automationId: string, id: string): void {
  database.prepare(`
    INSERT INTO automation_occurrences (
      id, automation_id, trigger_kind, dedupe_key, scheduled_for,
      automation_revision, execution_snapshot_json, status, queued_at
    ) VALUES (?, ?, 'scheduled', ?, '2026-08-19T00:00:00.000Z', 1, '{}', 'queued', '2026-08-19T00:00:00.000Z')
  `).run(id, automationId, `dedupe-${id}`)
}
