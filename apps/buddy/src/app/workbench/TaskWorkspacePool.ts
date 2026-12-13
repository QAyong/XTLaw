import type { EffectScope } from 'vue'
import type { TaskWorkspaceResource } from './taskResource'
import type { TaskCapability, UseTaskCapabilityOptions } from '@/modules/tasks'
import type { ResourceRef } from '@/workbench/common/workbench'
import { Emitter } from '@buddy-shared/events/Emitter'
import { copyEventSnapshot } from '@buddy-shared/events/eventSnapshot'
import { effectScope, watch } from 'vue'
import { createUserQuestionInteractionState } from '@/modules/tasks'
import { resourceKey } from '@/workbench/common/workbench'
import { draftResource, parseTaskResource, taskResource } from './taskResource'

interface TaskWorkspacePoolOptions {
  conversations: Pick<UseTaskCapabilityOptions['api']['localChat']['conversations'], 'get' | 'listBranches'>
  index: Pick<UseTaskCapabilityOptions['index']['data'], 'applyConversation'>
  onDraftCommitted?: UseTaskCapabilityOptions['onDraftCommitted']
  createTask: (options: Pick<UseTaskCapabilityOptions, 'initialTarget' | 'initialConversation' | 'questionInteraction' | 'onDraftCommitted' | 'prepareNewDraft'>) => TaskCapability
}

export interface TaskWorkspaceChange {
  readonly kind: 'ready' | 'released' | 'adopted'
  readonly resource: ResourceRef
  readonly previous?: ResourceRef
}

export class TaskWorkspacePool {
  readonly #questionInteraction = createUserQuestionInteractionState()
  readonly #changes = new Emitter<TaskWorkspaceChange>(() => console.error('TASK_WORKSPACE_OBSERVER_FAILED'))
  readonly onDidChange = this.#changes.event
  readonly #draftAdoptions = new Emitter<{ draftId: string, conversationId: string }>(() => console.error('TASK_WORKSPACE_OBSERVER_FAILED'))
  // Fires before the draft view resource is replaced, so listeners can move scope-keyed state first.
  readonly onWillAdoptDraft = this.#draftAdoptions.event
  readonly #options: TaskWorkspacePoolOptions
  readonly #entries = new Map<string, { task: TaskCapability, scope: EffectScope, ready: boolean, resource: TaskWorkspaceResource }>()
  readonly #leases = new Map<TaskCapability, number>()
  readonly #preparing = new Set<{ key: string }>()
  readonly #loading = new Map<string, Promise<TaskCapability>>()
  readonly #adopt: (previous: ResourceRef, task: TaskCapability, resource: TaskWorkspaceResource) => void
  readonly #newDrafts = new Set<string>()
  #disposed = false
  #retained: Set<string> | null = null

  constructor(options: TaskWorkspacePoolOptions, adopt: (previous: ResourceRef, task: TaskCapability, resource: TaskWorkspaceResource) => void, readonly prepareLayout: () => Promise<void>) {
    this.#options = options
    this.#adopt = adopt
  }

  peek(resource: ResourceRef): TaskCapability | undefined {
    const entry = this.#entries.get(resourceKey(resource))
    return entry?.ready ? entry.task : undefined
  }

  async prepare(resource: TaskWorkspaceResource) {
    const reservation = { key: resourceKey(resource) }
    this.#preparing.add(reservation)
    const release = () => {
      this.#preparing.delete(reservation)
      this.#releaseUnused()
    }
    try {
      const task = await this.open(resource)
      const entry = this.#entries.get(reservation.key)
      if (this.#disposed || !entry?.ready || entry.task !== task)
        throw new Error('TASK_UNAVAILABLE')
      return { resource: entry.resource, release }
    }
    catch (error) {
      release()
      throw error
    }
  }

  #isRetained(key: string): boolean {
    return !this.#retained || this.#retained.has(key) || [...this.#preparing].some(reservation => reservation.key === key)
  }

  async newDraft(spaceId: string | null, open: (resource: ReturnType<typeof draftResource>) => Promise<unknown>) {
    const id = crypto.randomUUID()
    this.#newDrafts.add(id)
    try {
      await open(draftResource(id, spaceId))
    }
    finally {
      this.#newDrafts.delete(id)
    }
  }

  open(resource: ResourceRef): Promise<TaskCapability> {
    const target = parseTaskResource(copyEventSnapshot(resource))
    if (!target)
      return Promise.reject(new Error('TASK_UNAVAILABLE'))
    const key = resourceKey(target)
    const pending = this.#loading.get(key)
    if (pending)
      return pending
    const existing = this.#entries.get(key)
    if (existing)
      return Promise.resolve(existing.task)
    const open: Promise<TaskCapability> = Promise.resolve().then(() => this.#load(target, () => this.#loading.get(key) === open)).finally(() => {
      if (this.#loading.get(key) === open)
        this.#loading.delete(key)
    })
    this.#loading.set(key, open)
    return open
  }

  async #load(resource: TaskWorkspaceResource, current: () => boolean): Promise<TaskCapability> {
    const fresh = resource.scheme === 'draft' && this.#newDrafts.has(resource.id)
    if (resource.scheme === 'draft' && !fresh)
      await this.prepareLayout()
    const conversation = resource.scheme === 'task' ? await this.#options.conversations.get(resource.id) : null
    if (!current() || (resource.scheme === 'task' && !conversation) || this.#disposed || conversation?.deletedAt || !this.#isRetained(resourceKey(resource)))
      throw new Error('TASK_UNAVAILABLE')
    const requestedBranchId = resource.scheme === 'task' ? resource.data.branchId : undefined
    const branchId = requestedBranchId ?? conversation?.activeBranchId ?? null
    if (conversation && requestedBranchId) {
      const branches = await this.#options.conversations.listBranches(conversation.id)
      if (!current() || !branches.some(branch => branch.id === requestedBranchId && branch.conversationId === conversation.id))
        throw new Error('TASK_BRANCH_UNAVAILABLE')
    }
    if (conversation)
      this.#options.index.applyConversation(conversation, false)
    if (!current() || this.#disposed || !this.#isRetained(resourceKey(resource)))
      throw new Error('TASK_UNAVAILABLE')
    const selected = conversation && branchId ? taskResource(conversation.id, branchId) : resource
    const selectedKey = resourceKey(selected)
    const reuse = async () => {
      const existing = this.#entries.get(selectedKey)
      if (!existing)
        return undefined
      const shared = await (this.#loading.get(selectedKey) ?? Promise.resolve(existing.task))
      if (!current() || this.#disposed || !existing.ready || this.#entries.get(selectedKey) !== existing)
        throw new Error('TASK_UNAVAILABLE')
      return shared
    }
    if (selectedKey !== resourceKey(resource) && this.#entries.has(selectedKey)) {
      const shared = (await reuse())!
      this.#adoptResource(resource, shared, selected)
      return shared
    }
    const scope = effectScope(true)
    let currentResource = resource
    const task = scope.run(() => this.#options.createTask({
      questionInteraction: this.#questionInteraction,
      prepareNewDraft: fresh ? this.prepareLayout : undefined,
      initialConversation: conversation,
      initialTarget: {
        draftKey: resource.scheme === 'draft' ? resource.id : undefined,
        conversationId: conversation?.id ?? null,
        branchId,
        pinnedBranchId: branchId,
        spaceId: conversation?.spaceId ?? (typeof resource.data.spaceId === 'string' ? resource.data.spaceId : null),
      },
      onDraftCommitted: (draftId, id) => {
        const previous = currentResource
        const previousKey = resourceKey(previous)
        const entry = this.#entries.get(previousKey)
        if (previous.scheme !== 'draft' || !entry)
          return
        currentResource = taskResource(id)
        entry.resource = currentResource
        this.#entries.delete(previousKey)
        this.#entries.set(resourceKey(currentResource), entry)
        this.#draftAdoptions.fire(Object.freeze({ draftId, conversationId: id }))
        this.#options.onDraftCommitted?.(draftId, id)
        this.#adoptResource(previous, entry.task, currentResource)
      },
    }))!
    const entry = { task, scope, ready: false, resource }
    this.#entries.set(resourceKey(resource), entry)
    try {
      await task.initialize(conversation || fresh ? 'reading' : 'interactive')
      if (this.#disposed || this.#entries.get(resourceKey(currentResource))?.task !== task || (!conversation && !fresh && task.workspace.restoration.state.value !== 'ready'))
        throw new Error('TASK_RESTORATION_FAILED')
      if (selectedKey !== resourceKey(currentResource) && this.#entries.has(selectedKey)) {
        const shared = (await reuse())!
        this.#entries.delete(resourceKey(currentResource))
        task.dispose()
        scope.stop()
        this.#adoptResource(currentResource, shared, selected)
        return shared
      }
      entry.ready = true
      const adoptSelection = (next: TaskWorkspaceResource) => {
        const previous = currentResource
        if (resourceKey(previous) === resourceKey(next))
          return
        currentResource = next
        entry.resource = next
        this.#entries.delete(resourceKey(previous))
        this.#entries.set(resourceKey(next), entry)
        this.#adoptResource(previous, task, next)
      }
      adoptSelection(selected)
      if (resource.scheme === 'draft') {
        const { activeConversationId, activeBranchId } = task.workspace.session
        scope.run(() => watch([activeConversationId, activeBranchId], ([id, branch]) => {
          if (id && branch && !this.#disposed && currentResource.scheme === 'task' && currentResource.id === id)
            adoptSelection(taskResource(id, branch))
        }))
      }
      this.#changes.fire(Object.freeze({ kind: 'ready', resource: currentResource }))
      return task
    }
    catch (error) {
      if (this.#entries.get(resourceKey(currentResource))?.task === task)
        this.#entries.delete(resourceKey(currentResource))
      task.dispose()
      scope.stop()
      throw error
    }
  }

  #adoptResource(previous: TaskWorkspaceResource, task: TaskCapability, next: TaskWorkspaceResource): void {
    const before = resourceKey(previous)
    const after = resourceKey(next)
    if (before === after)
      return
    for (const reservation of this.#preparing) {
      if (reservation.key === before)
        reservation.key = after
    }
    if (this.#retained?.delete(before))
      this.#retained.add(after)
    this.#adopt(previous, task, next)
    this.#changes.fire(Object.freeze({ kind: 'adopted', resource: next, previous }))
  }

  async flush(): Promise<boolean> {
    await Promise.allSettled(this.#loading.values())
    const results = await Promise.all([...this.#entries.values()].map(entry => entry.task.flushDrafts()))
    return results.every(Boolean)
  }

  async refresh(generationChanged = false): Promise<void> {
    await Promise.all([...this.#entries.values()].map(entry => entry.task.refreshRuntimeDependentState(generationChanged)))
  }

  acquire(resource: ResourceRef): () => void {
    const task = this.peek(resource)
    if (!task || this.#disposed)
      throw new Error('TASK_UNAVAILABLE')
    this.#leases.set(task, (this.#leases.get(task) ?? 0) + 1)
    let active = true
    return () => {
      if (!active)
        return
      active = false
      const remaining = (this.#leases.get(task) ?? 1) - 1
      if (remaining)
        this.#leases.set(task, remaining)
      else this.#leases.delete(task)
      this.#releaseUnused()
    }
  }

  retain(resources: ResourceRef[]): void {
    const keys = new Set(resources.map(resourceKey))
    this.#retained = keys
    for (const key of this.#loading.keys()) {
      if (!this.#isRetained(key))
        this.#loading.delete(key)
    }
    this.#releaseUnused()
  }

  #releaseUnused(): void {
    if (!this.#retained)
      return
    const failures: unknown[] = []
    for (const [key, entry] of this.#entries) {
      if (this.#isRetained(key) || (!this.#disposed && this.#leases.has(entry.task)))
        continue
      this.#entries.delete(key)
      for (const release of [() => entry.task.dispose(), () => entry.scope.stop()]) {
        try {
          release()
        }
        catch (error) { failures.push(error) }
      }
      const [scheme, id] = JSON.parse(key) as [string, string]
      this.#changes.fire(Object.freeze({ kind: 'released', resource: copyEventSnapshot({ scheme, id, data: {} }) }))
    }
    if (failures.length)
      throw new AggregateError(failures, 'TASK_WORKSPACE_RELEASE_FAILED')
  }

  dispose(): void {
    this.#disposed = true
    this.#leases.clear()
    this.#preparing.clear()
    try {
      this.retain([])
    }
    finally {
      this.#draftAdoptions.dispose()
      this.#changes.dispose()
    }
  }
}
