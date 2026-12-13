import { reactive, toValue, type MaybeRef, type Ref } from 'vue'
import { pendingHistoryNotifications } from '../utils/thread-reactivation'
import type { LiveStream, SubagentPanelState } from './useChatSession'
import {
  ITEM_PART,
  eventToMessage,
  isSubagentActiveStatus,
  itemToMessages,
  prependHistoryMessages,
  reconcileHistoryMessages,
  replaceStreamingMessage,
  threadToMessages,
  upsertStreamingMessage,
  type ChatMessage,
  type ChatPart,
  type ItemData,
  type WebSearchStatus
} from '~~/shared/codex-chat'
import {
  createFallbackCommandItemData,
  createFallbackFileChangeItemData,
  createFallbackMcpToolItemData,
  reduceToolItemDataNotification
} from '~~/shared/tool-items'
import {
  notificationTurnId,
  type CodexRpcNotification
} from '~~/shared/codex-rpc'
import type { Thread } from '~~/shared/generated/codex-app-server/v2/Thread'
import type { ThreadItem } from '~~/shared/generated/codex-app-server/v2/ThreadItem'
import { workspaceKey, type RpcWorkspace } from '~~/shared/workspace'
import { readThreadHistory, readTurnWindow, type ThreadHistoryClient } from '~~/shared/thread-history'

export type SubagentHistory = {
  workspace: RpcWorkspace
  parentThreadId: string | null
  nextCursor: string | null
  boundary?: string
  loading: boolean
  failed: boolean
  loadOlder: () => Promise<void>
}

type ControlledPanel = SubagentPanelState & { history?: SubagentHistory }

type UseSubagentPanelsControllerOptions = {
  workspace: MaybeRef<RpcWorkspace>
  activeThreadId: Ref<string | null>
  projectId: string
  subagentPanels: Ref<SubagentPanelState[]>
  ensureProjectRuntime: () => Promise<void>
  getClient: (projectId: string) => ThreadHistoryClient
  isActiveTurnStatus: (value: string | null | undefined) => boolean
  currentLiveStream: () => LiveStream | null
}

const shortThreadId = (value: string) => value.slice(0, 8)

const resolveSubagentName = (
  threadId: string,
  thread?: Pick<Thread, 'agentNickname' | 'name' | 'preview'> | null
) => {
  const candidate = thread?.agentNickname?.trim()
    || thread?.name?.trim()
    || thread?.preview?.trim()

  if (candidate) {
    return candidate
  }

  return `Agent ${shortThreadId(threadId)}`
}

const isTextPart = (part: ChatPart): part is Extract<ChatPart, { type: 'text' }> =>
  part.type === 'text'

const isItemPart = (part: ChatPart): part is Extract<ChatPart, { type: typeof ITEM_PART }> =>
  part.type === ITEM_PART

const getFallbackItemData = (message: ChatMessage) => {
  const itemPart = message.parts.find(isItemPart)
  if (!itemPart) {
    throw new Error('Expected item part in fallback message.')
  }

  return itemPart.data
}

const fallbackCommandMessage = (itemId: string): ChatMessage => ({
  id: itemId,
  role: 'system',
  pending: true,
  parts: [{
    type: ITEM_PART,
    data: createFallbackCommandItemData(itemId)
  }]
})

const fallbackFileChangeMessage = (itemId: string): ChatMessage => ({
  id: itemId,
  role: 'system',
  pending: true,
  parts: [{
    type: ITEM_PART,
    data: createFallbackFileChangeItemData(itemId)
  }]
})

const fallbackMcpToolMessage = (itemId: string): ChatMessage => ({
  id: itemId,
  role: 'system',
  pending: true,
  parts: [{
    type: ITEM_PART,
    data: createFallbackMcpToolItemData(itemId)
  }]
})

export const useSubagentPanelsController = (options: UseSubagentPanelsControllerOptions) => {
  const subagentBootstrapPromises = new WeakMap<SubagentHistory, Promise<void>>()

  const getSubagentPanel = (threadId: string): ControlledPanel | undefined =>
    options.subagentPanels.value.find(panel => panel.threadId === threadId)

  const createSubagentPanelState = (threadId: string): SubagentPanelState => ({
    threadId,
    name: resolveSubagentName(threadId),
    role: null,
    status: null,
    messages: [],
    firstSeenAt: Date.now(),
    lastSeenAt: Date.now(),
    turnId: null,
    bootstrapped: false,
    bufferedNotifications: []
  })

  const upsertSubagentPanel = (
    threadId: string,
    updater: (panel: ControlledPanel | undefined) => ControlledPanel
  ) => {
    const current = getSubagentPanel(threadId)
    const nextPanel = updater(current)
    const index = options.subagentPanels.value.findIndex(panel => panel.threadId === threadId)

    if (index === -1) {
      options.subagentPanels.value = [...options.subagentPanels.value, nextPanel]
      return nextPanel
    }

    options.subagentPanels.value = options.subagentPanels.value.map((panel, panelIndex) =>
      panelIndex === index ? nextPanel : panel
    )
    return nextPanel
  }

  const rememberObservedSubagentThread = (threadId: string) => {
    options.currentLiveStream()?.observedSubagentThreadIds.add(threadId)
  }

  const updateSubagentPanelMessages = (
    threadId: string,
    updater: (panelMessages: ChatMessage[]) => ChatMessage[]
  ) => {
    upsertSubagentPanel(threadId, (panel) => {
      const basePanel = panel ?? createSubagentPanelState(threadId)
      return {
        ...basePanel,
        messages: updater(basePanel.messages),
        lastSeenAt: Date.now()
      }
    })
  }

  const updateSubagentMessage = (
    threadId: string,
    messageId: string,
    fallbackMessage: ChatMessage,
    transform: (message: ChatMessage) => ChatMessage
  ) => {
    updateSubagentPanelMessages(threadId, (panelMessages) => {
      const existing = panelMessages.find(message => message.id === messageId)
      return upsertStreamingMessage(panelMessages, transform(existing ?? fallbackMessage))
    })
  }

  const appendSubagentTextPartDelta = (
    threadId: string,
    messageId: string,
    delta: string,
    fallbackMessage: ChatMessage
  ) => {
    updateSubagentMessage(threadId, messageId, fallbackMessage, (message) => {
      const partIndex = message.parts.findIndex(isTextPart)
      const existingTextPart = partIndex === -1 ? null : message.parts[partIndex] as Extract<ChatPart, { type: 'text' }>
      const nextText = existingTextPart ? `${existingTextPart.text}${delta}` : delta
      const nextTextPart: Extract<ChatPart, { type: 'text' }> = {
        type: 'text',
        text: nextText,
        state: 'streaming'
      }
      const nextParts = partIndex === -1
        ? [...message.parts, nextTextPart]
        : message.parts.map((part, index) => index === partIndex ? nextTextPart : part)

      return {
        ...message,
        pending: true,
        parts: nextParts
      }
    })
  }

  const updateSubagentItemPart = (
    threadId: string,
    messageId: string,
    fallbackMessage: ChatMessage,
    transform: (itemData: ItemData) => ItemData
  ) => {
    updateSubagentMessage(threadId, messageId, fallbackMessage, (message) => {
      const partIndex = message.parts.findIndex(isItemPart)
      const existingData = partIndex === -1 ? null : (message.parts[partIndex] as Extract<ChatPart, { type: typeof ITEM_PART }>).data
      const nextData = transform(existingData ?? getFallbackItemData(fallbackMessage))
      const nextPart: Extract<ChatPart, { type: typeof ITEM_PART }> = {
        type: ITEM_PART,
        data: nextData
      }
      const nextParts = partIndex === -1
        ? [...message.parts, nextPart]
        : message.parts.map((part, index) => index === partIndex ? nextPart : part)

      return {
        ...message,
        pending: true,
        parts: nextParts
      }
    })
  }

  const pushSubagentEventMessage = (threadId: string, kind: 'turn.failed' | 'stream.error', messageText: string) => {
    updateSubagentPanelMessages(threadId, (panelMessages) =>
      upsertStreamingMessage(
        panelMessages,
        eventToMessage(`subagent-event-${threadId}-${kind}-${Date.now()}`, kind === 'turn.failed'
          ? {
              kind,
              error: {
                message: messageText
              }
            }
          : {
              kind,
              message: messageText
            })
      )
    )
  }

  const updateWebSearchMessageStatus = (
    chatMessages: ChatMessage[],
    status: WebSearchStatus
  ) => chatMessages.map((message) => {
    const partIndex = message.parts.findIndex(isItemPart)
    if (partIndex === -1) {
      return message
    }

    const itemPart = message.parts[partIndex] as Extract<ChatPart, { type: typeof ITEM_PART }>
    if (itemPart.data.kind !== 'web_search') {
      return message
    }
    if (!message.pending && itemPart.data.status !== 'inProgress') {
      return message
    }

    const nextPart: Extract<ChatPart, { type: typeof ITEM_PART }> = {
      ...itemPart,
      data: {
        ...itemPart.data,
        status
      }
    }

    return {
      ...message,
      pending: status === 'inProgress',
      parts: message.parts.map((part, index) => index === partIndex ? nextPart : part)
    }
  })

  const seedSubagentStreamingMessage = (threadId: string, item: ThreadItem) => {
    const [seed] = itemToMessages(item, {
      webSearchStatus: item.type === 'webSearch' ? 'inProgress' : undefined
    })
    if (!seed) {
      return
    }

    updateSubagentPanelMessages(threadId, (panelMessages) =>
      upsertStreamingMessage(panelMessages, {
        ...seed,
        pending: true
      })
    )
  }

  const isCurrent = (threadId: string, history: SubagentHistory) =>
    options.activeThreadId.value === history.parentThreadId
    && workspaceKey(toValue(options.workspace)) === workspaceKey(history.workspace)
    && getSubagentPanel(threadId)?.history === history

  const attachOlderPages = (history: SubagentHistory, thread: Thread) => {
    const seen = new Set<string>()
    const threadId = thread.id
    history.loadOlder = async () => {
      const cursor = history.nextCursor
      if (!cursor || history.loading || !isCurrent(threadId, history)) return
      history.loading = true
      history.failed = false
      try {
        const page = await readTurnWindow(options.getClient(options.projectId), threadId, cursor)
        if (!isCurrent(threadId, history)) return
        const earlier = threadToMessages({ ...thread, turns: page.turns })
        updateSubagentPanelMessages(threadId, messages => prependHistoryMessages(messages, earlier, history.boundary))
        history.boundary = earlier[0]?.id ?? history.boundary
        seen.add(cursor)
        history.nextCursor = page.nextCursor && !seen.has(page.nextCursor) ? page.nextCursor : null
      } catch {
        history.failed = true
      } finally {
        history.loading = false
      }
    }
  }

  const bootstrapSubagentPanel = async (threadId: string): Promise<void> => {
    if (!threadId) return
    const previous = getSubagentPanel(threadId)
    if (previous?.history && isCurrent(threadId, previous.history)) {
      const pending = subagentBootstrapPromises.get(previous.history)
      if (pending) return pending
    }

    // Use the history instance as the request identity. A refresh or a route
    // change invalidates any outstanding page from the previous snapshot.
    const history: SubagentHistory = reactive({
      workspace: toValue(options.workspace),
      parentThreadId: options.activeThreadId.value,
      nextCursor: null,
      loading: true,
      failed: false,
      loadOlder: () => bootstrapSubagentPanel(threadId)
    })
    upsertSubagentPanel(threadId, panel => ({
      ...(panel ?? createSubagentPanelState(threadId)),
      history,
      bootstrapped: false
    }))

    const bootstrapPromise = (async () => {
      try {
        await options.ensureProjectRuntime()
        if (!isCurrent(threadId, history)) return
        const { thread, historyPage } = await readThreadHistory(options.getClient(options.projectId), threadId)
        if (!isCurrent(threadId, history)) return
        if (thread.id !== threadId) throw new Error('Unexpected subagent thread.')
        const activeTurn = thread.turns.findLast(turn => options.isActiveTurnStatus(turn.status))
        const latest = threadToMessages(thread)
        const previousPage = previous?.history
        const currentIds = new Set(latest.map(message => message.id))
        const overlaps = historyPage && previousPage && !previousPage.failed
          && previous.messages.some(message => currentIds.has(message.id))
        history.boundary = overlaps ? previousPage.boundary : latest[0]?.id
        history.nextCursor = overlaps ? previousPage.nextCursor : historyPage?.nextCursor ?? null
        attachOlderPages(history, { ...thread, turns: [] })
        upsertSubagentPanel(threadId, (panel) => {
          const basePanel = panel ?? createSubagentPanelState(threadId)
          return {
            ...basePanel,
            name: resolveSubagentName(threadId, thread),
            role: thread.agentRole ?? basePanel.role ?? null,
            messages: historyPage ? reconcileHistoryMessages(previous?.messages ?? [], basePanel.messages, latest) : latest,
            turnId: activeTurn?.id ?? null,
            status: activeTurn ? 'running' : basePanel.status,
            lastSeenAt: Date.now()
          }
        })
      } catch {
        history.failed = true
      } finally {
        history.loading = false
        subagentBootstrapPromises.delete(history)
        if (isCurrent(threadId, history)) {
          const panel = getSubagentPanel(threadId)!
          const pending = history.failed
            ? panel.bufferedNotifications
            : pendingHistoryNotifications(panel.bufferedNotifications, panel.messages)
          upsertSubagentPanel(threadId, () => ({ ...panel, bootstrapped: true, bufferedNotifications: [] }))
          for (const notification of pending) {
            applySubagentNotification(threadId, notification)
          }
        }
      }
    })()

    subagentBootstrapPromises.set(history, bootstrapPromise)
    await bootstrapPromise
  }

  const applySubagentActivityItem = (
    item: Extract<ThreadItem, { type: 'collabAgentToolCall' | 'subAgentActivity' }>,
    onlyMissing = false
  ) => {
    const orderedThreadIds = item.type === 'subAgentActivity'
      ? [item.agentThreadId]
      : new Set([...item.receiverThreadIds, ...Object.keys(item.agentsStates)])

    for (const threadId of orderedThreadIds) {
      if (!threadId || threadId === options.activeThreadId.value || (onlyMissing && getSubagentPanel(threadId))) continue
      const status = item.type === 'subAgentActivity'
        ? (item.kind === 'started' || item.kind === 'interacted' ? 'running' : item.kind)
        : item.agentsStates[threadId]?.status
      const current = getSubagentPanel(threadId)
      const becameInactive = status && !isSubagentActiveStatus(status) && isSubagentActiveStatus(current?.status ?? null)
      rememberObservedSubagentThread(threadId)
      upsertSubagentPanel(threadId, (panel) => {
        const basePanel = panel ?? createSubagentPanelState(threadId)
        return {
          ...basePanel,
          status: status ?? basePanel.status,
          lastSeenAt: Date.now()
        }
      })
      if (!current?.bootstrapped || becameInactive) void bootstrapSubagentPanel(threadId)
    }
  }

  const discoverEarlierSubagents = (turns: Thread['turns']) => {
    for (const turn of [...turns].reverse()) {
      for (const item of [...turn.items].reverse()) {
        if (item.type === 'collabAgentToolCall' || item.type === 'subAgentActivity') applySubagentActivityItem(item, true)
      }
    }
  }

  const rebuildSubagentPanelsFromThread = (thread: Thread) => {
    options.subagentPanels.value = options.subagentPanels.value.filter((panel: ControlledPanel) =>
      panel.history?.parentThreadId === thread.id
      && workspaceKey(panel.history.workspace) === workspaceKey(toValue(options.workspace))
    )
    for (const panel of options.subagentPanels.value) {
      rememberObservedSubagentThread(panel.threadId)
      void bootstrapSubagentPanel(panel.threadId)
    }
    for (const turn of thread.turns) {
      for (const item of turn.items) {
        if (item.type === 'collabAgentToolCall' || item.type === 'subAgentActivity') {
          applySubagentActivityItem(item)
        }
      }
    }
  }

  const applySubagentNotification = (threadId: string, notification: CodexRpcNotification) => {
    const panel = getSubagentPanel(threadId)
    if (!panel) {
      return
    }

    if (!panel.bootstrapped) {
      upsertSubagentPanel(threadId, (existingPanel) => ({
        ...(existingPanel ?? createSubagentPanelState(threadId)),
        bufferedNotifications: [...(existingPanel?.bufferedNotifications ?? []), notification],
        lastSeenAt: Date.now()
      }))
      return
    }

    const turnId = notificationTurnId(notification)
    if (panel.turnId && turnId && turnId !== panel.turnId && notification.method !== 'turn/started') {
      return
    }

    switch (notification.method) {
      case 'turn/started': {
        upsertSubagentPanel(threadId, (existingPanel) => ({
          ...(existingPanel ?? createSubagentPanelState(threadId)),
          turnId: notificationTurnId(notification),
          status: 'running',
          lastSeenAt: Date.now()
        }))
        return
      }
      case 'item/started': {
        const params = notification.params as { item: ThreadItem }
        if (params.item.type === 'collabAgentToolCall' || params.item.type === 'subAgentActivity') {
          applySubagentActivityItem(params.item)
        }
        seedSubagentStreamingMessage(threadId, params.item)
        return
      }
      case 'item/completed': {
        const params = notification.params as { item: ThreadItem }
        if (params.item.type === 'collabAgentToolCall' || params.item.type === 'subAgentActivity') {
          applySubagentActivityItem(params.item)
        }
        for (const nextMessage of itemToMessages(params.item)) {
          updateSubagentPanelMessages(threadId, (panelMessages) =>
            replaceStreamingMessage(panelMessages, {
              ...nextMessage,
              pending: false
            })
          )
        }
        return
      }
      case 'item/agentMessage/delta':
      case 'item/plan/delta': {
        const params = notification.params as { itemId: string, delta: string }
        appendSubagentTextPartDelta(threadId, params.itemId, params.delta, {
          id: params.itemId,
          role: 'assistant',
          pending: true,
          parts: [{
            type: 'text',
            text: '',
            state: 'streaming'
          }]
        })
        return
      }
      case 'item/reasoning/textDelta':
      case 'item/reasoning/summaryTextDelta': {
        const params = notification.params as { itemId: string, delta: string }
        updateSubagentMessage(threadId, params.itemId, {
          id: params.itemId,
          role: 'assistant',
          pending: true,
          parts: [{
            type: 'reasoning',
            summary: [],
            content: [],
            state: 'streaming'
          }]
        }, (message) => {
          const partIndex = message.parts.findIndex(part => part.type === 'reasoning')
          const existingPart = partIndex === -1
            ? {
                type: 'reasoning' as const,
                summary: [],
                content: []
              }
            : message.parts[partIndex] as Extract<ChatPart, { type: 'reasoning' }>
          const nextPart: Extract<ChatPart, { type: 'reasoning' }> = {
            type: 'reasoning',
            summary: notification.method === 'item/reasoning/summaryTextDelta'
              ? [...existingPart.summary, params.delta]
              : existingPart.summary,
            content: notification.method === 'item/reasoning/textDelta'
              ? [...existingPart.content, params.delta]
              : existingPart.content,
            state: 'streaming'
          }
          const nextParts = partIndex === -1
            ? [...message.parts, nextPart]
            : message.parts.map((part, index) => index === partIndex ? nextPart : part)

          return {
            ...message,
            pending: true,
            parts: nextParts
          }
        })
        return
      }
      case 'item/commandExecution/outputDelta': {
        const params = notification.params as { itemId: string, delta: string }
        updateSubagentItemPart(threadId, params.itemId, fallbackCommandMessage(params.itemId), itemData =>
          reduceToolItemDataNotification(
            itemData.kind === 'command_execution' ? itemData : undefined,
            notification
          ) ?? itemData
        )
        return
      }
      case 'item/fileChange/outputDelta': {
        const params = notification.params as { itemId: string, delta: string }
        updateSubagentItemPart(threadId, params.itemId, fallbackFileChangeMessage(params.itemId), itemData =>
          reduceToolItemDataNotification(
            itemData.kind === 'file_change' ? itemData : undefined,
            notification
          ) ?? itemData
        )
        return
      }
      case 'item/mcpToolCall/progress': {
        const params = notification.params as { itemId: string, message: string }
        updateSubagentItemPart(threadId, params.itemId, fallbackMcpToolMessage(params.itemId), itemData =>
          reduceToolItemDataNotification(
            itemData.kind === 'mcp_tool_call' ? itemData : undefined,
            notification
          ) ?? itemData
        )
        return
      }
      case 'turn/completed': {
        upsertSubagentPanel(threadId, (existingPanel) => ({
          ...(existingPanel ?? createSubagentPanelState(threadId)),
          turnId: null,
          status: isSubagentActiveStatus(existingPanel?.status ?? null)
            ? 'completed'
            : existingPanel?.status ?? null,
          lastSeenAt: Date.now()
        }))
        return
      }
      case 'turn/failed': {
        const params = notification.params as { error?: { message?: string } }
        const messageText = params.error?.message ?? 'The turn failed.'
        pushSubagentEventMessage(threadId, 'turn.failed', messageText)
        updateSubagentPanelMessages(threadId, (panelMessages) =>
          updateWebSearchMessageStatus(panelMessages, 'failed')
        )
        upsertSubagentPanel(threadId, (existingPanel) => ({
          ...(existingPanel ?? createSubagentPanelState(threadId)),
          status: 'errored',
          turnId: null,
          lastSeenAt: Date.now()
        }))
        return
      }
      case 'stream/error': {
        const params = notification.params as { message?: string }
        const messageText = params.message ?? 'The stream failed.'
        pushSubagentEventMessage(threadId, 'stream.error', messageText)
        upsertSubagentPanel(threadId, (existingPanel) => ({
          ...(existingPanel ?? createSubagentPanelState(threadId)),
          status: 'errored',
          turnId: null,
          lastSeenAt: Date.now()
        }))
        return
      }
      default:
        return
    }
  }

  return {
    getSubagentPanel,
    createSubagentPanelState,
    upsertSubagentPanel,
    rememberObservedSubagentThread,
    bootstrapSubagentPanel,
    applySubagentActivityItem,
    rebuildSubagentPanelsFromThread,
    discoverEarlierSubagents,
    applySubagentNotification
  }
}
