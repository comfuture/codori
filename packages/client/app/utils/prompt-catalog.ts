import { ref } from 'vue'
import {
  coercePromptSelection,
  isPromptSelectionValid,
  normalizeConfigDefaults,
  normalizeModelList,
  parseModelListPage,
  resolveSelectedServiceTier,
  visibleModelOptions,
  type ModelOption
} from '~~/shared/chat-prompt-controls'
import type { CodexRpcClient } from '~~/shared/codex-rpc'
import type { ReasoningEffort } from '~~/shared/generated/codex-app-server/ReasoningEffort'
import type { ModelListParams } from '~~/shared/generated/codex-app-server/v2/ModelListParams'
import type { ConfigReadParams } from '~~/shared/generated/codex-app-server/v2/ConfigReadParams'
import type { Thread } from '~~/shared/generated/codex-app-server/v2/Thread'
import type { ThreadResumeResponse } from '~~/shared/generated/codex-app-server/v2/ThreadResumeResponse'
import { providerErrorMessage } from '~~/shared/model-provider'
import { withPromptControlsTimeout } from './prompt-controls-readiness'

type Client = Pick<CodexRpcClient, 'request'>
type Runtime = { client: Client, cwd: string | null }
type ThreadSelection = {
  threadId: string
  modelProvider: string | null
  model: string | null
  effort: ReasoningEffort | null
  serviceTier: string | null
}

export const threadSelection = (
  thread: Pick<Thread, 'id' | 'modelProvider' | 'model' | 'reasoningEffort'>,
  resume: (Pick<ThreadResumeResponse, 'modelProvider' | 'model' | 'reasoningEffort' | 'serviceTier'> & {
    thread?: Pick<Thread, 'modelProvider'>
  }) | null,
  serviceTier: string | null
): ThreadSelection => ({
  threadId: thread.id,
  modelProvider: resume?.modelProvider || resume?.thread?.modelProvider || thread.modelProvider || null,
  model: resume?.model ?? thread.model,
  effort: resume?.reasoningEffort ?? thread.reasoningEffort,
  serviceTier: resume ? resume.serviceTier : serviceTier
})

const readModels = async (client: Client, modelProvider: string | null, current: () => boolean) => {
  const models: unknown[] = []
  const seenCursors = new Set<string>()
  let cursor: string | null = null
  do {
    const page = parseModelListPage(await client.request('model/list', {
      ...(modelProvider ? { modelProvider } : {}),
      cursor,
      limit: 100,
      includeHidden: false
    } satisfies ModelListParams))
    if (!current()) break
    models.push(...page.data)
    cursor = page.nextCursor
    if (cursor && seenCursors.has(cursor)) throw new Error('Repeated model cursor.')
    if (cursor) seenCursors.add(cursor)
  } while (cursor)
  return visibleModelOptions(normalizeModelList(models))
}

// Owned by the session, so replacing a workspace component cannot give an
// earlier request ownership of the new component's loading or error state.
export const createPromptCatalog = () => {
  const promptControlsLoaded = ref(false)
  const promptControlsLoading = ref(false)
  const promptControlsError = ref<string | null>(null)
  const availableModels = ref<ModelOption[]>([])
  const selectedModel = ref('')
  const selectedEffort = ref<ReasoningEffort>('medium')
  const selectedServiceTier = ref<string | null>(null)
  const modelContextWindow = ref<number | null>(null)

  let selection: ThreadSelection | null = null
  let client: Client | null = null
  let generation = 0
  let pending: Promise<void> | null = null

  const reset = (next: ThreadSelection | null = null) => {
    generation++
    pending = null
    client = null
    selection = next
    promptControlsLoaded.value = false
    promptControlsLoading.value = false
    promptControlsError.value = null
    availableModels.value = []
    selectedModel.value = ''
    selectedEffort.value = 'medium'
    selectedServiceTier.value = null
    modelContextWindow.value = null
  }

  const load = async (
    runtime: Client | null,
    prepare: () => Promise<Runtime>,
    force = false
  ) => {
    if (client && runtime !== client) reset(selection)
    if (pending) return pending
    if (promptControlsLoaded.value) return
    if (!force && promptControlsError.value) throw new Error(promptControlsError.value)

    const version = ++generation
    const current = () => generation === version && promptControlsLoading.value
    client = runtime
    promptControlsLoading.value = true
    promptControlsError.value = null
    const read = async () => {
      const ready = await prepare()
      if (!current()) return
      if (runtime && runtime !== ready.client) throw new Error('The runtime changed.')
      client = ready.client
      const [models, config] = await Promise.all([
        withPromptControlsTimeout(readModels(client, selection?.modelProvider ?? null, current), 'model list'),
        withPromptControlsTimeout(client.request('config/read', {
          includeLayers: false, cwd: ready.cwd
        } satisfies ConfigReadParams), 'configuration', 5_000).catch(() => null)
      ])
      if (!current()) return

      const defaults = normalizeConfigDefaults(config)
      const preferred = selection ?? defaults
      const { model, effort } = coercePromptSelection(models, preferred.model, preferred.effort ?? selectedEffort.value)
      const tier = resolveSelectedServiceTier(models, model, preferred.serviceTier)
      if (!isPromptSelectionValid(models, model, effort, tier)) {
        throw new Error('No selectable models.')
      }
      availableModels.value = models
      selectedModel.value = model
      selectedEffort.value = effort
      selectedServiceTier.value = tier
      modelContextWindow.value = defaults.contextWindow
      promptControlsLoaded.value = true
    }
    pending = (async () => {
      try {
        await read()
      } catch (error) {
        if (current()) {
          promptControlsError.value = providerErrorMessage(error) ?? 'Models are unavailable. Check the host and try again.'
        }
      } finally {
        if (current()) {
          pending = null
          promptControlsLoading.value = false
        }
      }
      if (generation !== version) throw new Error('The model catalog changed.')
      // Never propagate a raw RPC failure (even as a nested error cause).
      if (promptControlsError.value) throw new Error(promptControlsError.value)
    })()
    return pending
  }

  return {
    promptControlsLoaded, promptControlsLoading, promptControlsError,
    availableModels, selectedModel, selectedEffort, selectedServiceTier, modelContextWindow,
    promptCatalog: {
      load,
      reset,
      bindStartedThread: (next: ThreadSelection) => { selection = next },
      matchesThread: (id: string) => selection?.threadId === id,
      resetDraft: () => { if (selection) reset() },
      invalidateDefault: () => { if (!selection) reset() }
    }
  }
}
