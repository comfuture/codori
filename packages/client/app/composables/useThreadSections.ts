import { computed, reactive, ref } from 'vue'
import type { CodexRpcClient } from '~~/shared/codex-rpc'
import type {
  Thread, ThreadListParams, ThreadListResponse, ThreadSection,
  ThreadSectionCreateParams, ThreadSectionDeleteParams, ThreadSectionListResponse,
  ThreadSectionMoveParams, ThreadSectionUpdateParams
} from '~~/shared/generated/codex-app-server/v2'
import type { ThreadSummary } from './useThreadSummaries'

type MovingThread = Pick<ThreadSummary, 'id' | 'title'>
// undefined = Recent (no filter), null = explicitly unsectioned.
type Filter = string | null | undefined

export const inSectionOrder = (threads: ThreadSummary[], ids: string[]) => {
  const byId = new Map(threads.map(thread => [thread.id, thread]))
  return ids.flatMap(id => byId.get(id) ?? [])
}

// A reorder can invalidate every cursor. Replay the visible pages from the
// beginning on refresh, then publish them together, including their receipts.
export const listSectionMembers = async (
  client: CodexRpcClient,
  params: ThreadListParams & { projectId: string, sectionId: string | null },
  pages: number,
  current: () => boolean
): Promise<ThreadListResponse> => {
  const data = new Map<string, Thread>()
  const readStates: ThreadListResponse['readStates'] = {}
  const seen = new Set<string>()
  let cursor = params.cursor
  for (let page = 0; page < pages; page++) {
    if (cursor) seen.add(cursor)
    const response = await client.request<ThreadListResponse>('thread/list', {
      ...params,
      ...(cursor ? { cursor } : {}),
      sortKey: params.sectionId === null ? 'updated_at' : 'section_position',
      sortDirection: params.sectionId === null ? 'desc' : 'asc'
    } satisfies ThreadListParams)
    for (const thread of response.data) {
      if (thread.projectId !== params.projectId) continue
      if (thread.section === undefined || (thread.section?.id ?? null) !== params.sectionId) {
        throw new Error('This server does not support section filtering. Return to Recent.')
      }
      data.set(thread.id, thread)
      readStates[thread.id] = response.readStates?.[thread.id]
    }
    cursor = response.nextCursor
    if (!cursor || !current()) break
    if (seen.has(cursor)) throw new Error('Repeated section cursor. Refresh the section.')
  }
  return { data: [...data.values()], readStates, nextCursor: cursor ?? null, backwardsCursor: null }
}

export const useThreadSections = (reload: () => void) => {
  const ready = ref(false)
  const catalog = ref<ThreadSection[]>([])
  const selected = ref<Filter>()
  const ids = ref<string[]>([])
  const pages = ref(1)
  const memberships = reactive(new Map<string, string | null>())
  const open = ref(false)
  const moving = ref<MovingThread | null>(null)
  const unavailable = ref(false)
  const loading = ref(false)
  const saving = ref(false)
  const error = ref('')
  let client: CodexRpcClient | undefined
  let generation = 0
  let catalogRequest = 0

  const label = computed(() => selected.value === undefined
    ? 'Recent'
    : selected.value === null
      ? 'Unsectioned'
      : catalog.value.find(section => section.id === selected.value)?.name ?? 'Section')

  const reset = (nextClient?: CodexRpcClient) => {
    generation++
    catalogRequest++
    client = nextClient
    ready.value = !!client
    catalog.value = []
    selected.value = undefined
    ids.value = []
    pages.value = 1
    memberships.clear()
    moving.value = null
    open.value = loading.value = saving.value = unavailable.value = false
    error.value = ''
  }

  const changeFilter = (filter?: Filter) => {
    selected.value = filter
    ids.value = []
    pages.value = 1
    reload()
  }

  const select = (filter?: Filter) => {
    open.value = false
    error.value = ''
    changeFilter(filter)
  }

  const refresh = async () => {
    if (!client || (!open.value && selected.value === undefined)) return
    const request = ++catalogRequest
    if (unavailable.value) error.value = ''
    unavailable.value = false
    loading.value = true
    const sections = new Map<string, ThreadSection>()
    const cursors = new Set<string>()
    let cursor: string | null = null
    try {
      do {
        const result: ThreadSectionListResponse = await client.request('threadSection/list', {
          limit: 50, ...(cursor ? { cursor } : {})
        })
        if (request !== catalogRequest) return
        for (const section of result.data) sections.set(section.id, section)
        cursor = result.nextCursor
        if (cursor && cursors.has(cursor)) throw new Error('Repeated section cursor')
        if (cursor) cursors.add(cursor)
      } while (cursor)
      catalog.value = [...sections.values()]
      for (const [threadId, sectionId] of memberships) {
        if (sectionId && !sections.has(sectionId)) memberships.set(threadId, null)
      }
      if (selected.value && !sections.has(selected.value)) changeFilter()
    } catch {
      if (request === catalogRequest) {
        unavailable.value = true
        catalog.value = []
        error.value = 'Sections unavailable. Check server support and try again, or use Recent.'
      }
    } finally {
      if (request === catalogRequest) loading.value = false
    }
  }

  const show = (thread?: MovingThread) => {
    moving.value = thread ?? null
    error.value = ''
    open.value = true
    void refresh()
  }

  const write = async (
    method: string,
    params: unknown,
    failure: string,
    onSuccess?: () => void
  ) => {
    if (!client || saving.value) return
    const session = generation
    saving.value = true
    error.value = ''
    try {
      await client.request(method, params)
      if (session !== generation) return
      onSuccess?.()
    } catch {
      if (session !== generation) return
      error.value = failure
    } finally {
      if (session === generation) {
        saving.value = false
        void refresh()
        if (selected.value !== undefined || error.value) reload()
      }
    }
  }

  return reactive({
    ready, catalog, selected, label, ids, pages, memberships, open, moving, loading, saving, error, unavailable,
    reset, select, show, refresh,
    create: (name: string) => write('threadSection/create', { name } satisfies ThreadSectionCreateParams,
      'Could not create section. Check the name and try again.'),
    rename: (sectionId: string, name: string) => write('threadSection/update',
      { sectionId, name } satisfies ThreadSectionUpdateParams, 'Could not rename section. Check the name and try again.'),
    remove: (sectionId: string) => write('threadSection/delete', { sectionId } satisfies ThreadSectionDeleteParams,
      'Could not delete section. Check for remaining members across projects and try again.', () => {
        if (selected.value === sectionId) select()
      }),
    move: (sectionId: string | null, beforeThreadId?: string) => {
      const threadId = moving.value?.id
      if (!threadId || !memberships.has(threadId)) {
        error.value = 'This thread is no longer available. Choose another thread.'
        return
      }
      return write('thread/section/move', {
        threadId, sectionId, ...(beforeThreadId ? { beforeThreadId } : {})
      } satisfies ThreadSectionMoveParams, 'Could not move thread. Check the current order and try again.', () => {
        memberships.set(threadId, sectionId)
        open.value = false
      })
    }
  })
}
