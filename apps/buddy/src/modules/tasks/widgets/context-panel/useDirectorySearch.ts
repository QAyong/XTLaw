import type { FileSearch, FileSearchResult, FileTarget } from '@buddy-shared/spaces/spaceFileApi'
import type { WorkspaceFilesApi } from './useWorkspaceFilePreview'
import { computed, reactive, shallowRef, watch } from 'vue'

export type SearchHit = FileSearchResult['hits'][number]

export function createDirectorySearch() {
  return reactive({
    query: '',
    names: false,
    caseSensitive: false,
    wholeWord: false,
    regexp: false,
    filters: false,
    history: { include: [] as string[], exclude: [] as string[] },
    include: '',
    exclude: '',
    useIgnore: true,
  })
}

export interface DirectorySearchProps {
  target: FileTarget
  api: WorkspaceFilesApi
  search: ReturnType<typeof createDirectorySearch>
}

export function useDirectorySearch(props: DirectorySearchProps) {
  const session = crypto.randomUUID()
  const result = shallowRef<FileSearchResult>()
  const loading = shallowRef(false)
  const failed = shallowRef(false)
  const refresh = shallowRef(0)
  const hits = computed(() => result.value?.hits ?? [])
  const request = computed<FileSearch>(() => {
    const s = props.search
    return {
      ...props.target,
      path: '',
      session,
      query: s.query,
      names: s.names,
      caseSensitive: s.caseSensitive,
      regexp: s.regexp,
      wholeWord: !s.names && s.wholeWord,
      include: s.include,
      exclude: s.exclude,
      disregardIgnore: !s.useIgnore,
    }
  })
  let sequence = 0
  watch([() => JSON.stringify(request.value), refresh], (_, __, cleanup) => {
    const input = request.value
    const id = ++sequence
    let current = true
    let pending = false
    result.value = undefined
    failed.value = false
    loading.value = !!input.query
    if (!loading.value)
      return
    const timer = setTimeout(async () => {
      pending = true
      try {
        const response = await props.api.searchDirectory(input)
        if (current && id === sequence)
          result.value = response
      }
      catch {
        if (current && id === sequence)
          failed.value = true
      }
      finally {
        pending = false
        if (current && id === sequence)
          loading.value = false
      }
    }, 160)
    cleanup(() => {
      current = false
      clearTimeout(timer)
      if (pending)
        void props.api.searchDirectory({ ...input, query: '' }).catch(() => {})
    })
  }, { immediate: true })

  return { hits, result, loading, failed, refresh }
}
