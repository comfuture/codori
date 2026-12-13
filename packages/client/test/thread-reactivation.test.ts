// @vitest-environment jsdom

import { branchThread } from '../app/utils/branch-thread'
import { createThreadDestination, supportsNewThreads } from '../app/utils/thread-destination'
import type { ThreadStartResponse } from '../shared/generated/codex-app-server/v2/ThreadStartResponse'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createThreadReactivationRecoveryCoordinator,
  findActiveTurn,
  hydrateThreadView,
  pendingHistoryNotifications,
  isConstrainedBrowserRequiringDeferredSync,
  isActiveTurnStatus,
  recoverThreadAfterReactivation,
  resumeThreadStreamAfterReactivation,
  resolveThreadReactivationDelay,
  resolveHydratedActiveTurn,
  shouldAttemptThreadReactivationSync
} from '../app/utils/thread-reactivation'
import { asAgentMessageItem, itemToMessages } from '../shared/codex-chat'
import { readTurnWindow } from '../shared/thread-history'
import type { ThreadReadResponse } from '../shared/generated/codex-app-server/v2/ThreadReadResponse'
import type { ThreadResumeResponse } from '../shared/generated/codex-app-server/v2/ThreadResumeResponse'
import type { Thread } from '../shared/generated/codex-app-server/v2/Thread'
import type { Turn } from '../shared/generated/codex-app-server/v2/Turn'

const makeTurn = (id: string, status: Turn['status']): Turn => ({
  id,
  status,
  items: [],
  clientTurnId: null,
  rootTurnId: null,
  itemsView: 'full',
  error: null,
  startedAt: null,
  completedAt: null,
  durationMs: null
})

const makeThreadSnapshot = (
  turns: Turn[],
  status: Thread['status']['type'] = 'active'
): Pick<Thread, 'status' | 'turns'> => ({
  status: status === 'active'
    ? { type: 'active', activeFlags: [] }
    : { type: status },
  turns
})

describe('thread reactivation policy', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps desktop browsers in continuous streaming mode by default', () => {
    expect(isConstrainedBrowserRequiringDeferredSync({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 0
    })).toBe(false)

    expect(isConstrainedBrowserRequiringDeferredSync({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      platform: 'Win32',
      maxTouchPoints: 0
    })).toBe(false)
  })

  it('uses deferred reactivation sync for constrained mobile browsers', () => {
    expect(isConstrainedBrowserRequiringDeferredSync({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 5
    })).toBe(true)

    expect(isConstrainedBrowserRequiringDeferredSync({
      userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
      platform: 'Linux armv8l',
      maxTouchPoints: 5
    })).toBe(true)
  })

  it('recognizes iPadOS Safari desktop-mode user agents as constrained', () => {
    expect(isConstrainedBrowserRequiringDeferredSync({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5
    })).toBe(true)
  })

  it('does not resync desktop streams on ordinary focus or interaction while transport is connected', () => {
    expect(shouldAttemptThreadReactivationSync({
      reason: 'window/focus',
      browserRequiresDeferredSync: false,
      transportConnected: true,
      hadDocumentDeactivation: false
    })).toBe(false)

    expect(shouldAttemptThreadReactivationSync({
      reason: 'window/interaction',
      browserRequiresDeferredSync: false,
      transportConnected: true,
      hadDocumentDeactivation: false
    })).toBe(false)
  })

  it('recovers desktop streams after deactivation even when the transport appears connected', () => {
    expect(shouldAttemptThreadReactivationSync({
      reason: 'window/visible',
      browserRequiresDeferredSync: false,
      transportConnected: true,
      hadDocumentDeactivation: true
    })).toBe(true)

    expect(shouldAttemptThreadReactivationSync({
      reason: 'window/focus',
      browserRequiresDeferredSync: false,
      transportConnected: true,
      hadDocumentDeactivation: true
    })).toBe(true)

    expect(shouldAttemptThreadReactivationSync({
      reason: 'window/interaction',
      browserRequiresDeferredSync: false,
      transportConnected: true,
      hadDocumentDeactivation: true
    })).toBe(false)
  })

  it('keeps desktop recovery available when the transport was dropped', () => {
    expect(shouldAttemptThreadReactivationSync({
      reason: 'window/focus',
      browserRequiresDeferredSync: false,
      transportConnected: false,
      hadDocumentDeactivation: false
    })).toBe(true)
  })

  it('uses deferred sync for constrained browsers only after a deactivation signal', () => {
    expect(shouldAttemptThreadReactivationSync({
      reason: 'window/visible',
      browserRequiresDeferredSync: true,
      transportConnected: true,
      hadDocumentDeactivation: true
    })).toBe(true)

    expect(shouldAttemptThreadReactivationSync({
      reason: 'window/focus',
      browserRequiresDeferredSync: true,
      transportConnected: true,
      hadDocumentDeactivation: false
    })).toBe(false)
  })

  it('uses the longer remaining throttle or deactivation grace as the trailing delay', () => {
    expect(resolveThreadReactivationDelay({
      now: 10_000,
      lastRecoveryAt: 4_000,
      deactivatedAt: 9_800,
      minimumIntervalMs: 8_000,
      inactiveGraceMs: 500
    })).toBe(2_000)

    expect(resolveThreadReactivationDelay({
      now: 20_000,
      lastRecoveryAt: 10_000,
      deactivatedAt: 19_800,
      minimumIntervalMs: 8_000,
      inactiveGraceMs: 500
    })).toBe(300)
  })

  it('coalesces lifecycle bursts into one trailing recovery attempt', async () => {
    vi.useFakeTimers()
    let now = 10_000
    const recover = vi.fn(async () => true)
    const coordinator = createThreadReactivationRecoveryCoordinator({
      now: () => now,
      recover
    })

    coordinator.request('window/pageshow', 500)
    coordinator.request('window/visible', 700)
    coordinator.request('window/focus', 600)

    now += 499
    await vi.advanceTimersByTimeAsync(499)
    expect(recover).not.toHaveBeenCalled()

    now += 1
    await vi.advanceTimersByTimeAsync(1)
    expect(recover).toHaveBeenCalledOnce()
    expect(recover).toHaveBeenCalledWith('window/focus')

    coordinator.dispose()
  })

  it('deduplicates recovery signals while one attempt is in flight', async () => {
    let finishRecovery!: () => void
    const recovery = new Promise<void>((resolve) => {
      finishRecovery = resolve
    })
    const recover = vi.fn(async () => {
      await recovery
      return true
    })
    const coordinator = createThreadReactivationRecoveryCoordinator({ recover })

    const first = coordinator.request('window/pageshow')
    const second = coordinator.request('document/resume')
    await Promise.resolve()

    expect(first).toBe(second)
    expect(recover).toHaveBeenCalledOnce()

    finishRecovery()
    await first
    await Promise.resolve()
    expect(recover).toHaveBeenCalledOnce()
    coordinator.dispose()
  })

  it('retries the latest queued signal only when the in-flight recovery fails', async () => {
    let finishRecovery!: (succeeded: boolean) => void
    const recovery = new Promise<boolean>((resolve) => {
      finishRecovery = resolve
    })
    const recover = vi.fn()
      .mockImplementationOnce(async () => await recovery)
      .mockResolvedValueOnce(true)
    const coordinator = createThreadReactivationRecoveryCoordinator({ recover })

    const first = coordinator.request('window/pageshow')
    const second = coordinator.request('document/resume')
    coordinator.request('window/online')
    await Promise.resolve()

    expect(first).toBe(second)
    expect(recover).toHaveBeenCalledOnce()

    finishRecovery(false)
    await first
    await vi.waitFor(() => {
      expect(recover).toHaveBeenCalledTimes(2)
    })
    expect(recover).toHaveBeenNthCalledWith(2, 'window/online')

    coordinator.dispose()
  })

  it('resolves active turn state from resume before the read snapshot', () => {
    const readCompletedTurn = makeTurn('turn-read-completed', 'completed')
    const resumeActiveTurn = makeTurn('turn-resume-active', 'inProgress')

    expect(isActiveTurnStatus('inProgress')).toBe(true)
    expect(isActiveTurnStatus('completed')).toBe(false)
    expect(isActiveTurnStatus('running')).toBe(false)
    expect(findActiveTurn({
      turns: [readCompletedTurn, resumeActiveTurn]
    })).toBe(resumeActiveTurn)
    expect(resolveHydratedActiveTurn({
      readThread: makeThreadSnapshot([readCompletedTurn]),
      resumeThread: { turns: [resumeActiveTurn] }
    })).toBe(resumeActiveTurn)
  })

  it('does not revive a resume turn that the read snapshot marks completed', () => {
    const readCompletedTurn = makeTurn('turn-stale-active', 'completed')
    const resumeActiveTurn = makeTurn('turn-stale-active', 'inProgress')

    expect(resolveHydratedActiveTurn({
      readThread: makeThreadSnapshot([readCompletedTurn]),
      resumeThread: { turns: [resumeActiveTurn] }
    })).toBeNull()
  })

  it('ignores resume active turns when the read snapshot is idle', () => {
    const readCompletedTurn = makeTurn('turn-read-completed', 'completed')
    const resumeActiveTurn = makeTurn('turn-resume-active', 'inProgress')

    expect(resolveHydratedActiveTurn({
      readThread: makeThreadSnapshot([readCompletedTurn], 'idle'),
      resumeThread: { turns: [resumeActiveTurn] }
    })).toBeNull()
  })

  it('rehydrates through thread/resume before thread/read after reconnecting', async () => {
    const resumeResponse = { thread: { id: 'thread-1' } } as unknown as ThreadResumeResponse
    const readResponse = { thread: { id: 'thread-1', turns: [] } } as unknown as ThreadReadResponse
    const calls: string[] = []
    const client = {
      connect: vi.fn(async () => {}),
      isConnected: vi.fn(() => true),
      reconnect: vi.fn(async () => {
        calls.push('reconnect')
      }),
      request: vi.fn().mockImplementation(async (method: string) => {
        calls.push(method)
        return method === 'thread/resume' ? resumeResponse : readResponse
      })
    }

    await expect(resumeThreadStreamAfterReactivation(client, {
      threadId: 'thread-1',
      cwd: '/tmp/project',
      approvalPolicy: 'never'
    })).resolves.toEqual({
      resumeResponse,
      readResponse
    })

    expect(calls).toEqual([
      'reconnect',
      'thread/resume',
      'thread/read'
    ])
    expect(client.request).toHaveBeenNthCalledWith(1, 'thread/resume', {
      excludeTurns: true,
      initialTurnsPage: { limit: 1, sortDirection: 'desc', itemsView: 'summary' },
      threadId: 'thread-1',
      cwd: '/tmp/project',
      approvalPolicy: 'never'
    })
    expect(client.request).toHaveBeenNthCalledWith(2, 'thread/read', {
      threadId: 'thread-1',
      includeTurns: true
    })
  })

  it('restores a disconnected idle thread transport without resuming the thread', async () => {
    const client = {
      connect: vi.fn(async () => {}),
      reconnect: vi.fn(async () => {}),
      isConnected: vi.fn(() => false),
      request: vi.fn(async () => {
        throw new Error('Idle recovery must not issue thread RPC requests.')
      })
    }

    await expect(recoverThreadAfterReactivation(client, {
      threadId: 'thread-idle',
      cwd: '/tmp/project',
      approvalPolicy: 'never'
    }, {
      reconcileThread: false
    })).resolves.toBeNull()

    expect(client.connect).toHaveBeenCalledOnce()
    expect(client.reconnect).not.toHaveBeenCalled()
    expect(client.request).not.toHaveBeenCalled()
  })

  it('lets connect preserve an already-open idle transport without resuming the thread', async () => {
    const client = {
      connect: vi.fn(async () => {}),
      reconnect: vi.fn(async () => {}),
      isConnected: vi.fn(() => true),
      request: vi.fn(async () => {
        throw new Error('Idle recovery must not issue thread RPC requests.')
      })
    }

    await recoverThreadAfterReactivation(client, {
      threadId: 'thread-idle',
      cwd: '/tmp/project',
      approvalPolicy: 'never'
    }, {
      reconcileThread: false
    })

    expect(client.connect).toHaveBeenCalledOnce()
    expect(client.reconnect).not.toHaveBeenCalled()
    expect(client.request).not.toHaveBeenCalled()
  })

  it('hydrates an ordinary thread view through resume and read', async () => {
    const resumeResponse = { thread: { id: 'thread-1' } } as unknown as ThreadResumeResponse
    const readResponse = { thread: { id: 'thread-1', turns: [] } } as unknown as ThreadReadResponse
    const client = {
      request: vi.fn().mockImplementation(async (method: string) =>
        method === 'thread/resume' ? resumeResponse : readResponse)
    }

    await expect(hydrateThreadView(client, {
      threadId: 'thread-1',
      cwd: '/tmp/project',
      approvalPolicy: 'never'
    }, {
      resume: true
    })).resolves.toEqual({
      resumeResponse,
      readResponse
    })

    expect(client.request).toHaveBeenNthCalledWith(1, 'thread/resume', {
      excludeTurns: true,
      initialTurnsPage: { limit: 1, sortDirection: 'desc', itemsView: 'summary' },
      threadId: 'thread-1',
      cwd: '/tmp/project',
      approvalPolicy: 'never'
    })
    expect(client.request).toHaveBeenNthCalledWith(2, 'thread/read', {
      threadId: 'thread-1',
      includeTurns: true
    })
  })

  it('opens only the newest window, retaining its receipt and opaque continuation', async () => {
    const thread = { id: 'paged', historyMode: 'paginated', turns: [] }
    const readState = { firstUnread: null, revision: 'seen' }
    const request = vi.fn()
      .mockResolvedValueOnce({ thread })
      .mockResolvedValueOnce({ thread, readState })
      .mockResolvedValueOnce({
        data: [makeTurn('last', 'inProgress'), makeTurn('first', 'completed')],
        nextCursor: 'more'
      })
    const { readResponse } = await hydrateThreadView({ request }, { threadId: thread.id }, { resume: true })
    expect(request).toHaveBeenCalledWith('thread/read', { threadId: thread.id, includeTurns: false })
    expect(request).toHaveBeenLastCalledWith('thread/turns/list', {
      threadId: thread.id, limit: 20, sortDirection: 'desc', itemsView: 'summary'
    })
    expect(readResponse.readState).toEqual(readState)
    expect(readResponse.thread.turns.map(turn => turn.id)).toEqual(['first', 'last'])
    expect(findActiveTurn(readResponse.thread)?.id).toBe('last')
    expect(readResponse.historyPage?.nextCursor).toBe('more')
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('opens a specified window, paging only within its summary turns and deferring explicitly marked items', async () => {
    const turn = { ...makeTurn('first', 'completed'), itemsView: 'summary' }
    const saved = { turnId: turn.id, item: { id: 'c', type: 'commandExecution', aggregatedOutput: null } }
    const inline = { turnId: turn.id, item: { id: 'm', type: 'mcpToolCall', result: null } }
    const request = vi.fn()
      .mockResolvedValueOnce({ data: [turn, turn], nextCursor: '' })
      .mockResolvedValueOnce({ data: [{ ...saved, outputDeferred: true }], nextCursor: 'item-page' })
      .mockResolvedValueOnce({ data: [inline], nextCursor: null })
    const window = await readTurnWindow({ request }, 'paged', 'turn-page')
    expect(request).toHaveBeenNthCalledWith(1, 'thread/turns/list', expect.objectContaining({ cursor: 'turn-page' }))
    expect(request).toHaveBeenLastCalledWith('thread/items/list', {
      threadId: 'paged', turnId: 'first', cursor: 'item-page', sortDirection: 'asc', limit: 100,
      deferOutput: { commandExecution: true, mcpToolCall: true }
    })
    expect(window.nextCursor).toBeNull()
    expect(window.turns).toHaveLength(1)
    expect(window.turns[0]?.items).toEqual([
      { ...saved.item, deferredOutput: { threadId: 'paged', turnId: 'first', itemId: 'c' } },
      inline.item
    ])
  })

  it('does not install partial results or request full history for repeated item cursors or transient failures', async () => {
    const turn = { ...makeTurn('last', 'completed'), itemsView: 'summary' }
    const request = vi.fn()
      .mockResolvedValueOnce({ data: [turn], nextCursor: 'earlier' })
      .mockResolvedValue({ data: [], nextCursor: 'loop' })
    await expect(readTurnWindow({ request }, 'paged')).rejects.toThrow('repeated an item history cursor')
    expect(request).toHaveBeenCalledTimes(3)
    request.mockResolvedValueOnce({ data: [turn] }).mockRejectedValueOnce(new Error('Connection closed'))
    await expect(readTurnWindow({ request }, 'paged')).rejects.toThrow('Connection closed')
    expect(request).toHaveBeenCalledTimes(5)
  })

  it('retries just the requested window when scoped output deferral is unsupported', async () => {
    const turn = makeTurn('first', 'completed')
    const request = vi.fn()
      .mockResolvedValueOnce({ data: [{ ...turn, itemsView: 'summary' }] })
      .mockRejectedValueOnce(new Error('unknown field `deferOutput`'))
      .mockResolvedValueOnce({ data: [turn], nextCursor: null })
    await expect(readTurnWindow({ request }, 'paged', 'anchor')).resolves.toEqual({ turns: [turn], nextCursor: null })
    expect(request).toHaveBeenLastCalledWith('thread/turns/list', {
      threadId: 'paged', cursor: 'anchor', itemsView: 'full', limit: 20, sortDirection: 'desc'
    })
  })

  it('recovers the active turn from a bounded resume when persistence lags behind on reconnect', async () => {
    const active = makeTurn('active', 'inProgress')
    const thread = { id: 'paged', historyMode: 'paginated', turns: [], status: { type: 'active' } }
    const request = vi.fn()
      .mockResolvedValueOnce({ thread, initialTurnsPage: { data: [active] } })
      .mockResolvedValueOnce({ thread })
      .mockResolvedValueOnce({ data: [], nextCursor: null })
    const client = { request, connect: vi.fn(), reconnect: vi.fn() }
    const result = await resumeThreadStreamAfterReactivation(client, { threadId: 'paged' })
    expect(resolveHydratedActiveTurn({
      readThread: result.readResponse.thread, resumeThread: result.resumeResponse.thread
    })).toEqual(active)
    expect(request).not.toHaveBeenCalledWith('thread/read', expect.objectContaining({ includeTurns: true }))
  })

  it('supports strict legacy resume parameters and servers without turn pagination', async () => {
    const thread = { id: 'paged', historyMode: 'paginated', turns: [] }
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('unknown field `initialTurnsPage`'))
      .mockResolvedValueOnce({ thread })
      .mockResolvedValueOnce({ thread })
      .mockRejectedValueOnce(Object.assign(new Error('Unavailable'), { code: -32601 }))
      .mockResolvedValueOnce({ thread: { ...thread, turns: [makeTurn('first', 'completed')] } })
    const { readResponse } = await hydrateThreadView({ request }, { threadId: thread.id }, { resume: true })
    expect(request).toHaveBeenNthCalledWith(2, 'thread/resume', { threadId: thread.id })
    expect(request).toHaveBeenLastCalledWith('thread/read', { threadId: thread.id, includeTurns: true })
    expect(readResponse.thread.turns).toHaveLength(1)
  })

  it('reattaches a voice-owned thread view without resuming its runtime', async () => {
    const readResponse = { thread: { id: 'thread-voice', turns: [] } } as unknown as ThreadReadResponse
    const client = {
      request: vi.fn().mockResolvedValue(readResponse)
    }

    await expect(hydrateThreadView(client, {
      threadId: 'thread-voice',
      cwd: '/tmp/project',
      approvalPolicy: 'never'
    }, {
      resume: false
    })).resolves.toEqual({
      resumeResponse: null,
      readResponse
    })

    expect(client.request).toHaveBeenNthCalledWith(1, 'thread/read', {
      threadId: 'thread-voice',
      includeTurns: false
    })
    expect(client.request).toHaveBeenNthCalledWith(2, 'thread/read', {
      threadId: 'thread-voice',
      includeTurns: true
    })
  })
})

describe('events received while opening a thread', () => {
  const context = { threadId: 'thread', turnId: 'turn' }
  const delta = (text: string, itemId = 'answer') => ({
    method: 'item/agentMessage/delta' as const, params: { ...context, itemId, delta: text }
  })
  const plan = (text: string) => ({
    method: 'item/plan/delta' as const, params: { ...context, itemId: 'plan', delta: text }
  })

  it('skips seeds and text already present in history without suppressing new events', () => {
    const item = asAgentMessageItem({ id: 'answer', text: 'Saved answer' })
    const completed = { method: 'turn/completed' as const, params: { threadId: 'thread', turn: makeTurn('turn', 'completed') } }
    expect(pendingHistoryNotifications([
      { method: 'item/started', params: { ...context, item, startedAtMs: 0 } },
      delta(' ans'), delta('wer'), completed
    ], itemToMessages(item))).toEqual([completed])
    expect(pendingHistoryNotifications([delta(' live')], itemToMessages(item))).toEqual([delta(' live')])
  })

  it('replays only the unsaved chunks, even when consecutive deltas are identical', () => {
    const saved = itemToMessages(asAgentMessageItem({ id: 'answer', text: 'Hello' }))
    const hello = delta('Hello')
    expect(pendingHistoryNotifications([hello, delta(' world')], saved)).toEqual([delta(' world')])
    expect(pendingHistoryNotifications([hello, hello], saved)).toEqual([hello])
  })

  it('trims partial chunks independently without reordering interleaved notifications', () => {
    const saved = [
      ...itemToMessages(asAgentMessageItem({ id: 'answer', text: 'Earlier: abababa' })),
      ...itemToMessages({ type: 'plan', id: 'plan', text: 'Step 1' })
    ]
    const chunk = delta('ababac')
    const other = delta('live', 'other')
    const completed = { method: 'turn/completed' as const, params: { threadId: 'thread', turn: makeTurn('turn', 'completed') } }
    expect(pendingHistoryNotifications([
      plan('Ste'), other, chunk, plan('p 1: test'), delta('!'), completed
    ], saved)).toEqual([other, delta('c'), plan(': test'), delta('!'), completed])
    expect(chunk.params.delta).toBe('ababac')
  })

  it('discards all deltas for a redacted item while replaying other items', () => {
    const saved = itemToMessages({
      ...asAgentMessageItem({ id: 'answer', text: 'private' }),
      moderation: {
        moderated: true, promptWellbeingResults: null,
        display: { version: 1, mode: 'block', reason: { kind: 'cyber' } }
      }
    })
    expect(pendingHistoryNotifications([delta('private'), plan('live'), delta(' more')], saved))
      .toEqual([plan('live')])
  })
})

describe('separate thread destinations', () => {
  const fixture = () => {
    let chat = { chatId: 'new', chatPath: '/new', threadId: null as string | null }
    const child = { id: 'child', forkedFromId: 'parent', cwd: '/new', projectId: null, ephemeral: false }
    const create = vi.fn(async () => ({ thread: child, cwd: child.cwd }) as ThreadStartResponse)
    const request = vi.fn().mockResolvedValue({ thread: child })
    const options = {
      createChat: vi.fn(async () => chat),
      startChat: vi.fn(async () => chat),
      fetchChat: vi.fn(async () => chat),
      setChatThread: vi.fn(async (_id: string, threadId: string) => (chat = { ...chat, threadId })),
      syncProject: vi.fn(),
      getClient: vi.fn(() => ({
        connect: async () => {},
        getInitializeResponse: () => ({ userAgent: 'Codex Desktop/0.177.4 (fixture)' }),
        request
      })),
      navigate: vi.fn(),
      report: vi.fn()
    }
    const input = {
      kind: 'branch' as const, source: { kind: 'chat' as const, id: 'old' }, sourceId: 'parent', cwd: '/old',
      create, current: () => true, afterCreate: vi.fn()
    }
    return { options, input, run: createThreadDestination(options).run }
  }

  it('links only a distinct chat, verifies it and recovers without repeating work', async () => {
    const { options, input, run } = fixture()
    input.afterCreate.mockRejectedValueOnce(new Error('submission timed out'))
    await Promise.all([run(input), run(input)])
    expect(options.getClient).toHaveBeenCalledWith({ kind: 'chat', id: 'new' })
    expect(options.setChatThread.mock.calls).toEqual([['new', 'child']])
    expect(options.navigate).not.toHaveBeenCalled()
    const recovery = options.report.mock.calls[0]![1]
    expect(recovery.threadId).toBe('child')
    await recovery.open()
    expect(options.navigate).toHaveBeenCalledWith('/chats/new')
    expect(options.setChatThread).toHaveBeenCalledTimes(1)
    expect(options.createChat).toHaveBeenCalledTimes(1)
    expect(input.create).toHaveBeenCalledTimes(1)
    expect(input.afterCreate).toHaveBeenCalledTimes(1)
  })

  it('repairs a failed mapping without another creation or submission', async () => {
    const { options, input, run } = fixture()
    options.setChatThread.mockRejectedValueOnce(new Error('offline'))
    await run(input)
    await options.report.mock.calls[0]![1].open()
    expect(options.navigate).toHaveBeenCalledWith('/chats/new')
    expect(input.create).toHaveBeenCalledTimes(1)
    expect(input.afterCreate).not.toHaveBeenCalled()
  })

  it('refuses an unexpected workspace or a reused source ID', async () => {
    for (const child of [{ id: 'child', cwd: '/old' }, { id: 'parent', cwd: '/new' }]) {
      const { options, input, run } = fixture()
      input.create.mockResolvedValueOnce({ thread: child, cwd: child.cwd } as ThreadStartResponse)
      await run(input)
      expect(options.report).toHaveBeenCalled()
      expect(options.setChatThread).not.toHaveBeenCalled()
      expect(input.afterCreate).not.toHaveBeenCalled()
      expect(options.navigate).not.toHaveBeenCalled()
    }
  })

  it('keeps a newly created child reachable after the source route changes', async () => {
    const { options, input, run } = fixture()
    input.current = () => !input.create.mock.calls.length
    await run(input)
    expect(input.afterCreate).not.toHaveBeenCalled()
    expect(options.navigate).not.toHaveBeenCalled()
    await options.report.mock.calls[0]![1].open()
    expect(options.navigate).toHaveBeenCalledWith('/chats/new')
  })
})

describe('bounded forks', () => {
  it.each(['through', 'before'] as const)('forks %s B without resuming a goal or starting a turn', async boundary => {
    const request = vi.fn()
    await branchThread('parent', 'B', boundary)({
      projectId: 'p', cwd: '/p', assertCurrent: vi.fn(),
      client: { request, connect: vi.fn(), getInitializeResponse: vi.fn() }
    })
    expect(request.mock.calls).toEqual([['thread/fork', {
      threadId: 'parent',
      ...(boundary === 'through' ? { lastTurnId: 'B' } : { beforeTurnId: 'B' }),
      ephemeral: false, excludeTurns: true, deferGoalContinuation: true
    }]])
  })

  it('checks the connected runtime instead of falling back to an unbounded fork', () => {
    expect(supportsNewThreads('codex/0.176.0')).toBe(false)
    expect(supportsNewThreads('unknown (fixture/0.178.0)')).toBe(false)
    expect(supportsNewThreads('Codex Desktop/0.177.4 (fixture)')).toBe(true)
    expect(supportsNewThreads('@codori/client/0.178.0')).toBe(true)
  })
})
