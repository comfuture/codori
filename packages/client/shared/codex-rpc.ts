type JsonRpcError = {
  code: number
  message: string
  data?: unknown
}

import { structuredProviderError } from './model-provider'
import type { InitializeResponse } from './generated/codex-app-server/InitializeResponse'
import type { ServerRequest } from './generated/codex-app-server/ServerRequest'
import type { ServerNotification } from './generated/codex-app-server/ServerNotification'
import type { ItemCompletedNotification as GeneratedItemCompletedNotification } from './generated/codex-app-server/v2/ItemCompletedNotification'
import type { ItemStartedNotification as GeneratedItemStartedNotification } from './generated/codex-app-server/v2/ItemStartedNotification'
import type { PlanDeltaNotification as GeneratedPlanDeltaNotification } from './generated/codex-app-server/v2/PlanDeltaNotification'
import type { ServerRequestResolvedNotification as GeneratedServerRequestResolvedNotification } from './generated/codex-app-server/v2/ServerRequestResolvedNotification'
import type { TurnCompletedNotification as GeneratedTurnCompletedNotification } from './generated/codex-app-server/v2/TurnCompletedNotification'
import type { TurnPlanUpdatedNotification as GeneratedTurnPlanUpdatedNotification } from './generated/codex-app-server/v2/TurnPlanUpdatedNotification'
import type { TurnStatus as GeneratedTurnStatus } from './generated/codex-app-server/v2/TurnStatus'

type JsonRpcId = string | number

type JsonRpcRequest = {
  id: JsonRpcId
  method: string
  params?: unknown
}

type JsonRpcResponse = {
  id: JsonRpcId
  result?: unknown
  error?: JsonRpcError
}

type JsonRpcNotification = {
  method: string
  params?: unknown
}

type LegacyCodexRpcServerRequest =
  | {
      id: JsonRpcId
      method: 'item/tool/requestUserInput'
      params: {
        questions: Array<Record<string, unknown>>
        threadId?: string
        turnId?: string
        itemId?: string
      }
    }
  | {
      id: JsonRpcId
      method: 'mcpServer/elicitation/request'
      params: Record<string, unknown>
    }

export type CodexRpcServerRequest = ServerRequest | LegacyCodexRpcServerRequest

type JsonRpcServerRequest = CodexRpcServerRequest

type ScopedNotification = Extract<CodexRpcNotification, {
  method: 'thread/search/partial' | 'thread/sample/textDelta'
}>

type ScopedRequestOptions = {
  signal: AbortSignal
  onNotification?: (notification: ScopedNotification) => void
}

type PendingRequest = {
  onNotification?: ScopedRequestOptions['onNotification']
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
}

export type CodexRpcServerRequestHandler = (request: CodexRpcServerRequest) => Promise<unknown> | unknown

type LegacyCodexRpcNotification =
  | {
      method: 'turn/failed'
      params?: unknown
    }
  | {
      method: 'stream/error'
      params?: unknown
    }
  | {
      method: 'codori/avatar/changed'
      params: {
        serverId: string
      }
    }

export type CodexRpcNotification = ServerNotification | LegacyCodexRpcNotification
export type CodexRpcConnectionState = 'idle' | 'connecting' | 'connected' | 'disconnected'

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isGeneratedTurnStatus = (value: unknown): value is GeneratedTurnStatus =>
  value === 'completed'
  || value === 'interrupted'
  || value === 'failed'
  || value === 'inProgress'

const asNotificationParams = <T>(
  notification: CodexRpcNotification,
  method: string
): Partial<T> | null =>
  notification.method === method && isObjectRecord(notification.params)
    ? notification.params as Partial<T>
    : null

const notificationParams = (notification: CodexRpcNotification) =>
  isObjectRecord(notification.params) ? notification.params : null

const asError = (value: unknown) =>
  value instanceof Error ? value : new Error(typeof value === 'string' ? value : 'Unknown RPC error.')

const isJsonRpcId = (value: unknown): value is JsonRpcId =>
  typeof value === 'number' || typeof value === 'string'

export const toServerRequestResponse = async (
  request: JsonRpcServerRequest,
  options?: {
    handler?: CodexRpcServerRequestHandler | null
  }
) => {
  switch (request.method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
      return { decision: 'decline' }
    case 'item/permissions/requestApproval':
      return { permissions: {}, scope: 'turn' }
    case 'item/tool/requestUserInput':
      if (options?.handler) {
        const handled = await options.handler(request)
        if (handled != null) {
          return handled
        }
      }
      return { answers: {} }
    case 'mcpServer/elicitation/request':
      if (options?.handler) {
        const handled = await options.handler(request)
        if (handled != null) {
          return handled
        }
      }
      return { action: 'decline', content: null, _meta: null }
    case 'applyPatchApproval':
    case 'execCommandApproval':
      return { decision: 'denied' }
    default:
      return null
  }
}

export const notificationThreadId = (notification: CodexRpcNotification) => {
  const resolvedRequest = asNotificationParams<GeneratedServerRequestResolvedNotification>(notification, 'serverRequest/resolved')
  if (typeof resolvedRequest?.threadId === 'string') {
    return resolvedRequest.threadId
  }

  const planDelta = asNotificationParams<GeneratedPlanDeltaNotification>(notification, 'item/plan/delta')
  if (typeof planDelta?.threadId === 'string') {
    return planDelta.threadId
  }

  const planUpdated = asNotificationParams<GeneratedTurnPlanUpdatedNotification>(notification, 'turn/plan/updated')
  if (typeof planUpdated?.threadId === 'string') {
    return planUpdated.threadId
  }

  const itemStarted = asNotificationParams<GeneratedItemStartedNotification>(notification, 'item/started')
  if (typeof itemStarted?.threadId === 'string') {
    return itemStarted.threadId
  }

  const itemCompleted = asNotificationParams<GeneratedItemCompletedNotification>(notification, 'item/completed')
  if (typeof itemCompleted?.threadId === 'string') {
    return itemCompleted.threadId
  }

  const turnCompleted = asNotificationParams<GeneratedTurnCompletedNotification>(notification, 'turn/completed')
  if (typeof turnCompleted?.threadId === 'string') {
    return turnCompleted.threadId
  }

  const params = notificationParams(notification)
  const directThreadId = params?.threadId
  if (typeof directThreadId === 'string') {
    return directThreadId
  }

  const thread = isObjectRecord(params?.thread) ? params.thread : null
  if (typeof thread?.id === 'string') {
    return thread.id
  }

  return null
}

export const notificationTurnId = (notification: CodexRpcNotification) => {
  const planDelta = asNotificationParams<GeneratedPlanDeltaNotification>(notification, 'item/plan/delta')
  if (typeof planDelta?.turnId === 'string') {
    return planDelta.turnId
  }

  const planUpdated = asNotificationParams<GeneratedTurnPlanUpdatedNotification>(notification, 'turn/plan/updated')
  if (typeof planUpdated?.turnId === 'string') {
    return planUpdated.turnId
  }

  const itemStarted = asNotificationParams<GeneratedItemStartedNotification>(notification, 'item/started')
  if (typeof itemStarted?.turnId === 'string') {
    return itemStarted.turnId
  }

  const itemCompleted = asNotificationParams<GeneratedItemCompletedNotification>(notification, 'item/completed')
  if (typeof itemCompleted?.turnId === 'string') {
    return itemCompleted.turnId
  }

  const turnCompleted = asNotificationParams<GeneratedTurnCompletedNotification>(notification, 'turn/completed')
  if (turnCompleted?.turn && typeof turnCompleted.turn === 'object' && typeof turnCompleted.turn.id === 'string') {
    return turnCompleted.turn.id
  }

  const params = notificationParams(notification)

  const directTurnId = params?.turnId
  if (typeof directTurnId === 'string') {
    return directTurnId
  }

  const turn = isObjectRecord(params?.turn) ? params?.turn : null
  if (typeof turn?.id === 'string') {
    return turn.id
  }

  return null
}

export const notificationThreadName = (notification: CodexRpcNotification) => {
  const params = notificationParams(notification)
  const thread = isObjectRecord(params?.thread) ? params.thread : null
  const directName = thread?.name ?? params?.threadName ?? params?.name ?? params?.title

  return typeof directName === 'string' ? directName : null
}

export const notificationThreadUpdatedAt = (notification: CodexRpcNotification) => {
  const params = notificationParams(notification)
  const thread = isObjectRecord(params?.thread) ? params.thread : null
  const directUpdatedAt = thread?.updatedAt ?? params?.updatedAt

  return typeof directUpdatedAt === 'number' ? directUpdatedAt : undefined
}

export const notificationRequestId = (notification: CodexRpcNotification) => {
  const resolvedRequest = asNotificationParams<GeneratedServerRequestResolvedNotification>(notification, 'serverRequest/resolved')
  if (typeof resolvedRequest?.requestId === 'string' || typeof resolvedRequest?.requestId === 'number') {
    return resolvedRequest.requestId
  }

  const params = notificationParams(notification)
  const directRequestId = params?.requestId

  return isJsonRpcId(directRequestId) ? directRequestId : null
}

export const notificationTurnStatus = (notification: CodexRpcNotification): GeneratedTurnStatus | null => {
  const turnCompleted = asNotificationParams<GeneratedTurnCompletedNotification>(notification, 'turn/completed')
  if (turnCompleted?.turn && typeof turnCompleted.turn === 'object' && isGeneratedTurnStatus(turnCompleted.turn.status)) {
    return turnCompleted.turn.status
  }

  const params = notificationParams(notification)
  const directStatus = params?.status
  if (isGeneratedTurnStatus(directStatus)) {
    return directStatus
  }

  const turn = isObjectRecord(params?.turn) ? params.turn : null
  return isGeneratedTurnStatus(turn?.status) ? turn.status : null
}

export class CodexRpcClient {
  private readonly url: string

  private socket: WebSocket | null = null

  private connectPromise: Promise<void> | null = null

  private rejectConnect: ((error: Error) => void) | null = null

  private initialized = false

  private initializeResponse: InitializeResponse | null = null

  private connectionState: CodexRpcConnectionState = 'idle'

  private nextRequestId = 1

  private pending = new Map<JsonRpcId, PendingRequest>()

  private listeners = new Set<(notification: CodexRpcNotification) => void>()

  private connectionListeners = new Set<(state: CodexRpcConnectionState) => void>()

  private serverRequestHandler: CodexRpcServerRequestHandler | null = null

  constructor(url: string) {
    this.url = url
  }

  subscribe(listener: (notification: CodexRpcNotification) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  subscribeConnectionState(listener: (state: CodexRpcConnectionState) => void) {
    this.connectionListeners.add(listener)
    listener(this.connectionState)
    return () => {
      this.connectionListeners.delete(listener)
    }
  }

  setServerRequestHandler(handler: CodexRpcServerRequestHandler | null) {
    this.serverRequestHandler = handler

    return () => {
      if (this.serverRequestHandler === handler) {
        this.serverRequestHandler = null
      }
    }
  }

  isConnected() {
    return this.initialized && this.socket?.readyState === WebSocket.OPEN
  }

  getInitializeResponse() {
    return this.initializeResponse
  }

  async connect() {
    if (this.initialized && this.socket?.readyState === WebSocket.OPEN) {
      return
    }

    if (this.connectPromise) {
      return await this.connectPromise
    }

    this.setConnectionState('connecting')

    this.connectPromise = new Promise<void>((resolve, reject) => {
      this.rejectConnect = reject
      const socket = new WebSocket(this.url)
      this.socket = socket

      const cleanup = () => {
        socket.removeEventListener('open', handleOpen)
        socket.removeEventListener('error', handleError)
      }

      const handleError = () => {
        cleanup()
        this.rejectConnect = null
        this.setConnectionState('disconnected')
        reject(new Error(`Failed to connect to ${this.url}`))
      }

      const handleOpen = async () => {
        cleanup()

        try {
          this.initializeResponse = await this.sendRequestNow<InitializeResponse>('initialize', {
            clientInfo: {
              name: '@codori/client',
              title: 'Codori Client',
              version: '0.1.1'
            },
            capabilities: {
              experimentalApi: true,
              requestAttestation: false,
              optOutNotificationMethods: null
            }
          })
          this.sendNotificationNow('initialized')
          this.initialized = true
          this.rejectConnect = null
          this.setConnectionState('connected')
          resolve()
        } catch (error) {
          this.initializeResponse = null
          this.rejectConnect = null
          this.setConnectionState('disconnected')
          socket.close()
          reject(asError(error))
        }
      }

      socket.addEventListener('open', handleOpen, { once: true })
      socket.addEventListener('error', handleError, { once: true })
      socket.addEventListener('message', event => {
        void this.handleMessage(event.data)
      })
      socket.addEventListener('close', () => {
        if (this.socket !== socket) {
          return
        }

        this.initialized = false
        this.initializeResponse = null
        this.socket = null
        this.connectPromise = null
        this.setConnectionState('disconnected')
        const error = new Error('Codex RPC connection closed.')
        this.rejectConnect?.(error)
        this.rejectConnect = null
        for (const [requestId, pending] of this.pending.entries()) {
          pending.reject(error)
          this.pending.delete(requestId)
        }
      }, { once: true })
    }).finally(() => {
      if (!this.initialized) {
        this.connectPromise = null
      }
    })

    return await this.connectPromise
  }

  async request<T>(method: string, params?: unknown) {
    await this.connect()
    return await this.sendRequestNow<T>(method, params)
  }

  // The server correlates partial results and cancellation by (connection, request ID).
  async requestScoped<T>(
    method: 'thread/search/stream' | 'thread/search' | 'thread/sample',
    params: unknown,
    options: ScopedRequestOptions
  ) {
    options.signal.throwIfAborted()
    const connecting = this.connect()
    const socket = this.socket
    await connecting
    options.signal.throwIfAborted()
    if (this.socket !== socket) throw new Error('Codex RPC connection changed.')

    const requestId = this.nextRequestId++
    const abort = () => {
      const pending = this.pending.get(requestId)
      if (!pending) return
      this.pending.delete(requestId)
      pending.reject(options.signal.reason)
      if (this.socket === socket && this.isConnected()) {
        void this.sendRequestNow(`${method}/cancel`, { requestId }).catch(() => {})
      }
    }
    options.signal.addEventListener('abort', abort, { once: true })
    try {
      return await this.sendRequestNow<T>(method, params, requestId, options.onNotification)
    } finally {
      options.signal.removeEventListener('abort', abort)
    }
  }

  async reconnect() {
    const socket = this.socket
    if (socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING) {
      this.initialized = false
      this.socket = null
      this.connectPromise = null
      this.setConnectionState('disconnected')
      const error = new Error('Codex RPC connection reconnecting.')
      for (const [requestId, pending] of this.pending.entries()) {
        pending.reject(error)
        this.pending.delete(requestId)
      }
      socket.close()
    }

    await this.connect()
  }

  close() {
    if (this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) {
      if (!this.initialized) {
        const error = new Error('Codex RPC connection closed before initialization.')
        this.rejectConnect?.(error)
        this.rejectConnect = null
      }
      this.socket.close()
    }
  }

  private setConnectionState(state: CodexRpcConnectionState) {
    if (this.connectionState === state) {
      return
    }

    this.connectionState = state
    for (const listener of this.connectionListeners) {
      listener(state)
    }
  }

  private async handleMessage(raw: unknown) {
    const payload = await this.parsePayload(raw)
    if (!payload) {
      return
    }

    if ('id' in payload && 'method' in payload) {
      const result = await toServerRequestResponse(payload, {
        handler: this.serverRequestHandler
      })
      this.sendRaw({
        id: payload.id,
        result
      })
      return
    }

    if ('id' in payload) {
      const pending = this.pending.get(payload.id)
      if (!pending) {
        return
      }

      this.pending.delete(payload.id)

      if (payload.error) {
        const { data, code, message } = payload.error
        const details = isObjectRecord(data) && data.reason === 'readStateConflict' ? { code, data } : { code }
        pending.reject(Object.assign(new Error(structuredProviderError(data) ?? message), details))
        return
      }

      pending.resolve(payload.result)
      return
    }

    if (payload.method === 'thread/search/partial' || payload.method === 'thread/sample/textDelta') {
      const id = notificationRequestId(payload)
      if (id !== null) this.pending.get(id)?.onNotification?.(payload)
      return
    }

    for (const listener of this.listeners) {
      listener(payload)
    }
  }

  private async parsePayload(raw: unknown): Promise<JsonRpcResponse | CodexRpcNotification | JsonRpcServerRequest | null> {
    const text = typeof raw === 'string'
      ? raw
      : raw instanceof ArrayBuffer
        ? new TextDecoder().decode(raw)
        : raw instanceof Blob
          ? await raw.text()
          : null
    if (!text) {
      return null
    }

    try {
      const parsed = JSON.parse(text) as unknown
      if (!isObjectRecord(parsed)) {
        return null
      }

      if (isJsonRpcId(parsed.id) && typeof parsed.method === 'string') {
        return parsed as JsonRpcServerRequest
      }

      if (isJsonRpcId(parsed.id)) {
        return parsed as JsonRpcResponse
      }

      if (typeof parsed.method === 'string') {
        return parsed as CodexRpcNotification
      }

      return null
    } catch {
      return null
    }
  }

  private async sendRequestNow<T>(
    method: string,
    params?: unknown,
    requestId = this.nextRequestId++,
    onNotification?: ScopedRequestOptions['onNotification']
  ): Promise<T> {

    const payload: JsonRpcRequest = {
      id: requestId,
      method
    }

    if (params !== undefined) {
      payload.params = params
    }

    return await new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, {
        onNotification,
        resolve: value => resolve(value as T),
        reject
      })

      try {
        this.sendRaw(payload)
      } catch (error) {
        this.pending.delete(requestId)
        reject(asError(error))
      }
    })
  }

  private sendNotificationNow(method: string, params?: unknown) {
    const payload: JsonRpcNotification = { method }
    if (params !== undefined) {
      payload.params = params
    }

    this.sendRaw(payload)
  }

  private sendRaw(payload: JsonRpcRequest | JsonRpcResponse | JsonRpcNotification) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('Codex RPC socket is not open.')
    }

    this.socket.send(JSON.stringify(payload))
  }
}
