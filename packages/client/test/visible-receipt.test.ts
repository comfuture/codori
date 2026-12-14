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

const setup = (first = 'latest', running = false, openFirstOnly = false) => {
  const request = vi.fn().mockResolvedValue({ readState: { revision: 'read', firstUnread: null } })
  const getClient = () => ({ request } as unknown as CodexRpcClient)
  const receipts = createThreadReceipts()
  const threadId = ref('thread')
  const messages = shallowRef<ChatMessage[]>([])
  const finding = ref(false)
  let bottom = 420
  let markerBottom = -10
  let hidden = false
  const frame = new Set<FrameRequestCallback>()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frame.add(callback).size)
  vi.stubGlobal('cancelAnimationFrame', () => frame.clear())
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => hidden ? 'hidden' : 'visible')
  const viewport = shallowRef({
    getBoundingClientRect: () => ({ top: 10, bottom: 300, left: 0, right: 200 }),
    querySelectorAll: () => [{
      dataset: { chatMessageId: 'earlier' },
      getBoundingClientRect: () => ({ height: 60, bottom: markerBottom, left: 10, right: 100 })
    }, {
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
    thread: {
      id: 'thread',
      historyMode: 'paginated',
      turns: [
        { id: 'first', status: 'completed', items: [asAgentMessageItem({ id: 'earlier', text: 'First result' })] },
        {
          id: 'latest', status: running ? 'inProgress' : 'completed',
          items: [asAgentMessageItem({ id: 'answer', text: 'Delivered' })]
        }
      ]
    },
    historyPage: { nextCursor: 'older' },
    readState: { revision: 'unread', firstUnread: { type: 'turn', turnId: first } }
  } as unknown as HistorySnapshot
  const opening = openFirstOnly
    ? { ...snapshot, thread: { ...snapshot.thread, turns: snapshot.thread.turns.slice(0, 1) } }
    : snapshot
  history.sync(opening, [])
  delivery.snapshot(opening, receipts.begin())
  const show = async (end: number, background = false, markerEnd = -10) => {
    markerBottom = markerEnd
    bottom = end
    hidden = background
    await nextTick()
    delivery.check()
    for (const callback of frame) callback(0)
    frame.clear()
    await flushPromises()
  }
  const finish = () => delivery.completed({ ...snapshot.thread.turns[1]!, status: 'completed' })
  const finishOld = () => delivery.completed(snapshot.thread.turns[0]!)
  return { wrapper, request, show, receipts, finding, delivery, messages, finish, finishOld, history }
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

it.each(['before', 'after'])('acknowledges consecutive turns when the second receipt arrives %s completion', async (order) => {
  const { wrapper, request, show, receipts, messages, finish, finishOld } = setup('first', false, true)
  await show(420, false, 120)
  expect(receipts.states.get('thread')?.firstUnread).toBeNull()
  messages.value = [...messages.value, {
    id: 'answer', turnId: 'latest', role: 'assistant', parts: [{ type: 'text', text: 'Delivered', state: 'done' }]
  }]
  const changed = () => receipts.hydrate('thread', {
    revision: 'second', firstUnread: { type: 'turn', turnId: 'latest' }
  })
  if (order === 'before') changed()
  finish()
  await nextTick()
  if (order === 'after') changed()
  finishOld()
  await show(420, false, 120)
  expect(request).toHaveBeenCalledTimes(1)
  await show(240)
  await show(240)
  expect(request.mock.calls.map(([, params]) => params.expectedRevision)).toEqual(['unread', 'second'])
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
  const { wrapper, request, show, receipts, finish } = setup()
  request.mockRejectedValueOnce(Object.assign(new Error('Changed'), {
    code: -32600, data: { reason: 'readStateConflict' }
  })).mockResolvedValueOnce({
    thread: { id: 'thread' },
    readState: { revision: 'changed', firstUnread: { type: 'turn', turnId: 'latest' } }
  })
  await show(220)
  finish()
  await show(220)
  expect(request.mock.calls.map(([method]) => method)).toEqual(['thread/readState/update', 'thread/read'])
  expect(receipts.states.get('thread')?.revision).toBe('changed')
  wrapper.unmount()
})

it.each(['success', 'conflict'])('ignores a delayed completion and duplicate receipt after snapshot %s', async (outcome) => {
  const { wrapper, request, show, receipts, finish } = setup()
  const firstUnread = { type: 'turn' as const, turnId: 'latest' }
  if (outcome === 'conflict') {
    request.mockRejectedValueOnce(Object.assign(new Error('Changed'), {
      code: -32600, data: { reason: 'readStateConflict' }
    })).mockResolvedValueOnce({
      thread: { id: 'thread' }, readState: { revision: 'refreshed', firstUnread }
    })
  }
  await show(220)
  expect(receipts.states.get('thread')?.revision).toBe(outcome === 'success' ? 'read' : 'refreshed')
  finish()
  await nextTick()
  receipts.hydrate('thread', { revision: 'late', firstUnread })
  await show(220)
  finish()
  await show(220)
  const writes = () => request.mock.calls.filter(([method]) => method === 'thread/readState/update')
  expect(writes()).toHaveLength(1)
  expect(receipts.states.get('thread')?.revision).toBe('late')

  await receipts.update({ request }, 'thread', receipts.states.get('thread')!)
  expect(writes().map(([, params]) => params.expectedRevision)).toEqual(['unread', 'late'])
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

it.each(['before', 'after'])('keeps a seen marker when the receipt changes %s live completion', async (order) => {
  const { wrapper, request, show, receipts, finish, finishOld } = setup('first', true)
  const changed = () => receipts.hydrate('thread', {
    revision: 'new', firstUnread: { type: 'turn', turnId: 'first' }
  })
  await show(420, false, 120)
  finishOld()
  await show(240, false, 120)
  expect(request).not.toHaveBeenCalled()
  if (order === 'before') {
    changed()
    await show(240)
    expect(request).not.toHaveBeenCalled()
  }
  finish()
  await show(420)
  if (order === 'after') changed()
  finishOld()
  await show(240, true)
  expect(request).not.toHaveBeenCalled()
  await show(240)
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith('thread/readState/update', {
    threadId: 'thread', operation: { type: 'read' }, expectedRevision: 'new'
  })
  wrapper.unmount()
})

it('requires the earlier marker and the finished answer in the live transcript', async () => {
  const { wrapper, request, show, finish, history, messages } = setup('first', true)
  finish()
  await show(240)
  await show(240, true, 120)
  await show(240)
  expect(request).not.toHaveBeenCalled()
  history.sourcePage.value = messages.value.slice()
  await show(240, false, 120)
  expect(request).not.toHaveBeenCalled()
  history.leaveSource()
  await show(240)
  expect(request).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

it('rejects an earlier completion and rechecks the latest turn before writing', async () => {
  const { wrapper, request, show, finish, finishOld, messages } = setup('first', true)
  finishOld()
  await show(420, false, 120)
  finish()
  await nextTick()
  messages.value = [...messages.value, { id: 'next', turnId: 'next', role: 'user', parts: [] }]
  await show(240)
  finish()
  await show(240)
  expect(request).not.toHaveBeenCalled()
  wrapper.unmount()
})

it('discards the observed position when a manual unread mark arrives during a turn', async () => {
  const { wrapper, request, show, finish, receipts } = setup('first', true)
  await show(420, false, 120)
  receipts.hydrate('thread', { revision: 'manual', firstUnread: { type: 'threadStart' } })
  finish()
  await show(240, false, 120)
  expect(request).not.toHaveBeenCalled()
  wrapper.unmount()
})
