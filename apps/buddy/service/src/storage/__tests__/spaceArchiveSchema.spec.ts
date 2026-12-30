import type { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openBuddyDatabase } from '../database'
import { SPACE_ARCHIVE_COLUMN_NAME, SPACE_ARCHIVE_INDEX_NAME } from '../migrations/spaceArchiveSchema'
import { BUDDY_SCHEMA_MIGRATIONS, BUDDY_SCHEMA_VERSION } from '../schema'
import { createSpaceRepository } from '../spaceRepository'
import { MIGRATION_TEST_TIMEOUT, openMigrationFixtureDatabase } from './migrationFixture'

const databases: DatabaseSync[] = []
const directories: string[] = []

afterEach(() => {
  for (const database of databases.splice(0)) {
    if (database.isOpen)
      database.close()
  }
  for (const directory of directories.splice(0))
    rmSync(directory, { force: true, recursive: true })
})

function track<T extends DatabaseSync>(database: T): T {
  databases.push(database)
  return database
}

function tempDatabasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), 'lexora-space-archive-schema-'))
  directories.push(directory)
  return join(directory, 'buddy.sqlite3')
}

function createRecord(id: string) {
  return {
    additionalDirectories: [],
    createdAt: '2026-11-10T00:00:00.000Z',
    id,
    memoryScope: 'personal_and_space' as const,
    name: id,
    primaryDirectory: null,
  }
}

describe('space archive schema completion', { timeout: MIGRATION_TEST_TIMEOUT }, () => {
  it('adds archived_at without consuming an upstream migration number and preserves values on reopen', () => {
    const databasePath = tempDatabasePath()
    const database = track(openBuddyDatabase({ databasePath }))
    const repository = createSpaceRepository(database)
    repository.create(createRecord('space-1'))
    repository.create(createRecord('space-2'))
    expect(database.prepare('PRAGMA user_version').get()).toEqual({ user_version: BUDDY_SCHEMA_VERSION })

    repository.archive('space-1', '2026-11-10T01:00:00.000Z', {
      createdAt: '2026-11-10T01:00:00.000Z',
      eventType: 'space.config.updated',
      id: 'event-archive-1',
      payload: { changes: { archivedAt: { from: null, to: '2026-11-10T01:00:00.000Z' } } },
      spaceId: 'space-1',
    })
    database.close()

    const reopened = track(openBuddyDatabase({ databasePath }))
    expect(reopened.prepare('PRAGMA user_version').get()).toEqual({ user_version: BUDDY_SCHEMA_VERSION })
    expect(reopened.prepare('PRAGMA table_info(spaces)').all().map(row => row.name)).toContain(SPACE_ARCHIVE_COLUMN_NAME)
    expect(reopened.prepare('SELECT name FROM sqlite_master WHERE type = \'index\' AND name = ?').get(SPACE_ARCHIVE_INDEX_NAME)).toEqual({ name: SPACE_ARCHIVE_INDEX_NAME })
    expect(createSpaceRepository(reopened).findById('space-1')).toMatchObject({ id: 'space-1', archivedAt: '2026-11-10T01:00:00.000Z', revokedAt: null })
    expect(createSpaceRepository(reopened).findById('space-2')).toMatchObject({ id: 'space-2', archivedAt: null })
  })

  it('backfills archived_at on an existing current-version database opened without the column', () => {
    const databasePath = tempDatabasePath()
    const seeded = track(openBuddyDatabase({ databasePath }))
    createSpaceRepository(seeded).create(createRecord('space-1'))
    seeded.exec(`DROP INDEX ${SPACE_ARCHIVE_INDEX_NAME}`)
    seeded.exec('ALTER TABLE spaces DROP COLUMN archived_at')
    expect(seeded.prepare('PRAGMA user_version').get()).toEqual({ user_version: BUDDY_SCHEMA_VERSION })
    seeded.close()

    const upgraded = track(openBuddyDatabase({ databasePath }))
    expect(upgraded.prepare('PRAGMA user_version').get()).toEqual({ user_version: BUDDY_SCHEMA_VERSION })
    expect(createSpaceRepository(upgraded).findById('space-1')).toMatchObject({ id: 'space-1', archivedAt: null })
    expect(upgraded.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    upgraded.close()

    const reopened = track(openBuddyDatabase({ databasePath }))
    expect(reopened.prepare('PRAGMA user_version').get()).toEqual({ user_version: BUDDY_SCHEMA_VERSION })
    expect(reopened.prepare('SELECT archived_at FROM spaces WHERE id = \'space-1\'').get()).toEqual({ archived_at: null })
  })

  it('upgrades legacy versioned schemas with archived_at defaulting to null', () => {
    const databasePath = tempDatabasePath()
    const legacy = track(openMigrationFixtureDatabase(databasePath))
    for (const migration of BUDDY_SCHEMA_MIGRATIONS.filter(item => item.version <= 44)) {
      legacy.exec(migration.sql)
      legacy.exec(`PRAGMA user_version = ${migration.version}`)
    }
    legacy.exec(`
      INSERT INTO spaces (id, name, memory_scope, icon, icon_color, revoked_at, created_at, updated_at)
      VALUES ('legacy-space', 'Legacy', 'personal_and_space', 'folder', 'default', NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `)
    legacy.close()

    const upgraded = track(openBuddyDatabase({ databasePath }))
    expect(upgraded.prepare('PRAGMA user_version').get()).toEqual({ user_version: BUDDY_SCHEMA_VERSION })
    const repository = createSpaceRepository(upgraded)
    expect(repository.findById('legacy-space')).toMatchObject({ archivedAt: null, name: 'Legacy' })
    const archived = repository.archive('legacy-space', '2026-01-02T00:00:00.000Z', {
      createdAt: '2026-01-02T00:00:00.000Z',
      eventType: 'space.config.updated',
      id: 'legacy-archive-event',
      payload: { changes: { archivedAt: { from: null, to: '2026-01-02T00:00:00.000Z' } } },
      spaceId: 'legacy-space',
    })
    expect(archived.archivedAt).toBe('2026-01-02T00:00:00.000Z')
    expect(repository.findById('legacy-space')?.archivedAt).toBe('2026-01-02T00:00:00.000Z')
    expect(repository.restore('legacy-space', '2026-01-03T00:00:00.000Z', {
      createdAt: '2026-01-03T00:00:00.000Z',
      eventType: 'space.config.updated',
      id: 'legacy-restore-event',
      payload: { changes: { archivedAt: { from: '2026-01-02T00:00:00.000Z', to: null } } },
      spaceId: 'legacy-space',
    }).archivedAt).toBeNull()
  })
})
