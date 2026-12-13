import { describe, expect, it, vi } from 'vitest'
import { startImplementationThread, submitApprovedPlan } from '../app/utils/implement-plan'
import { createThreadDestination } from '../app/utils/thread-destination'
import type { ChatMessage } from '../shared/codex-chat'
import { approvedPlanError, completedPlan, shouldQueuePlanImplementationPrompt } from '../shared/plan-implementation-prompt'

describe('plan implementation prompt helpers', () => {
  it('queues the drawer only for completed turns that emitted a plan', () => {
    expect(shouldQueuePlanImplementationPrompt({
      turnId: 'turn-1',
      latestPlanTurnId: 'turn-1',
      turnStatus: 'completed'
    })).toBe(true)

    expect(shouldQueuePlanImplementationPrompt({
      turnId: 'turn-1',
      latestPlanTurnId: 'turn-2',
      turnStatus: 'completed'
    })).toBe(false)

    expect(shouldQueuePlanImplementationPrompt({
      turnId: 'turn-1',
      latestPlanTurnId: 'turn-1',
      turnStatus: 'interrupted'
    })).toBe(false)

    expect(shouldQueuePlanImplementationPrompt({
      turnId: null,
      latestPlanTurnId: 'turn-1',
      turnStatus: 'completed'
    })).toBe(false)
  })
})

describe('approved plan handoff', () => {
  const markdown = '# 구현 🧪\n\n```ts\nconst 값 = "테스트"\n```\n'
  const prompt = '  Implement the plan.\n'
  const row = (id: string, turnId: string, text: string): ChatMessage => ({
    id, turnId, role: 'assistant', parts: [{ type: 'plan', text, state: 'done' }]
  })

  it('only accepts the final completed item of the displayed turn without trimming it', () => {
    const rows = [row('old', 'A', 'old'), row('first', 'B', 'draft'), row('last', 'B', markdown)]
    expect(completedPlan(rows, 'B')).toEqual({ itemId: 'last', turnId: 'B', markdown })
    expect(completedPlan(rows, 'task-list-only')).toBeNull()
    expect(completedPlan([...rows, { ...rows[2]!, pending: true }], 'B')).toBeNull()
    expect(approvedPlanError('  ')).toMatch(/Markdown/)
    expect(approvedPlanError('🧪'.repeat(1_048_576))).toBeNull()
    expect(approvedPlanError('x'.repeat(1_048_577))).toMatch(/limit/)
  })

  const scenario = async (failAt = '', overrides: {
    start?: Record<string, unknown>
    read?: Record<string, unknown>
    cwd?: string
  } = {}) => {
    let current = true
    const thread = {
      id: 'child', projectId: 'qa', cwd: '/project', forkedFromId: null, ephemeral: false,
      preview: '', turns: [], status: { type: 'idle' }, canAcceptDirectInput: failAt !== 'permissions'
    }
    const request = vi.fn(async (method: string, params: unknown): Promise<unknown> => {
      if (method === failAt) throw new Error(method === 'thread/prepareApprovedPlan' ? 'Method not found' : 'Offline')
      if (method === 'config/read') return { config: {} }
      if (method === 'thread/start') return {
        thread: { ...thread, ...overrides.start }, cwd: overrides.cwd ?? thread.cwd,
        model: 'target-model', reasoningEffort: 'high'
      }
      if (method === 'thread/read') return { thread: { ...thread, ...overrides.read } }
      if (method === 'thread/prepareApprovedPlan') {
        if (failAt === 'route') current = false
        return { prompt }
      }
      if (method === 'turn/start') return { turn: { id: 'first' } }
      throw new Error(JSON.stringify(params))
    })
    const report = vi.fn()
    const navigate = vi.fn()
    const syncProject = vi.fn()
    const destination = createThreadDestination({
      createChat: vi.fn(), startChat: vi.fn(), fetchChat: vi.fn(), setChatThread: vi.fn(),
      getClient: () => ({
        connect: async () => {},
        getInitializeResponse: () => ({ userAgent: 'codex/0.177.4' }),
        request: <T>(method: string, params: unknown) => request(method, params) as Promise<T>
      }),
      syncProject, navigate, report
    })
    const run = () => destination.run({
      kind: 'plan', source: { kind: 'project', id: 'qa' }, sourceId: 'parent', cwd: '/project',
      current: () => current,
      create: startImplementationThread,
      afterCreate: (target, response) => submitApprovedPlan(target, response, markdown)
    })
    await Promise.all([run(), run()])
    return { calls: request.mock.calls, navigate, report, syncProject }
  }

  it('creates one fresh project thread and sends the exact prepared prompt in default mode', async () => {
    const { calls, navigate, report } = await scenario()
    expect(calls.map(([method]) => method)).toEqual([
      'config/read', 'thread/start', 'thread/read', 'thread/prepareApprovedPlan', 'turn/start'
    ])
    expect(calls[1]![1]).toMatchObject({ cwd: '/project', projectId: 'qa', ephemeral: false })
    expect(calls[1]![1]).not.toHaveProperty('model')
    expect(calls[1]![1]).not.toHaveProperty('serviceTier')
    expect(calls[3]![1]).toEqual({ threadId: 'child', markdown })
    expect(calls[4]![1]).toEqual({
      threadId: 'child', input: [{ type: 'text', text: prompt, text_elements: [] }],
      collaborationMode: {
        mode: 'default',
        settings: { model: 'target-model', reasoning_effort: 'high', developer_instructions: null }
      }
    })
    expect(report).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith('/projects/qa/threads/child')
  })

  it('uses the verified start assignment when the first metadata read has no project yet', async () => {
    const { calls, report, navigate, syncProject } = await scenario('', { read: { projectId: null } })
    expect(calls.slice(2)).toEqual([
      ['thread/read', { threadId: 'child', includeTurns: false }],
      ['thread/prepareApprovedPlan', { threadId: 'child', markdown }],
      ['turn/start', expect.objectContaining({ threadId: 'child' })]
    ])
    expect(syncProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'child', projectId: 'qa' }))
    expect(navigate).toHaveBeenCalledWith('/projects/qa/threads/child')
    expect(report).not.toHaveBeenCalled()
  })

  it.each([
    { start: { projectId: null } },
    { start: { projectId: 'other' } },
    { start: { cwd: '/other' } },
    { start: { forkedFromId: 'parent' } },
    { start: { ephemeral: true } },
    { start: { canAcceptDirectInput: false } },
    { cwd: '/other', start: { cwd: '/other' }, read: { cwd: '/other' } },
    { read: { projectId: 'other' } },
    { read: { id: 'different' } },
    { read: { cwd: '/other' } },
    { read: { parentThreadId: 'parent' } },
    { read: { attachedToThreadId: 'parent' } },
    { read: { status: { type: 'active' } } },
    { read: { canAcceptDirectInput: false } },
    { read: { preview: 'Existing conversation' } },
    { read: { turns: [{ id: 'existing' }] } }
  ])('rejects an unverified project plan %j', async overrides => {
    const { calls, report, navigate, syncProject } = await scenario('', {
      ...overrides, read: { projectId: null, ...('read' in overrides ? overrides.read : {}) }
    })
    expect(calls.map(([method]) => method)).toEqual(['config/read', 'thread/start', 'thread/read'])
    expect(report).toHaveBeenCalledOnce()
    expect(navigate).not.toHaveBeenCalled()
    expect(syncProject).not.toHaveBeenCalled()
  })

  it.each(['permissions', 'thread/prepareApprovedPlan', 'turn/start', 'route'])(
    'recovers the existing child after %s without repeating preparation or submission', async failure => {
      const { calls, navigate, report } = await scenario(failure)
      expect(navigate).not.toHaveBeenCalled()
      const [error, recovery] = report.mock.calls[0]!
      if (failure === 'thread/prepareApprovedPlan') expect(error.message).toMatch(/cannot prepare/)
      if (failure === 'permissions') expect(error.message).toMatch(/direct input/)
      expect(recovery.threadId).toBe('child')
      await recovery.open()
      expect(navigate).toHaveBeenCalledWith('/projects/qa/threads/child')
      expect(calls.filter(([m]) => m === 'thread/start')).toHaveLength(1)
      expect(calls.filter(([m]) => m === 'thread/prepareApprovedPlan')).toHaveLength(failure === 'permissions' ? 0 : 1)
      expect(calls.filter(([m]) => m === 'turn/start')).toHaveLength(failure === 'turn/start' ? 1 : 0)
    }
  )
})
