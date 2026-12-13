import type { CodexRpcNotification } from '~~/shared/codex-rpc'
import type { ChatMessage } from '~~/shared/codex-chat'
import { resumeForHistory, readThreadHistory, type HistorySnapshot, type ThreadHistoryClient } from '~~/shared/thread-history'
import type { ThreadResumeParams } from '~~/shared/generated/codex-app-server/v2/ThreadResumeParams'
import type { ThreadResumeResponse } from '~~/shared/generated/codex-app-server/v2/ThreadResumeResponse'
import type { Thread } from '~~/shared/generated/codex-app-server/v2/Thread'
import type { Turn } from '~~/shared/generated/codex-app-server/v2/Turn'

export type ThreadReactivationReason =
  | 'window/visible'
  | 'window/focus'
  | 'window/interaction'
  | 'window/online'
  | 'window/pageshow'
  | 'document/resume'

type ThreadReactivationTimer = ReturnType<typeof globalThis.setTimeout> | number

type ThreadReactivationRecoveryCoordinatorOptions = {
  now?: () => number
  setTimeout?: (handler: () => void, delayMs: number) => ThreadReactivationTimer
  clearTimeout?: (timer: ThreadReactivationTimer) => void
  recover: (reason: ThreadReactivationReason) => Promise<boolean>
}

type BrowserRuntime = {
  userAgent?: string
  platform?: string
  maxTouchPoints?: number
  userAgentData?: {
    mobile?: boolean
    platform?: string
  }
}

type ThreadViewHydrationClient = ThreadHistoryClient & {
  request<T>(method: 'thread/resume', params: ThreadResumeParams): Promise<T>
}

type ThreadReactivationResumeClient = ThreadViewHydrationClient & {
  connect(): Promise<void>
  reconnect(): Promise<void>
}

export type ThreadReactivationResumeResult = {
  resumeResponse: ThreadResumeResponse
  readResponse: HistorySnapshot
}

export const recoverThreadAfterReactivation = async (
  client: ThreadReactivationResumeClient,
  resumeParams: ThreadResumeParams,
  options: { reconcileThread: boolean }
): Promise<ThreadReactivationResumeResult | null> => {
  if (!options.reconcileThread) {
    await client.connect()
    return null
  }

  return await resumeThreadStreamAfterReactivation(client, resumeParams)
}

export type ThreadViewHydrationResult = {
  resumeResponse: ThreadResumeResponse | null
  readResponse: HistorySnapshot
}

type ThreadWithTurns = Pick<Thread, 'turns'>
type ThreadActivationSnapshot = Pick<Thread, 'status' | 'turns'>

const desktopRecoveryReasons = new Set<ThreadReactivationReason>([
  'window/online',
  'window/pageshow',
  'document/resume'
])

const desktopDeactivationRecoveryReasons = new Set<ThreadReactivationReason>([
  'window/visible',
  'window/focus'
])

const resolveBrowserRuntime = (): BrowserRuntime | null => {
  if (typeof navigator === 'undefined') {
    return null
  }

  const runtime = navigator as BrowserRuntime
  return {
    userAgent: runtime.userAgent,
    platform: runtime.platform,
    maxTouchPoints: runtime.maxTouchPoints,
    userAgentData: runtime.userAgentData
  }
}

export const isConstrainedBrowserRequiringDeferredSync = (
  runtime: BrowserRuntime | null = resolveBrowserRuntime()
) => {
  if (!runtime) {
    return false
  }

  const userAgent = runtime.userAgent?.toLowerCase() ?? ''
  const platform = runtime.platform?.toLowerCase() ?? ''
  const uaDataPlatform = runtime.userAgentData?.platform?.toLowerCase() ?? ''
  const maxTouchPoints = runtime.maxTouchPoints ?? 0

  const hasMobileUserAgent = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|windows phone/.test(userAgent)
  const isMobileClientHint = runtime.userAgentData?.mobile === true
  const isAndroidClientHint = uaDataPlatform === 'android'
  const isIPadOSDesktopMode = platform === 'macintel' && maxTouchPoints > 1

  return hasMobileUserAgent
    || isMobileClientHint
    || isAndroidClientHint
    || isIPadOSDesktopMode
}

export const shouldAttemptThreadReactivationSync = (input: {
  reason: ThreadReactivationReason
  browserRequiresDeferredSync: boolean
  transportConnected: boolean
  hadDocumentDeactivation: boolean
}) => {
  if (!input.transportConnected) {
    return true
  }

  if (desktopRecoveryReasons.has(input.reason)) {
    return true
  }

  if (input.hadDocumentDeactivation && desktopDeactivationRecoveryReasons.has(input.reason)) {
    return true
  }

  return input.browserRequiresDeferredSync && input.hadDocumentDeactivation
}

export const resolveThreadReactivationDelay = (input: {
  now: number
  lastRecoveryAt: number
  deactivatedAt: number | null
  minimumIntervalMs: number
  inactiveGraceMs: number
}) => {
  const minimumIntervalRemaining = input.lastRecoveryAt > 0
    ? input.minimumIntervalMs - (input.now - input.lastRecoveryAt)
    : 0
  const inactiveGraceRemaining = input.deactivatedAt === null
    ? 0
    : input.inactiveGraceMs - (input.now - input.deactivatedAt)

  return Math.max(0, minimumIntervalRemaining, inactiveGraceRemaining)
}

export const createThreadReactivationRecoveryCoordinator = (
  options: ThreadReactivationRecoveryCoordinatorOptions
) => {
  const now = options.now ?? Date.now
  const setTimer = options.setTimeout ?? globalThis.setTimeout
  const clearTimer = options.clearTimeout ?? globalThis.clearTimeout
  let pendingRecovery: Promise<void> | null = null
  let scheduledTimer: ThreadReactivationTimer | null = null
  let scheduledAt = 0
  let scheduledReason: ThreadReactivationReason | null = null
  let queuedReason: ThreadReactivationReason | null = null
  let disposed = false

  const clearScheduledRecovery = () => {
    if (scheduledTimer !== null) {
      clearTimer(scheduledTimer)
    }
    scheduledTimer = null
    scheduledAt = 0
    scheduledReason = null
  }

  const request = (
    reason: ThreadReactivationReason,
    delayMs = 0
  ): Promise<void> | null => {
    if (disposed) {
      return null
    }
    if (pendingRecovery) {
      queuedReason = reason
      return pendingRecovery
    }

    if (delayMs > 0) {
      const nextScheduledAt = now() + delayMs
      scheduledReason = reason
      if (scheduledTimer !== null && scheduledAt <= nextScheduledAt) {
        return null
      }

      clearScheduledRecovery()
      scheduledReason = reason
      scheduledAt = nextScheduledAt
      scheduledTimer = setTimer(() => {
        const nextReason = scheduledReason
        scheduledTimer = null
        scheduledAt = 0
        scheduledReason = null
        if (!nextReason || disposed) {
          return
        }
        void request(nextReason)?.catch(() => {})
      }, delayMs)
      return null
    }

    clearScheduledRecovery()
    let retryReason: ThreadReactivationReason | null = null
    const recovery = Promise.resolve()
      .then(() => options.recover(reason))
      .then((succeeded) => {
        if (!succeeded && !disposed) {
          retryReason = queuedReason
        }
        queuedReason = null
      })
    pendingRecovery = recovery
    void recovery.finally(() => {
      if (pendingRecovery === recovery) {
        pendingRecovery = null
      }
      if (retryReason && !disposed) {
        void request(retryReason)?.catch(() => {})
      }
    }).catch(() => {})
    return recovery
  }

  const dispose = () => {
    disposed = true
    queuedReason = null
    clearScheduledRecovery()
  }

  return {
    request,
    dispose
  }
}

export const isActiveTurnStatus = (value: string | null | undefined) => {
  return value === 'inProgress'
}

export const findActiveTurn = (thread: ThreadWithTurns): Turn | null =>
  thread.turns.findLast(turn => isActiveTurnStatus(turn.status)) ?? null

const findTurnById = (thread: ThreadWithTurns, turnId: string) =>
  thread.turns.findLast(turn => turn.id === turnId) ?? null

export const resolveHydratedActiveTurn = (input: {
  readThread: ThreadActivationSnapshot
  resumeThread?: ThreadWithTurns | null
}) => {
  if (input.readThread.status.type !== 'active') {
    return null
  }

  const readActiveTurn = findActiveTurn(input.readThread)
  if (readActiveTurn) {
    return readActiveTurn
  }

  const resumeActiveTurn = input.resumeThread ? findActiveTurn(input.resumeThread) : null
  if (!resumeActiveTurn) {
    return null
  }

  const matchingReadTurn = findTurnById(input.readThread, resumeActiveTurn.id)
  if (matchingReadTurn && !isActiveTurnStatus(matchingReadTurn.status)) {
    return null
  }

  return resumeActiveTurn
}

// Match the longest buffered prefix at the end of the snapshot. KMP keeps
// repeated text linear even if the snapshot ends partway through a chunk.
const savedPrefixLength = (saved: string, buffered: string) => {
  const limit = Math.min(saved.length, buffered.length)
  if (saved.endsWith(buffered.slice(0, limit))) return limit

  const prefix = new Uint32Array(limit)
  const advance = (matched: number, char: string) => {
    while (matched > 0 && buffered[matched] !== char) matched = prefix[matched - 1]!
    return buffered[matched] === char ? matched + 1 : 0
  }
  for (let i = 1; i < limit; i++) {
    prefix[i] = advance(prefix[i - 1]!, buffered[i]!)
  }
  let matched = 0
  for (let i = saved.length - limit; i < saved.length; i++) {
    matched = advance(matched, saved[i]!)
  }
  return matched
}

// During initial hydration the subscription may receive the same item start
// and text chunks that a later items/list response already contains.
export const pendingHistoryNotifications = (buffer: CodexRpcNotification[], messages: ChatMessage[]) => {
  if (!buffer.length) return buffer
  const saved = new Map(messages.map(message => [message.id, message]))
  const chunks = new Map<string, string[]>()
  for (const event of buffer) {
    if (event.method === 'item/agentMessage/delta' || event.method === 'item/plan/delta') {
      const { itemId, delta } = event.params
      const message = saved.get(itemId)
      if (!message || message.redacted) continue
      const parts = chunks.get(itemId) ?? []
      parts.push(delta)
      chunks.set(itemId, parts)
    }
  }
  const covered = new Map<string, number>()
  for (const [id, parts] of chunks) {
    const part = saved.get(id)?.parts[0]
    if (part?.type === 'text' || part?.type === 'plan') {
      covered.set(id, savedPrefixLength(part.text, parts.join('')))
    }
  }

  const pending: CodexRpcNotification[] = []
  for (const event of buffer) {
    if (event.method === 'item/started' && saved.has(event.params.item.id)) continue
    if (event.method === 'item/agentMessage/delta' || event.method === 'item/plan/delta') {
      const { itemId, delta } = event.params
      if (saved.get(itemId)?.redacted) continue
      const skip = covered.get(itemId) ?? 0
      if (skip > 0) {
        covered.set(itemId, Math.max(0, skip - delta.length))
        if (skip < delta.length) pending.push({ ...event, params: { ...event.params, delta: delta.slice(skip) } })
        continue
      }
    }
    pending.push(event)
  }
  return pending
}

export const hydrateThreadView = async (
  client: ThreadViewHydrationClient,
  resumeParams: ThreadResumeParams,
  options: {
    resume: boolean
  }
): Promise<ThreadViewHydrationResult> => {
  const resumeResponse = options.resume
    ? await resumeForHistory(client, resumeParams)
    : null
  const readResponse = await readThreadHistory(client, resumeParams.threadId, resumeResponse)

  return {
    resumeResponse,
    readResponse
  }
}

export const resumeThreadStreamAfterReactivation = async (
  client: ThreadReactivationResumeClient,
  resumeParams: ThreadResumeParams
): Promise<ThreadReactivationResumeResult> => {
  await client.reconnect()

  const resumeResponse = await resumeForHistory(client, resumeParams)
  const readResponse = await readThreadHistory(client, resumeParams.threadId, resumeResponse)

  return {
    resumeResponse,
    readResponse
  }
}
