import { inject, provide, type InjectionKey } from 'vue'
import type { ItemData } from '~~/shared/codex-chat'
import type { CodexRpcClient } from '~~/shared/codex-rpc'
import type {
  ThreadItemEntry,
  ThreadItemsListParams,
  ThreadItemsListResponse,
  ThreadItemsReadParams,
  ThreadItemsReadResponse
} from '~~/shared/generated/codex-app-server/v2'
import { isUnsupportedHistoryMethod, type DeferredOutput } from '~~/shared/thread-history'
import { boundedToolText, DEFAULT_TOOL_OUTPUT_CHARACTER_LIMIT } from '~~/shared/tool-items'

type Tool = Extract<ItemData, { kind: 'command_execution' | 'mcp_tool_call' }>
type Client = Pick<CodexRpcClient, 'request'>
type Preview = ReturnType<typeof boundedToolText>
type ReadOutput = (source: DeferredOutput, type: Tool['item']['type']) => Promise<Preview>
const outputKey: InjectionKey<ReadOutput> = Symbol('deferred-tool-output')

const readSavedItem = async (client: Client, { threadId, turnId, itemId }: DeferredOutput) => {
  const matches = (entry: ThreadItemEntry) => entry.turnId === turnId && entry.item.id === itemId
  try {
    const response = await client.request<ThreadItemsReadResponse>('thread/items/read', {
      threadId, turnId, itemIds: [itemId]
    } satisfies ThreadItemsReadParams)
    return response.data.find(matches)
  } catch (error) {
    if (!isUnsupportedHistoryMethod(error)) throw error
  }

  // Older servers may support deferral without targeted reads. Stop at the
  // requested item and never scan unrelated turns or cache sibling outputs.
  const seen = new Set<string>()
  let cursor: string | null = null
  do {
    const page: ThreadItemsListResponse = await client.request<ThreadItemsListResponse>('thread/items/list', {
      threadId, turnId, cursor, limit: 25
    } satisfies ThreadItemsListParams)
    const entry = page.data.find(matches)
    if (entry) return entry
    cursor = page.nextCursor
    if (!cursor || seen.has(cursor)) break
    seen.add(cursor)
  } while (cursor)
}

const readPreview = async (client: Client, source: DeferredOutput, type: Tool['item']['type']) => {
  const entry = await readSavedItem(client, source)
  if (!entry || entry.outputDeferred || entry.item.type !== type) {
    throw new Error('Saved tool output is unavailable.')
  }
  const text = entry.item.type === 'commandExecution'
    ? entry.item.aggregatedOutput
    : entry.item.result && JSON.stringify(entry.item.result, null, 2)
  if (text == null) throw new Error('Saved tool output is unavailable.')
  return boundedToolText(text, DEFAULT_TOOL_OUTPUT_CHARACTER_LIMIT)
}

export const provideDeferredToolOutput = (getClient: () => Client) => {
  // A group may unmount its children when collapsed. Share pending reads and
  // only retain a small number of bounded previews within this workspace.
  const caches = new WeakMap<Client, Map<string, Promise<Preview>>>()
  provide(outputKey, (source, type) => {
    const client = getClient()
    const cache = caches.get(client) ?? new Map<string, Promise<Preview>>()
    caches.set(client, cache)
    const key = JSON.stringify([source.threadId, source.turnId, source.itemId, type])
    const existing = cache.get(key)
    if (existing) return existing

    const pending = readPreview(client, source, type).catch((error) => {
      if (cache.get(key) === pending) cache.delete(key)
      throw error
    })
    cache.set(key, pending)
    if (cache.size > 32) cache.delete(cache.keys().next().value!)
    return pending
  })
}

export const useDeferredToolOutput = () => inject(outputKey, null)
