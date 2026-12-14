import { describe, expect, it, vi } from 'vitest'
import { VoiceHistory } from '../shared/voice-history'
import type { ThreadRealtimeEntry, ThreadRealtimeListResponse } from '../shared/generated/codex-app-server/v2'

import type { CodexRpcNotification } from '../shared/codex-rpc'
import {
  createRealtimeTranscriptState,
  createTranscriptVisibilityState,
  expireTranscriptVisibility,
  reconcileTranscriptVisibility,
  reduceRealtimeTranscriptNotification,
  resetRealtimeTranscript,
  resolveCurrentAssistantTranscript
} from '../shared/realtime-transcript'

const notification = (
  method: 'thread/realtime/transcript/delta' | 'thread/realtime/transcript/done',
  params: Record<string, unknown>
) => ({ method, params }) as CodexRpcNotification

describe('shared realtime transcript reconciliation', () => {
  it('appends deltas, finalizes in place, and ignores repeated final text', () => {
    const context = { generation: 1, threadId: 'thread-1', started: true }
    let state = createRealtimeTranscriptState()
    state = reduceRealtimeTranscriptNotification(state, notification(
      'thread/realtime/transcript/delta',
      { threadId: 'thread-1', role: 'assistant', delta: '안녕' }
    ), context)
    state = reduceRealtimeTranscriptNotification(state, notification(
      'thread/realtime/transcript/delta',
      { threadId: 'thread-1', role: 'assistant', delta: '하세요' }
    ), context)
    state = reduceRealtimeTranscriptNotification(state, notification(
      'thread/realtime/transcript/done',
      { threadId: 'thread-1', role: 'assistant', text: '안녕하세요' }
    ), context)
    const finalized = state
    state = reduceRealtimeTranscriptNotification(state, notification(
      'thread/realtime/transcript/done',
      { threadId: 'thread-1', role: 'assistant', text: '안녕하세요' }
    ), context)

    expect(state).toBe(finalized)
    expect(state.segments).toEqual([{
      id: 1,
      generation: 1,
      role: 'assistant',
      text: '안녕하세요',
      final: true
    }])
  })

  it('filters stale thread notifications and resets content across generations', () => {
    const initial = reduceRealtimeTranscriptNotification(
      createRealtimeTranscriptState(),
      notification('thread/realtime/transcript/done', {
        threadId: 'thread-1',
        role: 'user',
        text: 'old'
      }),
      { generation: 1, threadId: 'thread-1', started: true }
    )
    expect(reduceRealtimeTranscriptNotification(initial, notification(
      'thread/realtime/transcript/delta',
      { threadId: 'other', role: 'assistant', delta: 'ignored' }
    ), { generation: 1, threadId: 'thread-1', started: true })).toBe(initial)

    const reset = resetRealtimeTranscript(initial, 2)
    expect(reset.segments).toEqual([])
    expect(reset.nextSegmentId).toBe(1)
  })
})

describe('shared transcript visibility', () => {
  const segments = [{
    id: 1,
    generation: 3,
    role: 'assistant' as const,
    text: 'First',
    final: false
  }]

  it('expires after five unchanged seconds and reopens when text changes', () => {
    let state = reconcileTranscriptVisibility(createTranscriptVisibilityState(), {
      active: true,
      segments,
      generation: 3,
      roles: ['assistant'],
      nowMs: 1_000
    })
    expect(expireTranscriptVisibility(state, 5_999).visible).toBe(true)
    state = expireTranscriptVisibility(state, 6_000)
    expect(state.visible).toBe(false)

    state = reconcileTranscriptVisibility(state, {
      active: true,
      segments: [{ ...segments[0]!, text: 'First update' }],
      generation: 3,
      roles: ['assistant'],
      nowMs: 7_000
    })
    expect(state).toMatchObject({ visible: true, hideAtMs: 12_000 })
  })

  it('supports assistant-only surfaces without mixing speech before the latest user boundary', () => {
    const conversation = [
      { id: 1, generation: 1, role: 'assistant' as const, text: 'Old', final: true },
      { id: 2, generation: 1, role: 'user' as const, text: 'Next', final: true },
      { id: 3, generation: 1, role: 'assistant' as const, text: 'New', final: true },
      { id: 4, generation: 1, role: 'assistant' as const, text: 'answer', final: false }
    ]
    expect(resolveCurrentAssistantTranscript(conversation, 1)).toBe('New answer')
  })
})

describe('saved voice history', () => {
  const caption = (position: number, realtimeSessionId = 'first'): ThreadRealtimeEntry => ({
    position,
    item: {
      id: `event-${position}`, realtimeSessionId,
      type: 'transcriptSegment', role: 'user', text: 'Again'
    }
  })
  const page = (data: ThreadRealtimeEntry[], overrides: Partial<ThreadRealtimeListResponse> = {}): ThreadRealtimeListResponse => ({
    data, coverage: 'ready', snapshotEnd: 12, projectedThroughItemIndex: 12, nextCursor: null, ...overrides
  })
  const setup = (...responses: ThreadRealtimeListResponse[]) => {
    const request = vi.fn().mockImplementation(async () => responses.shift())
    return { request, reader: new VoiceHistory({ request }, 'thread', vi.fn()) }
  }

  it('pins the page snapshot, preserves repeated speech and separates distinct sessions', async () => {
    const { reader, request } = setup(
      page([caption(2), caption(1)], { nextCursor: 'opaque/1' }),
      page([caption(2), caption(4, ''), caption(5, 'second'), {
        position: 3,
        item: { type: 'frame', id: 'frame', realtimeSessionId: 'first',
          channels: { voice_transcript: { role: 'assistant', text: 'Yes' } } }
      }, {
        position: 6, item: { type: 'realtimeSessionStarted', id: 'start', realtimeSessionId: 'second' }
      }]),
      page([caption(1), caption(2)])
    )
    await reader.load()
    expect(request.mock.calls[1]).toEqual(['thread/realtime/list', {
      threadId: 'thread', limit: 100, order: 'position', snapshotEnd: 12, cursor: 'opaque/1'
    }])
    expect(reader.snapshot().sessionIds).toEqual(['first', 'second'])
    expect(reader.snapshot().captions).toHaveLength(1)
    reader.select('first')
    await reader.load()
    expect(request.mock.calls[2]?.[1]).toMatchObject({ afterPosition: 11 })
    expect(reader.snapshot().captions.map(c => [c.position, c.role, c.text])).toEqual([
      [1, 'user', 'Again'], [2, 'user', 'Again'], [3, 'assistant', 'Yes']
    ])
  })

  it('only exposes covered captions, retries pending manually and rejects a repeated cursor', async () => {
    const { reader, request } = setup(
      page([caption(1), caption(2)], { projectedThroughItemIndex: 2, coverage: 'pending', nextCursor: 'ignored' }),
      page([caption(1), caption(2)], { nextCursor: 'loop' }),
      page([caption(2)], { nextCursor: 'loop' })
    )
    await reader.load()
    expect(reader.snapshot().status).toBe('pending')
    expect(reader.snapshot().captions).toHaveLength(1)
    expect(request).toHaveBeenCalledTimes(1)
    await reader.load()
    expect(request.mock.calls[1]).toEqual(request.mock.calls[0])
    expect(request).toHaveBeenCalledTimes(3)
    expect(reader.snapshot().status).toBe('error')
  })

  it('bounds sparse reads and resumes the same window on demand', async () => {
    const { reader, request } = setup(...['a', 'b', 'c', null].map(nextCursor => page([], { nextCursor })))
    await reader.load()
    expect(request).toHaveBeenCalledTimes(3)
    expect(reader.snapshot().hasMore).toBe(true)
    await reader.load()
    expect(request.mock.calls[3]?.[1]).toMatchObject({ cursor: 'c', snapshotEnd: 12 })
    expect(reader.snapshot().hasMore).toBe(false)
  })

  it('finds older calls when the current session has no speech and clears an unsupported projection', async () => {
    const { reader } = setup(page([]), page([caption(1)]), page([], { coverage: 'unsupported' }))
    reader.started('empty')
    await reader.load()
    expect(reader.snapshot().selected).toBe('empty')
    await reader.browseSessions()
    expect(reader.snapshot()).toMatchObject({ selected: 'first', captions: [{ text: 'Again' }] })
    await reader.load()
    expect(reader.snapshot()).toMatchObject({ status: 'unsupported', sessionIds: [], captions: [] })
  })

  it('restarts at the last complete checkpoint when a page breaks the snapshot bound', async () => {
    const { reader, request } = setup(
      page([caption(1)], { snapshotEnd: 4 }),
      page([caption(5)], { nextCursor: 'older' }),
      page([caption(6)], { snapshotEnd: 10 }),
      page([caption(5), caption(7)])
    )
    await reader.load()
    await reader.load()
    expect(reader.snapshot().status).toBe('error')
    await reader.load()
    expect(request.mock.calls[3]?.[1]).toEqual({ threadId: 'thread', order: 'position', limit: 100, afterPosition: 3 })
    expect(reader.snapshot().captions.map(c => c.position)).toEqual([1, 5, 7])
  })

  it.each(['load', 'reconnect'] as const)('drops a rejected continuation before %s', async (retry) => {
    const { reader, request } = setup(
      page([caption(5)], { nextCursor: 'token' }),
      page([caption(7)])
    )
    request
      .mockResolvedValueOnce(page([caption(1)], { snapshotEnd: 4 }))
      .mockResolvedValueOnce(page([caption(5)], { nextCursor: 'token', snapshotEnd: 8 }))
      .mockRejectedValueOnce(new Error('Stale snapshot cursor'))
    await reader.load()
    await reader.load()
    expect(reader.snapshot()).toMatchObject({ status: 'error', hasMore: false })
    expect(reader.snapshot().captions.map(c => c.position)).toEqual([1, 5])

    await reader[retry]()
    expect(request.mock.calls[3]?.[1]).toEqual({ threadId: 'thread', order: 'position', limit: 100, afterPosition: 3 })
    expect(request.mock.calls[4]?.[1]).toMatchObject({ cursor: 'token', snapshotEnd: 12 })
    expect(reader.snapshot().status).toBe('ready')
    expect(reader.snapshot().captions.map(c => c.position)).toEqual([1, 5, 7])
  })

  it('does not treat unsupported stores or missing RPCs as live errors', async () => {
    const { reader, request } = setup(page([], { coverage: 'unsupported' }))
    await reader.load()
    expect(reader.snapshot().status).toBe('unsupported')
    await reader.reconnect()
    expect(request).toHaveBeenCalledTimes(1)
    request.mockRejectedValueOnce(Object.assign(new Error('Unknown'), { code: -32601 }))
    await reader.load()
    expect(reader.snapshot().status).toBe('unsupported')
  })
})
