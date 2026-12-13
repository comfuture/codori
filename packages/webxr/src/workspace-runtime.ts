import { VoiceHistory, type VoiceHistorySnapshot } from '@codori/client/shared/voice-history'
import { readThreadHistory, resumeForHistory } from '@codori/client/shared/thread-history'
import { canDisplayAgentMessage } from '@codori/client/shared/codex-chat'
import {
  notificationThreadId,
  notificationTurnId,
  type CodexRpcConnectionState,
  type CodexRpcNotification,
  CodexRpcClient
} from '@codori/client/shared/codex-rpc'
import type {
  GetAccountRateLimitsResponse,
  Thread,
  TurnStartParams,
  TurnStartResponse,
  TurnSteerParams,
  TurnSteerResponse
} from '@codori/client/shared/generated/codex-app-server/v2'
import {
  mergeAccountRateLimits,
  normalizeAccountRateLimits,
  type RateLimitBucket
} from '@codori/client/shared/account-rate-limits'
import {
  normalizeThreadTokenUsage,
  resolveContextWindowState,
  type ContextWindowState,
  type TokenUsageSnapshot
} from '@codori/client/shared/chat-prompt-controls'
import {
  listAllThreadBackgroundTerminals,
  reconcileBackgroundTerminals,
  type BackgroundTerminalModel
} from '@codori/client/shared/background-terminals'
import {
  createRealtimeTranscriptState,
  reduceRealtimeTranscriptNotification,
  resetRealtimeTranscript,
  type RealtimeTranscriptState
} from '@codori/client/shared/realtime-transcript'
import {
  resolveWorkspaceRpcUrl,
  type WorkspaceIdentity
} from '@codori/client/shared/workspace'
import {
  createToolItemStore,
  normalizeToolItemPresentations,
  reduceToolItemNotification,
  type ToolItemPresentation,
  type ToolItemPresentationStatus,
  type ToolItemStore
} from '@codori/client/shared/tool-items'
import {
  BACKGROUND_TERMINAL_POLL_MS,
  MAX_PANEL_OUTPUT_CHARS
} from './config'
import {
  SpatialPanelModel,
  type SpatialPanelInput,
  type SpatialPanelSnapshot,
  type SpatialPanelStatus
} from './panel-model'
import type { RealtimeVisualActivity } from './light-model'
import type { SpatialPoint } from './panel-layout'
import { AsyncQuestionModel, type AsyncQuestionAction, type AsyncQuestionSnapshot } from './async-question-model'

export type WorkspaceRuntimeSnapshot = {
  connection: CodexRpcConnectionState
  activity: RealtimeVisualActivity
  generation: number
  transcripts: RealtimeTranscriptState['segments']
  savedVoice: VoiceHistorySnapshot
  panels: SpatialPanelSnapshot[]
  error: string | null
  thread: Thread | null
  rateLimits: RateLimitBucket[]
  context: ContextWindowState
  asyncQuestions: AsyncQuestionSnapshot
}

export type WorkspaceRuntimeOptions = {
  identity: WorkspaceIdentity
  client?: CodexRpcClient
  wsBase?: string | null
  httpBase?: string | null
  now?: () => number
  setInterval?: typeof globalThis.setInterval
  clearInterval?: typeof globalThis.clearInterval
}

const panelStatus = (
  status: ToolItemPresentationStatus
): SpatialPanelStatus => {
  switch (status) {
    case 'running':
      return 'in-progress'
    case 'completed':
      return 'completed'
    case 'declined':
      return 'declined'
    default:
      return 'failed'
  }
}

const presentationKind = (
  kind: ToolItemPresentation['kind']
): SpatialPanelInput['kind'] => {
  switch (kind) {
    case 'command_execution':
      return 'command'
    case 'file_change':
      return 'file-change'
    case 'mcp_tool_call':
      return 'mcp-tool'
    case 'dynamic_tool_call':
      return 'dynamic-tool'
    case 'web_search':
      return 'web-search'
  }
}

const baseToolPanel = (
  presentation: ToolItemPresentation
): SpatialPanelInput => ({
  id: presentation.id,
  kind: presentationKind(presentation.kind),
  title: presentation.title,
  status: panelStatus(presentation.status),
  text: presentation.text,
  cwd: presentation.cwd,
  exitCode: presentation.exitCode,
  background: false
})

const filePanelId = (path: string) =>
  `file:${encodeURIComponent(path)}`

const toolPanels = (
  presentation: ToolItemPresentation
): SpatialPanelInput[] => {
  if (presentation.kind !== 'file_change') {
    return [baseToolPanel(presentation)]
  }
  if (presentation.fileChanges.length === 0) {
    return []
  }
  return presentation.fileChanges.map((change) => {
    const movePath = change.kind.type === 'update'
      ? change.kind.move_path
      : null
    const path = movePath || change.path
    return {
      ...baseToolPanel(presentation),
      id: filePanelId(path),
      sourceId: presentation.id,
      title: path,
      text: '',
      fileChange: {
        sourceId: presentation.id,
        path,
        kind: change.kind.type,
        diff: change.diff
      }
    }
  })
}

const backgroundPanel = (
  terminal: BackgroundTerminalModel,
  presentation?: ToolItemPresentation
): SpatialPanelInput => ({
  id: `background:${terminal.itemId}:${terminal.processId}`,
  kind: 'background-terminal',
  title: terminal.command || 'Background terminal',
  status: 'in-progress',
  text: [
    `process: ${terminal.processId}`,
    terminal.osPid == null ? null : `pid: ${terminal.osPid}`,
    terminal.cpuPercent == null ? null : `cpu: ${terminal.cpuPercent.toFixed(1)}%`,
    terminal.rssKb == null ? null : `rss: ${terminal.rssKb} KiB`,
    presentation?.text || null
  ].filter(Boolean).join('\n'),
  cwd: terminal.cwd,
  exitCode: presentation?.exitCode,
  background: true
})

export class WorkspaceRuntime {
  readonly client: CodexRpcClient
  readonly voiceHistory: VoiceHistory
  private savedVoice: VoiceHistorySnapshot

  private readonly now: () => number

  private readonly setInterval: typeof globalThis.setInterval

  private readonly clearInterval: typeof globalThis.clearInterval

  private readonly panelModel = new SpatialPanelModel()
  private readonly asyncQuestions = new AsyncQuestionModel()
  private activeTurnId: string | null = null
  private turnRevision = 0
  private pendingStart: Promise<void> | null = null
  private needsResume = false
  private toolEventsDuringRead: CodexRpcNotification[] | null = null

  private toolStore: ToolItemStore = createToolItemStore()

  private readonly listeners = new Set<(snapshot: WorkspaceRuntimeSnapshot) => void>()

  private connection: CodexRpcConnectionState = 'idle'

  private activity: RealtimeVisualActivity = 'idle'

  private transcriptState = createRealtimeTranscriptState()

  private realtimeStarted = false

  private generation = 0

  private thread: Thread | null = null

  private rateLimits: RateLimitBucket[] = []

  private tokenUsage: TokenUsageSnapshot | null = null

  private error: string | null = null

  private backgroundTerminals: BackgroundTerminalModel[] = []

  private suspended = false
  private disposed = false

  private backgroundRefresh: Promise<void> | null = null

  private backgroundTimer: ReturnType<typeof globalThis.setInterval> | null = null

  private modelTimer: ReturnType<typeof globalThis.setInterval> | null = null

  private releaseNotification: (() => void) | null = null

  private releaseConnection: (() => void) | null = null

  constructor(private readonly options: WorkspaceRuntimeOptions) {
    this.now = options.now ?? (() => performance.now())
    this.setInterval = options.setInterval
      ?? globalThis.setInterval.bind(globalThis)
    this.clearInterval = options.clearInterval
      ?? globalThis.clearInterval.bind(globalThis)
    this.client = options.client ?? new CodexRpcClient(
      resolveWorkspaceRpcUrl({
        workspace: options.identity.workspace,
        configuredWsBase: options.wsBase,
        configuredHttpBase: options.httpBase
      })
    )
    this.voiceHistory = new VoiceHistory(this.client, options.identity.threadId, snapshot => {
      this.savedVoice = snapshot
      this.emit()
    })
    this.savedVoice = this.voiceHistory.snapshot()
  }

  subscribe(listener: (snapshot: WorkspaceRuntimeSnapshot) => void) {
    this.listeners.add(listener)
    listener(this.snapshot())
    return () => {
      this.listeners.delete(listener)
    }
  }

  snapshot(): WorkspaceRuntimeSnapshot {
    return {
      connection: this.connection,
      activity: this.activity,
      generation: this.generation,
      transcripts: [...this.transcriptState.segments],
      savedVoice: this.savedVoice,
      panels: this.panelModel.snapshots(),
      error: this.error,
      thread: this.thread,
      rateLimits: this.rateLimits.map(bucket => ({
        ...bucket,
        primary: bucket.primary ? { ...bucket.primary } : null,
        secondary: bucket.secondary ? { ...bucket.secondary } : null
      })),
      context: resolveContextWindowState(this.tokenUsage, null),
      asyncQuestions: this.asyncQuestions.snapshot()
    }
  }

  private emit() {
    if (this.disposed) return
    const snapshot = this.snapshot()
    for (const listener of this.listeners) {
      listener(snapshot)
    }
  }

  async start() {
    if (this.disposed) throw new Error('This immersive workspace has been closed.')
    this.pendingStart ??= this.hydrate().finally(() => {
      this.pendingStart = null
      this.toolEventsDuringRead = null
    })
    return this.pendingStart
  }

  private resumeAfterDisconnect() {
    if (!this.needsResume || this.suspended || this.disposed || this.pendingStart) return
    void this.start().catch((error) => {
      this.error = error instanceof Error ? error.message : String(error)
      this.activity = 'error'
      this.emit()
    })
  }

  private async hydrate() {
    const turnRevision = this.turnRevision
    this.toolEventsDuringRead = []
    if (!this.releaseNotification) {
      this.releaseNotification = this.client.subscribe(notification => {
        this.handleNotification(notification)
      })
      this.releaseConnection = this.client.subscribeConnectionState(state => {
        this.connection = state
        if (state === 'connected') this.resumeAfterDisconnect()
        if (state === 'disconnected') {
          this.voiceHistory.invalidate()
          this.needsResume = this.thread !== null
          this.error = 'The Codex connection disconnected. Return to 2D or retry the immersive workspace.'
          this.activity = 'error'
        }
        this.emit()
      })
    }
    await this.client.connect()
    if (this.disposed) return
    const { threadId } = this.options.identity
    const resume = await resumeForHistory(this.client, { threadId })
    if (this.disposed) return
    const response = await readThreadHistory(this.client, threadId, resume)
    if (this.disposed) return
    if (response.thread.id !== this.options.identity.threadId) {
      throw new Error('The loaded thread does not match the immersive workspace identity.')
    }
    if (response.thread.ephemeral) {
      throw new Error('Immersive Codori requires a materialized thread.')
    }
    // The active turn may not have reached persisted history yet. Respect a
    // newer completion in the read response or the live notification stream.
    const resumed = resume.thread.turns.findLast(turn => turn.status === 'inProgress')
    const turns = response.thread.turns
    const missingActive = turnRevision === this.turnRevision && resumed
      && !turns.some(turn => turn.id === resumed.id || turn.status === 'inProgress')
    this.thread = missingActive ? { ...response.thread, turns: [...turns, resumed] } : response.thread
    if (turnRevision === this.turnRevision) {
      this.activeTurnId = this.thread.turns.findLast(turn => turn.status === 'inProgress')?.id ?? null
    }
    if (this.needsResume) {
      this.error = null
      void this.voiceHistory.reconnect()
    }
    this.needsResume = false
    if (!this.realtimeStarted) this.activity = this.activeTurnId ? 'working' : 'idle'
    for (const turn of this.thread.turns) {
      for (const item of turn.items) {
        if (item.type === 'agentMessage' && canDisplayAgentMessage(item) && item.questions?.length) {
          this.asyncQuestions.receive(item.id, item.questions, false)
        }
      }
    }
    this.seedRunningItems(this.thread, this.toolEventsDuringRead)
    this.toolEventsDuringRead = null
    try {
      const rateLimits = await this.client.request<GetAccountRateLimitsResponse>(
        'account/rateLimits/read'
      )
      this.rateLimits = normalizeAccountRateLimits(rateLimits)
    } catch {
      // Quota status is optional; the window remains explicit about unavailable data.
      this.rateLimits = []
    }
    await this.refreshBackgroundTerminals()
    this.resumeTimers()
    this.emit()
  }

  private seedRunningItems(thread: Thread, liveEvents: CodexRpcNotification[]) {
    this.toolStore = createToolItemStore()
    for (const turn of thread.turns) {
      if (turn.id !== this.activeTurnId) continue
      for (const item of turn.items) {
        if (!('status' in item) || item.status !== 'inProgress') {
          continue
        }
        this.toolStore = reduceToolItemNotification(
          this.toolStore,
          {
            method: 'item/started',
            params: {
              threadId: thread.id,
              turnId: turn.id,
              item,
              startedAtMs: turn.startedAt === null
                ? this.now()
                : turn.startedAt * 1_000
            }
          } as CodexRpcNotification,
          { threadId: thread.id }
        )
      }
    }
    // A completion or output delta can arrive while the metadata, turn and
    // item reads are in flight. Apply it on top of the bounded snapshot.
    for (const notification of liveEvents) {
      this.toolStore = reduceToolItemNotification(this.toolStore, notification, { threadId: thread.id })
    }
    this.syncForegroundPanels()
  }

  private syncForegroundPanels() {
    const now = this.now()
    const presentations = normalizeToolItemPresentations(
      this.toolStore,
      {
        maximumCharacters: MAX_PANEL_OUTPUT_CHARS
      }
    )
    const backgroundItemIds = new Set(
      this.backgroundTerminals.map(terminal => terminal.itemId)
    )
    const foregroundPanels: SpatialPanelInput[] = []
    const latestFilePanels = new Map<string, SpatialPanelInput>()
    for (const presentation of presentations) {
      if (backgroundItemIds.has(presentation.id)) {
        continue
      }
      for (const panel of toolPanels(presentation)) {
        if (panel.fileChange) {
          latestFilePanels.set(panel.id, panel)
        } else {
          foregroundPanels.push(panel)
        }
      }
    }
    this.panelModel.reconcileForeground(
      [
        ...foregroundPanels,
        ...latestFilePanels.values()
      ],
      now
    )
    this.syncBackgroundPanels(presentations, now)
  }

  private syncBackgroundPanels(
    presentations = normalizeToolItemPresentations(
      this.toolStore,
      {
        maximumCharacters: MAX_PANEL_OUTPUT_CHARS
      }
    ),
    now = this.now()
  ) {
    const presentationById = new Map(
      presentations.map(presentation => [
        presentation.id,
        presentation
      ])
    )
    this.panelModel.reconcileBackground(
      this.backgroundTerminals.map(terminal =>
        backgroundPanel(
          terminal,
          presentationById.get(terminal.itemId)
        )
      ),
      now
    )
  }

  private handleNotification(notification: CodexRpcNotification) {
    const threadId = notificationThreadId(notification)
    if (threadId && threadId !== this.options.identity.threadId) {
      return
    }

    this.transcriptState = reduceRealtimeTranscriptNotification(
      this.transcriptState,
      notification,
      {
        generation: this.generation,
        threadId: this.options.identity.threadId,
        started: this.realtimeStarted
      }
    )
    const nextToolStore = reduceToolItemNotification(
      this.toolStore,
      notification,
      {
        threadId: this.options.identity.threadId
      }
    )
    if (nextToolStore !== this.toolStore) {
      this.toolEventsDuringRead?.push(notification)
      this.toolStore = nextToolStore
      this.syncForegroundPanels()
    }

    switch (notification.method) {
      case 'thread/realtime/started':
        this.realtimeStarted = true
        this.generation += 1
        this.transcriptState = resetRealtimeTranscript(
          this.transcriptState,
          this.generation
        )
        this.activity = 'listening'
        this.voiceHistory.started(notification.params.realtimeSessionId)
        this.error = null
        break
      case 'thread/tokenUsage/updated':
        this.tokenUsage = normalizeThreadTokenUsage(notification.params)
        break
      case 'account/rateLimits/updated':
        this.rateLimits = mergeAccountRateLimits(
          this.rateLimits,
          notification.params
        )
        break
      case 'thread/realtime/transcript/delta': {
        const role = (notification.params as { role?: unknown }).role
        this.activity = role === 'assistant' ? 'speaking' : 'transcribing'
        break
      }
      case 'thread/realtime/transcript/done': {
        this.activity = 'listening'
        break
      }
      case 'thread/realtime/error':
        this.activity = 'error'
        this.error = (
          notification.params as { message?: string }
        ).message ?? 'Realtime voice reported an error.'
        break
      case 'thread/realtime/closed':
        this.realtimeStarted = false
        this.activity = 'idle'
        break
      case 'turn/started':
        this.turnRevision++
        this.activeTurnId = notificationTurnId(notification)
        if (!this.realtimeStarted) {
          this.activity = 'working'
        }
        void this.refreshBackgroundTerminals()
        break
      case 'turn/completed':
        if (this.activeTurnId && notificationTurnId(notification) && notificationTurnId(notification) !== this.activeTurnId) break
        this.turnRevision++
        this.activeTurnId = null
        if (!this.realtimeStarted) {
          this.activity = 'idle'
        }
        void this.refreshBackgroundTerminals()
        break
      case 'item/started':
      case 'item/completed':
        if (notification.method === 'item/completed') {
          const item = (notification.params as { item?: import('@codori/client/shared/generated/codex-app-server/v2').ThreadItem }).item
          if (item?.type === 'agentMessage' && canDisplayAgentMessage(item) && item.questions?.length) {
            this.asyncQuestions.receive(item.id, item.questions)
          }
        }
        void this.refreshBackgroundTerminals()
        break
    }
    this.emit()
  }

  private async refreshBackgroundTerminals() {
    if (this.disposed || this.suspended || this.backgroundRefresh) {
      return await this.backgroundRefresh
    }
    this.backgroundRefresh = (async () => {
      const authoritative = await listAllThreadBackgroundTerminals(
        this.client,
        this.options.identity.threadId
      )
      const reconciliation = reconcileBackgroundTerminals(
        this.backgroundTerminals,
        authoritative,
        this.now()
      )
      this.backgroundTerminals = reconciliation.terminals
      this.syncBackgroundPanels()
      this.emit()
    })().catch((error) => {
      this.error = `Could not refresh background terminals: ${
        error instanceof Error ? error.message : String(error)
      }`
      this.emit()
    }).finally(() => {
      this.backgroundRefresh = null
    })
    return await this.backgroundRefresh
  }

  private resumeTimers() {
    if (this.disposed || this.suspended) {
      return
    }
    if (!this.backgroundTimer) {
      this.backgroundTimer = this.setInterval(() => {
        void this.refreshBackgroundTerminals()
      }, BACKGROUND_TERMINAL_POLL_MS)
    }
    if (!this.modelTimer) {
      this.modelTimer = this.setInterval(() => {
        this.panelModel.advance(this.now())
        this.emit()
      }, 100)
    }
  }

  private stopTimers() {
    if (this.backgroundTimer) {
      this.clearInterval(this.backgroundTimer)
      this.backgroundTimer = null
    }
    if (this.modelTimer) {
      this.clearInterval(this.modelTimer)
      this.modelTimer = null
    }
  }

  setSuspended(suspended: boolean) {
    if (this.disposed) return
    this.suspended = suspended
    if (suspended) {
      this.stopTimers()
    } else {
      this.resumeTimers()
      if (this.needsResume) this.resumeAfterDisconnect()
      else void this.refreshBackgroundTerminals()
    }
  }

  scrollPanel(panelId: string, deltaLines: number, maximumStart?: number) {
    if (this.panelModel.scroll(
      panelId,
      deltaLines,
      this.now(),
      maximumStart
    )) {
      this.emit()
    }
  }

  touchPanel(panelId: string) {
    if (this.panelModel.markInteraction(panelId, {}, this.now())) {
      this.emit()
    }
  }

  markPanelMoved(panelId: string, position: SpatialPoint) {
    if (this.panelModel.markInteraction(panelId, {
      userMoved: true,
      position
    }, this.now())) {
      this.emit()
    }
  }

  focusPanel(panelId: string, position: SpatialPoint) {
    if (this.panelModel.focus(panelId, position, this.now())) {
      this.emit()
    }
  }

  dismissPanel(panelId: string) {
    if (this.panelModel.dismiss(panelId, this.now())) {
      this.emit()
    }
  }

  async handleAsyncQuestionAction(action: AsyncQuestionAction) {
    if (this.disposed) return
    if (action.type === 'open') this.asyncQuestions.open(action.id)
    else if (action.type === 'dismiss') this.asyncQuestions.dismiss()
    else if (action.type === 'answer') this.asyncQuestions.answer(action.index, action.text, action.id)
    else {
      const submission = this.asyncQuestions.beginSubmit(action.index, action.text)
      if (!submission) return
      this.emit()
      const threadId = this.options.identity.threadId
      const input = [{ type: 'text' as const, text: submission.text, text_elements: [] }]
      const clientUserMessageId = crypto.randomUUID()
      const requireActiveWorkspace = () => {
        if (this.disposed || this.suspended) throw new Error('Resume the immersive workspace before sending your answer.')
      }
      const start = async () => {
        requireActiveWorkspace()
        const response = await this.client.request<TurnStartResponse>('turn/start', {
          threadId, clientUserMessageId, input
        } satisfies TurnStartParams)
        if (!this.disposed) {
          this.turnRevision++
          this.activeTurnId = response.turn.id
        }
      }
      try {
        requireActiveWorkspace()
        if (this.activeTurnId) {
          try {
            await this.client.request<TurnSteerResponse>('turn/steer', {
              threadId, expectedTurnId: this.activeTurnId, clientUserMessageId, input
            } satisfies TurnSteerParams)
          } catch (error) {
            if (!/no active turn to steer|active turn is no longer available/i.test(error instanceof Error ? error.message : String(error))) throw error
            await start()
          }
        } else {
          await start()
        }
        this.asyncQuestions.finishSubmit(submission.id, submission.index)
      } catch (error) {
        this.asyncQuestions.finishSubmit(submission.id, submission.index, error instanceof Error ? error.message : String(error))
      }
    }
    this.emit()
  }

  async dispose() {
    this.disposed = true
    this.voiceHistory.invalidate()
    this.stopTimers()
    this.releaseNotification?.()
    this.releaseNotification = null
    this.releaseConnection?.()
    this.releaseConnection = null
    this.client.close()
    this.listeners.clear()
    this.panelModel.clear()
  }
}
