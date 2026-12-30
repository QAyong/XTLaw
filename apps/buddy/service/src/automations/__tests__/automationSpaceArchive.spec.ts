import type { DatabaseSync } from 'node:sqlite'
import type { AutomationDefinitionDraft } from '../../../../shared/automation'
import type { AgentTaskAutomationActionOptions } from '../AgentTaskAutomationAction'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Temporal } from '../../../../shared/automation/temporal'
import { SpaceService } from '../../spaces/SpaceService'
import { createAutomationRepositories } from '../../storage/automationRepository'
import { createAutomationTurnRepository } from '../../storage/automationTurnRepository'
import { openBuddyDatabase } from '../../storage/database'
import { createRunRepository } from '../../storage/runRepository'
import { createSpaceRepository } from '../../storage/spaceRepository'
import { AgentTaskAutomationAction } from '../AgentTaskAutomationAction'
import { AutomationDispatcher } from '../AutomationDispatcher'
import { AutomationScheduler } from '../AutomationScheduler'
import { AutomationService } from '../AutomationService'
import { AutomationTurnService } from '../AutomationTurnService'
import { createAutomationTool } from '../createAutomationTool'

const NOW = '2026-08-24T00:00:00.000Z'

const databases: DatabaseSync[] = []
const disposers: Array<() => Promise<unknown> | void> = []

afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) {
    try {
      await dispose()
    }
    catch {
      // ignore cleanup failures between isolated fixtures
    }
  }
  for (const database of databases.splice(0)) {
    if (database.isOpen)
      database.close()
  }
})

describe('automation space archive guards', () => {
  it('rejects create, enable (resume/update), and runNow in an archived space while keeping read and cleanup available', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-def')
    const target = f.service.create({ draft: dailyDraft('First', space.id), requestId: 'create-first' })
    const paused = f.service.pause({ automationId: target.id, expectedRevision: target.revision, requestId: 'pause-first' })
    const other = f.service.create({ draft: dailyDraft('Second', space.id), requestId: 'create-second' })
    const otherPaused = f.service.pause({ automationId: other.id, expectedRevision: other.revision, requestId: 'pause-second' })
    const globalAutomation = f.service.create({ draft: dailyDraft('Global', null), requestId: 'create-global' })

    // Uses the real SpaceService.archive path (requires non-active automations).
    await f.spaceService.archive(space.id)
    expect(f.spaces.findById(space.id)?.archivedAt).toBeTruthy()

    expect(() => f.service.create({ draft: dailyDraft('New', space.id), requestId: 'create-blocked' }))
      .toThrow(expect.objectContaining({ code: 'SPACE_ARCHIVED' }))
    expect(() => f.service.resume({ automationId: target.id, expectedRevision: paused.revision, requestId: 'resume-blocked' }))
      .toThrow(expect.objectContaining({ code: 'SPACE_ARCHIVED' }))
    expect(() => f.service.update({
      automationId: target.id,
      draft: dailyDraft('Updated while archived', space.id),
      expectedRevision: paused.revision,
      requestId: 'update-blocked',
    })).toThrow(expect.objectContaining({ code: 'SPACE_ARCHIVED' }))
    expect(() => f.service.update({
      automationId: globalAutomation.id,
      draft: dailyDraft('Move to archived', space.id),
      expectedRevision: globalAutomation.revision,
      requestId: 'move-automation-blocked',
    })).toThrow(expect.objectContaining({ code: 'SPACE_ARCHIVED' }))
    expect(() => f.service.runNow({ automationId: target.id, expectedRevision: paused.revision, requestId: 'run-blocked' }))
      .toThrow(expect.objectContaining({ code: 'SPACE_ARCHIVED' }))

    expect(f.service.get(globalAutomation.id)?.spaceId).toBeNull()
    expect(f.service.listHistory({ automationId: target.id }).items).toEqual([])
    expect(f.service.get(target.id)?.status).toBe('paused')
    expect(f.service.list().items.map(item => item.id)).toContain(target.id)

    // Pause and delete remain available for cleanup of non-running automations.
    const pausedAgain = f.service.pause({ automationId: target.id, expectedRevision: paused.revision, requestId: 'pause-again' })
    expect(pausedAgain.status).toBe('paused')
    expect(f.service.delete({ automationId: other.id, expectedRevision: otherPaused.revision, requestId: 'delete-while-archived' }).status).toBe('completed')

    // Tool calls report SPACE_ARCHIVED rather than a generic failure, and list still works.
    const tool = createAutomationTool({ service: f.service })
    const createResult = await executeTool(tool, { operation: 'upsert', requestId: 'tool-create', draft: dailyDraft('Tool new', space.id) })
    expect(createResult).toMatchObject({ isError: true, details: { code: 'SPACE_ARCHIVED' } })
    expect(JSON.parse(createResult.content[0]!.text)).toEqual({ error: { code: 'SPACE_ARCHIVED' } })
    expect(await executeTool(tool, { operation: 'resume', automationId: target.id, expectedRevision: pausedAgain.revision, requestId: 'tool-resume' }))
      .toMatchObject({ isError: true, details: { code: 'SPACE_ARCHIVED' } })
    expect(await executeTool(tool, { operation: 'run_now', automationId: target.id, expectedRevision: pausedAgain.revision, requestId: 'tool-run' }))
      .toMatchObject({ isError: true, details: { code: 'SPACE_ARCHIVED' } })
    expect(await executeTool(tool, { operation: 'list' })).toMatchObject({ isError: false })

    // Restoring the space re-enables resume.
    await f.spaceService.restore(space.id)
    expect(f.service.resume({ automationId: target.id, expectedRevision: pausedAgain.revision, requestId: 'resume-after-restore' }).status).toBe('active')
  })

  it('does not claim or schedule due automations in an archived space and resumes catch-up after restore', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-sched')
    const automation = f.service.create({ draft: dailyDraft('Scheduled', space.id), requestId: 'create-sched' })
    const nextRunAt = automation.nextRunAt!

    // Archive directly at the repository level to also cover an archived space whose automation row is still active.
    f.spaces.archive(space.id, NOW, f.spaceEvent(space.id, NOW))

    expect(f.service.claimScheduled({
      automationId: automation.id,
      coalescedMissedCount: 0,
      expectedNextRunAt: nextRunAt,
      expectedRevision: automation.revision,
      scheduledFor: nextRunAt,
    })).toBeNull()
    expect(f.service.listHistory({ automationId: automation.id }).items).toEqual([])
    expect(f.service.get(automation.id)?.nextRunAt).toBe(nextRunAt)

    const dispatch = vi.fn(async (occurrence: { id: string, leaseOwner: string | null }) => {
      f.service.finishQueued({ id: occurrence.id, leaseOwner: occurrence.leaseOwner ?? 'owner-1', status: 'skipped', errorCode: 'AUTOMATION_DEFAULT_MODEL_UNAVAILABLE' })
    })
    const scheduler = new AutomationScheduler({
      automationService: f.service,
      clock: f.clock,
      createOwnerId: () => 'owner-1',
      dispatch,
    })
    disposers.push(async () => {
      await scheduler.dispose()
      await scheduler.settle()
    })

    f.clock.set(nextRunAt)
    await scheduler.start()
    await scheduler.settle()

    expect(dispatch).not.toHaveBeenCalled()
    expect(f.service.listHistory({ automationId: automation.id }).items).toEqual([])
    expect(f.service.get(automation.id)?.nextRunAt).toBe(nextRunAt)
    expect(scheduler.state).toBe('ready')

    f.spaces.restore(space.id, nextRunAt, f.spaceEvent(space.id, nextRunAt))
    await scheduler.wake()
    await scheduler.settle()
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('skips and blocks a leased queued occurrence without creating a task when the space is already archived', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-leased')
    const occurrence = f.queueLeasedOccurrence(space.id)
    f.spaces.archive(space.id, NOW, f.spaceEvent(space.id, NOW))
    const launchTurn = vi.fn()
    const dispatcher = f.dispatcher({ launchTurn })
    disposers.push(async () => {
      await dispatcher.dispose()
    })

    await dispatcher.dispatch(occurrence)

    expect(launchTurn).not.toHaveBeenCalled()
    expect(f.countConversationsInSpace(space.id)).toBe(0)
    expect(f.runs.listRecent()).toHaveLength(0)
    expect(f.service.getOccurrence(occurrence.id)).toMatchObject({ status: 'skipped', errorCode: 'AUTOMATION_SPACE_UNAVAILABLE' })
    expect(f.service.get(occurrence.automationId)).toMatchObject({ status: 'blocked', blockedReason: 'AUTOMATION_SPACE_UNAVAILABLE' })
  })

  it('rechecks archive after asynchronous resolveSpace and never binds a conversation or launches a turn', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-action-race')
    const occurrence = f.queueLeasedOccurrence(space.id)
    const resolveSpaceEntered = Promise.withResolvers<void>()
    const releaseResolveSpace = Promise.withResolvers<void>()
    const launchTurn = vi.fn()
    const dispatcher = f.dispatcher({
      launchTurn: async (runId) => {
        launchTurn(runId)
        return { runId, completion: new Promise<never>(() => {}) }
      },
      resolveSpace: async (spaceId, executionContext) => {
        resolveSpaceEntered.resolve()
        await releaseResolveSpace.promise
        return { executionContext, id: spaceId, status: 'ready' }
      },
    })
    disposers.push(async () => {
      await dispatcher.dispose()
    })

    const operation = dispatcher.dispatch(occurrence)
    await resolveSpaceEntered.promise
    f.spaces.archive(space.id, NOW, f.spaceEvent(space.id, NOW))
    releaseResolveSpace.resolve()
    await operation

    expect(launchTurn).not.toHaveBeenCalled()
    expect(f.countConversationsInSpace(space.id)).toBe(0)
    expect(f.runs.listRecent()).toHaveLength(0)
    expect(f.service.getOccurrence(occurrence.id)).toMatchObject({ status: 'skipped', errorCode: 'AUTOMATION_SPACE_UNAVAILABLE' })
    expect(f.service.get(occurrence.automationId)).toMatchObject({ status: 'blocked' })
  })

  it('automationTurnService.bind rejects archived spaces atomically without task/run rows or partial commit facts', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-bind-guard')
    const occurrence = f.queueLeasedOccurrence(space.id)
    f.spaces.archive(space.id, NOW, f.spaceEvent(space.id, NOW))
    const commits: unknown[] = []
    f.turns.onDidCommit(event => commits.push(event))

    expect(f.turns.bind({
      boundAt: '2026-08-24T00:00:10.000Z',
      branchId: 'branch-blocked',
      contextWindow: 100_000,
      conversationId: 'conversation-blocked',
      executionContext: occurrence.executionSnapshot.spaceContext,
      leaseOwner: occurrence.leaseOwner!,
      maxTokens: 8_000,
      messageId: 'message-blocked',
      model: 'model',
      occurrenceId: occurrence.id,
      provider: 'provider',
      reasoning: null,
      runId: 'run-blocked',
      spaceId: space.id,
    })).toMatchObject({ kind: 'space_unavailable' })

    expect(commits).toEqual([])
    expect(f.countConversationsInSpace(space.id)).toBe(0)
    expect(f.runs.listRecent()).toHaveLength(0)
    expect(f.service.getOccurrence(occurrence.id)).toMatchObject({ status: 'queued', runId: null })
  })

  it('converts an unavailable space at turn binding into a clean skip and block without launch', async () => {
    const f = createFixture()
    const space = f.seedSpace('space-bind-race')
    const occurrence = f.queueLeasedOccurrence(space.id)
    const launchTurn = vi.fn()
    // Space becomes archived right inside the binding boundary (repository guard).
    const bindingBoundaryTurns = {
      bind: (input: Parameters<AutomationTurnService['bind']>[0]) => {
        f.spaces.archive(space.id, NOW, f.spaceEvent(space.id, NOW))
        return f.turns.bind(input)
      },
    }
    const action = new AgentTaskAutomationAction({
      automationService: f.service,
      clock: f.clock,
      launchTurn,
      resolveModel: async () => ({ contextWindow: 100_000, maxTokens: 8_000, modelId: 'model', providerId: 'provider', reasoning: null }),
      resolveSpace: (spaceId, executionContext) => ({ executionContext, id: spaceId, status: 'ready' }),
      turns: bindingBoundaryTurns,
    })

    await action.execute({ ...occurrence, leaseOwner: occurrence.leaseOwner! })

    expect(launchTurn).not.toHaveBeenCalled()
    expect(f.countConversationsInSpace(space.id)).toBe(0)
    expect(f.service.getOccurrence(occurrence.id)).toMatchObject({ status: 'skipped', errorCode: 'AUTOMATION_SPACE_UNAVAILABLE' })
    expect(f.service.get(occurrence.automationId)).toMatchObject({ status: 'blocked' })
  })

  it('keeps automations without space unaffected and never blocks creation in missing or non-archived spaces', async () => {
    const f = createFixture()
    const globalAutomation = f.service.create({ draft: dailyDraft('No space', null), requestId: 'create-global-ok' })
    expect(globalAutomation.status).toBe('active')
    const other = f.seedSpace('space-open')
    expect(f.service.create({ draft: dailyDraft('Open space', other.id), requestId: 'create-open-ok' }).status).toBe('active')
  })
})

async function executeTool(
  tool: ReturnType<typeof createAutomationTool>,
  input: unknown,
): Promise<{ content: Array<{ text: string }>, details: Record<string, unknown>, isError?: boolean }> {
  return await tool.execute('tool-call-archive', input as never, undefined, undefined, {} as never) as unknown as {
    content: Array<{ text: string }>
    details: Record<string, unknown>
    isError?: boolean
  }
}

function dailyDraft(name: string, spaceId: string | null): AutomationDefinitionDraft {
  return {
    executionProfile: 'workspace_write',
    model: { mode: 'default' },
    name,
    spaceId,
    prompt: `Run ${name}`,
    timing: {
      activeFrom: null,
      activeUntil: null,
      schedule: { cadence: 'daily', kind: 'calendar', localTime: '09:30' },
      timezone: 'Asia/Shanghai',
    },
  }
}

function createFixture() {
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  databases.push(database)
  const spaces = createSpaceRepository(database)
  const spaceService = new SpaceService(spaces)
  disposers.push(async () => {
    await spaceService.dispose()
  })

  let now: Temporal.Instant = Temporal.Instant.from(NOW)
  const clock = {
    now: () => now,
    set: (value: string) => {
      now = Temporal.Instant.from(value)
    },
  }
  let nextId = 0
  const service = new AutomationService({
    clock,
    createId: () => `generated-${++nextId}`,
    repositories: createAutomationRepositories(database),
  })
  disposers.push(() => {
    service.dispose()
  })
  const turns = new AutomationTurnService(createAutomationTurnRepository(database))
  disposers.push(() => {
    turns.dispose()
  })
  const runs = createRunRepository(database)

  const seedSpace = (id: string) => spaces.create({
    additionalDirectories: [],
    createdAt: NOW,
    id,
    memoryScope: 'space_only',
    name: id,
    primaryDirectory: null,
  })
  const spaceEvent = (spaceId: string, createdAt: string) => ({
    createdAt,
    eventType: 'space.config.updated' as const,
    id: `space-event-${spaceId}-${createdAt}`,
    payload: {},
    spaceId,
  })
  const queueLeasedOccurrence = (spaceId: string) => {
    const automation = service.create({ draft: dailyDraft('Leased', spaceId), requestId: `create-${spaceId}-${++nextId}` })
    service.runNow({
      automationId: automation.id,
      expectedRevision: automation.revision,
      requestId: `run-${spaceId}-${nextId}`,
    })
    return service.leaseQueued({
      leaseExpiresAt: '2026-08-24T00:01:00.000Z',
      limit: 1,
      now: NOW,
      owner: 'lease-owner',
    })[0]!
  }
  const dispatcher = (overrides: {
    launchTurn?: AgentTaskAutomationActionOptions['launchTurn']
    resolveSpace?: AgentTaskAutomationActionOptions['resolveSpace']
  }) => {
    const action = new AgentTaskAutomationAction({
      automationService: service,
      clock,
      launchTurn: overrides.launchTurn ?? (async () => {
        throw new Error('Unexpected launch')
      }),
      resolveModel: async () => ({ contextWindow: 100_000, maxTokens: 8_000, modelId: 'model', providerId: 'provider', reasoning: null }),
      resolveSpace: overrides.resolveSpace ?? ((spaceId, executionContext) => ({ executionContext, id: spaceId, status: 'ready' })),
      turns,
    })
    return new AutomationDispatcher(service, action)
  }

  return {
    clock,
    countConversationsInSpace: (spaceId: string) => Number((database.prepare('SELECT COUNT(*) AS count FROM conversations WHERE space_id = ?').get(spaceId) as { count: number }).count),
    database,
    dispatcher,
    runs,
    seedSpace,
    service,
    spaceEvent,
    spaceService,
    spaces,
    turns,
    queueLeasedOccurrence,
  }
}
