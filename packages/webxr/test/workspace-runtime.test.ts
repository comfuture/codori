import { describe, expect, it, vi } from 'vitest'
import type {
  CodexRpcNotification,
  CodexRpcConnectionState,
  CodexRpcClient
} from '@codori/client/shared/codex-rpc'
import type {
  Thread,
  ThreadItem
} from '@codori/client/shared/generated/codex-app-server/v2'
import { WorkspaceRuntime } from '../src/workspace-runtime'

describe('immersive workspace runtime', () => {
  it('resumes the thread before reading authoritative background terminals', async () => {
    const threadId = 'thread-103'
    const thread = {
      id: threadId,
      ephemeral: false,
      turns: []
    } as unknown as Thread
    const requests: string[] = []
    const close = vi.fn()
    const client = {
      connect: vi.fn(async () => {}),
      close,
      subscribe: vi.fn(() => () => {}),
      subscribeConnectionState: vi.fn((
        listener: (state: CodexRpcConnectionState) => void
      ) => {
        listener('connected')
        return () => {}
      }),
      request: vi.fn(async (method: string) => {
        requests.push(method)
        if (method === 'thread/resume') {
          return { thread }
        }
        if (method === 'thread/read') {
          return { thread }
        }
        if (method === 'account/rateLimits/read') {
          return {
            rateLimits: {
              limitId: 'codex',
              limitName: 'Codex',
              primary: { usedPercent: 20 },
              secondary: null
            },
            rateLimitsByLimitId: null
          }
        }
        if (method === 'thread/backgroundTerminals/list') {
          return {
            data: [],
            nextCursor: null
          }
        }
        throw new Error(`Unexpected request: ${method}`)
      })
    } as unknown as CodexRpcClient
    let nextTimer = 0
    const setInterval = vi.fn(() => {
      nextTimer += 1
      return nextTimer
    }) as unknown as typeof globalThis.setInterval
    const clearInterval = vi.fn() as unknown as typeof globalThis.clearInterval
    const runtime = new WorkspaceRuntime({
      identity: {
        workspace: {
          kind: 'project',
          id: 'codori'
        },
        threadId
      },
      client,
      now: () => 1_000,
      setInterval,
      clearInterval
    })

    await runtime.start()

    expect(requests).toEqual([
      'thread/resume',
      'thread/read',
      'account/rateLimits/read',
      'thread/backgroundTerminals/list'
    ])
    expect(runtime.snapshot()).toMatchObject({
      connection: 'connected',
      thread,
      error: null
    })
    expect(setInterval).toHaveBeenCalledTimes(2)

    await runtime.dispose()
    expect(clearInterval).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledOnce()
  })

  it('shows a tool at start, streams deltas, and starts dwell at completion', async () => {
    const threadId = 'thread-103'
    const thread = {
      id: threadId,
      ephemeral: false,
      turns: []
    } as unknown as Thread
    let notificationListener: (
      notification: CodexRpcNotification
    ) => void = () => {}
    let now = 1_000
    const command = (
      status: 'inProgress' | 'completed'
    ): ThreadItem => ({
      type: 'commandExecution',
      id: 'command-1',
      pluginId: null,
      scriptPath: null,
      command: 'pnpm test',
      cwd: '/workspace',
      processId: 'process-1',
      source: 'agent',
      status,
      commandActions: [],
      aggregatedOutput: status === 'completed'
        ? 'streaming\ndone'
        : '',
      exitCode: status === 'completed' ? 0 : null,
      durationMs: status === 'completed' ? 1_000 : null
    })
    const client = {
      connect: vi.fn(async () => {}),
      close: vi.fn(),
      subscribe: vi.fn((
        listener: (notification: CodexRpcNotification) => void
      ) => {
        notificationListener = listener
        return () => {}
      }),
      subscribeConnectionState: vi.fn(() => () => {}),
      request: vi.fn(async (method: string) => {
        if (method === 'thread/resume' || method === 'thread/read') {
          return { thread }
        }
        if (method === 'thread/backgroundTerminals/list') {
          return {
            data: [],
            nextCursor: null
          }
        }
        if (method === 'account/rateLimits/read') {
          return { rateLimits: [], rateLimitsByLimitId: null }
        }
        throw new Error(`Unexpected request: ${method}`)
      })
    } as unknown as CodexRpcClient
    const runtime = new WorkspaceRuntime({
      identity: {
        workspace: {
          kind: 'project',
          id: 'codori'
        },
        threadId
      },
      client,
      now: () => now,
      setInterval: vi.fn(() => 1) as unknown as typeof globalThis.setInterval,
      clearInterval: vi.fn() as unknown as typeof globalThis.clearInterval
    })
    await runtime.start()

    notificationListener({
      method: 'item/started',
      params: {
        threadId,
        turnId: 'turn-1',
        item: command('inProgress')
      }
    } as CodexRpcNotification)
    expect(runtime.snapshot().panels[0]).toMatchObject({
      id: 'command-1',
      status: 'in-progress',
      phase: 'appearing'
    })

    now = 1_100
    notificationListener({
      method: 'item/commandExecution/outputDelta',
      params: {
        threadId,
        turnId: 'turn-1',
        itemId: 'command-1',
        delta: 'streaming\n'
      }
    } as CodexRpcNotification)
    expect(runtime.snapshot().panels[0]?.retainedText)
      .toContain('streaming')

    now = 2_000
    notificationListener({
      method: 'item/completed',
      params: {
        threadId,
        turnId: 'turn-1',
        item: command('completed')
      }
    } as CodexRpcNotification)
    expect(runtime.snapshot().panels[0]).toMatchObject({
      status: 'completed',
      phase: 'dwelling',
      phaseStartedAt: 2_000
    })

    now = 3_000
    runtime.dismissPanel('command-1')
    expect(runtime.snapshot().panels[0]?.phase).toBe('bursting')

    notificationListener({
      method: 'item/started',
      params: {
        threadId,
        turnId: 'turn-1',
        startedAtMs: now,
        item: {
          type: 'fileChange',
          id: 'file-1',
          changes: [],
          status: 'inProgress'
        }
      }
    } as CodexRpcNotification)
    expect(
      runtime.snapshot().panels.filter(panel =>
        panel.kind === 'file-change'
      )
    ).toHaveLength(0)

    now = 3_100
    notificationListener({
      method: 'item/fileChange/patchUpdated',
      params: {
        threadId,
        turnId: 'turn-1',
        itemId: 'file-1',
        changes: [{
          path: 'src/app.ts',
          kind: { type: 'update', move_path: null },
          diff: '@@ -1 +1 @@\n-old\n+new'
        }]
      }
    } as CodexRpcNotification)
    expect(
      runtime.snapshot().panels.filter(panel =>
        panel.kind === 'file-change'
      )
    ).toEqual([expect.objectContaining({
      id: 'file:src%2Fapp.ts',
      sourceId: 'file-1',
      title: 'src/app.ts',
      text: '',
      fileChange: expect.objectContaining({
        kind: 'update'
      })
    })])

    notificationListener({
      method: 'item/started',
      params: {
        threadId,
        turnId: 'turn-1',
        startedAtMs: now,
        item: {
          type: 'fileChange',
          id: 'file-2',
          changes: [],
          status: 'inProgress'
        }
      }
    } as CodexRpcNotification)
    now = 3_200
    notificationListener({
      method: 'item/fileChange/patchUpdated',
      params: {
        threadId,
        turnId: 'turn-1',
        itemId: 'file-2',
        changes: [{
          path: 'src/app.ts',
          kind: { type: 'update', move_path: null },
          diff: '@@ -1 +1 @@\n-new\n+newer'
        }]
      }
    } as CodexRpcNotification)
    const filePanels = runtime.snapshot().panels.filter(panel =>
      panel.kind === 'file-change'
    )
    expect(filePanels).toHaveLength(1)
    expect(filePanels[0]).toMatchObject({
      id: 'file:src%2Fapp.ts',
      sourceId: 'file-2',
      phase: 'appearing',
      fileTransitionStartedAt: 3_200
    })
    await runtime.dispose()
  })

  it('tracks active-thread context and singular sparse quota updates', async () => {
    const threadId = 'thread-142'
    const thread = { id: threadId, ephemeral: false, turns: [] } as unknown as Thread
    let notify: (notification: CodexRpcNotification) => void = () => {}
    const client = {
      connect: vi.fn(async () => {}),
      close: vi.fn(),
      subscribe: vi.fn((listener: typeof notify) => {
        notify = listener
        return () => {}
      }),
      subscribeConnectionState: vi.fn(() => () => {}),
      request: vi.fn(async (method: string) => {
        if (method === 'thread/resume' || method === 'thread/read') return { thread }
        if (method === 'account/rateLimits/read') {
          return {
            rateLimits: {
              limitId: 'codex',
              limitName: 'Codex',
              primary: { usedPercent: 10, resetsAt: '2026-08-12T00:00:00Z' },
              secondary: null
            },
            rateLimitsByLimitId: null
          }
        }
        if (method === 'thread/backgroundTerminals/list') return { data: [], nextCursor: null }
        throw new Error(`Unexpected request: ${method}`)
      })
    } as unknown as CodexRpcClient
    const runtime = new WorkspaceRuntime({
      identity: { workspace: { kind: 'project', id: 'codori' }, threadId },
      client,
      setInterval: vi.fn(() => 1) as unknown as typeof globalThis.setInterval,
      clearInterval: vi.fn() as unknown as typeof globalThis.clearInterval
    })
    await runtime.start()

    notify({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'another-thread',
        turnId: 'turn-other',
        tokenUsage: { total: {}, last: { totalTokens: 9_000 }, modelContextWindow: 10_000 }
      }
    } as CodexRpcNotification)
    expect(runtime.snapshot().context.remainingPercent).toBe(null)

    notify({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId,
        turnId: 'turn-1',
        tokenUsage: { total: {}, last: { totalTokens: 2_500 }, modelContextWindow: 10_000 }
      }
    } as CodexRpcNotification)
    notify({
      method: 'account/rateLimits/updated',
      params: {
        rateLimits: {
          limitId: 'codex',
          limitName: null,
          primary: { usedPercent: 25 },
          secondary: null
        }
      }
    } as CodexRpcNotification)

    expect(runtime.snapshot()).toMatchObject({
      context: { remainingPercent: 75, remainingTokens: 7_500 },
      rateLimits: [{
        limitId: 'codex',
        limitName: 'Codex',
        primary: {
          usedPercent: 25,
          resetsAt: '2026-08-12T00:00:00Z'
        }
      }]
    })
    await runtime.dispose()
  })
})

describe('immersive saved voice captions', () => {
  it('recovers missed speech without changing live captions and discards stale generations', async () => {
    const threadId = 'voice-thread'
    let notify!: (notification: CodexRpcNotification) => void
    let connection!: (state: CodexRpcConnectionState) => void
    const history = {
      coverage: 'ready', snapshotEnd: 6, projectedThroughItemIndex: 6, nextCursor: null,
      data: [
        { position: 3, item: { type: 'frame', id: 'f3', realtimeSessionId: 'a',
          channels: { voice_transcript: { role: 'assistant', text: 'Recovered' } } } },
        ...[1, 2, 4].map(position => ({
          position, item: { type: 'transcriptSegment', id: String(position),
            realtimeSessionId: position === 4 ? 'b' : 'a', role: 'user', text: 'Repeat' }
        })),
        { position: 5, item: { type: 'bemItemPromoted', id: 'promoted', realtimeSessionId: 'a' } }
      ]
    }
    const read = vi.fn(async () => history)
    const request = vi.fn(async (method: string, params: unknown) => {
      if (method === 'thread/realtime/list') return read()
      if (method === 'thread/resume' || method === 'thread/read') {
        return { thread: { id: threadId, ephemeral: false, turns: [] } }
      }
      if (method === 'thread/backgroundTerminals/list') return { data: [], nextCursor: null }
      if (method === 'account/rateLimits/read') return {}
      throw new Error(`Unexpected ${method} ${String(params)}`)
    })
    const runtime = new WorkspaceRuntime({
      identity: { workspace: { kind: 'chat', id: 'demo' }, threadId },
      client: {
        connect: vi.fn(), close: vi.fn(), request,
        subscribe: (listener: typeof notify) => { notify = listener; return () => {} },
        subscribeConnectionState: (listener: typeof connection) => { connection = listener; return () => {} }
      } as unknown as CodexRpcClient,
      setInterval: vi.fn(() => 1) as unknown as typeof globalThis.setInterval,
      clearInterval: vi.fn() as unknown as typeof globalThis.clearInterval
    })
    const started = (realtimeSessionId: string | null) => notify({
      method: 'thread/realtime/started',
      params: { threadId, realtimeSessionId, version: 'v2' }
    })
    await runtime.start()
    started('a')
    notify({ method: 'thread/realtime/transcript/delta', params: { threadId, role: 'assistant', delta: 'Rec' } })
    const live = runtime.snapshot().transcripts
    connection('disconnected')
    connection('connected')
    await runtime.start()
    expect(request).toHaveBeenCalledWith('thread/realtime/list', { threadId, sessionId: 'a', order: 'position', limit: 100 })
    expect(runtime.snapshot().savedVoice.captions.map(c => c.text)).toEqual(['Repeat', 'Repeat', 'Recovered'])
    expect(runtime.snapshot().transcripts).toEqual(live)
    expect(runtime.snapshot().panels).toEqual([])

    let resolve!: (value: typeof history) => void
    read.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const stale = runtime.voiceHistory.load()
    started('b')
    resolve(history)
    await stale
    expect(runtime.snapshot().savedVoice).toMatchObject({ selected: 'b', captions: [] })
    await runtime.voiceHistory.load()
    expect(runtime.snapshot().savedVoice.captions.map(c => c.id)).toEqual(['4'])
    started(null)
    await runtime.voiceHistory.load()
    expect(runtime.snapshot().savedVoice.sessionIds).toEqual(['a', 'b'])
    runtime.voiceHistory.select('a')
    expect(runtime.snapshot().savedVoice.captions.map(c => c.id)).toEqual(['1', '2', 'f3'])
    expect(runtime.snapshot().transcripts).toEqual([])
    expect(request.mock.calls.filter(([method]) => method.startsWith('thread/realtime/'))
      .every(([method]) => method === 'thread/realtime/list')).toBe(true)
    await runtime.dispose()
  })
})
