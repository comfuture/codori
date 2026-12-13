import { describe, expect, it, vi } from 'vitest'
import { ref, shallowRef } from 'vue'
import { useTranscriptHistory } from '../app/composables/useTranscriptHistory'
import { asAgentMessageItem, type ChatMessage } from '../shared/codex-chat'
import type { HistorySnapshot } from '../shared/thread-history'

const turn = (id: string) => ({
  id, status: 'completed', itemsView: 'full', items: [asAgentMessageItem({ id, text: id })]
})
const setup = () => {
  const request = vi.fn()
  const messages = shallowRef<ChatMessage[]>([])
  const threadId = ref('thread')
  const discoverEarlierSubagents = vi.fn()
  const history = useTranscriptHistory({
    getClient: () => ({ request }), threadId, messages, discoverEarlierSubagents,
    pinned: ref(true), viewport: ref(null)
  })
  const open = (id: string) => history.sync({
    thread: { id: threadId.value, historyMode: 'paginated', turns: [turn(id)] },
    historyPage: { nextCursor: 'previous' }
  } as unknown as HistorySnapshot, messages.value)
  open('latest')
  return { request, history, messages, threadId, discoverEarlierSubagents, open }
}

describe('transcript history', () => {
  it('rejects a late page even after navigating back to the same thread', async () => {
    const { request, history, messages, threadId, discoverEarlierSubagents, open } = setup()
    request.mockResolvedValueOnce({ data: [turn('late')], nextCursor: null })
    const pending = history.loadEarlier()
    history.reset()
    threadId.value = 'other'
    messages.value = []
    threadId.value = 'thread'
    open('fresh')
    await pending
    expect(messages.value.map(message => message.id)).toEqual(['fresh'])
    expect(history.cursor.value).toBe('previous')
    expect(discoverEarlierSubagents).not.toHaveBeenCalled()
  })

  it('retains the failed cursor, coalesces upward scrolls and stops a cursor cycle', async () => {
    const { request, history, messages, discoverEarlierSubagents } = setup()
    request.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: [turn('earlier')], nextCursor: 'next' })
      .mockResolvedValueOnce({ data: [], nextCursor: 'previous' })
    await history.loadEarlier()
    expect(history.error.value).toBe('offline')
    expect(history.cursor.value).toBe('previous')
    expect(discoverEarlierSubagents).not.toHaveBeenCalled()
    await Promise.all([history.loadEarlier(), history.loadEarlier()])
    expect(history.error.value).toBe('')
    expect(request).toHaveBeenCalledTimes(2)
    expect(messages.value.map(message => message.id)).toEqual(['earlier', 'latest'])
    await history.loadEarlier()
    expect(history.error.value).toContain('repeated')
    expect(history.cursor.value).toBeNull()
    await history.loadEarlier()
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('retains the oldest continuation on recovery without re-running page discovery', async () => {
    const { request, history, messages, discoverEarlierSubagents, open } = setup()
    request.mockResolvedValueOnce({ data: [turn('older')], nextCursor: 'oldest' })
    await history.loadEarlier()
    open('latest')
    expect(history.cursor.value).toBe('oldest')
    expect(messages.value.map(message => message.id)).toEqual(['older', 'latest'])
    expect(discoverEarlierSubagents).toHaveBeenCalledOnce()
  })
})
