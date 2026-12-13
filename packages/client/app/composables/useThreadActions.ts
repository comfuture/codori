import { computed, inject, provide, shallowReactive, watch, type InjectionKey, type Ref } from 'vue'
import { workspaceKey, type RpcWorkspace } from '~~/shared/workspace'

type ThreadAction = {
  id: string
  label: string
  icon: string
  onSelect: () => void
  disabled?: () => boolean
  visible?: () => boolean
}

type Registration = { workspace: string, action: ThreadAction }
const registryKey: InjectionKey<Set<Registration>> = Symbol('thread-actions')

// Scope callbacks to the shell that owns the header, including during route transitions.
export const provideThreadActions = (workspace: Readonly<Ref<RpcWorkspace | null>>) => {
  const registrations = shallowReactive(new Set<Registration>())
  provide(registryKey, registrations)
  return computed(() => {
    const key = workspace.value && workspaceKey(workspace.value)
    const actions = new Map<string, ThreadAction>()
    for (const entry of registrations) {
      if (entry.workspace === key) actions.set(entry.action.id, entry.action)
    }
    return [...actions.values()]
      .filter(action => action.visible?.() !== false)
      .map(action => ({
        label: action.label,
        icon: action.icon,
        disabled: action.disabled?.() ?? false,
        onSelect: action.onSelect
      }))
  })
}

export const useThreadAction = (workspace: Readonly<Ref<RpcWorkspace>>, action: ThreadAction): void => {
  const registry = inject(registryKey, null)
  if (!registry) return
  watch(() => workspaceKey(workspace.value), (key, _, onCleanup) => {
    const entry = { workspace: key, action }
    registry.add(entry)
    onCleanup(() => registry.delete(entry))
  }, { immediate: true, flush: 'sync' })
}
