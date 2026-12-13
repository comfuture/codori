import { ref, shallowRef, watch, type Ref } from 'vue'
import type { CodexRpcClient } from '~~/shared/codex-rpc'
import { VoiceHistory, type VoiceHistorySnapshot } from '~~/shared/voice-history'
import type { RpcWorkspace } from '~~/shared/workspace'

export const useVoiceHistory = (
  workspace: Readonly<Ref<RpcWorkspace>>,
  thread: Readonly<Ref<string | null>>,
  getClient: () => CodexRpcClient
) => {
  const open = ref(false)
  const history = shallowRef<VoiceHistorySnapshot | null>(null)
  const reader = shallowRef<VoiceHistory | null>(null)

  watch([workspace, thread], ([scope, threadId], _, onCleanup) => {
    open.value = false
    history.value = null
    reader.value = null
    if (!scope.id || !threadId) return

    const client = getClient()
    const current = new VoiceHistory(client, threadId, snapshot => { history.value = snapshot })
    reader.value = current
    history.value = current.snapshot()
    const release = client.subscribe(notification => {
      if (notification.method === 'thread/realtime/started' && notification.params.threadId === threadId) {
        current.started(notification.params.realtimeSessionId)
        if (open.value) void current.load()
      }
    })
    let disconnected = false
    const releaseState = client.subscribeConnectionState(state => {
      if (state === 'disconnected') {
        disconnected = true
        current.invalidate()
      } else if (state === 'connected' && disconnected) {
        disconnected = false
        void current.reconnect()
      }
    })
    onCleanup(() => {
      release()
      releaseState()
      current.invalidate()
    })
  }, { immediate: true, flush: 'sync' })

  return {
    open, history, reader,
    show: () => {
      if (!reader.value) return
      open.value = true
      void reader.value.load()
    }
  }
}
