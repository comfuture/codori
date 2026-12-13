import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { findSourceRow, type ChatMessage } from '~~/shared/codex-chat'
import type { CodexRpcClient } from '~~/shared/codex-rpc'
import type { HistorySnapshot } from '~~/shared/thread-history'
import type { ThreadReadState, Turn } from '~~/shared/generated/codex-app-server/v2'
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
  const candidate = shallowRef<{ id: string, turnId: string, revision: string } | null>(null)
  let frame = 0
  let opened = false
  let firstSeen = false
  let generation = 0

  const check = () => {
    if (!candidate.value || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const current = candidate.value
      const previous = receipt.value
      const id = threadId.value
      if (!current || !id || !previous?.firstUnread || previous.revision !== current.revision
        || options.finding.value || receipts.pending.has(id) || !viewport.value) return
      if (marker.value && isResultVisible(viewport.value, marker.value)) firstSeen = true
      const sameTurn = previous.firstUnread.type === 'turn' && previous.firstUnread.turnId === current.turnId
      if ((!firstSeen && !sameTurn) || history.sourcePage.value || !isResultVisible(viewport.value, current.id)) return
      const row = options.messages.value.findLast(message => message.id === current.id && message.turnId === current.turnId)
      if (!row || row.redacted || row.pending) return
      candidate.value = null
      void receipts.update(options.getClient(), id, previous).then((error) => {
        if (error && threadId.value === id) notice.value = error
      })
    })
  }

  const delivered = (state: ThreadReadState, turn: Turn | undefined) => {
    if (!turn || turn.status !== 'completed' || state.revision !== receipt.value?.revision) return
    const item = turn.items?.findLast(item => item.type === 'agentMessage')
    const result = options.messages.value.findLast(row => row.turnId === turn.id
      && row.role === 'assistant' && row.parts.some(part => part.type === 'text' && part.text.trim()))
    if (!result || result.pending || result.redacted || (item && item.id !== result.id)) return
    candidate.value = { id: result.id, turnId: turn.id, revision: state.revision }
    void nextTick(check)
  }

  const snapshot = (response: HistorySnapshot, started: number) => {
    const state = response.readState
    const firstOpen = !opened
    opened = true
    receipts.hydrate(response.thread.id, state, started)
    if (firstOpen && state?.firstUnread && !receipts.pending.has(response.thread.id)) {
      delivered(state, response.thread.turns.at(-1))
    }
  }

  const completed = (turn: Turn) => {
    const state = receipt.value
    if (state?.firstUnread?.type === 'turn' && state.firstUnread.turnId === turn.id) {
      void nextTick(() => delivered(state, turn))
    }
  }

  watch(receipt, (state) => {
    candidate.value = null
    firstSeen = false
    notice.value = ''
    atStart.value = false
    // An explicit unread mark is threadStart. Only a fresh opening can
    // acknowledge that position, never the immediate re-render on either tab.
    if (!state || state.firstUnread?.type !== 'turn' || !threadId.value
      || receipts.pending.has(threadId.value)) return
    const turnId = state.firstUnread.turnId
    const last = options.messages.value.findLast(row => row.turnId)
    if (last?.turnId === turnId && !last.pending && last.role === 'assistant' && !last.redacted
      && last.parts.some(part => part.type === 'text' && part.text.trim())) {
      candidate.value = { id: last.id, turnId, revision: state.revision }
      void nextTick(check)
    }
  }, { flush: 'sync' })

  watch(threadId, () => {
    generation++
    opened = false
    candidate.value = null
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
    candidate.value = null
    cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', check)
  })
  return { unread, marker, jumping, jump, notice, snapshot, check, completed }
}
