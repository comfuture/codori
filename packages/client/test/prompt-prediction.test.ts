// @vitest-environment jsdom
import { ref } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { usePromptPrediction } from '../app/composables/usePromptPrediction'
import { routePromptKeydownCapture } from '../app/utils/prompt-keydown'
import type { ThreadPredictionResult, Turn } from '../shared/generated/codex-app-server/v2'

const connection = () => {
  const backend = { userAgent: 'fixture', codexHome: '/fixture', platformFamily: 'unix', platformOs: 'linux' }
  return { getInitializeResponse: () => backend, request: vi.fn().mockResolvedValue({}) }
}

const fixture = (simulateSupport = true) => {
  const client = connection()
  const threadId = ref('thread')
  const route = ref('/thread')
  const blocked = ref(false)
  const draft = ref('')
  const waitForQueue = vi.fn().mockResolvedValue(undefined)
  const prediction = usePromptPrediction({
    threadId,
    route: () => route.value,
    blocked: () => blocked.value || draft.value !== '',
    waitForQueue,
    applyDraft: text => { draft.value = text },
    supports: simulateSupport ? () => true : undefined
  })
  prediction.setConnection(client)
  prediction.optedIn.value = prediction.supported.value

  const turn = (id: string, status: Turn['status']) => ({
    id, status, items: [], itemsView: 'full', clientTurnId: null, rootTurnId: null,
    startedAt: 1, completedAt: 2, durationMs: 1000, error: null
  } satisfies Turn)
  const start = (id: string) => prediction.handleNotification({
    method: 'turn/started', params: { threadId: 'thread', turn: turn(id, 'inProgress') }
  })
  const complete = (id = 'one', status: Turn['status'] = 'completed') => prediction.handleNotification({
    method: 'turn/completed', params: { threadId: 'thread', turn: turn(id, status) }
  })
  const update = (
    result: ThreadPredictionResult = { type: 'completed', text: '다음 단계' },
    sourceTurnId = 'one',
    targetThreadId = 'thread'
  ) => prediction.handleNotification({
    method: 'thread/prediction/updated',
    params: { threadId: targetThreadId, sourceTurnId, result }
  })
  return { prediction, client, draft, threadId, route, blocked, start, complete, update, waitForQueue }
}

describe('next prompt prediction', () => {
  it('keeps production silent, requires opt-in on supported connections and skips unsuccessful turns', async () => {
    const production = fixture(false)
    expect(production.prediction.supported.value).toBe(false)
    production.complete()
    production.update()
    const simulated = fixture()
    simulated.prediction.optedIn.value = false
    simulated.complete()
    simulated.prediction.optedIn.value = true
    simulated.complete('two', 'interrupted')
    simulated.complete('three', 'failed')
    await flushPromises()
    for (const f of [production, simulated]) {
      expect(f.client.request).not.toHaveBeenCalled()
      expect(f.prediction.suggestion.value).toBe('')
    }
  })

  it('requests once and waits for a matching event even after an empty acknowledgement', async () => {
    const { complete, client, prediction, update, draft } = fixture()
    complete()
    complete()
    await flushPromises()
    expect(client.request).toHaveBeenCalledExactlyOnceWith('thread/prediction/request', {
      threadId: 'thread', sourceTurnId: 'one'
    })
    update(undefined, 'other')
    update(undefined, 'one', 'other')
    expect(prediction.suggestion.value).toBe('')
    update()
    expect(prediction.suggestion.value).toBe('다음 단계')
    expect(draft.value).toBe('')
    prediction.accept()
    expect(draft.value).toBe('다음 단계')
    expect(prediction.suggestion.value).toBe('')
    draft.value += ' 수정'
    update()
    expect(draft.value).toBe('다음 단계 수정')
    expect(client.request).toHaveBeenCalledTimes(1)
  })

  it('keeps IME, modified keys and Enter on the normal composer path', async () => {
    const { complete, update, draft, prediction } = fixture()
    complete()
    await flushPromises()
    update()
    const handleEnter = vi.fn()
    for (const init of [
      { key: 'Tab', isComposing: true }, { key: 'Escape', keyCode: 229 },
      { key: 'Tab', shiftKey: true }, { key: 'Enter' }, { key: 'Tab' }
    ]) {
      const event = new KeyboardEvent('keydown', { ...init, cancelable: true })
      routePromptKeydownCapture(event, {
        handleNavigation: prediction.handleKeydown, handleEnterCapture: vi.fn(), handleEnter
      })
      expect(event.defaultPrevented).toBe(init.key === 'Tab' && !init.shiftKey && !init.isComposing)
    }
    expect(handleEnter).toHaveBeenCalledTimes(1)
    expect(draft.value).toBe('다음 단계')
  })

  it('dismisses with Escape and ignores duplicate updates', async () => {
    const { complete, update, draft, prediction } = fixture()
    complete()
    await flushPromises()
    update()
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    prediction.handleKeydown(event)
    update()
    expect(event.defaultPrevented).toBe(true)
    expect(prediction.suggestion.value).toBe('')
    expect(draft.value).toBe('')
  })

  it.each(['edit', 'blocked', 'turn', 'route', 'thread', 'disconnect', 'opt-out'])(
    'discards late events after %s even if the draft becomes eligible again', async reason => {
      const { prediction, start, complete, draft, route, threadId, blocked, update } = fixture()
      start('one')
      complete()
      await flushPromises()
      if (reason === 'edit') {
        draft.value = ' '
        draft.value = ''
      } else if (reason === 'blocked') {
        blocked.value = true
        blocked.value = false
      } else if (reason === 'turn') {
        start('two')
        complete('one')
      } else if (reason === 'route') route.value = '/elsewhere'
      else if (reason === 'thread') threadId.value = 'other'
      else if (reason === 'disconnect') {
        prediction.setConnection(null)
        prediction.setConnection(connection())
        prediction.optedIn.value = true
      } else prediction.optedIn.value = false
      update()
      await flushPromises()
      expect(prediction.suggestion.value).toBe('')
    }
  )

  it('gives pending queue input priority before issuing a request', async () => {
    const { complete, blocked, waitForQueue, client } = fixture()
    waitForQueue.mockImplementationOnce(async () => { blocked.value = true })
    complete()
    await flushPromises()
    expect(client.request).not.toHaveBeenCalled()
  })

  it.each([
    { type: 'failed' }, { type: 'completed', text: null }, { type: 'completed', text: '  ' }
  ] satisfies ThreadPredictionResult[])('treats $type without usable text as terminal', async result => {
    const { prediction, complete, update } = fixture()
    complete()
    await flushPromises()
    update(result)
    update()
    expect(prediction.suggestion.value).toBe('')
  })

  it('waits for acknowledgement when an event arrives first and suppresses a failed request', async () => {
    const { complete, prediction, update, client } = fixture()
    const { promise, reject } = Promise.withResolvers<void>()
    client.request.mockReturnValueOnce(promise)
    complete()
    await flushPromises()
    update()
    expect(prediction.suggestion.value).toBe('')
    reject(new Error('unavailable'))
    await flushPromises()
    expect(prediction.suggestion.value).toBe('')
    expect(prediction.supported.value).toBe(true)
  })

  it('disables method-not-found for this handshake, then rechecks a fresh backend', async () => {
    const { complete, prediction, client, update } = fixture()
    client.request.mockRejectedValueOnce(Object.assign(new Error('not implemented yet'), { code: -32601 }))
    complete()
    await flushPromises()
    prediction.setConnection(client)
    expect(prediction.supported.value).toBe(false)
    complete('two')
    expect(client.request).toHaveBeenCalledTimes(1)
    const next = connection()
    prediction.setConnection(next)
    expect(prediction.supported.value).toBe(true)
    expect(prediction.optedIn.value).toBe(false)
    prediction.optedIn.value = true
    complete('three')
    await flushPromises()
    update(undefined, 'three')
    expect(prediction.suggestion.value).toBe('다음 단계')
  })
})
