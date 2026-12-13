import { Buffer } from 'node:buffer'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { BUDDY_AVATAR_GALLERY_LIMIT } from '../../../../shared/buddies/buddyApi'
import { buddySettingsSchema } from '../../../../shared/buddies/buddySettings'
import { BuddiesService } from '../../buddies/BuddiesService'
import { mergeBackupDatabase, selectBackupDatabase } from '../backupDatabase'
import { createBuddyRepository } from '../buddyRepository'
import { createConversationRepository } from '../conversationRepository'
import { openBuddyDatabase } from '../database'
import { BUDDY_SCHEMA_MIGRATIONS } from '../schema'

const homes: string[] = []
const databases: DatabaseSync[] = []
function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'buddy-avatar-'))
  homes.push(home)
  const databasePath = join(home, 'buddy.sqlite3')
  function open() {
    const db = openBuddyDatabase({ databasePath })
    databases.push(db)
    return db
  }
  return { databasePath, open }
}
afterEach(() => {
  for (const db of databases.splice(0)) {
    if (db.isOpen)
      db.close()
  }
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true })
})
function avatar(index: number) {
  return `data:image/png;base64,${Buffer.from([1, 2, index]).toString('base64')}`
}

function avatarUrl(image: ReturnType<ReturnType<typeof createBuddyRepository>['readAvatar']>) {
  return image && `data:${image.mimeType};base64,${image.bytes.toString('base64')}`
}

it('migrates selected and historical images once without truncating oversized galleries or changing identities', async () => {
  const storage = fixture()
  const old = new DatabaseSync(storage.databasePath)
  databases.push(old)
  old.exec('PRAGMA foreign_keys = OFF')
  for (const migration of BUDDY_SCHEMA_MIGRATIONS.filter(item => item.version <= 44))
    old.exec(migration.sql)
  old.exec('PRAGMA user_version = 44')
  const gallery = Array.from({ length: BUDDY_AVATAR_GALLERY_LIMIT + 1 }, (_, index) => avatar(index))
  old.prepare('UPDATE buddies SET avatar = ?, custom_avatars_json = ?, revision = 9 WHERE id = \'default\'').run(gallery[0]!, JSON.stringify(gallery))
  old.prepare('UPDATE buddies SET avatar = ?, deleted_at = updated_at WHERE id = \'npc-explorer\'').run(gallery[0]!)
  old.close()
  const migrated = storage.open()
  const repo = createBuddyRepository(migrated)
  const profile = repo.get('default')
  expect(profile.revision).toBe(9)
  expect(profile.executionRevision).toBe(9)
  expect(profile.customAvatars.map(id => avatarUrl(repo.readAvatar(id)))).toEqual(gallery)
  expect(JSON.stringify(profile)).not.toContain('base64')
  expect(migrated.prepare('SELECT count(*) AS n FROM buddy_avatar_images').get()?.n).toBe(gallery.length)
  expect(repo.get('npc-explorer')).toMatchObject({ avatar: profile.avatar, customAvatars: [profile.avatar] })
  expect(repo.readAvatar(profile.avatar!)).toMatchObject({ mimeType: 'image/png', bytes: Buffer.from([1, 2, 0]) })
  await expect(new BuddiesService(repo, { getModelType: () => null }).update({ buddyId: 'default', expectedRevision: 9, avatar: avatar(99) })).rejects.toMatchObject({ code: 'BUDDY_GALLERY_FULL' })
  const renamed = repo.update({ buddyId: 'default', expectedRevision: 9, name: 'Renamed' })
  expect(renamed.customAvatars).toEqual(profile.customAvatars)
  repo.update({ buddyId: 'default', expectedRevision: renamed.revision, avatar: null, customAvatars: [] })
  migrated.close()
  const reopened = storage.open()
  expect(reopened.prepare('SELECT count(*) AS n FROM buddy_avatar_images').get()?.n).toBe(1)
  expect(avatarUrl(createBuddyRepository(reopened).readAvatar(profile.avatar!))).toBe(avatar(0))
})

it('keeps a multi-megabyte gallery out of the directory and reads selected images on demand', () => {
  const db = fixture().open()
  const repo = createBuddyRepository(db)
  const gallery = Array.from({ length: BUDDY_AVATAR_GALLERY_LIMIT }, (_, i) =>
    `data:image/png;base64,${Buffer.alloc(128 * 1024, i).toString('base64')}`)
  const buddy = repo.create({ name: 'Large gallery', avatar: gallery[0], customAvatars: gallery })
  const directory = JSON.stringify(repo.list())
  expect(directory).not.toContain('base64')
  expect(directory).not.toContain('customAvatars')
  expect(directory.length).toBeLessThan(32_768)
  expect(avatarUrl(repo.readAvatar(buddy.avatar!))).toBe(gallery[0])
  expect(db.prepare('SELECT count(*) AS n FROM buddy_avatar_images').get()?.n).toBe(gallery.length)
})

it('rolls back invalid avatar data and retries from the last committed version', () => {
  const storage = fixture()
  const old = new DatabaseSync(storage.databasePath)
  databases.push(old)
  old.exec('PRAGMA foreign_keys = OFF')
  for (const migration of BUDDY_SCHEMA_MIGRATIONS.filter(item => item.version <= 49))
    old.exec(migration.sql)
  old.exec('PRAGMA user_version = 49')
  const gallery = JSON.stringify([avatar(1), 'data:image/png;base64,!'])
  old.prepare('UPDATE buddies SET custom_avatars_json = ? WHERE id = ?').run(gallery, 'default')
  old.close()
  expect(() => storage.open()).toThrow()
  const check = new DatabaseSync(storage.databasePath)
  databases.push(check)
  expect(check.prepare('PRAGMA user_version').get()?.user_version).toBe(49)
  expect(check.prepare('SELECT custom_avatars_json FROM buddies WHERE id = ?').get('default')?.custom_avatars_json).toBe(gallery)
  expect(check.prepare('SELECT name FROM sqlite_schema WHERE name = ?').get('buddy_avatar_images')).toBeUndefined()
  check.prepare('UPDATE buddies SET custom_avatars_json = ? WHERE id = ?').run(JSON.stringify([avatar(1)]), 'default')
  check.close()
  expect(storage.open().prepare('SELECT count(*) AS n FROM buddy_avatar_images').get()?.n).toBe(1)
})

it('keeps in-flight execution versions on avatar edits and invalidates them on changes to identity or instructions', () => {
  const db = fixture().open()
  const repo = createBuddyRepository(db)
  const actor = repo.get('default')
  const original = { buddyId: actor.id, expectedRevision: actor.revision }
  const updated = repo.update({ ...original, avatar: avatar(8) })
  expect(updated.revision).toBeGreaterThan(actor.revision)
  expect(updated.executionRevision).toBe(actor.executionRevision)
  expect(() => repo.update({ ...original, name: 'Stale' })).toThrow(expect.objectContaining({ code: 'BUDDY_CONFLICT' }))
  const renamed = repo.update({ buddyId: actor.id, expectedRevision: updated.revision, name: 'New name' })
  expect(renamed.executionRevision).toBe(renamed.revision)
  const configured = repo.update({ buddyId: actor.id, expectedRevision: renamed.revision, settings: buddySettingsSchema.parse({ ...renamed.settings, instructions: 'Verify sources.' }) })
  expect(configured.executionRevision).toBe(configured.revision)
  expect(configured.executionRevision).not.toBe(renamed.executionRevision)
  expect(repo.summary(actor.id).avatar).toBe(updated.avatar)
  expect(repo.summary(actor.id)).not.toHaveProperty('customAvatars')
})

it('keeps shared images for duplicates and rejects unowned references without writing a partial profile', () => {
  const db = fixture().open()
  const repo = createBuddyRepository(db)
  const initial = repo.create({ name: 'Shared', kind: 'npc', avatar: avatar(1) })
  const copy = repo.create({ name: 'Copy', avatar: avatar(1) })
  const before = repo.state()
  expect(() => repo.create({ name: 'Unrelated', customAvatars: [avatar(2), initial.avatar!] })).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }))
  expect(repo.state()).toEqual(before)
  repo.update({ buddyId: initial.id, expectedRevision: initial.revision, avatar: null, customAvatars: [] })
  expect(avatarUrl(repo.readAvatar(copy.avatar!))).toBe(avatar(1))
  repo.update({ buddyId: copy.id, expectedRevision: copy.revision, avatar: null, customAvatars: [] })
  expect(db.prepare('SELECT count(*) AS n FROM buddy_avatar_images').get()?.n).toBe(0)
})

it('retains only dependent images in task backups and restores the full gallery with companions', () => {
  const storage = fixture()
  const source = storage.open()
  const repo = createBuddyRepository(source)
  const actor = repo.update({ buddyId: 'default', expectedRevision: repo.get('default').revision, avatar: avatar(1), customAvatars: [avatar(2)] })
  const other = repo.create({ name: 'Unrelated', avatar: avatar(3) })
  createConversationRepository(source).create({ id: 'task', branchId: 'branch', title: 'Task', spaceId: null, approvalPolicy: 'policy', executionProfile: 'workspace_write', createdAt: '2026-12-01T00:00:00.000Z' })
  const restored = fixture()
  const target = restored.open()
  mergeBackupDatabase(target, source, ['buddies'])
  target.close()
  const result = createBuddyRepository(restored.open())
  expect(result.get(actor.id).customAvatars.map(result.readAvatar).map(avatarUrl)).toEqual([avatar(2), avatar(1)])
  expect(avatarUrl(result.readAvatar(other.avatar!))).toBe(avatar(3))
  selectBackupDatabase(source, ['tasks'])
  source.close()
  const tasks = createBuddyRepository(storage.open())
  expect(tasks.get(actor.id).customAvatars.map(tasks.readAvatar).map(avatarUrl)).toEqual([avatar(2), avatar(1)])
  expect(tasks.readAvatar(other.avatar!)).toBeNull()
})
