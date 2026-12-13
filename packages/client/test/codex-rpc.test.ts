import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CodexRpcClient,
  notificationRequestId,
  notificationThreadName,
  notificationThreadId,
  notificationTurnId,
  notificationTurnStatus,
  type CodexRpcNotification
} from '../shared/codex-rpc'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Codex RPC payload parsing', () => {
  it('reinitializes one socket after a connected transport closes', async () => {
    class RecoverableWebSocket extends EventTarget {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSED = 3
      static readonly instances: RecoverableWebSocket[] = []

      readyState = RecoverableWebSocket.CONNECTING

      constructor() {
        super()
        RecoverableWebSocket.instances.push(this)
        queueMicrotask(() => {
          this.readyState = RecoverableWebSocket.OPEN
          this.dispatchEvent(new Event('open'))
        })
      }

      close() {
        if (this.readyState === RecoverableWebSocket.CLOSED) {
          return
        }
        this.readyState = RecoverableWebSocket.CLOSED
        this.dispatchEvent(new Event('close'))
      }

      send(raw: string) {
        const request = JSON.parse(raw) as { id?: number, method?: string }
        if (request.method !== 'initialize' || request.id === undefined) {
          return
        }
        queueMicrotask(() => {
          const event = new Event('message') as Event & { data: string }
          Object.defineProperty(event, 'data', {
            value: JSON.stringify({ id: request.id, result: {} })
          })
          this.dispatchEvent(event)
        })
      }
    }

    vi.stubGlobal('WebSocket', RecoverableWebSocket)
    const client = new CodexRpcClient('ws://example.test')
    const states: string[] = []
    client.subscribeConnectionState(state => states.push(state))

    await Promise.all([client.connect(), client.connect()])
    expect(RecoverableWebSocket.instances).toHaveLength(1)
    expect(client.isConnected()).toBe(true)

    RecoverableWebSocket.instances[0]?.close()
    expect(client.isConnected()).toBe(false)

    await Promise.all([client.connect(), client.connect()])
    expect(RecoverableWebSocket.instances).toHaveLength(2)
    expect(client.isConnected()).toBe(true)
    expect(states).toEqual([
      'idle',
      'connecting',
      'connected',
      'disconnected',
      'connecting',
      'connected'
    ])
  })

  it('preserves both code and structured receipt conflict data for callers', async () => {
    const client = new CodexRpcClient('ws://example.test') as unknown as {
      pending: Map<number, { reject: (error: Error) => void }>
      handleMessage: (raw: string) => Promise<void>
    }
    const reject = vi.fn()
    client.pending.set(9, { reject })
    const data = { reason: 'readStateConflict', currentReadState: { firstUnread: null, revision: 'b' } }
    await client.handleMessage(JSON.stringify({ id: 9, error: { code: -32600, message: 'Conflict', data } }))
    expect(reject).toHaveBeenCalledWith(expect.objectContaining({ code: -32600, message: 'Conflict', data }))
  })

  it('rejects a connection closed before initialization', async () => {
    class ConnectingWebSocket extends EventTarget {
      static readonly CONNECTING = 0

      static readonly OPEN = 1

      readyState = ConnectingWebSocket.CONNECTING

      close() {
        this.readyState = 3
        this.dispatchEvent(new Event('close'))
      }

      send() {}
    }

    vi.stubGlobal('WebSocket', ConnectingWebSocket)
    const client = new CodexRpcClient('ws://example.test')
    const states: string[] = []
    client.subscribeConnectionState(state => states.push(state))

    const connection = client.connect()
    client.close()

    await expect(connection).rejects.toThrow('closed before initialization')
    expect(states).toEqual(['idle', 'connecting', 'disconnected'])
  })

  it('keeps structured provider failures actionable without forwarding raw diagnostics', async () => {
    const client = new CodexRpcClient('ws://example.test')
    const rpc = client as unknown as {
      pending: Map<number, { reject: (error: Error) => void }>
      handleMessage: (raw: string) => Promise<void>
    }
    const reject = vi.fn()
    rpc.pending.set(1, { reject })
    await rpc.handleMessage(JSON.stringify({
      id: 1,
      error: {
        code: -32600,
        message: 'private-config',
        data: { type: 'modelProviderNotConfigured', modelProvider: 'private-id' }
      }
    }))
    expect(reject).toHaveBeenCalledWith(expect.objectContaining({
      code: -32600,
      message: 'The model provider is unavailable on this host.'
    }))
    expect(reject.mock.calls[0]?.[0]).not.toHaveProperty('data')
  })

  it('publishes connection changes until the lifecycle subscriber leaves', () => {
    const client = new CodexRpcClient('ws://example.test')
    const states: string[] = []
    const unsubscribe = client.subscribeConnectionState(state => states.push(state))
    const setConnectionState = (client as unknown as {
      setConnectionState: (state: 'connected' | 'disconnected') => void
    }).setConnectionState.bind(client)

    setConnectionState('connected')
    setConnectionState('disconnected')
    unsubscribe()
    setConnectionState('connected')

    expect(states).toEqual(['idle', 'connected', 'disconnected'])
  })

  it('accepts string ids for server-initiated requests', async () => {
    const client = new CodexRpcClient('ws://example.test')
    const parsePayload = (client as unknown as {
      parsePayload: (raw: unknown) => Promise<unknown>
    }).parsePayload.bind(client)

    await expect(parsePayload(JSON.stringify({
      id: 'request-user-input-1',
      method: 'item/tool/requestUserInput',
      params: {
        questions: [{
          id: 'scope',
          question: 'Pick one'
        }]
      }
    }))).resolves.toEqual({
      id: 'request-user-input-1',
      method: 'item/tool/requestUserInput',
      params: {
        questions: [{
          id: 'scope',
          question: 'Pick one'
        }]
      }
    })
  })

  it('parses generated turn completion notifications', () => {
    const notification: CodexRpcNotification = {
      method: 'turn/completed',
      params: {
        threadId: 'thread-1',
        turn: {
          id: 'turn-1',
          items: [],
          clientTurnId: null,
          rootTurnId: null,
          itemsView: 'full',
          status: 'completed',
          error: null,
          startedAt: 1,
          completedAt: 2,
          durationMs: 100
        }
      }
    }

    expect(notificationThreadId(notification)).toBe('thread-1')
    expect(notificationTurnId(notification)).toBe('turn-1')
    expect(notificationTurnStatus(notification)).toBe('completed')
  })

  it('parses generated thread name update notifications', () => {
    const notification: CodexRpcNotification = {
      method: 'thread/name/updated',
      params: {
        threadId: 'thread-1',
        threadName: 'Investigate projectless chat titles'
      }
    }

    expect(notificationThreadId(notification)).toBe('thread-1')
    expect(notificationThreadName(notification)).toBe('Investigate projectless chat titles')
  })

  it('parses generated plan update notifications', () => {
    const notification: CodexRpcNotification = {
      method: 'turn/plan/updated',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        explanation: 'next',
        plan: [{
          step: 'Do it',
          status: 'inProgress'
        }]
      }
    }

    expect(notificationThreadId(notification)).toBe('thread-1')
    expect(notificationTurnId(notification)).toBe('turn-1')
  })

  it('parses generated server request resolution notifications', () => {
    const notification: CodexRpcNotification = {
      method: 'serverRequest/resolved',
      params: {
        threadId: 'thread-1',
        requestId: 'request-user-input-1'
      }
    }

    expect(notificationThreadId(notification)).toBe('thread-1')
    expect(notificationRequestId(notification)).toBe('request-user-input-1')
  })
})

class ScopedSocket extends EventTarget {
  static readonly OPEN = 1
  static sockets: ScopedSocket[] = []
  readyState = 1
  sent: Array<{ id: number, method: string, params?: unknown }> = []

  constructor() {
    super()
    ScopedSocket.sockets.push(this)
    queueMicrotask(() => this.dispatchEvent(new Event('open')))
  }

  send(raw: string) {
    const request = JSON.parse(raw)
    this.sent.push(request)
    if (request.method === 'initialize' || request.method.endsWith('/cancel')) {
      this.receive({ id: request.id, result: {} })
    }
  }

  receive(payload: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(payload) }))
  }

  close() {
    this.readyState = 3
    this.dispatchEvent(new Event('close'))
  }
}

const connectedClient = async () => {
  vi.stubGlobal('WebSocket', ScopedSocket)
  const client = new CodexRpcClient('ws://fixture')
  await client.connect()
  return { client, socket: ScopedSocket.sockets.at(-1)! }
}

describe('connection-scoped RPC requests', () => {
  it('matches partials on the originating socket and ignores canceled or completed searches', async () => {
    const a = await connectedClient()
    const b = await connectedClient()
    const first = new AbortController()
    const onA = vi.fn()
    const onB = vi.fn()
    const searchA = a.client.requestScoped('thread/search/stream', {}, { signal: first.signal, onNotification: onA })
    const searchB = b.client.requestScoped('thread/search/stream', {}, {
      signal: new AbortController().signal, onNotification: onB
    })
    await Promise.resolve()
    const requestId = a.socket.sent.at(-1)!.id
    expect(b.socket.sent.at(-1)!.id).toBe(requestId)
    const partial = { method: 'thread/search/partial', params: { requestId, data: [] } }
    a.socket.receive(partial)
    b.socket.receive({ ...partial, params: { requestId: String(requestId) } })
    await Promise.resolve()
    first.abort()
    await expect(searchA).rejects.toMatchObject({ name: 'AbortError' })
    expect(a.socket.sent.at(-1)).toMatchObject({ method: 'thread/search/stream/cancel', params: { requestId } })
    expect(b.socket.sent.at(-1)?.method).toBe('thread/search/stream')
    a.socket.receive(partial)
    a.socket.receive({ id: requestId, result: 'late' })
    b.socket.receive({ id: requestId, result: 'final' })
    b.socket.receive(partial)
    await expect(searchB).resolves.toBe('final')
    expect(onA).toHaveBeenCalledExactlyOnceWith(partial)
    expect(onB).not.toHaveBeenCalled()
  })

  it('never cancels on a replacement socket or submits after early abort', async () => {
    const { client, socket } = await connectedClient()
    const controller = new AbortController()
    const search = client.requestScoped('thread/search', {}, controller)
    await Promise.resolve()
    socket.close()
    await expect(search).rejects.toThrow('connection closed')
    await client.connect()
    controller.abort()
    await expect(client.requestScoped('thread/search', {}, controller)).rejects.toMatchObject({ name: 'AbortError' })
    expect(ScopedSocket.sockets.at(-1)?.sent.map(row => row.method)).toEqual(['initialize', 'initialized'])
  })
})

describe('side question RPC', () => {
  it('isolates deltas from parent events and cancels only the sample', async () => {
    const { client, socket } = await connectedClient()
    const parent = vi.fn()
    client.subscribe(parent)
    const controller = new AbortController()
    const onNotification = vi.fn()
    const sample = client.requestScoped('thread/sample', {}, { signal: controller.signal, onNotification })
    const normal = client.request('thread/queue/list')
    await Promise.resolve()
    const requestId = socket.sent.find(row => row.method === 'thread/sample')!.id
    const otherId = socket.sent.find(row => row.method === 'thread/queue/list')!.id
    const delta = { method: 'thread/sample/textDelta', params: { requestId, delta: 'provisional' } }
    const turn = { method: 'turn/started', params: { threadId: 'root' } }
    socket.receive(delta)
    socket.receive(turn)
    socket.receive({ method: delta.method, params: { ...delta.params, requestId: otherId } })
    await Promise.resolve()
    controller.abort()
    socket.receive(delta)
    socket.receive({ id: requestId, result: { text: null } })
    socket.receive({ id: otherId, result: { data: ['queued'] } })
    await expect(sample).rejects.toMatchObject({ name: 'AbortError' })
    await expect(normal).resolves.toEqual({ data: ['queued'] })
    expect(socket.sent.at(-1)).toMatchObject({ method: 'thread/sample/cancel', params: { requestId } })
    expect(socket.sent.some(row => row.method === 'turn/interrupt')).toBe(false)
    expect(onNotification).toHaveBeenCalledExactlyOnceWith(delta)
    expect(parent).toHaveBeenCalledExactlyOnceWith(turn)
  })
})
