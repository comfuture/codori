import { ref, watch, type Ref } from 'vue'
import { useRpc } from './useRpc'
import { resolveThreadSummaryTitle } from './useThreadSummaries'
import {
  resolveProjectDisplayName, toChatRoute, toProjectThreadRoute,
  type ChatSessionRecord, type ProjectRecord
} from '~~/shared/codori'
import type { CodexRpcClient } from '~~/shared/codex-rpc'
import type {
  ThreadListParams, ThreadListResponse, ThreadSearchParams, ThreadSearchResponse, ThreadSearchResult
} from '~~/shared/generated/codex-app-server/v2'

type SearchHit = {
  route: string
  title: string
  location: string
  snippet: string
  updatedAt: number
}

const roots = (project: ProjectRecord) =>
  [...new Set([project.projectPath, ...(project.projectRoots ?? [])].filter(Boolean))]

const normalize = (path: string) => path.replace(/[/\\]+$/, '') || path

export function resolveSearchHit(
  { thread, snippet }: ThreadSearchResult,
  projects: ProjectRecord[],
  chats: ChatSessionRecord[]
): SearchHit | null {
  if (!thread?.id) return null
  const title = resolveThreadSummaryTitle(thread)
  const base = { title, snippet, updatedAt: thread.updatedAt }
  const mapped = chats.filter(chat => chat.threadId === thread.id)
  if (mapped.length) {
    const chat = mapped[0]
    if (thread.projectId || mapped.length !== 1 || !chat) return null
    return { ...base, route: toChatRoute(chat.chatId), title: chat.title?.trim() || title, location: 'Chat' }
  }

  const matches = thread.projectId
    ? projects.filter(project => project.projectId === thread.projectId)
    : projects.filter(project => thread.cwd && roots(project).some(root => normalize(root) === normalize(thread.cwd)))
  const project = matches[0]
  if (matches.length !== 1 || !project) return null
  const name = resolveProjectDisplayName(project)
  const duplicate = projects.some(other => other !== project && resolveProjectDisplayName(other) === name)
  return {
    ...base,
    route: toProjectThreadRoute(project.projectId, thread.id),
    location: duplicate ? `${name} · ${project.projectPath}` : name
  }
}

// One Codori host exposes one shared daemon (no pid/port) or managed endpoints.
// Never broaden the account filter, even when falling back to title search.
const runtimeKey = (record: ProjectRecord | ChatSessionRecord) => `${record.pid}:${record.port}`

const unsupported = (error: unknown) => error instanceof Error && (
  ('code' in error && error.code === -32601)
  || /method not found|unknown method|unsupported method|unknown variant .thread\/search|thread\/search.*(?:not supported|requires.*experimental)/i.test(error.message)
)

const runLimited = async <T>(items: T[], worker: (item: T) => Promise<void>) => {
  const queue = items.values()
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    for (const item of queue) await worker(item)
  }))
}

const searchTitles = async (client: CodexRpcClient, projects: ProjectRecord[], searchTerm: string, signal: AbortSignal) => {
  const rows: ThreadSearchResult[] = []
  for (const project of projects) {
    if (project.status !== 'running') continue
    for (const cwd of roots(project)) {
      signal.throwIfAborted()
      const response = await client.request<ThreadListResponse>('thread/list', {
        limit: 3, sortKey: 'updated_at', currentAccountOnly: true, cwd, searchTerm
      } satisfies ThreadListParams)
      rows.push(...response.data.map(thread => ({ thread: { ...thread, cwd: thread.cwd || cwd }, snippet: '' })))
    }
  }
  return rows.sort((a, b) => b.thread.updatedAt - a.thread.updatedAt)
}

export function useThreadSearch(
  query: Readonly<Ref<string>>,
  ready: Readonly<Ref<boolean>>,
  projects: Ref<ProjectRecord[]>,
  chats: Ref<ChatSessionRecord[]>
) {
  const { getClient, getChatClient } = useRpc()
  const hits = ref<SearchHit[]>([])
  const loading = ref(false)
  const error = ref('')
  const more = ref(false)
  let loadMore = () => {}

  watch(query, (term, _, cleanup) => {
    hits.value = []
    loading.value = false
    more.value = false
    error.value = ''
    loadMore = () => {}
    if (term.length < 2) return
    if (new TextEncoder().encode(term).length > 65536) {
      error.value = 'Search text exceeds 65,536 bytes.'
      return
    }

    loading.value = true
    const controller = new AbortController()
    const { signal } = controller
    const releases: Array<() => void> = []
    const timer = setTimeout(() => {
      if (ready.value) start()
      else releases.push(watch(ready, available => { if (available) start() }, { once: true }))
    }, 250)
    cleanup(() => {
      clearTimeout(timer)
      controller.abort()
      releases.forEach(release => release())
    })

    function start() {
      const clients = new Map<string, CodexRpcClient>()
      for (const record of [...projects.value, ...chats.value]) {
        const key = runtimeKey(record)
        if (record.status !== 'running' || clients.has(key)) continue
        clients.set(key, 'projectId' in record ? getClient(record.projectId) : getChatClient(record.chatId))
      }
      if (!clients.size) {
        loading.value = false
        error.value = 'Open a project or chat to search messages.'
        return
      }
      const scopes = [...clients].map(([key, client]) => {
        const inScope = (record: ProjectRecord | ChatSessionRecord) =>
          record.status === 'running' ? runtimeKey(record) === key : clients.size === 1
        return {
          client, projects: projects.value.filter(inScope), chats: chats.value.filter(inScope),
          rows: [] as ThreadSearchResult[], partial: [] as ThreadSearchResult[],
          method: 'thread/search/stream' as 'thread/search/stream' | 'thread/search',
          cursor: null as string | null, seen: new Set<string>()
        }
      })

      function render() {
        if (signal.aborted) return
        const results = new Map<string, SearchHit>()
        for (const scope of scopes) {
          for (const row of [...scope.rows, ...scope.partial]) {
            const hit = resolveSearchHit(row, scope.projects, scope.chats)
            if (hit && !results.has(hit.route)) results.set(hit.route, hit)
          }
        }
        hits.value = [...results.values()]
      }

      const invalidate = () => {
        controller.abort()
        hits.value = []
        error.value = 'Connection or account changed. Search again.'
        loading.value = false
        more.value = false
      }
      for (const scope of scopes) {
        releases.push(scope.client.subscribe(notification => {
          if (notification.method === 'account/updated') invalidate()
        }))
        let connected = false
        releases.push(scope.client.subscribeConnectionState(state => {
          if (state === 'connected') connected = true
          if (connected && state === 'disconnected') invalidate()
        }))
      }

      async function page(scope: typeof scopes[number]): Promise<void> {
        if (signal.aborted) return
        const params: ThreadSearchParams = {
          searchTerm: term, limit: 10, currentAccountOnly: true, sortKey: 'updated_at',
          ...(scope.cursor ? { cursor: scope.cursor } : {})
        }
        try {
          const response = await scope.client.requestScoped<ThreadSearchResponse>(scope.method, params, {
            signal,
            onNotification: notification => {
              if (notification.method !== 'thread/search/partial' || signal.aborted) return
              scope.partial.push(...notification.params.data)
              render()
            }
          })
          if (signal.aborted) return
          scope.rows.push(...response.data)
          const cursor = response.nextCursor
          scope.cursor = cursor && !scope.seen.has(cursor) ? cursor : null
          if (cursor) scope.seen.add(cursor)
        } catch (caught) {
          if (signal.aborted) return
          if (!scope.cursor && unsupported(caught)) {
            scope.partial = []
            render()
            if (scope.method === 'thread/search/stream') {
              scope.method = 'thread/search'
              return await page(scope)
            }
            scope.rows = await searchTitles(scope.client, scope.projects, term, signal)
          } else {
            throw caught
          }
        } finally {
          scope.partial = []
          render()
        }
      }

      async function load(entries: typeof scopes) {
        loading.value = true
        more.value = false
        await runLimited(entries, async scope => {
          try {
            await page(scope)
          } catch {
            if (!signal.aborted) {
              scope.cursor = null
              error.value = 'Could not search all conversations.'
            }
          }
        })
        if (signal.aborted) return
        more.value = scopes.some(scope => scope.cursor)
        loading.value = false
      }

      loadMore = () => {
        if (more.value && !loading.value && !signal.aborted) void load(scopes.filter(scope => scope.cursor))
      }
      void load(scopes)
    }
  }, { flush: 'sync' })

  return { hits, loading, error, more, loadMore: () => loadMore() }
}
