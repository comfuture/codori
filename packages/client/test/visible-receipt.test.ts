// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import { createThreadReceipts } from '../app/composables/threadReceipts'
import { useTranscriptHistory } from '../app/composables/useTranscriptHistory'
import { useVisibleReceipt } from '../app/composables/useVisibleReceipt'
import type { HistorySnapshot } from '../shared/thread-history'
import { asAgentMessageItem, type ChatMessage } from '../shared/codex-chat'
import type { CodexRpcClient } from '../shared/codex-rpc'

const setup = (first = 'latest') => {
  const request = vi.fn().mockResolvedValue({ readState: { revision: 'read', firstUnread: null } })
  const getClient = () => ({ request } as unknown as CodexRpcClient)
  const receipts = createThreadReceipts()
  const threadId = ref('thread')
  const messages = shallowRef<ChatMessage[]>([])
  const finding = ref(false)
  let bottom = 420
  let hidden = false
  const frame = new Set<FrameRequestCallback>()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frame.add(callback).size)
  vi.stubGlobal('cancelAnimationFrame', () => frame.clear())
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => hidden ? 'hidden' : 'visible')
  const viewport = shallowRef({
    getBoundingClientRect: () => ({ top: 10, bottom: 300, left: 0, right: 200 }),
    querySelectorAll: () => [{
      dataset: { chatMessageId: 'answer' },
      getBoundingClientRect: () => ({ height: 60, bottom, left: 10, right: 100 })
    }]
  } as unknown as HTMLElement)
  const history = useTranscriptHistory({
    getClient, messages, threadId, viewport, pinned: ref(true), discoverEarlierSubagents: vi.fn()
  })
  let delivery!: ReturnType<typeof useVisibleReceipt>
  const wrapper = mount(defineComponent(() => {
    delivery = useVisibleReceipt({ receipts, getClient, threadId, viewport, messages, finding, history })
    return () => h('div')
  }))
  const snapshot = {
    thread: { id: 'thread', historyMode: 'paginated', turns: [{
      id: 'latest', status: 'completed', items: [asAgentMessageItem({ id: 'answer', text: 'Delivered' })]
    }] },
    historyPage: { nextCursor: 'older' },
    readState: { revision: 'unread', firstUnread: { type: 'turn', turnId: first } }
  } as unknown as HistorySnapshot
  history.sync(snapshot, [])
  delivery.snapshot(snapshot, receipts.begin())
  const show = async (end: number, background = false) => {
    bottom = end
    hidden = background
    await nextTick()
    delivery.check()
    for (const callback of frame) callback(0)
    frame.clear()
    await flushPromises()
  }
  return { wrapper, request, show, receipts, finding, delivery, messages }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('only acknowledges a visible result with its delivered revision, once', async () => {
  const { wrapper, request, show, finding } = setup()
  await show(420)
  await show(240, true)
  finding.value = true
  await show(240)
  expect(request).not.toHaveBeenCalled()
  finding.value = false
  await show(240)
  await show(240)
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith('thread/readState/update', {
    threadId: 'thread', operation: { type: 'read' }, expectedRevision: 'unread'
  })
  wrapper.unmount()
})

it('retains a distant first unread jump and a subsequent manual mark', async () => {
  const { wrapper, request, show, receipts, delivery } = setup('middle')
  await show(240)
  expect(delivery.unread.value).toEqual({ type: 'turn', turnId: 'middle' })
  receipts.hydrate('thread', { revision: 'manual', firstUnread: { type: 'threadStart' } })
  await show(240)
  expect(request).not.toHaveBeenCalled()
  wrapper.unmount()
})

it('never retries a conflict even when the refreshed marker is in the viewport', async () => {
  const { wrapper, request, show, receipts } = setup()
  request.mockRejectedValueOnce(Object.assign(new Error('Changed'), {
    code: -32600, data: { reason: 'readStateConflict' }
  })).mockResolvedValueOnce({
    thread: { id: 'thread' },
    readState: { revision: 'changed', firstUnread: { type: 'turn', turnId: 'latest' } }
  })
  await show(220)
  await show(220)
  expect(request.mock.calls.map(([method]) => method)).toEqual(['thread/readState/update', 'thread/read'])
  expect(receipts.states.get('thread')?.revision).toBe('changed')
  wrapper.unmount()
})

it('checks delivery again if a pending acknowledgement was redacted', async () => {
  const { wrapper, request, show, messages } = setup()
  await show(450)
  messages.value = messages.value.map(row => ({ ...row, redacted: true }))
  await show(240)
  expect(request).not.toHaveBeenCalled()
  wrapper.unmount()
})
