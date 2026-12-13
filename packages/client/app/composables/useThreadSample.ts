import { useSessionStorage } from '@vueuse/core'
import { computed, onScopeDispose, reactive, ref, watch, type Ref } from 'vue'
import {
  notificationThreadId, notificationTurnId,
  type CodexRpcClient, type CodexRpcNotification
} from '~~/shared/codex-rpc'
import type { Thread, ThreadSampleParams, ThreadSampleResponse } from '~~/shared/generated/codex-app-server/v2'

export const useSideQuestionExperiment = () =>
  useSessionStorage('codori:side-questions:experimental', false, { writeDefaults: false })

type SampleClient = Pick<CodexRpcClient, 'requestScoped' | 'getInitializeResponse' | 'isConnected'>
type Source = { threadId: string, expectedTurnId: string, running: boolean }

// initialize has no per-method capability list. Fail closed on older or unknown servers.
const supportsSampling = (agent?: string) => {
  const version = agent?.match(/\/(\d+)\.(\d+)\.(\d+)\b/)
  if (!version) return false
  const [, major, minor, patch] = version
  return Number(major) > 0 || Number(minor) > 177 || (Number(minor) === 177 && Number(patch) >= 4)
}

const usageLabel = (response: ThreadSampleResponse) => [
  response.inputTokens != null && `${response.inputTokens} input`,
  response.cachedInputTokens != null && `${response.cachedInputTokens} cached`,
  response.outputTokens != null && `${response.outputTokens} output`
].filter(Boolean).join(' · ')

export function useThreadSample(
  threadId: Readonly<Ref<string | null>>,
  enabled: Readonly<Ref<boolean>>,
  getClient: () => SampleClient
) {
  const root = ref<string | null>(null)
  const latest = ref<Source | null>(null)
  const source = ref<Source | null>(null)
  const unsupported = ref(false)
  const pending = ref(false)
  const text = ref('')
  const error = ref('')
  const usage = ref('')
  let request: AbortController | null = null

  const visible = computed(() => enabled.value && !unsupported.value
    && !!latest.value && latest.value.threadId === threadId.value && root.value === threadId.value)

  function cancel() {
    request?.abort()
    request = null
    pending.value = false
    text.value = ''
    error.value = ''
    usage.value = ''
  }

  function close() {
    cancel()
    source.value = null
  }

  function reset() {
    close()
    root.value = null
    latest.value = null
  }

  watch([threadId, enabled], reset, { flush: 'sync' })
  onScopeDispose(reset)

  function sync(thread: Thread, current = true) {
    if (!enabled.value || thread.id !== threadId.value) return
    const agent = getClient().getInitializeResponse()?.userAgent
    if (!supportsSampling(agent) || thread.ephemeral !== false || thread.parentThreadId
      || thread.attachedToThreadId || (thread.source && typeof thread.source === 'object' && 'subAgent' in thread.source)
      || !['idle', 'active'].includes(thread.status?.type)) {
      reset()
      return
    }
    root.value = thread.id
    if (!current && latest.value) return
    const turn = thread.turns.at(-1)
    latest.value = turn?.id
      ? { threadId: thread.id, expectedTurnId: turn.id, running: turn.status === 'inProgress' }
      : null
  }

  function handleNotification(notification: CodexRpcNotification) {
    if (notification.method === 'account/updated') {
      reset()
      return
    }
    if (!enabled.value || (notification.method !== 'turn/started'
      && notification.method !== 'turn/completed' && notification.method !== 'turn/failed')) return
    if (notificationThreadId(notification) !== threadId.value) return
    const id = notificationTurnId(notification)
    if (!id || !threadId.value) return
    if (notification.method === 'turn/started') {
      latest.value = { threadId: threadId.value, expectedTurnId: id, running: true }
    } else if (!latest.value || latest.value.expectedTurnId === id) {
      latest.value = { threadId: threadId.value, expectedTurnId: id, running: false }
    }
  }

  function open() {
    if (visible.value && getClient().isConnected()) source.value = latest.value
  }

  async function ask(question: string, allowRunning: boolean) {
    const snapshot = source.value
    const prompt = question.trim()
    if (!prompt || !snapshot || text.value || pending.value || !visible.value || (snapshot.running && !allowRunning)) return
    cancel()
    if (latest.value?.expectedTurnId !== snapshot.expectedTurnId || !getClient().isConnected()) {
      error.value = 'The thread changed. Reopen Side question to use its latest turn.'
      return
    }

    const controller = new AbortController()
    request = controller
    pending.value = true
    const timeout = setTimeout(() => {
      if (request !== controller) return
      cancel()
      error.value = 'The side question timed out.'
    }, 120_000)
    try {
      const result = await getClient().requestScoped<ThreadSampleResponse>('thread/sample', {
        threadId: snapshot.threadId,
        expectedTurnId: snapshot.expectedTurnId,
        prompt,
        stream: true,
        disableMcp: true,
        allowInProgressTurn: snapshot.running && allowRunning
      } satisfies ThreadSampleParams, {
        signal: controller.signal,
        onNotification: notification => {
          if (request === controller && notification.method === 'thread/sample/textDelta') {
            text.value += notification.params.delta
          }
        }
      })
      if (request !== controller) return
      if (result.sourceTurnId !== snapshot.expectedTurnId) throw new Error('The answer came from a different turn.')
      text.value = result.text?.trim() ? result.text : ''
      usage.value = usageLabel(result)
      if (!text.value) error.value = 'No answer returned. The model may have requested a tool.'
    } catch (caught) {
      if (request !== controller) return
      text.value = ''
      const message = caught instanceof Error ? caught.message : String(caught)
      if ((caught instanceof Error && 'code' in caught && caught.code === -32601)
        || /unknown method|method not found|unknown variant .thread\/sample|requires.*experimental/i.test(message)) {
        unsupported.value = true
        error.value = 'This server does not support side questions.'
      } else {
        error.value = message
      }
    } finally {
      clearTimeout(timeout)
      if (request === controller) {
        pending.value = false
        request = null
      }
    }
  }

  return reactive({ source, visible, pending, text, error, usage, open, close, cancel, ask, sync, reset, handleNotification })
}
