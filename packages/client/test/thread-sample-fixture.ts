import { effectScope, ref, type EffectScope, type Ref } from 'vue'
import { vi, type Mock } from 'vitest'
import { useThreadSample } from '../app/composables/useThreadSample'
import type { CodexRpcClient } from '../shared/codex-rpc'
import type { Thread } from '../shared/generated/codex-app-server/v2'

export const sampleFixture = (options: {
  enabled?: boolean
  agent?: string
  running?: boolean
  thread?: Partial<Thread>
} = {}): {
  threadId: Ref<string | null>
  enabled: Ref<boolean>
  scope: EffectScope
  sample: ReturnType<typeof useThreadSample>
  requestScoped: Mock
  result: PromiseWithResolvers<unknown>
  delta: (text: string) => void
} => {
  const threadId = ref<string | null>('root')
  const enabled = ref(options.enabled ?? true)
  const scope = effectScope()
  const result = Promise.withResolvers<unknown>()
  const requestScoped = vi.fn().mockReturnValue(result.promise)
  const client = {
    requestScoped,
    isConnected: () => true,
    getInitializeResponse: () => ({ userAgent: options.agent ?? '@codori/client/0.177.4 (test)' })
  } as unknown as CodexRpcClient
  const sample = scope.run(() => useThreadSample(threadId, enabled, () => client))!
  sample.sync({
    id: 'root', ephemeral: false, status: { type: 'idle' }, source: 'appServer',
    turns: [{ id: 'turn-1', status: options.running ? 'inProgress' : 'completed' }],
    ...options.thread
  } as Thread)
  sample.open()
  const delta = (text: string) => requestScoped.mock.calls[0]![2].onNotification({
    method: 'thread/sample/textDelta', params: { requestId: 2, delta: text }
  })
  return { threadId, enabled, scope, sample, requestScoped, result, delta }
}
