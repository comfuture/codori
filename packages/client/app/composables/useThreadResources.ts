import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import type {
  ThreadItemsListParams, ThreadItemsListResponse, ThreadMetadataListParams, ThreadMetadataListResponse, ThreadTurnMetadataPage
} from '~~/shared/generated/codex-app-server/v2'
import type { ChatMessage } from '~~/shared/codex-chat'
import { isUnsupportedHistoryMethod } from '~~/shared/thread-history'
import { inlineResources, itemResources, metadataResources, type ThreadResource } from '~~/shared/thread-resources'

export type ResourceClient = {
  request<T>(method: 'thread/metadata/list', params: ThreadMetadataListParams): Promise<T>
  request<T>(method: 'thread/items/list', params: ThreadItemsListParams): Promise<T>
}

type ResourceScope = { threadId: string } & (
  | { turnId?: never, summary?: never }
  | { turnId: string, summary?: ThreadTurnMetadataPage }
)

type Lookup = {
  cursor?: string | null
  firstUserId?: string
  seen: Set<string>
  error?: string
  loading?: boolean
}

export const useThreadResources = (
  client: ResourceClient,
  scope: Readonly<Ref<ResourceScope>>,
  messages: () => ChatMessage[]
) => {
  const rows = shallowRef<ThreadResource[]>([])
  const unavailable = ref(new Map<string, Lookup>())
  const loading = ref(false)
  const error = ref('')
  const cursor = ref<string | null>(null)
  const seen = new Set<string>()
  const unique = new Map<string, ThreadResource>()
  let generation = 0

  const append = (entries: ThreadResource[]) => {
    for (const row of entries) unique.set(row.key, row)
    rows.value = [...unique.values()]
  }

  const loadMore = async () => {
    if (loading.value) return
    const version = generation
    const { threadId, turnId } = scope.value
    loading.value = true
    error.value = ''
    try {
      // A scan may return no facts for several pages. Keep one interaction
      // bounded even on a very long sparse history.
      for (let page = 0; page < 4; page++) {
        const result: ThreadMetadataListResponse = await client.request('thread/metadata/list', {
          threadId, ...(turnId ? { turnId } : {}), limit: 64, ...(cursor.value ? { cursor: cursor.value } : {})
        })
        if (version !== generation) return
        if (turnId && result.data.some(entry => entry.turnId !== turnId)) throw new Error('Unexpected turn')
        for (const id of result.unavailableTurnIds) {
          if (!unavailable.value.has(id)) unavailable.value.set(id, { seen: new Set() })
        }
        const count = unique.size
        append(result.data.flatMap(metadataResources))
        cursor.value = result.nextCursor
        if (!cursor.value) break
        if (seen.has(cursor.value)) {
          cursor.value = null
          error.value = 'Repeated page. Refresh to try again.'
          break
        }
        seen.add(cursor.value)
        if (unique.size > count) break
      }
    } catch (cause) {
      if (version !== generation) return
      if (isUnsupportedHistoryMethod(cause)) {
        error.value = 'Metadata unavailable. Showing resources from loaded messages only.'
        cursor.value = null
        append(messages().filter(message => !turnId || message.turnId === turnId).flatMap(inlineResources))
      } else {
        error.value = 'Could not load resources. Try again.'
      }
    } finally {
      if (version === generation) loading.value = false
    }
  }

  const reset = () => {
    generation++
    seen.clear()
    unique.clear()
    unavailable.value.clear()
    rows.value = []
    cursor.value = null
    loading.value = false
    error.value = ''
  }

  const refresh = () => {
    reset()
    return loadMore()
  }

  const lookup = async (turnId: string) => {
    const state = unavailable.value.get(turnId)
    if (!state || state.loading || state.cursor === null) return
    const version = generation
    state.loading = true
    state.error = ''
    try {
      const page = await client.request<ThreadItemsListResponse>('thread/items/list', {
        threadId: scope.value.threadId, turnId, sortDirection: 'asc', limit: 32,
        deferOutput: { commandExecution: true, mcpToolCall: true },
        ...(state.cursor ? { cursor: state.cursor } : {})
      })
      if (version !== generation) return
      if (page.data.some(entry => entry.turnId !== turnId)) throw new Error('Unexpected turn')
      append(page.data.flatMap(({ item }) => {
        if (item.type === 'userMessage') state.firstUserId ??= item.id
        return itemResources(turnId, item, item.id !== state.firstUserId)
      }))
      state.cursor = page.nextCursor
      if (state.cursor && state.seen.has(state.cursor)) {
        state.cursor = null
        state.error = 'Repeated page. Refresh to try again.'
      } else if (state.cursor) {
        state.seen.add(state.cursor)
      }
    } catch {
      if (version === generation) state.error = 'Turn items unavailable.'
    } finally {
      if (version === generation) state.loading = false
    }
  }

  watch(scope, ({ summary }) => {
    reset()
    if (summary) {
      append(summary.data.flatMap(metadataResources))
      cursor.value = summary.nextCursor
      if (!cursor.value) return
      seen.add(cursor.value)
      if (rows.value.length) return
    }
    void loadMore()
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(() => { generation++ })
  return { rows, unavailable, loading, error, cursor, loadMore, refresh, lookup }
}
