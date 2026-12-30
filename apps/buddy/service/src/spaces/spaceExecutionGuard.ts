import type { SpaceRecord, SpaceRepository } from '../storage/spaceRepository'
import { BuddyServiceError } from '../rpc/runtimeRequest'
import { requireActiveSpace } from './requireActiveSpace'

export type SpaceArchiveLookup = Pick<SpaceRepository, 'findById'>

export function isSpaceArchived(space: SpaceRecord | null | undefined): boolean {
  return space?.archivedAt != null
}

export function isSpaceArchivedById(
  spaces: SpaceArchiveLookup | undefined,
  spaceId: string | null | undefined,
): boolean {
  return Boolean(spaceId && spaces && isSpaceArchived(spaces.findById(spaceId)))
}

export function assertSpaceNotArchived(space: SpaceRecord | null | undefined): void {
  if (isSpaceArchived(space))
    throw new BuddyServiceError('SPACE_ARCHIVED')
}

export function requireExecutableSpace(space: SpaceRecord | null): SpaceRecord {
  const active = requireActiveSpace(space)
  assertSpaceNotArchived(active)
  return active
}

export function isSpaceArchivedError(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === 'object'
    && 'code' in error
    && (error as { code?: unknown }).code === 'SPACE_ARCHIVED',
  )
}
