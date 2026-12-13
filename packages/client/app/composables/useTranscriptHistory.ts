import { nextTick, ref, type Ref } from 'vue'
import { prependHistoryMessages, reconcileHistoryMessages, threadToMessages, type ChatMessage } from '~~/shared/codex-chat'
import { readTurnWindow, type HistorySnapshot, type ThreadHistoryClient, type TurnWindow } from '~~/shared/thread-history'
import { captureChatScrollAnchor, restoreChatScrollAnchor } from '../utils/chat-scroll'

export const useTranscriptHistory = (options: {
  getClient: () => ThreadHistoryClient
  messages: Ref<ChatMessage[]>
  threadId: Ref<string | null>
  viewport: Ref<HTMLElement | null>
  pinned: Ref<boolean>
  discoverEarlierSubagents: (turns: TurnWindow['turns']) => void
}) => {
  const cursor = ref<string | null>(null)
  const loading = ref(false)
  const error = ref('')
  const seen = new Set<string>()
  let generation = 0
  let boundary: string | undefined
  let anchor: ReturnType<typeof captureChatScrollAnchor> | null = null
  let restoredTop = 0

  const reset = () => {
    generation++
    cursor.value = null
    loading.value = false
    error.value = ''
    seen.clear()
    boundary = undefined
    anchor = null
  }

  const restorePosition = () => {
    const viewport = options.viewport.value
    if (!anchor || !viewport || options.pinned.value) return
    restoreChatScrollAnchor(viewport, anchor)
    restoredTop = viewport.scrollTop
  }
  const releaseOnScroll = () => {
    if (options.viewport.value?.scrollTop !== restoredTop) anchor = null
  }
  const rememberPosition = () => {
    const viewport = options.viewport.value
    anchor = viewport && !options.pinned.value ? captureChatScrollAnchor(viewport) : null
  }

  const sync = (response: HistorySnapshot, before: ChatMessage[]) => {
    const snapshot = threadToMessages(response.thread)
    const existing = options.messages.value
    // Keep the oldest continuation across refreshes. A disjoint latest window
    // needs its own cursor so scrolling can fill the gap after a long absence.
    const ids = new Set(snapshot.map(message => message.id))
    if (!response.historyPage || !boundary || !existing.some(message => ids.has(message.id))) {
      reset()
      cursor.value = response.historyPage?.nextCursor ?? null
      boundary = snapshot[0]?.id
    }
    rememberPosition()
    options.messages.value = reconcileHistoryMessages(before, existing, snapshot)
    void nextTick(restorePosition)
  }

  const loadEarlier = async () => {
    const threadId = options.threadId.value
    const start = cursor.value
    if (!threadId || !start || loading.value) return
    const version = generation
    const current = () => version === generation && options.threadId.value === threadId
    loading.value = true
    error.value = ''
    try {
      const { turns, nextCursor } = await readTurnWindow(options.getClient(), threadId, start)
      if (!current()) return
      seen.add(start)
      cursor.value = nextCursor
      if (nextCursor && seen.has(nextCursor)) {
        cursor.value = null
        error.value = 'Codex repeated a history cursor. Reopen this thread to try again.'
      }
      rememberPosition()
      const earlier = threadToMessages({ turns, historyMode: 'paginated' })
      options.messages.value = prependHistoryMessages(options.messages.value, earlier, boundary)
      boundary = earlier[0]?.id ?? boundary
      options.discoverEarlierSubagents(turns)
      await nextTick()
      restorePosition()
    } catch (cause) {
      if (current()) error.value = cause instanceof Error ? cause.message : String(cause)
    } finally {
      if (current()) loading.value = false
    }
  }

  return { cursor, loading, error, sync, reset, loadEarlier, releaseOnScroll, restorePosition }
}
