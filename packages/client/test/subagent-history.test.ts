import { describe, expect, it, vi } from 'vitest'
import { ref, type Ref } from 'vue'
import type { SubagentPanelState } from '../app/composables/useChatSession'
import { useSubagentPanelsController } from '../app/composables/useSubagentPanelsController'
import { asAgentMessageItem } from '../shared/codex-chat'
import type { Thread, ThreadItem, Turn } from '../shared/generated/codex-app-server/v2'
import type { ThreadHistoryClient } from '../shared/thread-history'

const turn = (id: string, items: ThreadItem[]): Turn => ({
  id, items, status: id === 'current' ? 'inProgress' : 'completed', itemsView: 'full',
  startedAt: null, completedAt: null, durationMs: null, error: null, clientTurnId: null, rootTurnId: null
})

const childActivity = (kind: 'started' | 'completed'): ThreadItem => ({
  type: 'subAgentActivity', id: 'activity', kind, agentThreadId: 'child',
  agentPath: '/root/child', model: null, reasoningEffort: null
})

const latest = {
  data: [turn('current', [asAgentMessageItem({ id: 'message', text: 'Latest' })])],
  nextCursor: 'previous'
}

const setup = () => {
  const activeThreadId = ref('parent')
  const subagentPanels = ref([]) as Ref<SubagentPanelState[]>
  const request = vi.fn(async (method: string, params: { cursor?: string }): Promise<unknown> => {
    if (method === 'thread/read') return { thread: { id: 'child', historyMode: 'paginated', turns: [] } }
    if (method === 'thread/turns/list' && !params.cursor) return latest
    throw new Error(method)
  })
  const controller = useSubagentPanelsController({
    activeThreadId,
    workspace: { kind: 'chat', id: 'chat' },
    projectId: 'chat',
    subagentPanels,
    ensureProjectRuntime: async () => {},
    getClient: () => ({ request }) as unknown as ThreadHistoryClient,
    isActiveTurnStatus: status => status === 'inProgress',
    currentLiveStream: () => null
  })
  const delta = (text: string) => controller.applySubagentNotification('child', {
    method: 'item/agentMessage/delta',
    params: { threadId: 'child', turnId: 'current', itemId: 'message', delta: text }
  })
  return {
    controller, request, activeThreadId, delta,
    child: () => controller.getSubagentPanel('child')!
  }
}

describe('subagent paginated history', () => {
  it('opens only the latest window, replays buffered events and preserves live updates across older pages', async () => {
    const { controller, request, child, delta } = setup()
    controller.rebuildSubagentPanelsFromThread({
      id: 'parent', turns: [turn('current', [childActivity('started')])]
    } as Thread)
    delta(' delta')
    await controller.bootstrapSubagentPanel('child')
    expect(request.mock.calls.map(([method]) => method)).toEqual(['thread/read', 'thread/turns/list'])
    expect(child().turnId).toBe('current')
    expect(child().history?.workspace).toEqual({ kind: 'chat', id: 'chat' })
    expect(child().messages[0]?.parts[0]).toMatchObject({ text: 'Latest delta' })
    controller.discoverEarlierSubagents([turn('older', [childActivity('completed')])])
    expect(child().status).toBe('running')
    request.mockResolvedValueOnce({
      data: [...latest.data, turn('older', [asAgentMessageItem({ id: 'older', text: 'Earlier' })])],
      nextCursor: 'previous'
    })
    const history = child().history!
    const pending = history.loadOlder()
    delta(' live')
    await Promise.all([pending, history.loadOlder()])
    expect(request).toHaveBeenCalledTimes(3)
    expect(request).toHaveBeenLastCalledWith('thread/turns/list', expect.objectContaining({
      threadId: 'child', cursor: 'previous', sortDirection: 'desc'
    }))
    expect(history.nextCursor).toBeNull()
    await controller.bootstrapSubagentPanel('child')
    expect(child().messages.map(message => message.id)).toEqual(['older', 'message'])
    expect(child().messages[1]?.parts[0]).toMatchObject({ text: 'Latest delta live' })
  })

  it('fills the gap between disjoint windows after reconnect, preserving chronological order', async () => {
    const { controller, request, child } = setup()
    await controller.bootstrapSubagentPanel('child')
    const newer = turn('newer', [asAgentMessageItem({ id: 'newer', text: 'After reconnect' })])
    request.mockResolvedValueOnce({ thread: { id: 'child', historyMode: 'paginated', turns: [] } })
      .mockResolvedValueOnce({ data: [newer], nextCursor: 'gap' })
      .mockResolvedValueOnce({
        data: [turn('gap', [asAgentMessageItem({ id: 'gap', text: 'During disconnect' })])],
        nextCursor: null
      })
    await controller.bootstrapSubagentPanel('child')
    expect(child().messages.map(message => message.id)).toEqual(['message', 'newer'])
    await child().history!.loadOlder()
    expect(child().messages.map(message => message.id)).toEqual(['message', 'gap', 'newer'])
  })

  it('does not recreate a child when the parent changes while history is in flight', async () => {
    const { controller, request, activeThreadId, child } = setup()
    const pending = controller.bootstrapSubagentPanel('child')
    await Promise.resolve()
    expect(request).toHaveBeenCalledOnce()
    activeThreadId.value = 'other'
    controller.rebuildSubagentPanelsFromThread({ id: 'other', turns: [] } as unknown as Thread)
    await pending
    expect(child()).toBeUndefined()
  })

  it('keeps live events available on failure and retries the same cursor', async () => {
    const { controller, request, child, delta } = setup()
    await controller.bootstrapSubagentPanel('child')
    const history = child().history!
    request.mockRejectedValueOnce(new Error('offline'))
    await history.loadOlder()
    expect(history).toMatchObject({ failed: true, nextCursor: 'previous', loading: false })
    delta(' while offline')
    request.mockResolvedValueOnce({ data: [], nextCursor: null })
    await history.loadOlder()
    expect(history).toMatchObject({ failed: false, nextCursor: null })
    expect(child().messages[0]?.parts[0]).toMatchObject({ text: 'Latest while offline' })
  })
})
