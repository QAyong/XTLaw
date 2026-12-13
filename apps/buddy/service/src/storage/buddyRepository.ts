import type { DatabaseSync } from 'node:sqlite'
import type { BuddyAvatarImage } from '../../../platform/service/buddyAvatarUpload'
import type { BuddyCatalog, BuddyCreate, BuddyDefaultUpdate, BuddyMutation, BuddyUpdate, LocalBuddy } from '../../../shared/buddies/buddyApi'
import type { BuddySettings } from '../../../shared/buddies/buddySettings'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { buddySchema, buddySummarySchema, BUILTIN_BUDDY_ID } from '../../../shared/buddies/buddyApi'
import { buddySettingsSchema, DEFAULT_BUDDY_SETTINGS } from '../../../shared/buddies/buddySettings'
import { BuddyServiceError } from '../rpc/runtimeRequest'
import { pruneBuddyAvatars, readBuddyAvatarImage, storeBuddyAvatar } from './buddyAvatarImages'
import { buddyExecutionColumn, withTransaction } from './database'

export function createBuddyRepository(database: DatabaseSync) {
  const hasImageStore = !!database.prepare('SELECT 1 FROM sqlite_schema WHERE name = \'buddy_avatar_images\'').get()
  const executionColumn = buddyExecutionColumn(database)
  const advanceExecution = executionColumn === 'revision' ? '' : 'execution_revision = revision + 1, '
  const select = `SELECT ${executionColumn} AS executionRevision, id, kind, enabled, name, avatar, custom_avatars_json, description, settings_json, deleted_at AS deletedAt, revision, created_at AS createdAt, updated_at AS updatedAt FROM buddies`

  function get(id: string): LocalBuddy {
    const row = database.prepare(`${select} WHERE id = ?`).get(id)
    if (!row)
      throw new BuddyServiceError('BUDDY_NOT_FOUND')
    return toBuddy(row)
  }

  function state() {
    return database.prepare('SELECT default_buddy_id AS defaultBuddyId, revision FROM buddy_catalog WHERE id = 1').get() as { defaultBuddyId: string, revision: number }
  }

  const directoryQuery = `SELECT b.id, b.kind, b.name, b.description, b.enabled, b.avatar, b.revision,
    b.deleted_at AS deletedAt, b.created_at AS createdAt, b.updated_at AS updatedAt,
    json_extract(b.settings_json, '$.model') AS model,
    json_extract(b.settings_json, '$.npcIds') AS npcIds,
    CASE WHEN json_extract(b.settings_json, '$.tools.mode') = 'selected' THEN json_array_length(b.settings_json, '$.tools.ids') END AS selectedToolCount
    FROM buddies b`

  function summary(row: Record<string, unknown>) {
    const { model, npcIds, selectedToolCount, ...profile } = row
    const value = buddySummarySchema.parse({
      ...profile,
      enabled: profile.enabled === 1,
      createdAt: normalizeStoredUtcTimestamp(profile.createdAt),
      updatedAt: normalizeStoredUtcTimestamp(profile.updatedAt),
      deletedAt: normalizeStoredUtcTimestamp(profile.deletedAt),
      settings: { npcIds: npcIds ? JSON.parse(String(npcIds)) : [], model: model ? JSON.parse(String(model)) : null, ...(selectedToolCount === null ? {} : { selectedToolCount }) },
    })
    return value
  }

  function list(): BuddyCatalog {
    return { ...state(), buddies: database.prepare(`${directoryQuery} WHERE b.deleted_at IS NULL ORDER BY b.created_at, b.id`).all().map(summary) }
  }

  function active(id: string) {
    const buddy = get(id)
    if (buddy.deletedAt)
      throw new BuddyServiceError('BUDDY_DELETED')
    return buddy
  }

  function writable(input: BuddyMutation) {
    const buddy = active(input.buddyId)
    if (buddy.revision !== input.expectedRevision)
      throw new BuddyServiceError('BUDDY_CONFLICT')
    return buddy
  }

  function changed() {
    database.prepare('UPDATE buddy_catalog SET revision = revision + 1 WHERE id = 1').run()
  }

  function prepareAvatars(input: BuddyCreate | BuddyUpdate, current?: LocalBuddy, uploads?: ReadonlyMap<string, BuddyAvatarImage>) {
    if (current && input.avatar === undefined && input.customAvatars === undefined)
      return { avatar: current.avatar, customAvatars: JSON.stringify(current.customAvatars) }
    const previous = new Set(current?.customAvatars)
    const selected = input.avatar === undefined ? current?.avatar ?? null : input.avatar
    const gallery = new Set(input.customAvatars ?? previous)
    if (selected && !selected.startsWith('preset:'))
      gallery.add(selected)
    const references = new Map<string, string>()
    for (const source of gallery) {
      const image = uploads?.get(source)
      if (source.startsWith('image:') && !previous.has(source) && !image)
        throw new BuddyServiceError('VALIDATION_FAILED')
      if (image)
        references.set(source, hasImageStore ? storeBuddyAvatar(database, image) : `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}`)
      else
        references.set(source, hasImageStore && source.startsWith('data:') ? storeBuddyAvatar(database, source) : source)
    }
    const images = [...new Set(references.values())]
    return { avatar: selected && (references.get(selected) ?? selected), customAvatars: JSON.stringify(images) }
  }

  function updateProfile(input: BuddyUpdate, uploads?: ReadonlyMap<string, BuddyAvatarImage>): LocalBuddy {
    const current = writable(input)
    const name = input.name ?? current.name
    const { avatar, customAvatars } = prepareAvatars(input, current, uploads)
    const description = input.description ?? current.description
    const enabled = input.enabled ?? current.enabled
    if (!enabled && state().defaultBuddyId === current.id)
      throw new BuddyServiceError('BUDDY_DEFAULT_PROTECTED')
    const parsedSettings = buddySettingsSchema.parse(input.settings ?? current.settings)
    const npcIds = [...new Set(parsedSettings.npcIds)]
    if (current.kind === 'npc' && npcIds.length)
      throw new BuddyServiceError('BUDDY_INVALID_NPC_BINDING')
    if (input.settings && parsedSettings.npcTeamEnabled) {
      for (const id of npcIds) {
        const npc = get(id)
        if (id === current.id || npc.kind !== 'npc' || !npc.enabled || npc.deletedAt)
          throw new BuddyServiceError('BUDDY_INVALID_NPC_BINDING')
      }
    }
    const settings = JSON.stringify({ ...parsedSettings, npcIds })
    const executionChanged = enabled !== current.enabled || name !== current.name || description !== current.description || settings !== JSON.stringify(current.settings)
    if (!executionChanged && avatar === current.avatar && customAvatars === JSON.stringify(current.customAvatars))
      return current
    database.prepare(`UPDATE buddies SET ${executionChanged ? advanceExecution : ''}name = ?, avatar = ?, custom_avatars_json = ?, description = ?, settings_json = ?, enabled = ?, revision = revision + 1, updated_at = ? WHERE id = ?`)
      .run(name, avatar, customAvatars, description, settings, Number(enabled), new Date().toISOString(), current.id)
    if (hasImageStore && input.customAvatars)
      pruneBuddyAvatars(database)
    changed()
    return get(current.id)
  }

  return {
    get,
    readAvatar(id: string) {
      return hasImageStore ? readBuddyAvatarImage(database, id) ?? null : null
    },
    state,
    list,
    summary(id: string) {
      const row = database.prepare(`${directoryQuery} WHERE b.id = ?`).get(id)
      if (!row)
        throw new BuddyServiceError('BUDDY_NOT_FOUND')
      return summary(row)
    },
    create(input: BuddyCreate, uploads?: ReadonlyMap<string, BuddyAvatarImage>): LocalBuddy {
      return withTransaction(database, () => {
        const id = randomUUID()
        const now = new Date().toISOString()
        const kind = input.kind ?? 'actor'
        const { avatar, customAvatars } = prepareAvatars(input, undefined, uploads)
        const settings = { ...DEFAULT_BUDDY_SETTINGS, tools: { mode: kind === 'npc' ? 'none' : 'all' } }
        database.prepare('INSERT INTO buddies (id, kind, name, avatar, custom_avatars_json, description, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, kind, input.name, avatar, customAvatars, input.description ?? '', JSON.stringify(settings), now, now)
        changed()
        return get(id)
      })
    },
    update: (input: BuddyUpdate, uploads?: ReadonlyMap<string, BuddyAvatarImage>) => withTransaction(database, () => updateProfile(input, uploads)),
    /**
     * Inserts or refreshes a sub-agent that a market package ships. A live row keeps its enabled switch; a row the user
     * removed earlier comes back enabled. An id that belongs to an actor is never touched.
     */
    upsertManagedNpc(input: { id: string, name: string, description: string, settings: BuddySettings }): LocalBuddy {
      return withTransaction(database, () => {
        const settings = JSON.stringify(buddySettingsSchema.parse(input.settings))
        if (input.settings.npcIds.length)
          throw new BuddyServiceError('BUDDY_INVALID_NPC_BINDING')
        const now = new Date().toISOString()
        const row = database.prepare('SELECT kind, deleted_at AS deletedAt FROM buddies WHERE id = ?').get(input.id) as { kind: string, deletedAt: string | null } | undefined
        if (!row) {
          database.prepare('INSERT INTO buddies (id, kind, name, description, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(input.id, 'npc', input.name, input.description, settings, now, now)
        }
        else if (row.kind !== 'npc') {
          throw new BuddyServiceError('BUDDY_INVALID_NPC_BINDING')
        }
        else {
          database.prepare(`UPDATE buddies SET ${advanceExecution}name = ?, description = ?, settings_json = ?, enabled = CASE WHEN deleted_at IS NULL THEN enabled ELSE 1 END, deleted_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ?`)
            .run(input.name, input.description, settings, now, input.id)
        }
        changed()
        return get(input.id)
      })
    },
    resetProfile(input: BuddyMutation): LocalBuddy {
      return withTransaction(database, () => {
        writable(input)
        if (input.buddyId !== BUILTIN_BUDDY_ID)
          throw new BuddyServiceError('BUDDY_RESET_UNAVAILABLE')
        return updateProfile({ ...input, name: '晓晓', avatar: null, description: '' })
      })
    },
    delete(input: BuddyMutation): LocalBuddy {
      return withTransaction(database, () => {
        const current = writable(input)
        if (current.id === BUILTIN_BUDDY_ID)
          throw new BuddyServiceError('BUDDY_BUILTIN_PROTECTED')
        if (state().defaultBuddyId === current.id)
          throw new BuddyServiceError('BUDDY_DEFAULT_PROTECTED')
        const now = new Date().toISOString()
        database.prepare(`UPDATE buddies SET ${advanceExecution}deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`).run(now, now, current.id)
        changed()
        return get(current.id)
      })
    },
    setDefault(input: BuddyDefaultUpdate): BuddyCatalog {
      return withTransaction(database, () => {
        const buddy = active(input.buddyId)
        if (buddy.kind !== 'actor')
          throw new BuddyServiceError('BUDDY_NOT_ACTOR')
        if (!buddy.enabled)
          throw new BuddyServiceError('BUDDY_DISABLED')
        const current = state()
        if (input.expectedCatalogRevision !== current.revision)
          throw new BuddyServiceError('BUDDY_CONFLICT')
        if (current.defaultBuddyId !== input.buddyId) {
          database.prepare('UPDATE buddy_catalog SET default_buddy_id = ?, revision = revision + 1 WHERE id = 1').run(input.buddyId)
        }
        return list()
      })
    },
  }
}

export type BuddyRepository = ReturnType<typeof createBuddyRepository>

function toBuddy(row: Record<string, unknown>): LocalBuddy {
  const { settings_json: settings, custom_avatars_json: customAvatars, enabled, ...value } = row
  return buddySchema.parse({
    ...value,
    createdAt: normalizeStoredUtcTimestamp(value.createdAt),
    updatedAt: normalizeStoredUtcTimestamp(value.updatedAt),
    deletedAt: normalizeStoredUtcTimestamp(value.deletedAt),
    enabled: enabled === 1,
    customAvatars: JSON.parse(customAvatars as string),
    settings: JSON.parse(settings as string),
  })
}

function normalizeStoredUtcTimestamp(value: unknown): unknown {
  return typeof value === 'string' ? value.replace(/\+00:00$/, 'Z') : value
}
