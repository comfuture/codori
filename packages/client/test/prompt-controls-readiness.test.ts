import { describe, expect, it, vi } from 'vitest'
import {
  hasPromptSubmissionContent,
  resolvePromptControlsReadinessError,
  runAfterPromptControlsReady,
  runThreadHydrationWithoutPromptControlsGate,
  withPromptControlsTimeout
} from '../app/utils/prompt-controls-readiness'
import { createPromptCatalog, threadSelection } from '../app/utils/prompt-catalog'
import { invalidateDefaultCatalogs, useChatSession } from '../app/composables/useChatSession'

type Deferred<Value> = {
  promise: Promise<Value>
  resolve: (value: Value) => void
  reject: (reason?: unknown) => void
}

const deferred = <Value>(): Deferred<Value> => {
  let resolve!: (value: Value) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })

  return { promise, resolve, reject }
}

describe('prompt controls readiness gate', () => {
  it('waits for model/list before starting a projectless first thread and turn', async () => {
    const modelList = deferred<{ data: Array<{ model: string }> }>()
    const request = vi.fn(async (method: 'model/list' | 'thread/start' | 'turn/start') => {
      if (method === 'model/list') {
        return await modelList.promise
      }
      if (method === 'thread/start') {
        return { thread: { id: 'thread-1' } }
      }
      return { turn: { id: 'turn-1' } }
    })

    const firstSubmit = (async () => {
      const thread = await runAfterPromptControlsReady(
        async () => {
          const response = await request('model/list') as { data: Array<{ model: string }> }
          if (response.data.length === 0) {
            throw new Error('No selectable models')
          }
        },
        async () => (await request('thread/start') as { thread: { id: string } }).thread
      )

      await request('turn/start')
      return thread
    })()

    await Promise.resolve()

    expect(request.mock.calls.map(([method]) => method)).toEqual(['model/list'])

    modelList.resolve({ data: [{ model: 'gpt-5.6-sol' }] })

    await expect(firstSubmit).resolves.toEqual({ id: 'thread-1' })
    expect(request.mock.calls.map(([method]) => method)).toEqual([
      'model/list',
      'thread/start',
      'turn/start'
    ])
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('does not start a thread or turn when model/list fails', async () => {
    const request = vi.fn(async (method: 'model/list' | 'thread/start') => {
      if (method === 'model/list') {
        throw new Error('model/list unavailable')
      }
      return { thread: { id: 'thread-1' } }
    })

    await expect(runAfterPromptControlsReady(
      async () => {
        await request('model/list')
      },
      async () => await request('thread/start')
    )).rejects.toThrow('model/list unavailable')

    expect(request.mock.calls.map(([method]) => method)).toEqual(['model/list'])
  })

  it('hydrates an existing transcript without waiting for prompt controls', async () => {
    const promptControls = deferred<void>()
    const hydrateThread = vi.fn(async () => ({ threadId: 'thread-1' }))
    const load = vi.fn(async () => await promptControls.promise)
    const hydration = runThreadHydrationWithoutPromptControlsGate(hydrateThread, load)
    expect(load).not.toHaveBeenCalled()

    await expect(hydration).resolves.toEqual({
      threadId: 'thread-1'
    })
    expect(hydrateThread).toHaveBeenCalledOnce()
    expect(load).toHaveBeenCalledWith({ threadId: 'thread-1' })

    promptControls.resolve()
  })

  it('keeps a prompt-control failure out of existing transcript hydration', async () => {
    await expect(runThreadHydrationWithoutPromptControlsGate(
      async () => ({ threadId: 'thread-1' }),
      async () => {
        throw new Error('model/list unavailable')
      }
    )).resolves.toEqual({ threadId: 'thread-1' })
  })

  it('keeps empty submissions out of prompt-control loading', () => {
    expect(hasPromptSubmissionContent('   ', 0)).toBe(false)
    expect(hasPromptSubmissionContent('hello', 0)).toBe(true)
    expect(hasPromptSubmissionContent('', 1)).toBe(true)
  })

  it('provides a visible fallback when a loaded selection becomes invalid', () => {
    expect(resolvePromptControlsReadinessError(null)).toBe(
      'A valid app-server model selection is required.'
    )
    expect(resolvePromptControlsReadinessError('Models are unavailable')).toBe(
      'Models are unavailable'
    )
  })

  it('releases the submission gate when model/list never responds', async () => {
    const startThread = vi.fn()

    await expect(runAfterPromptControlsReady(
      async () => await withPromptControlsTimeout(
        new Promise<never>(() => {}),
        'model list',
        1
      ),
      startThread
    )).rejects.toThrow('Timed out waiting for Codex app-server model list.')

    expect(startThread).not.toHaveBeenCalled()
  })
})

describe('provider-scoped prompt catalogs', () => {
  const thread = { id: 'saved', modelProvider: 'a', model: 'a2', reasoningEffort: 'high' } as const
  const saved = threadSelection(thread, null, 'fast')
  const clientFor = (request: (method: string, params: unknown) => Promise<unknown>) => ({
    request: async <T>(method: string, params?: unknown) => await request(method, params) as T
  })
  const prepare = (client: ReturnType<typeof clientFor>) => async () => ({ client, cwd: null })

  it('reads every page with the original provider and clears only draft catalogs on a default change', async () => {
    let provider = 'a'
    const request = vi.fn(async (method, params) => {
      if (method === 'config/read') return { config: { model: 'a2', model_reasoning_effort: 'high', service_tier: 'fast' } }
      const id = params.modelProvider ?? provider
      if (!params.cursor) return { data: [{ model: id + '1' }], nextCursor: 'page 2' }
      return {
        data: [{
          model: id + '2', isDefault: true,
          supportedReasoningEfforts: id === 'a' ? ['high'] : ['medium'],
          serviceTiers: id === 'a' ? [{ id: 'fast', name: 'Fast' }] : []
        }]
      }
    })
    const client = clientFor(request)
    const resumed = useChatSession('project:resumed-183')
    const draft = useChatSession('project:draft-183')
    resumed.promptCatalog.reset(saved)
    await resumed.promptCatalog.load(client, prepare(client))
    await draft.promptCatalog.load(client, prepare(client))
    provider = 'b'
    invalidateDefaultCatalogs()
    expect(resumed.selectedModel.value).toBe('a2')
    expect(resumed.selectedEffort.value).toBe('high')
    expect(resumed.selectedServiceTier.value).toBe('fast')
    expect(draft.promptControlsLoaded.value).toBe(false)
    await draft.promptCatalog.load(client, prepare(client))
    expect(draft.availableModels.value.map(m => m.model)).toEqual(['b1', 'b2'])
    expect(draft.selectedModel.value).toBe('b2')
    expect(draft.selectedEffort.value).toBe('medium')
    expect(draft.selectedServiceTier.value).toBeNull()
    const pages = request.mock.calls.filter(([method]) => method === 'model/list').map(([, params]) => params)
    expect(pages.map(p => [p.modelProvider, p.cursor])).toEqual([
      ['a', null], ['a', 'page 2'], [undefined, null], [undefined, 'page 2'], [undefined, null], [undefined, 'page 2']
    ])
    for (const params of pages.slice(2)) expect(params).not.toHaveProperty('modelProvider')
  })

  it.each(['provider', 'runtime', 'default'])('discards late results after a %s change', async (change) => {
    const first = deferred<unknown>()
    const late = vi.fn(async () => await first.promise)
    const catalog = createPromptCatalog()
    const next = { data: [{ model: 'b1' }] }
    const client = clientFor(async (method) => {
      if (method === 'config/read') return {}
      return late.mock.calls.length ? next : late()
    })
    if (change === 'provider') catalog.promptCatalog.reset(saved)
    const initial = catalog.promptCatalog.load(client, prepare(client))
    await vi.waitFor(() => expect(late).toHaveBeenCalledOnce())
    if (change === 'provider') catalog.promptCatalog.reset({ ...saved, modelProvider: 'b' })
    if (change === 'default') catalog.promptCatalog.invalidateDefault()
    const current = change === 'runtime' ? clientFor(async () => next) : client
    await catalog.promptCatalog.load(current, prepare(current))
    first.resolve({ data: [{ model: 'a1' }], nextCursor: 'ignored' })
    await expect(initial).rejects.toThrow('catalog changed')
    expect(catalog.selectedModel.value).toBe('b1')
    expect(catalog.promptControlsError.value).toBeNull()
    expect(catalog.promptControlsLoading.value).toBe(false)
  })

  it('uses the resume provider, blocks failures and only retries explicitly with the same selector', async () => {
    const catalog = createPromptCatalog()
    catalog.promptCatalog.reset(threadSelection(thread, { ...thread, modelProvider: 'b', serviceTier: null }, null))
    const request = vi.fn(async (method, params) => {
      if (method === 'config/read') return {}
      expect(params.modelProvider).toBe('b')
      throw new Error('restart Codex: secret')
    })
    const client = clientFor(request)
    const load = (force = false) => catalog.promptCatalog.load(client, prepare(client), force)
    await expect(load()).rejects.toThrow('Restart Codex')
    await expect(load()).rejects.toThrow('Restart Codex')
    expect(request.mock.calls.filter(([m]) => m === 'model/list')).toHaveLength(1)
    await expect(load(true)).rejects.toThrow('Restart Codex')
    expect(catalog.promptControlsError.value).not.toContain('secret')
    expect(catalog.promptControlsLoaded.value).toBe(false)
    expect(request.mock.calls.filter(([m]) => m === 'model/list')).toHaveLength(2)
  })
})
