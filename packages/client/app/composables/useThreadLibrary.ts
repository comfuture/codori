import { onScopeDispose, ref, watch, type Ref } from 'vue'
import type { ThreadMemoryReadParams, ThreadMemoryReadResponse } from '~~/shared/generated/codex-app-server/v2'
import { isUnsupportedHistoryMethod } from '~~/shared/thread-history'
import { useThreadAction } from './useThreadActions'
import type { RpcWorkspace } from '~~/shared/workspace'

type MemoryClient = {
  request<T>(method: 'thread/memory/read', params: ThreadMemoryReadParams): Promise<T>
  isConnected(): boolean
}

export type ThreadMemory =
  | { status: 'loading' | 'empty' | 'unavailable' | 'failed' }
  | { status: 'available', summary: string }

export const useThreadLibrary = (
  workspace: Readonly<Ref<RpcWorkspace>>,
  threadId: Readonly<Ref<string | null>>,
  getClient: () => MemoryClient
) => {
  const panel = ref<'memory' | 'resources' | null>(null)
  const memory = ref<ThreadMemory>({ status: 'empty' })
  let generation = 0

  const close = () => {
    generation++
    panel.value = null
    memory.value = { status: 'empty' }
  }

  watch([workspace, threadId], close, { flush: 'sync' })
  onScopeDispose(close)

  const openResources = () => {
    if (!threadId.value || !getClient().isConnected()) return
    close()
    panel.value = 'resources'
  }

  const readMemory = async () => {
    const id = threadId.value
    if (!id) return
    const client = getClient()
    if (!client.isConnected()) return
    const version = ++generation
    panel.value = 'memory'
    memory.value = { status: 'loading' }
    try {
      const result = await client.request<ThreadMemoryReadResponse>('thread/memory/read', { threadId: id })
      if (version !== generation) return
      memory.value = result.summary?.trim()
        ? { status: 'available', summary: result.summary }
        : { status: 'empty' }
    } catch (error) {
      if (version !== generation) return
      // RPC errors may contain private context. Keep only the outcome.
      memory.value = { status: isUnsupportedHistoryMethod(error) ? 'unavailable' : 'failed' }
    }
  }

  useThreadAction(workspace, {
    id: 'thread-memory',
    label: 'Thread memory',
    icon: 'i-lucide-brain',
    disabled: () => !threadId.value,
    onSelect: readMemory
  })

  useThreadAction(workspace, {
    id: 'thread-resources',
    label: 'Thread resources',
    icon: 'i-lucide-library',
    disabled: () => !threadId.value,
    onSelect: openResources
  })

  return { panel, memory, readMemory, openResources, close }
}
