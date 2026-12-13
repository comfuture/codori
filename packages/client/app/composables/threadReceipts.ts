import { shallowReactive } from 'vue'
import type { CodexRpcClient } from '~~/shared/codex-rpc'
import type { ThreadReadResponse, ThreadReadState, ThreadReadStateUpdateParams, ThreadReadStateUpdateResponse } from '~~/shared/generated/codex-app-server/v2'
import { isUnsupportedHistoryMethod } from '~~/shared/thread-history'

type ReceiptClient = Pick<CodexRpcClient, 'request'>

const isConflict = (error: unknown) => error instanceof Error && 'code' in error && error.code === -32600
  && 'data' in error && typeof error.data === 'object' && error.data !== null
  && 'reason' in error.data && error.data.reason === 'readStateConflict'

// Snapshot order belongs to this client. Server revisions are only equality tokens.
export const createThreadReceipts = () => {
  const states = shallowReactive(new Map<string, ThreadReadState>())
  const pending = shallowReactive(new Set<string>())
  const applied = new Map<string, number>()
  let sequence = 0
  let unsupported = false
  const begin = () => ++sequence
  const hydrate = (id: string, receipt: ThreadReadState | null | undefined, started = begin()) => {
    if (started < (applied.get(id) ?? 0)) return
    applied.set(id, started)
    if (!receipt || unsupported) states.delete(id)
    else if (states.get(id)?.revision !== receipt.revision) states.set(id, receipt)
  }
  const refresh = async (client: ReceiptClient, id: string) => {
    const started = begin()
    const response = await client.request<ThreadReadResponse>('thread/read', { threadId: id, includeTurns: false })
    if (response.thread.id === id) hydrate(id, response.readState, started)
  }
  const update = async (client: ReceiptClient, id: string, previous: ThreadReadState) => {
    if (unsupported || pending.has(id) || states.get(id)?.revision !== previous.revision) return
    pending.add(id)
    const started = begin()
    try {
      const response = await client.request<ThreadReadStateUpdateResponse>('thread/readState/update', {
        threadId: id, operation: { type: previous.firstUnread ? 'read' : 'unread' },
        expectedRevision: previous.revision
      } satisfies ThreadReadStateUpdateParams)
      // A list started during the write may still return the old revision.
      if (states.get(id)?.revision === previous.revision) hydrate(id, response.readState)
    } catch (error) {
      if (isUnsupportedHistoryMethod(error)) {
        unsupported = true
        states.clear()
        return 'Read status is unavailable on this server.'
      }
      const conflict = isConflict(error)
      if ((applied.get(id) ?? 0) <= started || states.get(id)?.revision === previous.revision) {
        // Fetch the authoritative receipt once. Never replay a failed mark.
        await refresh(client, id).catch(() => {})
      }
      return conflict ? 'Read status changed. Review the latest result.' : 'Could not update read status. Try again.'
    } finally {
      pending.delete(id)
    }
  }
  return { states, pending, begin, hydrate, refresh, update }
}

export type ThreadReceipts = ReturnType<typeof createThreadReceipts>
