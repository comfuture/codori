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
  const pinned = ref(true)
  const viewport = shallowRef<HTMLElement | null>(null)
  const history = useTranscriptHistory({
    getClient: () => ({ request }), threadId, messages, discoverEarlierSubagents,
    pinned, viewport
  })
  const open = (id: string) => history.sync({
    thread: { id: threadId.value, historyMode: 'paginated', turns: [turn(id)] },
    historyPage: { nextCursor: 'previous' }
  } as unknown as HistorySnapshot, messages.value)
  open('latest')
  viewport.value = {
    querySelectorAll: () => history.rows.value.map(row => ({
      dataset: { chatMessageId: row.id }, getBoundingClientRect: () => ({ top: 200, bottom: 230 })
    })),
    getBoundingClientRect: () => ({ top: 10 }), scrollTop: 0
  } as unknown as HTMLElement
  return { request, history, messages, threadId, discoverEarlierSubagents, open, pinned, viewport }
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

describe('source navigation', () => {
  it('opens an inclusive page without mutating the live transcript or earlier continuation', async () => {
    const { request, history, messages, open, pinned, viewport } = setup()
    request.mockResolvedValueOnce({ data: [turn('deep')], nextCursor: 'irrelevant' })
    const source = { turnId: 'deep', itemId: 'deep', turnCursor: 'inclusive' }
    expect(await history.revealSource(source)).toBe(true)
    expect(request).toHaveBeenCalledWith('thread/turns/list', expect.objectContaining({ cursor: 'inclusive' }))
    expect(await history.revealSource(source)).toBe(true)
    expect(request).toHaveBeenCalledTimes(1)
    expect(viewport.value?.scrollTop).toBeGreaterThan(0)
    expect(pinned.value).toBe(false)
    open('latest')
    expect(history.rows.value[0]?.id).toBe('deep')
    expect(history.cursor.value).toBe('previous')
    expect(messages.value[0]?.id).toBe('latest')
    history.leaveSource()
    expect(history.rows.value[0]?.id).toBe('latest')
  })

  it('cancels a pending reveal on clear and does not scroll to a missing item', async () => {
    const { request, history, pinned } = setup()
    request.mockResolvedValue({ data: [turn('deep')], nextCursor: null })
    const target = { turnId: 'deep', turnCursor: 'inclusive' }
    const pending = history.revealSource(target)
    history.leaveSource()
    expect(await pending).toBe(false)
    expect(await history.revealSource({ ...target, itemId: 'gone' })).toBe(false)
    expect(pinned.value).toBe(true)
    expect(history.sourcePage.value).toBeNull()
  })

  it('reads a middle turn by ID without scanning turn pages or inferring a completed turn', async () => {
    const { request, history, messages } = setup()
    request.mockResolvedValueOnce({
      data: [{ turnId: 'middle', item: asAgentMessageItem({ id: 'answer', text: 'middle' }) }], nextCursor: null
    })
    expect(await history.revealSource({ turnId: 'middle' })).toBe(true)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('thread/items/list', expect.objectContaining({ turnId: 'middle' }))
    expect(history.rows.value[0]).toMatchObject({ id: 'answer', turnId: 'middle' })
    expect(messages.value.map(row => row.id)).toEqual(['latest'])
    request.mockResolvedValueOnce({ data: [turn('start')], nextCursor: null })
    expect(await history.revealStart()).toBe(true)
    expect(request).toHaveBeenLastCalledWith('thread/turns/list', expect.objectContaining({ sortDirection: 'asc' }))
  })
})
