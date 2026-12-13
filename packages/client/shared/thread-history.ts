import type {
  ThreadItem,
  ThreadItemsListParams,
  ThreadItemsListResponse,
  ThreadReadParams,
  ThreadReadResponse,
  ThreadResumeParams,
  ThreadResumeResponse,
  ThreadTurnsListParams,
  ThreadTurnsListResponse,
  Turn
} from './generated/codex-app-server/v2'

export type ThreadHistoryClient = {
  request<T>(method: 'thread/read', params: ThreadReadParams): Promise<T>
  request<T>(method: 'thread/turns/list', params: ThreadTurnsListParams): Promise<T>
  request<T>(method: 'thread/items/list', params: ThreadItemsListParams): Promise<T>
}

export type DeferredOutput = { threadId: string, turnId: string, itemId: string }
export type HistoryItem = ThreadItem & { deferredOutput?: DeferredOutput }
export type TurnWindow = { turns: Turn[], nextCursor: string | null }
export type HistorySnapshot = ThreadReadResponse & { historyPage?: Pick<TurnWindow, 'nextCursor'> }

export const isUnsupportedHistoryMethod = (error: unknown) => {
  if (error instanceof Error && 'code' in error && error.code === -32601) return true
  const message = error instanceof Error ? error.message : String(error)
  if (/method not found|unknown method|-32601|unsupported method|unknown variant .thread\//i.test(message)) return true
  return /thread\/|method|pagination|history|deferOutput|initialTurnsPage|excludeTurns/i.test(message)
    && /not supported|unknown (?:field|parameter)|unexpected (?:field|parameter)|unsupported|requires.*experimental/i.test(message)
}

const turnLimit = 20
const itemConcurrency = 5

const readTurnItems = async (client: ThreadHistoryClient, threadId: string, turn: Turn) => {
  const items = new Map<string, HistoryItem>()
  const cursors = new Set<string>()
  let cursor: string | null = null
  do {
    const params: ThreadItemsListParams = {
      threadId, turnId: turn.id, sortDirection: 'asc', limit: 100,
      ...(cursor ? { cursor } : {})
    }
    const page = await client.request<ThreadItemsListResponse>('thread/items/list', {
      ...params, deferOutput: { commandExecution: true, mcpToolCall: true }
    })
    for (const entry of page.data) {
      if (entry.turnId !== turn.id) throw new Error('Codex returned an item from a different turn.')
      const { item } = entry
      // A review lifecycle item can share the bootstrap user message ID.
      const key = `${item.type}:${item.id}`
      items.set(key, entry.outputDeferred === true
        ? { ...item, deferredOutput: { threadId, turnId: turn.id, itemId: item.id } }
        : item)
    }
    cursor = page.nextCursor
    if (cursor) {
      if (cursors.has(cursor)) throw new Error('Codex repeated an item history cursor.')
      cursors.add(cursor)
    }
  } while (cursor)
  // A turn summary can include live messages that are not persisted yet.
  for (const item of turn.items) {
    const key = `${item.type}:${item.id}`
    if (!items.has(key)) items.set(key, item)
  }
  return { ...turn, items: [...items.values()], itemsView: 'full' as const }
}

// The caller supplies a workspace-scoped RPC client. Cursors are opaque and
// exclusive to a thread and direction. One call opens exactly one turn window.
export const readTurnWindow = async (
  client: ThreadHistoryClient,
  threadId: string,
  cursor?: string | null,
  sortDirection: 'asc' | 'desc' = 'desc'
): Promise<TurnWindow> => {
  const list = (itemsView: 'summary' | 'full') =>
    client.request<ThreadTurnsListResponse>('thread/turns/list', {
      threadId, ...(cursor ? { cursor } : {}), limit: turnLimit, sortDirection, itemsView
    })
  const page = await list('summary')
  const turns: Turn[] = [...new Map(page.data.map(turn => [turn.id, turn])).values()]
  if (sortDirection === 'desc') turns.reverse()
  try {
    for (let offset = 0; offset < turns.length; offset += itemConcurrency) {
      const batch = turns.slice(offset, offset + itemConcurrency)
      const full = await Promise.all(batch.map(turn => turn.itemsView === 'full'
        ? turn
        : readTurnItems(client, threadId, turn)))
      full.forEach((turn, index) => { turns[offset + index] = turn })
    }
  } catch (error) {
    if (!isUnsupportedHistoryMethod(error)) throw error
    // Older stores support turn pagination without scoped item reads.
    const fallback = await list('full')
    return { turns: sortDirection === 'desc' ? fallback.data.slice().reverse() : fallback.data, nextCursor: fallback.nextCursor || null }
  }
  return { turns, nextCursor: page.nextCursor || null }
}

// There is no turn ID to cursor RPC. Probe only summary pages, starting at
// each end, then hydrate at most one matching window. Never synthesize a cursor.
export const findTurnWindow = async (
  client: ThreadHistoryClient,
  threadId: string,
  turnId: string,
  current: () => boolean
) => {
  for (const sortDirection of ['desc', 'asc'] as const) {
    let cursor: string | null = null
    for (let i = 0; i < 3 && current(); i++) {
      const page: ThreadTurnsListResponse = await client.request('thread/turns/list', {
        threadId, ...(cursor ? { cursor } : {}), limit: turnLimit, sortDirection, itemsView: 'summary'
      })
      if (!current()) return null
      if (page.data.some(turn => turn.id === turnId)) {
        return readTurnWindow(client, threadId, cursor, sortDirection)
      }
      if (!page.nextCursor || page.nextCursor === cursor) return null
      cursor = page.nextCursor
    }
  }
  return null
}

export const readThreadHistory = async (
  client: ThreadHistoryClient,
  threadId: string,
  resume?: ThreadResumeResponse | null
): Promise<HistorySnapshot> => {
  const legacyRead = () => client.request<ThreadReadResponse>('thread/read', { threadId, includeTurns: true })
  if (resume && resume.thread.historyMode !== 'paginated') return legacyRead()
  const response = await client.request<ThreadReadResponse>('thread/read', { threadId, includeTurns: false })
  if (response.thread.historyMode !== 'paginated') {
    return response.thread.turns.length ? response : legacyRead()
  }
  try {
    const { turns, nextCursor } = await readTurnWindow(client, threadId)
    return { ...response, thread: { ...response.thread, turns }, historyPage: { nextCursor } }
  } catch (error) {
    if (!isUnsupportedHistoryMethod(error)) throw error
    return legacyRead()
  }
}

export const resumeForHistory = async (client: { request<T>(method: 'thread/resume', params: ThreadResumeParams): Promise<T> }, params: ThreadResumeParams) => {
  let resume: ThreadResumeResponse
  try {
    resume = await client.request<ThreadResumeResponse>('thread/resume', {
      ...params,
      excludeTurns: true,
      initialTurnsPage: { limit: 1, sortDirection: 'desc', itemsView: 'summary' }
    })
  } catch (error) {
    if (!isUnsupportedHistoryMethod(error)) throw error
    return client.request<ThreadResumeResponse>('thread/resume', params)
  }
  // Keep the live turn fallback for an active thread whose last turn has not
  // reached persisted history yet. The read snapshot still wins on completion.
  if (resume.initialTurnsPage && !resume.thread.turns.length) {
    return { ...resume, thread: { ...resume.thread, turns: resume.initialTurnsPage.data } }
  }
  return resume
}
