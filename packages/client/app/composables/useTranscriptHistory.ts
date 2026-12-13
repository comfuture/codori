import { computed, nextTick, ref, shallowRef, type Ref } from 'vue'
import { findSourceRow, groupTranscriptMessages, type TranscriptSource, prependHistoryMessages, reconcileHistoryMessages, threadToMessages, turnItemsToMessages, type ChatMessage } from '~~/shared/codex-chat'
import { readSourceItems, readTurnWindow, type HistorySnapshot, type ThreadHistoryClient, type TurnWindow } from '~~/shared/thread-history'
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

  // A deep link is a separate window. Keep live updates and the normal
  // Load earlier continuation intact without presenting disjoint pages as adjacent.
  const sourcePage = shallowRef<ChatMessage[] | null>(null)
  const selectedId = ref<string | null>(null)
  const paginated = ref<boolean | null>(null)
  const rows = computed(() => groupTranscriptMessages(sourcePage.value ?? options.messages.value))
  let navigation = 0
  const leaveSource = () => {
    navigation++
    sourcePage.value = null
    selectedId.value = null
    anchor = null
  }

  const reveal = async (target: TranscriptSource | null): Promise<boolean> => {
    const threadId = options.threadId.value
    const version = ++navigation
    const current = () => navigation === version && threadId === options.threadId.value
    if (!threadId || !options.viewport.value) return false
    let page = sourcePage.value
    let row = target && findSourceRow(rows.value, target)
    if (!row) {
      page = null
      const live = groupTranscriptMessages(options.messages.value)
      row = target ? findSourceRow(live, target) : cursor.value ? undefined : live[0]
      if (!row && paginated.value) {
        const client = options.getClient()
        if (target && !target.turnCursor) {
          const items = await readSourceItems(client, threadId, target.turnId, current)
          if (!current()) return false
          page = turnItemsToMessages({ id: target.turnId, items })
        } else {
          const window = await readTurnWindow(client, threadId, target?.turnCursor, target ? 'desc' : 'asc')
          if (!current()) return false
          page = threadToMessages({ turns: window.turns, historyMode: 'paginated' })
        }
        const grouped = groupTranscriptMessages(page)
        row = target ? findSourceRow(grouped, target) : grouped[0]
      }
    }
    if (!current() || !row || row.redacted) return false
    anchor = null
    options.pinned.value = false
    sourcePage.value = page
    selectedId.value = row.id
    await nextTick()
    const viewport = options.viewport.value
    if (!current() || !viewport) return false
    const node = Array.from(viewport.querySelectorAll<HTMLElement>('[data-chat-message-id]'))
      .find(element => element.dataset.chatMessageId === row.id)
    if (!node) {
      leaveSource()
      return false
    }
    viewport.scrollTop += node.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 40
    return true
  }
  const revealSource = (target: TranscriptSource) => reveal(target)
  const revealStart = () => reveal(null)

  const reset = () => {
    leaveSource()
    paginated.value = null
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
    if (selectedId.value || !anchor || !viewport || options.pinned.value) return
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
      generation++
      seen.clear()
      loading.value = false
      error.value = ''
      cursor.value = response.historyPage?.nextCursor ?? null
      boundary = snapshot[0]?.id
    }
    paginated.value = response.thread.historyMode === 'paginated'
    rememberPosition()
    options.messages.value = reconcileHistoryMessages(before, existing, snapshot)
    void nextTick(restorePosition)
  }

  const loadEarlier = async () => {
    const threadId = options.threadId.value
    const start = cursor.value
    if (sourcePage.value || !threadId || !start || loading.value) return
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

  return {
    cursor, loading, error, sync, reset, loadEarlier, releaseOnScroll, restorePosition,
    rows, sourcePage, selectedId, paginated, revealSource, revealStart, leaveSource
  }
}
