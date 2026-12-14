import type {
  ThreadRealtimeCoverage,
  ThreadRealtimeListParams,
  ThreadRealtimeListResponse,
  ThreadRealtimeVoiceTranscript
} from './generated/codex-app-server/v2'
import { isUnsupportedHistoryMethod } from './thread-history'

type HistoryClient = {
  request<T>(method: 'thread/realtime/list', params: ThreadRealtimeListParams): Promise<T>
}

type SavedCaption = ThreadRealtimeVoiceTranscript & {
  id: string
  position: number
  sessionId: string
}

export type VoiceHistorySnapshot = {
  status: ThreadRealtimeCoverage | 'idle' | 'loading' | 'error'
  sessionIds: string[]
  selected: string | null
  captions: SavedCaption[]
  scoped: boolean
  hasMore: boolean
}

export const voiceHistoryMessage = (history: VoiceHistorySnapshot) => {
  switch (history.status) {
    case 'unsupported': return 'Saved history is unavailable. Only live captions are supported.'
    case 'loading': return 'Loading saved captions…'
    case 'pending': return 'Some captions are still being saved. Refresh to check again.'
    case 'error': return 'Could not load saved captions. Try again.'
    default: return history.captions.length ? '' : history.hasMore
      ? 'No captions on these pages. Load more to continue.'
      : 'No saved captions yet.'
  }
}

// Flat live deltas and completions have no persistent event ID. Keep this
// read-only projection independent of live segments, even when text matches.
export class VoiceHistory {
  private revision = 0
  private sessionId: string | null = null
  private selected: string | null = null
  private readonly captions = new Map<number, SavedCaption>()
  private status: VoiceHistorySnapshot['status'] = 'idle'
  private afterPosition: number | null = null
  private page: { cursor: string, snapshotEnd: number } | null = null
  private readonly cursors = new Set<string>()
  private recover = false

  constructor(
    private readonly client: HistoryClient,
    private readonly threadId: string,
    private readonly changed: (snapshot: VoiceHistorySnapshot) => void
  ) {}

  snapshot(): VoiceHistorySnapshot {
    const captions = [...this.captions.values()].sort((a, b) => a.position - b.position)
    const sessionIds = [...new Set(captions.map(caption => caption.sessionId))]
    if (this.sessionId && !sessionIds.includes(this.sessionId)) sessionIds.push(this.sessionId)
    const selected = this.selected && sessionIds.includes(this.selected)
      ? this.selected : sessionIds.at(-1) ?? null
    return {
      status: this.status,
      sessionIds,
      selected,
      captions: captions.filter(caption => caption.sessionId === selected),
      scoped: this.sessionId !== null,
      hasMore: this.page !== null
    }
  }

  private publish(status: VoiceHistorySnapshot['status']) {
    if (status === 'unsupported') {
      this.resetPaging()
      this.captions.clear()
      this.sessionId = null
      this.selected = null
    }
    this.status = status
    this.changed(this.snapshot())
  }

  private resetPaging() {
    this.revision++
    this.finishWindow(null)
  }

  private finishWindow(afterPosition = this.afterPosition) {
    this.page = null
    this.cursors.clear()
    this.afterPosition = afterPosition
  }

  started(sessionId: string | null) {
    this.resetPaging()
    this.recover = true
    this.sessionId = sessionId?.trim() ? sessionId : null
    this.selected = this.sessionId
    this.captions.clear()
    this.publish('idle')
  }

  invalidate() {
    this.revision++
    if (this.status === 'loading') this.publish('error')
  }

  reconnect() {
    if (this.recover && this.status !== 'unsupported') return this.load()
  }

  select(id: string) {
    if (!this.snapshot().sessionIds.includes(id)) return
    this.selected = id
    this.publish(this.status)
  }

  browseSessions() {
    if (this.status === 'loading') return
    this.resetPaging()
    this.sessionId = null
    return this.load()
  }

  async load() {
    if (this.status === 'loading') return
    this.recover = true
    const revision = ++this.revision
    this.publish('loading')
    try {
      // Bound each user action or reconnect, including sparse non-speech pages.
      for (let count = 0; count < 3; count++) {
        const response = await this.client.request<ThreadRealtimeListResponse>('thread/realtime/list', {
          threadId: this.threadId,
          order: 'position',
          limit: 100,
          ...(this.sessionId ? { sessionId: this.sessionId } : {}),
          ...(this.afterPosition !== null ? { afterPosition: this.afterPosition } : {}),
          ...this.page
        })
        if (revision !== this.revision) return
        const { coverage, snapshotEnd, projectedThroughItemIndex, nextCursor } = response
        if (coverage === 'unsupported') {
          this.publish('unsupported')
          return
        }
        if (this.page && snapshotEnd !== this.page.snapshotEnd) {
          this.finishWindow()
          this.publish(coverage === 'pending' ? 'pending' : 'error')
          return
        }
        const coveredEnd = Math.min(snapshotEnd, projectedThroughItemIndex)
        for (const { item, position } of response.data) {
          if (position >= coveredEnd || !item.realtimeSessionId?.trim()
            || (this.sessionId && this.sessionId !== item.realtimeSessionId)) continue
          const speech = item.type === 'frame' ? item.channels.voice_transcript
            : item.type === 'transcriptSegment' ? item : null
          if (!speech?.text.trim() || (speech.role !== 'assistant' && speech.role !== 'user')) continue
          this.captions.set(position, {
            position, id: item.id, sessionId: item.realtimeSessionId,
            role: speech.role, text: speech.text
          })
        }
        // Never consume a pending cursor or checkpoint an unfinished snapshot.
        if (coverage === 'pending' || coveredEnd < snapshotEnd) {
          this.publish('pending')
          return
        }
        if (!nextCursor) {
          this.finishWindow(coveredEnd > 0 ? coveredEnd - 1 : null)
          break
        }
        if (this.cursors.has(nextCursor)) {
          this.finishWindow()
          this.publish('error')
          return
        }
        this.cursors.add(nextCursor)
        this.page = { cursor: nextCursor, snapshotEnd }
      }
      this.publish('ready')
    } catch (error) {
      if (revision !== this.revision) return
      // A rejected continuation cannot be reused. Keep the last completed checkpoint.
      this.finishWindow()
      this.publish(isUnsupportedHistoryMethod(error) ? 'unsupported' : 'error')
    }
  }
}
