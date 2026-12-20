import type { FileSearch, FileSearchResult, FileTarget } from '@buddy-shared/spaces/spaceFileApi'
import type { WorkspaceFilesApi } from '../useWorkspaceFilePreview'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import { deferred } from '../../../../../../__tests__/deferred'
import { createDirectorySearch, useDirectorySearch } from '../useDirectorySearch'

const scopes: ReturnType<typeof effectScope>[] = []
const emptyResult = (): FileSearchResult => ({ hits: [], limited: false })

function fixture(target: FileTarget = { spaceId: 'space-1', directoryId: 'dir-1', revision: 2, path: 'src' }) {
  const searchDirectory = vi.fn<(input: FileSearch) => Promise<FileSearchResult>>(() => Promise.resolve(emptyResult()))
  const props = reactive({
    target,
    api: { searchDirectory } as unknown as WorkspaceFilesApi,
    search: createDirectorySearch(),
  })
  const scope = effectScope()
  scopes.push(scope)
  const state = scope.run(() => useDirectorySearch(props))!
  const queries = () => searchDirectory.mock.calls.map(call => call[0]).filter(input => input.query !== '')
  const cancels = () => searchDirectory.mock.calls.map(call => call[0]).filter(input => input.query === '')
  async function runDebounce() {
    await nextTick()
    await vi.advanceTimersByTimeAsync(160)
  }
  async function flush() {
    await vi.advanceTimersByTimeAsync(0)
  }
  return { props, state, searchDirectory, queries, cancels, runDebounce, flush, scope }
}

describe('useDirectorySearch', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    for (const scope of scopes.splice(0))
      scope.stop()
    vi.useRealTimers()
  })

  it('maps space targets, search options, filters and ignore handling without replace or open-file fields', async () => {
    const f = fixture()
    Object.assign(f.props.search, {
      query: 'needle',
      caseSensitive: true,
      wholeWord: true,
      regexp: false,
      include: '*.ts',
      exclude: '*.spec.ts',
      useIgnore: false,
    })
    await f.runDebounce()

    expect(f.queries()).toHaveLength(1)
    const input = f.queries()[0]!
    expect(input).toEqual({
      spaceId: 'space-1',
      directoryId: 'dir-1',
      revision: 2,
      path: '',
      session: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
      query: 'needle',
      names: false,
      caseSensitive: true,
      regexp: false,
      wholeWord: true,
      include: '*.ts',
      exclude: '*.spec.ts',
      disregardIgnore: true,
    })
    expect(input).not.toHaveProperty('paths')
    expect(input).not.toHaveProperty('replacement')
    expect(input).not.toHaveProperty('preserveCase')
  })

  it('maps grant targets and keeps target path and session semantics', async () => {
    const f = fixture({ conversationId: 'conv-1', root: '/grants/root', path: 'nested' })
    f.props.search.query = 'abc'
    await f.runDebounce()

    expect(f.queries()[0]).toMatchObject({
      conversationId: 'conv-1',
      root: '/grants/root',
      path: '',
      query: 'abc',
      wholeWord: false,
      disregardIgnore: false,
    })
    expect(f.queries()[0]).not.toHaveProperty('spaceId')
  })

  it('switches between name and content modes, cancels in-flight work and reruns', async () => {
    const f = fixture()
    const contentPending = deferred<FileSearchResult>()
    const namesPending = deferred<FileSearchResult>()
    const nameResult: FileSearchResult = { hits: [{ path: 'src/foo.ts' }], limited: false }
    f.searchDirectory.mockImplementation((input) => {
      if (!input.query)
        return Promise.resolve(emptyResult())
      return input.names ? namesPending.promise : contentPending.promise
    })

    f.props.search.query = 'foo'
    f.props.search.wholeWord = true
    await f.runDebounce()
    expect(f.queries()).toHaveLength(1)
    const session = f.queries()[0]!.session

    // Switching mode while the first request is in flight cancels it and clears stale hits/loading immediately.
    f.props.search.names = true
    await nextTick()
    expect(f.state.hits.value).toEqual([])
    expect(f.state.result.value).toBeUndefined()
    expect(f.state.loading.value).toBe(true)
    expect(f.cancels()).toEqual([expect.objectContaining({ session, query: '', names: false })])

    await f.runDebounce()
    expect(f.queries()).toHaveLength(2)
    expect(f.queries()[1]).toMatchObject({ session, query: 'foo', names: true, wholeWord: false })

    namesPending.resolve(nameResult)
    await f.flush()
    expect(f.state.hits.value).toEqual(nameResult.hits)

    // Late content-mode result after the mode switch must not overwrite file-name results.
    contentPending.resolve({ hits: [{ path: 'src/other.ts', line: 1, column: 1 }], limited: false })
    await f.flush()
    expect(f.state.hits.value).toEqual(nameResult.hits)
  })

  it('ignores stale out-of-order responses and stale errors', async () => {
    const f = fixture()
    const slow = deferred<FileSearchResult>()
    const fast = deferred<FileSearchResult>()
    const afterClear = deferred<FileSearchResult>()
    f.searchDirectory.mockImplementation((input) => {
      if (!input.query)
        return Promise.resolve(emptyResult())
      if (input.query === 'old')
        return slow.promise
      if (input.query === 'new')
        return fast.promise
      return afterClear.promise
    })

    f.props.search.query = 'old'
    await f.runDebounce()

    f.props.search.query = 'new'
    await nextTick()
    expect(f.state.hits.value).toEqual([])
    expect(f.state.loading.value).toBe(true)
    await f.runDebounce()
    expect(f.queries().map(input => input.query)).toEqual(['old', 'new'])

    const fresh: FileSearchResult = { hits: [{ path: 'src/new.ts', line: 3, column: 5 }], limited: true }
    fast.resolve(fresh)
    await f.flush()
    expect(f.state.hits.value).toEqual(fresh.hits)
    expect(f.state.result.value?.limited).toBe(true)
    expect(f.state.loading.value).toBe(false)

    slow.resolve({ hits: [{ path: 'src/old.ts' }], limited: false })
    await f.flush()
    expect(f.state.hits.value).toEqual(fresh.hits)

    // Clearing the query invalidates and cancels the in-flight request; a late rejection is not an error state.
    f.props.search.query = 'third'
    await f.runDebounce()
    f.props.search.query = ''
    await nextTick()
    expect(f.state.loading.value).toBe(false)
    expect(f.state.result.value).toBeUndefined()
    afterClear.reject(new Error('superseded'))
    await f.flush()
    expect(f.state.failed.value).toBe(false)
    expect(f.state.hits.value).toEqual([])
    expect(f.cancels().at(-1)).toMatchObject({ query: '' })
  })

  it('reports failures, retries on refresh, and exposes invalid and empty results', async () => {
    const f = fixture()
    let realCalls = 0
    f.searchDirectory.mockImplementation((input) => {
      if (!input.query)
        return Promise.resolve(emptyResult())
      realCalls++
      if (realCalls === 1)
        return Promise.reject(new Error('backend unavailable'))
      return Promise.resolve({ hits: [], limited: false, invalid: true })
    })

    f.props.search.query = '['
    f.props.search.regexp = true
    await f.runDebounce()
    expect(f.state.failed.value).toBe(true)
    expect(f.state.loading.value).toBe(false)

    f.state.refresh.value++
    await f.runDebounce()
    expect(f.state.failed.value).toBe(false)
    expect(f.state.result.value?.invalid).toBe(true)
  })

  it('cancels an in-flight search when the component scope is disposed (v-if unmount)', async () => {
    const f = fixture()
    const pending = deferred<FileSearchResult>()
    f.searchDirectory.mockImplementation(input => input.query ? pending.promise : Promise.resolve(emptyResult()))

    f.props.search.query = 'mounted'
    await f.runDebounce()
    expect(f.queries()).toHaveLength(1)
    const input = f.queries()[0]!

    f.scope.stop()
    expect(f.cancels()).toHaveLength(1)
    expect(f.cancels()[0]).toEqual({ ...input, query: '' })

    pending.resolve({ hits: [{ path: 'late.ts' }], limited: false })
    await f.flush()
    expect(f.state.hits.value).toEqual([])
    expect(f.state.result.value).toBeUndefined()
  })
})
