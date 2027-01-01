import type { SkillReference } from '../../../../shared/skills/skillApi'
import type { RunRecord } from '../../storage/runRecord'
import type { BuddyInputReferenceV1 } from '../context/BuddyInputReference'
import type { BuddySessionIdentity } from '../sessions/BuddySessionBlueprint'
import type { BuddyTurnHandle } from './turnTypes'
import { randomUUID } from 'node:crypto'
import { Emitter } from '../../../../shared/events/Emitter'
import { copyEventSnapshot } from '../../../../shared/events/eventSnapshot'
import { BuddyAgentRunError } from '../../runs/runError'

export interface ExecutionSettled {
  readonly conversationId: string
  readonly branchId: string
  readonly runId: string
  readonly executionId: string
  readonly cleanup: 'completed' | 'degraded'
  readonly stopping: boolean
}

export const CANCEL_FALLBACK_TIMEOUT_MS = 5_000

export interface ActiveRunSession {
  steer?: (prepare: () => BuddyInputReferenceV1, skills?: readonly SkillReference[]) => boolean
  followUp?: (prepare: () => BuddyInputReferenceV1, skills?: readonly SkillReference[]) => boolean
  abort: () => Promise<void>
  abortCompaction: () => void
  reclaim?: () => void | Promise<void>
}

export interface ActiveRunContext {
  activateSession: (session: ActiveRunSession) => void
  getCancellationCode: () => string | null
  getCleanupState: () => ExecutionSettled['cleanup']
  identity: BuddySessionIdentity
  requestCancellation: (errorCode: string) => void
  markCleanupDegraded: () => void
  runId: string
  signal: AbortSignal
}

interface ActiveRunState {
  cancellationCode: string | null
  cleanup: ExecutionSettled['cleanup']
  controller: AbortController
  fallbackTimer: ReturnType<typeof setTimeout> | null
  fallbackTriggered: boolean
  identity: BuddySessionIdentity
  runId: string
  session: ActiveRunSession | null
}

interface ActiveRunExecution {
  completion: Promise<RunRecord>
  state: ActiveRunState
}

interface StartActiveRunInput {
  execute: (context: ActiveRunContext) => Promise<RunRecord>
  identity: BuddySessionIdentity
  runId: string
}

export class ActiveRunRegistry {
  readonly #executions = new Map<string, ActiveRunExecution>()
  readonly #degradedCleanup = new Map<string, string>()
  readonly #settled: Emitter<ExecutionSettled>
  readonly onDidSettle: Emitter<ExecutionSettled>['event']

  #disposed = false

  constructor(onObserverError: (error: unknown) => void = () => {}) {
    this.#settled = new Emitter(onObserverError)
    this.onDidSettle = this.#settled.event
  }

  hasActiveExecution(conversationId: string, actorId?: string, branchId?: string): boolean {
    return [...this.#executions.values()].some(({ state: { identity } }) => identity.conversationId === conversationId
      && (!actorId || identity.actorId === actorId) && (!branchId || identity.branchId === branchId))
  }

  activeRunIds(canonicalRoot: string): string[] {
    return [...this.#executions.values()].filter(execution => execution.state.identity.canonicalRoot === canonicalRoot).map(execution => execution.state.runId)
  }

  get hasActiveExecutions(): boolean {
    return this.#executions.size > 0
  }

  get isStopping(): boolean {
    return this.#disposed
  }

  stopAccepting(): void {
    this.#disposed = true
  }

  hasDegradedCleanup(conversationId: string): boolean {
    return [...this.#degradedCleanup.values()].includes(conversationId)
  }

  start(input: StartActiveRunInput): BuddyTurnHandle {
    if (this.#disposed)
      throw new DOMException('Runtime is stopping', 'AbortError')
    if (this.#executions.has(input.runId))
      throw new BuddyAgentRunError('VALIDATION_FAILED')

    const executionId = randomUUID()
    const state: ActiveRunState = {
      cancellationCode: null,
      cleanup: 'completed',
      controller: new AbortController(),
      fallbackTimer: null,
      fallbackTriggered: false,
      identity: { ...input.identity },
      runId: input.runId,
      session: null,
    }
    const context: ActiveRunContext = {
      activateSession: session => this.#activateSession(state, session),
      getCancellationCode: () => state.cancellationCode,
      getCleanupState: () => state.cleanup,
      identity: state.identity,
      requestCancellation: errorCode => this.#requestCancellation(state, errorCode),
      markCleanupDegraded: () => { state.cleanup = 'degraded' },
      runId: state.runId,
      signal: state.controller.signal,
    }
    const completion = Promise.resolve()
      .then(() => input.execute(context))
      .catch((error) => {
        state.cleanup = 'degraded'
        throw error
      })
      .finally(() => {
        this.#clearCancelFallback(state)
        const execution = this.#executions.get(state.runId)
        if (execution?.state === state)
          this.#executions.delete(state.runId)
        if (state.cleanup === 'degraded')
          this.#degradedCleanup.set(state.runId, state.identity.conversationId)
        else
          this.#degradedCleanup.delete(state.runId)
        this.#settled.fire(copyEventSnapshot({
          conversationId: state.identity.conversationId,
          branchId: state.identity.branchId,
          runId: state.runId,
          executionId,
          cleanup: state.cleanup,
          stopping: this.#disposed,
        }))
      })
    this.#executions.set(state.runId, { completion, state })
    return { completion, runId: state.runId }
  }

  steer(runId: string, prepare: () => BuddyInputReferenceV1, skills?: readonly SkillReference[]): boolean {
    const state = this.#executions.get(runId)?.state
    return state && !state.controller.signal.aborted ? state.session?.steer?.(prepare, skills) ?? false : false
  }

  followUp(runId: string, prepare: () => BuddyInputReferenceV1, skills?: readonly SkillReference[]): boolean {
    const state = this.#executions.get(runId)?.state
    return state && !state.controller.signal.aborted ? state.session?.followUp?.(prepare, skills) ?? false : false
  }

  async cancel(runId: string, errorCode = 'RUN_CANCELLED'): Promise<boolean> {
    const execution = this.#executions.get(runId)
    if (!execution)
      return false
    this.#requestCancellation(execution.state, errorCode)
    this.#scheduleCancelFallback(execution.state)
    // The SDK abort may never resolve. The execution owns finalization and mutation leases.
    void this.#abortSession(execution.state.session)
    await execution.completion.catch(() => {})
    return true
  }

  async dispose(): Promise<void> {
    this.#disposed = true
    const executions = [...this.#executions.values()]
    await Promise.allSettled(executions.map(execution => this.cancel(execution.state.runId)))
    this.#executions.clear()
    this.#degradedCleanup.clear()
    this.#settled.dispose()
  }

  #activateSession(state: ActiveRunState, session: ActiveRunSession): void {
    state.session = session
    if (state.fallbackTriggered)
      this.#reclaimSession(session)
    if (state.controller.signal.aborted)
      void this.#abortSession(session)
  }

  async #abortSession(session: ActiveRunSession | null): Promise<void> {
    if (!session)
      return
    try {
      session.abortCompaction()
    }
    catch {}
    try {
      await session.abort()
    }
    catch {}
  }

  #scheduleCancelFallback(state: ActiveRunState): void {
    if (state.fallbackTimer || state.fallbackTriggered)
      return
    state.fallbackTimer = setTimeout(() => {
      state.fallbackTimer = null
      this.#triggerCancelFallback(state)
    }, CANCEL_FALLBACK_TIMEOUT_MS)
    state.fallbackTimer.unref?.()
  }

  #clearCancelFallback(state: ActiveRunState): void {
    if (state.fallbackTimer) {
      clearTimeout(state.fallbackTimer)
      state.fallbackTimer = null
    }
  }

  #triggerCancelFallback(state: ActiveRunState): void {
    if (state.fallbackTriggered)
      return
    if (this.#executions.get(state.runId)?.state !== state) {
      this.#clearCancelFallback(state)
      return
    }
    state.fallbackTriggered = true
    // Reclaiming a wedged SDK session is safe once disposed; real shutdown or mutation hazards drive degradation.
    if (state.session)
      this.#reclaimSession(state.session)
  }

  #reclaimSession(session: ActiveRunSession): void {
    try {
      void Promise.resolve(session.reclaim?.()).catch(() => {})
    }
    catch {}
  }

  #requestCancellation(state: ActiveRunState, errorCode: string): void {
    if (state.controller.signal.aborted)
      return
    state.cancellationCode = errorCode
    state.controller.abort()
  }
}
