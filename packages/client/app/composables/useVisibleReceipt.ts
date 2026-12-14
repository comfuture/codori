import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { EVENT_PART, findSourceRow, type ChatMessage } from '~~/shared/codex-chat'
import type { CodexRpcClient } from '~~/shared/codex-rpc'
import type { HistorySnapshot } from '~~/shared/thread-history'
import type { Turn } from '~~/shared/generated/codex-app-server/v2'
import type { ThreadReceipts } from './threadReceipts'
import type { useTranscriptHistory } from './useTranscriptHistory'

export const isResultVisible = (viewport: HTMLElement, id: string) => {
  const row = Array.from(viewport.querySelectorAll<HTMLElement>('[data-chat-message-id]'))
    .find(element => element.dataset.chatMessageId === id)
  if (!row || document.visibilityState !== 'visible') return false
  const bounds = viewport.getBoundingClientRect()
  const result = row.getBoundingClientRect()
  // For a long answer the reader must reach its end.
  return result.height > 0 && result.bottom > Math.max(0, bounds.top)
    && result.bottom <= Math.min(window.innerHeight, bounds.bottom) + 1
    && result.right > Math.max(0, bounds.left) && result.left < Math.min(window.innerWidth, bounds.right)
}

export const useVisibleReceipt = (options: {
  receipts: ThreadReceipts
  getClient: () => CodexRpcClient
  threadId: Ref<string | null>
  viewport: Ref<HTMLElement | null>
  history: ReturnType<typeof useTranscriptHistory>
  finding: Ref<boolean>
  messages: Ref<ChatMessage[]>
}) => {
  const { receipts, threadId, viewport, history } = options
  const receipt = computed(() => threadId.value ? receipts.states.get(threadId.value) : undefined)
  const unread = computed(() => receipt.value?.firstUnread)
  const marker = computed(() => {
    const position = unread.value
    if (!position) return
    if (position.type === 'turn') return findSourceRow(history.rows.value, position)?.id
    return !history.cursor.value || atStart.value ? history.rows.value[0]?.id : undefined
  })
  const atStart = ref(false)
  const jumping = ref(false)
  const notice = ref('')
  type Result = { id: string, turnId: string }
  // A late completion can repeat a snapshot answer under a new receipt revision.
  const attempted = new Set<string>()
  const resultKey = (turnId: string, itemId: string) => JSON.stringify([turnId, itemId])
  let candidate: (Result & { revision: string }) | null = null
  let liveResult: Result | null = null
  let blockedRevision: string | undefined
  let hiddenTailId: string | undefined
  let frame = 0
  let opened = false
  let firstSeen = false
  let generation = 0

  const latestAnswer = (turnId: string) => {
    const rows = options.messages.value
    const last = rows.findLast(row => row.turnId || row.pending || row.role === 'user'
      || row.parts.some(part => part.type === EVENT_PART && part.data.kind === 'turn.started'))
    if (last?.turnId !== turnId || turnId === hiddenTailId) return
    const result = rows.findLast(row => row.turnId === turnId && row.role === 'assistant'
      && row.parts.some(part => part.type === 'text' && part.text.trim()))
    if (!result || result.pending || result.redacted || attempted.has(resultKey(turnId, result.id))) return
    return result
  }

  const check = () => {
    if (frame || !unread.value || (!candidate && firstSeen)) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const current = candidate
      const previous = receipt.value
      const id = threadId.value
      if (!id || !previous?.firstUnread
        || options.finding.value || receipts.pending.has(id) || !viewport.value) return
      // The first unread row may scroll out of view before the live answer finishes.
      if (!firstSeen && marker.value && isResultVisible(viewport.value, marker.value)) firstSeen = true
      if (!current || previous.revision !== current.revision) return
      const sameTurn = previous.firstUnread.type === 'turn' && previous.firstUnread.turnId === current.turnId
      if ((!firstSeen && !sameTurn) || history.sourcePage.value || !isResultVisible(viewport.value, current.id)) return
      if (latestAnswer(current.turnId)?.id !== current.id) return
      candidate = null
      liveResult = null
      attempted.add(resultKey(current.turnId, current.id))
      blockedRevision = current.revision
      void receipts.update(options.getClient(), id, previous).then((error) => {
        if (error && threadId.value === id) notice.value = error
      })
    })
  }

  const completedResult = (turn: Turn | undefined): Result | null => {
    if (turn?.status !== 'completed') return null
    const result = latestAnswer(turn.id)
    const item = turn.items?.findLast(item => item.type === 'agentMessage')
    if (!result || (item && item.id !== result.id)) return null
    return { id: result.id, turnId: turn.id }
  }

  const snapshot = (response: HistorySnapshot, started: number) => {
    const state = response.readState
    const firstOpen = !opened
    opened = true
    const last = response.thread.turns.at(-1)
    // A new turn can be empty. Its predecessor is then still the last rendered row.
    const tail = options.messages.value.findLast(row => row.turnId)?.turnId
    hiddenTailId = last && !last.items.length && tail !== last.id ? tail : undefined
    receipts.hydrate(response.thread.id, state, started)
    if (firstOpen && state?.firstUnread && state.revision === receipt.value?.revision
      && !receipts.pending.has(response.thread.id)) {
      const result = completedResult(last)
      if (result) candidate = { ...result, revision: state.revision }
      void nextTick(check)
    }
  }

  const completed = (turn: Turn) => {
    const version = generation
    void nextTick(() => {
      const id = threadId.value
      if (generation !== version || !id || receipts.pending.has(id)) return
      const result = completedResult(turn)
      if (!result) return
      // The server may send the receipt on either side of turn/completed.
      const state = receipt.value
      if (state?.firstUnread?.type === 'threadStart') return
      // Keep the result for the next receipt even when this revision blocks writes.
      liveResult = result
      if (state?.firstUnread?.type === 'turn' && state.revision !== blockedRevision) {
        candidate = { ...result, revision: state.revision }
        check()
      }
    })
  }

  watch(receipt, (state, previous) => {
    const sameMarker = state?.firstUnread?.type === 'turn' && previous?.firstUnread?.type === 'turn'
      && state.firstUnread.turnId === previous.firstUnread.turnId
    const result = liveResult
    liveResult = null
    candidate = null
    if (!sameMarker) firstSeen = false
    notice.value = ''
    atStart.value = false
    // Never replay a failed write against the revision fetched during conflict recovery.
    blockedRevision = threadId.value && receipts.pending.has(threadId.value) ? state?.revision : undefined
    if (!state || state.firstUnread?.type !== 'turn' || state.revision === blockedRevision) return
    if (result && (sameMarker || state.firstUnread.turnId === result.turnId)) {
      candidate = { ...result, revision: state.revision }
    }
    void nextTick(check)
  }, { flush: 'sync' })

  watch(threadId, () => {
    generation++
    opened = false
    attempted.clear()
    candidate = null
    liveResult = null
    blockedRevision = undefined
    hiddenTailId = undefined
    firstSeen = false
    notice.value = ''
    jumping.value = false
  }, { flush: 'sync' })
  watch([options.finding, history.sourcePage], () => {
    if (!history.selectedId.value) atStart.value = false
    check()
  }, { flush: 'post' })

  const jump = async () => {
    const position = unread.value
    if (!position || jumping.value) return
    const version = generation
    jumping.value = true
    notice.value = ''
    try {
      const found = position.type === 'turn'
        ? await history.revealSource(position)
        : await history.revealStart()
      if (generation !== version || position !== unread.value) return
      atStart.value = found && position.type === 'threadStart'
      if (found) void nextTick(check)
      if (!found) notice.value = 'First unread is outside the available history. Load earlier turns to continue.'
    } catch {
      if (generation === version) notice.value = 'Could not load the first unread turn.'
    } finally {
      if (generation === version) jumping.value = false
    }
  }

  onMounted(() => document.addEventListener('visibilitychange', check))
  onBeforeUnmount(() => {
    generation++
    candidate = null
    cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', check)
  })
  return { unread, marker, jumping, jump, notice, snapshot, check, completed }
}
