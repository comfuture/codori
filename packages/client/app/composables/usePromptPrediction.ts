import { ref, watch, type Ref } from 'vue'
import type { CodexRpcClient, CodexRpcNotification } from '~~/shared/codex-rpc'
import type { InitializeResponse } from '~~/shared/generated/codex-app-server/InitializeResponse'
import type {
  ThreadPredictionRequestParams,
  ThreadPredictionRequestResponse,
  ThreadPredictionUpdatedNotification
} from '~~/shared/generated/codex-app-server/v2'

// No verified implementation yet. See docs/prompt-predictions.md before enabling.
export const supportsPromptPrediction: (backend: InitializeResponse) => boolean = () => false

type PredictionClient = Pick<CodexRpcClient, 'request' | 'getInitializeResponse'>
type PredictionOptions = {
  threadId: Readonly<Ref<string | null>>
  route: () => string
  blocked: () => boolean
  waitForQueue: () => Promise<void>
  applyDraft: (text: string) => void
  supports?: typeof supportsPromptPrediction
}

type Prediction = {
  params: ThreadPredictionRequestParams
  stage: 'checking' | 'requested' | 'acknowledged'
  result?: ThreadPredictionUpdatedNotification['result']
}

// A workspace client can outlive its view. A new handshake has a new identity.
const unsupportedConnections = new WeakSet<InitializeResponse>()

export const usePromptPrediction = (options: PredictionOptions) => {
  const supported = ref(false)
  const optedIn = ref(false)
  const suggestion = ref('')
  let client: PredictionClient | null = null
  let pending: Prediction | null = null
  let startedTurn: string | null = null
  let completedTurn: string | null = null

  const dismiss = () => {
    pending = null
    suggestion.value = ''
  }

  const reset = () => {
    dismiss()
    startedTurn = null
    completedTurn = null
  }

  const setConnection = (next: PredictionClient | null) => {
    reset()
    client = next
    const backend = next?.getInitializeResponse()
    supported.value = Boolean(backend && !unsupportedConnections.has(backend)
      && (options.supports ?? supportsPromptPrediction)(backend))
    optedIn.value = false
  }

  watch([options.threadId, options.route], reset, { flush: 'sync' })
  watch(() => optedIn.value && !options.blocked(), allowed => {
    if (!allowed) dismiss()
  }, { flush: 'sync' })

  const publish = (prediction: Prediction) => {
    if (pending !== prediction || prediction.stage !== 'acknowledged' || !prediction.result) return
    const result = prediction.result
    pending = null
    if (!options.blocked() && result.type === 'completed' && typeof result.text === 'string') {
      suggestion.value = result.text.trim()
    }
  }

  const request = async (connection: PredictionClient, params: ThreadPredictionRequestParams) => {
    const backend = connection.getInitializeResponse()
    if (!backend) return
    const prediction: Prediction = { params, stage: 'checking' }
    pending = prediction
    try {
      // The queue refresh starts on the same completion notification.
      await options.waitForQueue()
      if (pending !== prediction || options.blocked()) return
      prediction.stage = 'requested'
      await connection.request<ThreadPredictionRequestResponse>('thread/prediction/request', params)
      prediction.stage = 'acknowledged'
      publish(prediction)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === -32601) {
        unsupportedConnections.add(backend)
        if (client?.getInitializeResponse() === backend) setConnection(null)
      }
      if (pending === prediction) dismiss()
    }
  }

  const handleNotification = (notification: CodexRpcNotification) => {
    if (!supported.value || !client) return
    if (notification.method === 'thread/prediction/updated') {
      const update = notification.params
      if (!pending || pending.stage === 'checking' || pending.result || update?.threadId !== pending.params.threadId
        || update.sourceTurnId !== pending.params.sourceTurnId) return
      pending.result = update.result
      publish(pending)
      return
    }

    if (notification.method === 'thread/queue/changed' && notification.params.threadId === options.threadId.value) {
      dismiss()
      return
    }
    if (notification.method !== 'turn/started' && notification.method !== 'turn/completed') return
    const { threadId, turn } = notification.params
    if (!threadId || threadId !== options.threadId.value || !turn?.id) return
    if (notification.method === 'turn/started') {
      dismiss()
      startedTurn = turn.id
      return
    }
    if ((startedTurn && startedTurn !== turn.id) || completedTurn === turn.id) return
    completedTurn = turn.id
    dismiss()
    if (turn.status === 'completed' && optedIn.value && !options.blocked()) {
      void request(client, { threadId, sourceTurnId: turn.id })
    }
  }

  const accept = () => {
    const text = suggestion.value
    dismiss()
    if (text && !options.blocked()) options.applyDraft(text)
  }

  const handleKeydown = (event: KeyboardEvent) => {
    if (!suggestion.value || options.blocked() || event.defaultPrevented
      || event.isComposing || event.keyCode === 229
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || (event.key !== 'Tab' && event.key !== 'Escape')) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Tab') accept()
    else dismiss()
  }

  return { supported, optedIn, suggestion, setConnection, handleNotification, handleKeydown, accept, dismiss }
}
