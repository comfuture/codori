<script setup lang="ts">
import { useRouter, useRuntimeConfig } from '#imports'
import { useToast } from '@nuxt/ui/composables'
import { startImplementationThread, submitApprovedPlan } from '../utils/implement-plan'
import { approvedPlanError, completedPlan } from '~~/shared/plan-implementation-prompt'
import { branchThread } from '../utils/branch-thread'
import { createThreadDestination, supportsNewThreads } from '../utils/thread-destination'
import { $fetch } from 'ofetch'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch
} from 'vue'
import LocalFileViewerModal from './LocalFileViewerModal.vue'
import ThreadResources from './ThreadResources.vue'
import ThreadLibraryDrawer from './ThreadLibraryDrawer.vue'
import { useThreadLibrary } from '../composables/useThreadLibrary'
import GoalDrawer from './GoalDrawer.vue'
import MessageContent from './MessageContent.vue'
import PlanTaskListPanel from './PlanTaskListPanel.vue'
import PlanImplementationPromptDrawer from './PlanImplementationPromptDrawer.vue'
import ReviewStartDrawer from './ReviewStartDrawer.vue'
import PendingUserRequestDrawer from './PendingUserRequestDrawer.vue'
import ThreadSamplePanel from './ThreadSamplePanel.vue'
import { useSideQuestionExperiment, useThreadSample } from '../composables/useThreadSample'
import ThreadQueuePanel from './ThreadQueuePanel.vue'
import UsageStatusModal from './UsageStatusModal.vue'
import ComposerSubmitControls from './ComposerSubmitControls.vue'
import VoiceHistoryPanel from './VoiceHistoryPanel.vue'
import { useVoiceHistory } from '../composables/useVoiceHistory'
import VoiceComposerControls from './VoiceComposerControls.vue'
import WorkspaceBranchControl from './WorkspaceBranchControl.vue'
import WorkspaceTerminalSurface from './WorkspaceTerminalSurface.vue'
import {
  reconcileOptimisticUserMessage,
  removeChatMessage,
  removePendingUserMessageId,
  resolvePendingUserMessageId,
  resolveTurnSubmissionMethod,
  shouldAdvanceLiveStreamTurn,
  shouldApplyNotificationToCurrentTurn,
  shouldSubmitViaTurnSteer,
  shouldAwaitThreadHydration,
  shouldSkipAutoRedirectThreadHydration,
  shouldRetrySteerWithTurnStart,
  shouldIgnoreNotificationAfterInterrupt,
  shouldApplyNotificationWithoutTurnId
} from '../utils/chat-turn-engagement'
import { threadSelection } from '../utils/prompt-catalog'
import { isFocusWithinContainer } from '../utils/slash-prompt-focus'
import {
  resolveRealtimeVoiceHandoffAction,
  shouldDisposeRealtimeVoiceOnPageHide,
  shouldHandoffRealtimeVoiceConnect
} from '../utils/realtime-voice-handoff'
import {
  hasPromptSubmissionContent,
  resolvePromptControlsReadinessError,
  runAfterPromptControlsReady,
  runThreadHydrationWithoutPromptControlsGate,
  withPromptControlsTimeout
} from '../utils/prompt-controls-readiness'
import {
  shouldLoadEarlier,
  resolveChatScrollPinnedState,
  type ChatScrollMetrics
} from '../utils/chat-scroll'
import {
  createThreadReactivationRecoveryCoordinator,
  hydrateThreadView,
  pendingHistoryNotifications,
  isConstrainedBrowserRequiringDeferredSync,
  isActiveTurnStatus,
  recoverThreadAfterReactivation,
  resolveHydratedActiveTurn,
  resolveThreadReactivationDelay,
  shouldAttemptThreadReactivationSync,
  type ThreadReactivationReason
} from '../utils/thread-reactivation'
import ThreadFind from './ThreadFind.vue'
import { isTranscriptFind } from '../utils/thread-find'
import { useThreadAction } from '../composables/useThreadActions'
import type { ThreadSearchOccurrence, ThreadSearchOccurrencesParams, ThreadSearchOccurrencesResponse } from '~~/shared/generated/codex-app-server/v2'
import { useVisibleReceipt } from '../composables/useVisibleReceipt'
import { useTranscriptHistory } from '../composables/useTranscriptHistory'
import { provideDeferredToolOutput } from '../composables/useDeferredToolOutput'
import type { HistorySnapshot } from '~~/shared/thread-history'
import { useChatAttachments, type DraftAttachment } from '../composables/useChatAttachments'
import { usePromptPrediction } from '../composables/usePromptPrediction'
import { useComposerHighlights } from '../composables/useComposerHighlights'
import { useChatGoalWorkflow } from '../composables/useChatGoalWorkflow'
import { useChatPlanWorkflow } from '../composables/useChatPlanWorkflow'
import { useChatReviewWorkflow } from '../composables/useChatReviewWorkflow'
import { useSubagentPanelsController } from '../composables/useSubagentPanelsController'
import { useThreadQueue } from '../composables/useThreadQueue'
import {
  promotePendingUserRequestSessions,
  usePendingUserRequest
} from '../composables/usePendingUserRequest'
import {
  promoteChatSession,
  isChatTurnActive,
  useChatSession,
  type LiveStream
} from '../composables/useChatSession'
import { useThreadDraft } from '../composables/useThreadDraft'
import { useChats } from '../composables/useChats'
import { useProjects } from '../composables/useProjects'
import { useRpc } from '../composables/useRpc'
import { useChatSubmitGuard } from '../composables/useChatSubmitGuard'
import { useAsyncUserQuestions, type AsyncUserAnswer } from '../composables/useAsyncUserQuestions'
import { useWorkspaceGitBranch } from '../composables/useWorkspaceGitBranch'
import { useWorkspaceTerminalSurface } from '../composables/useWorkspaceTerminalSurface'
import {
  isRealtimeVoiceActiveElsewhere,
  promoteSharedRealtimeConversation,
  useSharedRealtimeConversation
} from '../composables/useSharedRealtimeConversation'
import {
  useRealtimeVoicePreference,
  useRealtimeVoicePromptPreference
} from '../composables/useRealtimeVoicePreference'
import {
  resolveConfiguredRealtimeVoicePrompt,
  resolveRealtimeVoiceOverride,
  resolveRealtimeVoiceStartPrompt
} from '~~/shared/realtime-voice-settings'
import { useRealtimeVoiceCapabilityLifecycle } from '../composables/useRealtimeVoiceCapabilityLifecycle'
import { rememberRealtimeVoiceWorkspaceContext } from '../composables/useRealtimeVoiceWorkspaceContext'
import { sortSidebarProjects } from '../utils/project-sidebar-order'
import {
  promoteThreadSummaries,
  normalizeThreadTitleCandidate,
  resolveThreadSummaryTitle,
  useThreadSummaries
} from '../composables/useThreadSummaries'
import {
  hasVisibleAssistantOutputAfterLatestUserMessage,
  resolveChatMessagesStatus,
  shouldAwaitAssistantOutput
} from '../utils/chat-messages-status'
import { chatTranscriptRootClass } from '../utils/chat-transcript-density'
import { routePromptKeydownCapture } from '../utils/prompt-keydown'
import {
  ITEM_PART,
  canDisplayAgentMessage,
  eventToMessage,
  findLatestCompletedPlanTurnId,
  findLatestPlanTurnId,
  findSourceRow,
  markBranchPoint,
  hasAssistantTextMessageWithTextInLatestTurn,
  isSubagentActiveStatus,
  itemToMessages,
  removeSyntheticReviewOutputMessagesInLatestTurn,
  replaceStreamingMessage,
  upsertStreamingMessage,
  type ChatMessage,
  type ChatPart,
  type ItemData,
  type WebSearchStatus
} from '~~/shared/codex-chat'
import {
  createFallbackCommandItemData,
  createFallbackFileChangeItemData,
  createFallbackMcpToolItemData,
  reduceToolItemDataNotification
} from '~~/shared/tool-items'
import { buildTurnStartInput, type PersistedProjectAttachment } from '~~/shared/chat-attachments'
import {
  createThreadQueueClientMessageId,
  startObservedThreadQueueSubmission,
  validateTextThreadQueueDraft
} from '~~/shared/thread-queue'
import {
  type CollaborationMode
} from '~~/shared/collaboration-mode'
import type { ConfigReadParams } from '~~/shared/generated/codex-app-server/v2/ConfigReadParams'
import type { ConfigReadResponse } from '~~/shared/generated/codex-app-server/v2/ConfigReadResponse'
import type { Thread } from '~~/shared/generated/codex-app-server/v2/Thread'
import type { ThreadItem } from '~~/shared/generated/codex-app-server/v2/ThreadItem'
import type { ThreadResumeParams } from '~~/shared/generated/codex-app-server/v2/ThreadResumeParams'
import type { ThreadStartParams } from '~~/shared/generated/codex-app-server/v2/ThreadStartParams'
import type { ThreadStartResponse } from '~~/shared/generated/codex-app-server/v2/ThreadStartResponse'
import type { ThreadSettingsUpdateParams } from '~~/shared/generated/codex-app-server/v2/ThreadSettingsUpdateParams'
import type { ThreadSettingsUpdateResponse } from '~~/shared/generated/codex-app-server/v2/ThreadSettingsUpdateResponse'
import type { TurnStartParams } from '~~/shared/generated/codex-app-server/v2/TurnStartParams'
import type { TurnStartResponse } from '~~/shared/generated/codex-app-server/v2/TurnStartResponse'
import type { TurnSteerParams } from '~~/shared/generated/codex-app-server/v2/TurnSteerParams'
import type { TurnSteerResponse } from '~~/shared/generated/codex-app-server/v2/TurnSteerResponse'
import { readCodoriDeveloperInstructions } from '~~/shared/codori-web-instructions'
import {
  notificationRequestId,
  notificationTurnStatus,
  notificationThreadId,
  notificationTurnId,
  type CodexRpcNotification,
} from '~~/shared/codex-rpc'
import { applyActiveThreadTitleNotification } from '../utils/thread-title-notification'
import {
  buildTurnOverrides,
  canSubmitToLoadPromptControls,
  coercePromptSelection,
  formatCompactTokenCount,
  formatReasoningEffortLabel,
  isPromptControlsReady,
  normalizeThreadTokenUsage,
  resolveContextWindowState,
  resolveEffortOptions,
  resolveSelectedServiceTier,
  shouldShowContextWindowIndicator,
  visibleModelOptions
} from '~~/shared/chat-prompt-controls'
import {
  toChatRoute,
  toProjectRoute,
  toProjectThreadRoute,
  resolveProjectDisplayName,
  type ServerCapabilitiesResponse
} from '~~/shared/codori'
import { resolveApiUrl, shouldUseServerProxy } from '~~/shared/network'
import {
  filterSlashCommands,
  findActiveSlashCommand,
  parseSubmittedSlashCommand,
  SLASH_COMMANDS,
  toSlashCommandCompletion,
  type SlashCommandDefinition
} from '~~/shared/slash-commands'
import { resolveSlashCommandDispatch } from '~~/shared/slash-command-dispatch'
import {
  buildFileAutocompletePathSegments,
  normalizeFileAutocompleteQuery,
  normalizeFuzzyFileSearchMatches,
  replaceActiveFileAutocompleteMatch,
  toFileAutocompleteHandle,
  type FileAutocompletePathSegment,
  type NormalizedFuzzyFileSearchMatch
} from '~~/shared/file-autocomplete'
import {
  buildMentionAutocompleteSubmission,
  filterAgentMentionEntries,
  filterPluginMentionEntries,
  findActiveMentionAutocompleteMatch,
  normalizePluginListResponse,
  reconcileMentionAutocompleteSelections,
  replaceActiveMentionAutocompleteMatch,
  resolveMentionAutocompleteScore,
  resolvePluginMentionIconUrl,
  toAgentMentionToken,
  toPluginMentionToken,
  type AgentMentionAutocompleteEntry,
  type MentionAutocompleteSelection,
  type PluginMentionAutocompleteEntry
} from '~~/shared/mention-autocomplete'
import {
  filterSkillAutocompleteEntries,
  findActiveSkillAutocompleteMatch,
  hasSkillAutocompleteMentions,
  normalizeSkillsListResponse,
  preprocessSkillMentionsForSubmission,
  reconcileSkillAutocompleteSelections,
  replaceActiveSkillAutocompleteMatch,
  toSkillAutocompleteCompletion,
  type SkillAutocompleteEntry,
  type SkillAutocompleteSelection
} from '~~/shared/skill-autocomplete'
import {
  resolveSubagentAccent,
  toSubagentAvatarText
} from '~~/shared/subagent-panels'
import { goalStatusLabel } from '~~/shared/thread-goal'
const props = defineProps<{
  projectId?: string
  chatId?: string
  workspaceKind?: 'project' | 'chat'
  threadId?: string | null
}>()
const workspaceKind = props.workspaceKind ?? 'project'
const initialWorkspaceId = workspaceKind === 'chat' ? props.chatId ?? 'draft' : props.projectId ?? ''
const routeChatId = computed(() => {
  if (workspaceKind !== 'chat') {
    return null
  }

  return props.chatId?.trim() || null
})
const activeChatId = ref<string | null>(routeChatId.value)
const workspaceId = computed(() =>
  workspaceKind === 'chat'
    ? activeChatId.value ?? ''
    : props.projectId ?? ''
)
const workspaceSessionKey = `${workspaceKind}:${initialWorkspaceId}`
const workspaceScope = computed(() =>
  workspaceKind === 'chat'
    ? { kind: 'chat' as const, id: workspaceId.value }
    : { kind: 'project' as const, id: workspaceId.value }
)
const routeThreadId = computed(() => props.threadId ?? null)
const defaultChatTitle = 'New Chat'

const router = useRouter()
const runtimeConfig = useRuntimeConfig()
const { getWorkspaceClient } = useRpc()
const {
  projects,
  loaded,
  loading: projectsLoading,
  refreshProjects,
  getProject,
  startProject
} = useProjects()
const {
  loaded: chatsLoaded,
  refreshChats,
  fetchChat,
  getChat,
  createChat,
  renameChat,
  setChatThread,
  startChat
} = useChats()
const getRuntimeClient = () => {
  const scope = workspaceScope.value
  if (!scope.id) {
    throw new Error('Chat session has not started yet.')
  }

  return getWorkspaceClient(scope)
}
provideDeferredToolOutput(getRuntimeClient)
const {
  composing,
  onCompositionStart,
  onCompositionEnd,
  shouldSubmit
} = useChatSubmitGuard()
const {
  attachments,
  promptFiles,
  isUploading,
  error: attachmentError,
  removeAttachment,
  replaceAttachments,
  clearAttachments,
  discardSnapshot,
  uploadAttachments
} = useChatAttachments(workspaceScope)
const draftText = ref('')
const insertedMentionSelections = ref<MentionAutocompleteSelection[]>([])
const insertedSkillMentions = ref<SkillAutocompleteSelection[]>([])
// Reconcile each edit against the text it replaces. Restoring a whole draft
// supplies its own selections and writes draftText directly.
const input = computed({
  get: () => draftText.value,
  set: (nextText: string) => {
    const previous = draftText.value
    insertedSkillMentions.value = reconcileSkillAutocompleteSelections(previous, nextText, insertedSkillMentions.value)
    insertedMentionSelections.value = reconcileMentionAutocompleteSelections(previous, nextText, insertedMentionSelections.value)
    draftText.value = nextText
  }
})
const chatPromptRef = ref<{
  textareaRef?: unknown
} | null>(null)
const slashDropdownRef = ref<HTMLElement | null>(null)
const skillAutocompleteDropdownRef = ref<HTMLElement | null>(null)
const skillAutocompleteListRef = ref<HTMLElement | null>(null)
const mentionAutocompleteDropdownRef = ref<HTMLElement | null>(null)
const mentionAutocompleteListRef = ref<HTMLElement | null>(null)
const scrollViewport = ref<HTMLElement | null>(null)
const transcriptContentRef = ref<HTMLElement | null>(null)
const stickyFooterRef = ref<HTMLElement | null>(null)
const stickyFooterHeight = ref(140)
const pinnedToBottom = ref(true)
const session = useChatSession(workspaceSessionKey)
const { receipts, syncThreadSummary, updateThreadSummaryTitle } = useThreadSummaries(workspaceSessionKey)
const {
  messages,
  subagentPanels,
  threadGoals,
  threadPlans,
  threadCollaborationModeMasks,
  threadLastTurnStatuses,
  collaborationModeMasks,
  collaborationModesLoaded,
  collaborationModesLoading,
  collaborationModesError,
  status,
  error,
  activeThreadId,
  threadTitle,
  pendingThreadId,
  autoRedirectThreadId,
  pendingRealtimeVoiceConnectThreadId,
  pendingRealtimeVoiceMicrophoneActivation,
  loadVersion,
  promptCatalog,
  promptControlsLoaded,
  promptControlsLoading,
  promptControlsError,
  availableModels,
  selectedModel,
  selectedEffort,
  selectedServiceTier,
  modelContextWindow,
  tokenUsage,
  latestPlanTurnId,
  queuedPlanImplementationPromptTurnId,
  queuedPlanImplementationPromptThreadId,
  planImplementationPromptTurnId,
  planImplementationPromptThreadId
} = session
const sample = useThreadSample(activeThreadId, useSideQuestionExperiment(), getRuntimeClient)
useThreadAction(workspaceScope, {
  id: 'side-question',
  icon: 'i-lucide-message-circle-question-mark',
  label: 'Side question (experimental)',
  visible: () => sample.visible,
  onSelect: sample.open
})
watch(workspaceScope, sample.reset, { flush: 'sync' })
watch(routeThreadId, id => {
  if (id !== activeThreadId.value) sample.reset()
}, { flush: 'sync' })

const threadQueue = useThreadQueue({
  threadId: activeThreadId,
  getClient: () => getRuntimeClient(),
  getLastTurnStatus: threadId => threadLastTurnStatuses.value[threadId]
})
const {
  submissions: threadQueueSubmissions,
  supported: threadQueueSupported,
  loading: threadQueueLoading,
  mutating: threadQueueMutating,
  error: threadQueueError,
  paused: threadQueuePaused
} = threadQueue
const realtimeVoice = useSharedRealtimeConversation(
  workspaceSessionKey,
  getRuntimeClient
)
const voiceHistory = useVoiceHistory(
  workspaceScope,
  computed(() => workspaceKind === 'project' && activeThreadId.value !== routeThreadId.value
    ? null : activeThreadId.value),
  getRuntimeClient
)
const { open: voiceHistoryOpen, history: savedVoiceHistory, reader: voiceHistoryReader } = voiceHistory
useThreadAction(workspaceScope, {
  id: 'voice-history',
  label: 'Voice history',
  icon: 'i-lucide-history',
  visible: () => Boolean(voiceHistoryReader.value),
  onSelect: voiceHistory.show
})
const realtimeVoicePreference = useRealtimeVoicePreference()
const realtimeVoicePromptPreference = useRealtimeVoicePromptPreference()
const {
  capability: realtimeVoiceCapability,
  state: realtimeVoiceState,
  sessionKind: realtimeVoiceSessionKind,
  activity: realtimeVoiceActivity,
  owningThreadId: realtimeVoiceOwningThreadId,
  activeWorkspaceKey: realtimeVoiceActiveWorkspaceKey,
  ownsActiveSession: ownsRealtimeVoiceSession,
  error: realtimeVoiceError,
  outputMuted: realtimeVoiceOutputMuted,
  autoplayBlocked: realtimeVoiceAutoplayBlocked,
  microphoneEnabled: realtimeVoiceMicrophoneEnabled,
  voiceCatalog: realtimeVoiceCatalog
} = realtimeVoice
const realtimeVoiceOverride = computed(() =>
  resolveRealtimeVoiceOverride({
    advertisedVoices: realtimeVoiceCatalog.value.voices,
    savedVoice: realtimeVoicePreference.savedVoice.value
  })
)
const realtimeVoiceActiveElsewhere = computed(() =>
  isRealtimeVoiceActiveElsewhere({
    activeWorkspaceKey: realtimeVoiceActiveWorkspaceKey.value,
    activeThreadId: realtimeVoiceOwningThreadId.value,
    workspaceKey: workspaceSessionKey,
    threadId: activeThreadId.value
  })
)
let realtimeVoiceCapabilityRequest = 0
const realtimeVoiceRpcConnectionEpoch = ref(0)
const realtimeVoiceContextEpoch = ref(0)
let releaseRealtimeVoicePageListeners: (() => void) | null = null

const realtimeVoiceCapabilitiesUrl = () => {
  const configuredBase = String(runtimeConfig.public.serverBase ?? '')
  return shouldUseServerProxy(configuredBase)
    ? '/api/codori/capabilities'
    : resolveApiUrl('/capabilities', configuredBase)
}

const refreshRealtimeVoiceCapability = async (threadId: string) => {
  const request = ++realtimeVoiceCapabilityRequest
  realtimeVoiceCapability.value = {
    status: 'checking',
    message: 'Checking realtime voice support.'
  }

  try {
    const response = await $fetch<ServerCapabilitiesResponse>(realtimeVoiceCapabilitiesUrl())
    if (request !== realtimeVoiceCapabilityRequest || activeThreadId.value !== threadId) {
      return
    }

    const configured = response.capabilities.realtimeVoice.configured
    if (configured) {
      await ensureProjectRuntime()
      if (request !== realtimeVoiceCapabilityRequest || activeThreadId.value !== threadId) {
        return
      }
    }
    const capability = await realtimeVoice.refreshCapability(threadId, configured)
    if (capability.status === 'available') {
      await realtimeVoice.refreshVoiceCatalog(true)
    }
  } catch (caughtError) {
    if (request !== realtimeVoiceCapabilityRequest || activeThreadId.value !== threadId) {
      return
    }
    realtimeVoiceCapability.value = {
      status: 'failed',
      message: `Could not load Codori voice capability: ${caughtError instanceof Error ? caughtError.message : String(caughtError)}`
    }
  }
}

const refreshDraftRealtimeVoiceCatalog = async () => {
  const request = ++realtimeVoiceCapabilityRequest
  try {
    const response = await $fetch<ServerCapabilitiesResponse>(realtimeVoiceCapabilitiesUrl())
    if (request !== realtimeVoiceCapabilityRequest || activeThreadId.value) {
      return
    }
    if (!response.capabilities.realtimeVoice.configured) {
      realtimeVoiceCapability.value = {
        status: 'disabled',
        message: 'Experimental realtime voice is disabled in Codori.'
      }
      return
    }

    await ensureProjectRuntime()
    if (request !== realtimeVoiceCapabilityRequest || activeThreadId.value) {
      return
    }
    await realtimeVoice.refreshVoiceCatalog(true)
  } catch (caughtError) {
    if (request !== realtimeVoiceCapabilityRequest || activeThreadId.value) {
      return
    }
    realtimeVoiceCapability.value = {
      status: 'failed',
      message: `Could not load Codori voice capability: ${caughtError instanceof Error ? caughtError.message : String(caughtError)}`
    }
  }
}

const connectRealtimeVoice = async () => {
  if (realtimeVoiceActiveElsewhere.value) {
    pendingRealtimeVoiceMicrophoneActivation.value = false
    return
  }
  pendingRealtimeVoiceMicrophoneActivation.value = true
  try {
    const threadId = activeThreadId.value ?? (await ensurePendingLiveStream()).threadId
    if (shouldHandoffRealtimeVoiceConnect({
      workspaceKind,
      routeThreadId: routeThreadId.value,
      pendingThreadId: pendingThreadId.value,
      autoRedirectThreadId: autoRedirectThreadId.value,
      threadId
    })) {
      pendingRealtimeVoiceConnectThreadId.value = threadId
      return
    }
    await ensureProjectRuntime()
    await ensureObservedThreadSubscription()
    if (realtimeVoiceCapability.value.status !== 'available') {
      await refreshRealtimeVoiceCapability(threadId)
    }
    if (realtimeVoiceCapability.value.status !== 'available') {
      pendingRealtimeVoiceMicrophoneActivation.value = false
      return
    }
    await realtimeVoice.refreshVoiceCatalog(true)
    let startPrompt: string | undefined
    try {
      const configResponse = await withPromptControlsTimeout(
        getRuntimeClient().request<ConfigReadResponse>(
          'config/read',
          {
            includeLayers: false,
            cwd: selectedProject.value?.projectPath ?? null
          } satisfies ConfigReadParams
        ),
        'voice prompt configuration',
        5_000
      )
      startPrompt = resolveRealtimeVoiceStartPrompt({
        configuredPrompt: resolveConfiguredRealtimeVoicePrompt(configResponse.config),
        localOverride: realtimeVoicePromptPreference.savedPrompt.value
      })
    } catch {
      startPrompt = realtimeVoicePromptPreference.savedPrompt.value ?? undefined
    }
    await realtimeVoice.connect(threadId, {
      voice: realtimeVoiceOverride.value,
      ...(startPrompt !== undefined ? { prompt: startPrompt } : {})
    })
    if (realtimeVoiceState.value === 'connected'
      && realtimeVoiceSessionKind.value === 'conversation') {
      pendingRealtimeVoiceMicrophoneActivation.value = false
      realtimeVoice.setMicrophoneEnabled(true)
    }
  } catch (caughtError) {
    pendingRealtimeVoiceMicrophoneActivation.value = false
    if (realtimeVoiceState.value !== 'error') {
      realtimeVoiceCapability.value = {
        status: 'failed',
        message: caughtError instanceof Error ? caughtError.message : String(caughtError)
      }
    }
  }
}

const toggleRealtimeVoiceMicrophone = () =>
  realtimeVoice.setMicrophoneEnabled(!realtimeVoiceMicrophoneEnabled.value)

const stopRealtimeVoice = () => {
  pendingRealtimeVoiceMicrophoneActivation.value = false
  return realtimeVoice.stop()
}

const toggleRealtimeVoiceOutput = () =>
  realtimeVoice.setOutputMuted(
    realtimeVoiceAutoplayBlocked.value ? false : !realtimeVoiceOutputMuted.value
  )

const {
  pendingRequest,
  hasPendingRequest,
  handleServerRequest,
  resolveRequest,
  markRequestResolved
} = usePendingUserRequest(
  workspaceSessionKey,
  computed(() => activeThreadId.value ?? routeThreadId.value),
  activeThreadId
)

type MentionAutocompletePaletteItem =
  | {
      kind: 'agent'
      key: string
      label: string
      description: string | null
      agent: AgentMentionAutocompleteEntry
      accentIndex: number
    }
  | {
      kind: 'plugin'
      key: string
      label: string
      description: string | null
      plugin: PluginMentionAutocompleteEntry
    }
  | {
      kind: 'file'
      key: string
      label: string
      description: string | null
      file: NormalizedFuzzyFileSearchMatch
    }

type MentionAutocompletePaletteSection = {
  key: string
  title: string
  items: MentionAutocompletePaletteItem[]
}

const selectedChat = computed(() => workspaceKind === 'chat' ? getChat(workspaceId.value) : null)
const selectedProject = computed(() => {
  if (workspaceKind === 'chat') {
    const chat = selectedChat.value
    return chat
      ? {
          projectId: chat.chatId,
          projectName: chat.title ?? chat.chatId,
          projectPath: chat.chatPath,
          status: chat.status
        }
      : null
  }

  return getProject(workspaceId.value)
})
const supportsWorkspaceGit = computed(() => workspaceKind === 'project')
const isChatSessionWorkspace = computed(() => workspaceKind === 'chat')
const workspaceGitBranch = useWorkspaceGitBranch({
  projectId: workspaceId.value,
  serverBase: String(runtimeConfig.public.serverBase ?? ''),
  supportsGit: () => supportsWorkspaceGit.value
})
const {
  currentBranch: workspaceCurrentBranch,
  availableBranches: workspaceAvailableBranches,
  loading: workspaceGitBranchLoading,
  submitting: workspaceGitBranchSubmitting,
  error: workspaceGitBranchError,
  showBranchControl: showWorkspaceBranchControl,
  refreshBranchesForActivity: refreshWorkspaceGitBranchesForActivity,
  refreshBranchesForEnvironmentSignal: refreshWorkspaceGitBranchesForEnvironmentSignal,
  switchBranch: switchWorkspaceGitBranch,
  createBranch: createWorkspaceGitBranch
} = workspaceGitBranch
const mentionSubmission = computed(() =>
  buildMentionAutocompleteSubmission(insertedMentionSelections.value)
)
const multiAgentMentionError = computed(() =>
  mentionSubmission.value.agentThreadIds.length > 1
    ? 'Send to one agent at a time.'
    : null
)
const hasValidPromptControlSelection = computed(() =>
  isPromptControlsReady(
    promptControlsLoaded.value,
    availableModels.value,
    selectedModel.value,
    selectedEffort.value,
    selectedServiceTier.value
  )
)
const composerError = computed(() =>
  attachmentError.value
  ?? multiAgentMentionError.value
  ?? error.value
)
const submitError = computed(() => composerError.value ? new Error(composerError.value) : undefined)
const interruptRequested = ref(false)
const awaitingAssistantOutput = ref(false)
const sendMessageLocked = ref(false)
const asyncQuestions = useAsyncUserQuestions(workspaceSessionKey, activeThreadId)
const activeAsyncQuestion = asyncQuestions.current
const asyncQuestionSubmitting = asyncQuestions.submitting
const asyncAnswerError = ref<string | null>(null)
const promptSelectionStart = ref(0)
const promptSelectionEnd = ref(0)
const isPromptFocused = ref(false)
const dismissedSlashMatchKey = ref<string | null>(null)
const dismissedSkillAutocompleteMatchKey = ref<string | null>(null)
const dismissedMentionAutocompleteMatchKey = ref<string | null>(null)
const slashHighlightIndex = ref(0)
const skillAutocompleteHighlightIndex = ref(0)
const mentionAutocompleteHighlightIndex = ref(0)
const mentionAutocompleteUserNavigated = ref(false)
const pluginMentionLoading = ref(false)
const pluginMentionError = ref<string | null>(null)
const pluginMentionCatalog = ref<PluginMentionAutocompleteEntry[]>([])
const pluginMentionCatalogCwd = ref<string | null>(null)
const skillAutocompleteLoading = ref(false)
const skillAutocompleteError = ref<string | null>(null)
const skillAutocompleteCatalog = ref<SkillAutocompleteEntry[]>([])
const skillAutocompleteCatalogCwd = ref<string | null>(null)
const skillAutocompleteCatalogVersion = ref(-1)
const skillAutocompleteInvalidationVersion = ref(0)
const fileAutocompleteLoading = ref(false)
const fileAutocompleteError = ref<string | null>(null)
const fileAutocompleteResults = ref<NormalizedFuzzyFileSearchMatch[]>([])
const usageStatusModalOpen = ref(false)
const { open: terminalOpen } = useWorkspaceTerminalSurface(workspaceScope)
const promptControlsPopoverOpen = ref(false)
const isWorkflowBusy = computed(() =>
  status.value === 'submitted'
  || status.value === 'streaming'
  || isUploading.value
)
// A draft voice catalog can allocate a session before the first prompt.
// The route still owns a draft until it navigates to the created chat.
const canLoadDraftPromptControls = computed(() =>
  canSubmitToLoadPromptControls(
    isChatSessionWorkspace.value,
    routeChatId.value,
    promptControlsLoading.value,
    promptControlsError.value
  )
)
const hasDraftContent = computed(() =>
  input.value.trim().length > 0
  || attachments.value.length > 0
)
const showThreadQueuePanel = computed(() =>
  threadQueueSupported.value === true
  && Boolean(activeThreadId.value)
  && (
    threadQueueSubmissions.value.length > 0
    || threadQueuePaused.value
    || Boolean(threadQueueError.value)
  )
)
const isComposerDisabled = computed(() =>
  Boolean(routeThreadId.value && routeThreadId.value !== activeThreadId.value)
  || (!hasValidPromptControlSelection.value && !canLoadDraftPromptControls.value)
  || isUploading.value
  || interruptRequested.value
  || hasPendingRequest.value
  || reviewStartPending.value
)
const permissionProfile = ref<string | null>(null)
watch(activeThreadId, () => { permissionProfile.value = null }, { flush: 'sync' })
const projectTitle = computed(() => resolveProjectDisplayName(selectedProject.value, workspaceId.value))
const composerPlaceholder = computed(() =>
  hasPendingRequest.value
    ? 'Respond to the pending request below to let Codex continue'
    : isPlanModeActive.value
      ? 'Describe what you want Codex to plan'
      : isChatSessionWorkspace.value
        ? 'Ask Codex anything. @ to use plugins or use files'
        : 'Describe the change you want Codex to make'
)
const showQueuePromptAction = computed(() =>
  threadQueueSupported.value === true
  && Boolean(activeThreadId.value)
  && (
    isChatTurnActive(status.value)
    || threadQueuePaused.value
    || threadQueueSubmissions.value.length > 0
  )
)

const showAwaitingAssistantIndicator = computed(() =>
  awaitingAssistantOutput.value && !sourcePage.value
  && !hasVisibleAssistantOutputAfterLatestUserMessage(displayMessages.value)
)
const chatMessagesStatus = computed(() =>
  resolveChatMessagesStatus(status.value, showAwaitingAssistantIndicator.value)
)
const chatMessagesRootClass = computed(() => chatTranscriptRootClass())
const chatSpacingOffset = computed(() =>
  Math.max(140, stickyFooterHeight.value + 24)
)
const showScrollToBottomLink = computed(() =>
  !showWelcomeState.value
  && displayMessages.value.length > 0
  && !pinnedToBottom.value
)
const showWelcomeState = computed(() =>
  messages.value.length === 0
  && !isBusy.value
  && !historyCursor.value
  && !historyError.value
  && (
    isChatSessionWorkspace.value
    || (!routeThreadId.value && !activeThreadId.value)
  )
)
const showChatWelcomeState = computed(() =>
  showWelcomeState.value && isChatSessionWorkspace.value
)
const showStarterProjectSelector = computed(() =>
  showChatWelcomeState.value && !activeChatId.value
)
const starterProjectItems = computed(() =>
  sortSidebarProjects(projects.value, null).map(project => ({
    label: resolveProjectDisplayName(project),
    value: project.projectId,
    description: project.projectPath
  }))
)

const selectStarterProject = async (projectId: unknown) => {
  if (typeof projectId !== 'string' || !projectId.trim()) {
    return
  }

  await router.push(toProjectRoute(projectId))
}

const slashCommands = computed(() =>
  SLASH_COMMANDS
    .filter(command =>
      !hasPendingRequest.value
      && (supportsWorkspaceGit.value || (command.name !== 'usage' && command.name !== 'status'))
    )
    .map((command) => {
      if (command.name !== 'plan' || !collaborationModesLoaded.value || planCollaborationModeMask.value) {
        return command
      }

      return {
        ...command,
        description: 'Plan mode is unavailable in the current runtime.'
      }
    })
)

const activeSlashMatch = computed(() =>
  isPromptFocused.value
    ? findActiveSlashCommand(input.value, promptSelectionStart.value, promptSelectionEnd.value)
    : null
)

const activeSlashMatchKey = computed(() => {
  const match = activeSlashMatch.value
  if (!match) {
    return null
  }

  return `${match.start}:${match.end}:${match.raw}`
})

const filteredSlashCommands = computed(() =>
  activeSlashMatch.value
    ? filterSlashCommands(slashCommands.value, activeSlashMatch.value.query)
    : []
)

const activeSkillAutocompleteMatch = computed(() =>
  isPromptFocused.value
    ? findActiveSkillAutocompleteMatch(input.value, promptSelectionStart.value, promptSelectionEnd.value)
    : null
)

const activeSkillAutocompleteMatchKey = computed(() => {
  const match = activeSkillAutocompleteMatch.value
  if (!match) {
    return null
  }

  return `${match.start}:${match.end}:${match.raw}`
})

const filteredSkillAutocompleteResults = computed(() =>
  activeSkillAutocompleteMatch.value
    ? filterSkillAutocompleteEntries(skillAutocompleteCatalog.value, activeSkillAutocompleteMatch.value.query)
      .slice(0, 8)
    : []
)

const activeMentionAutocompleteMatch = computed(() =>
  isPromptFocused.value
    ? findActiveMentionAutocompleteMatch(input.value, promptSelectionStart.value, promptSelectionEnd.value)
    : null
)

const activeMentionAutocompleteMatchKey = computed(() => {
  const match = activeMentionAutocompleteMatch.value
  if (!match) {
    return null
  }

  return `${match.start}:${match.end}:${match.raw}`
})

const normalizedMentionAutocompleteQuery = computed(() =>
  activeMentionAutocompleteMatch.value
    ? normalizeFileAutocompleteQuery(activeMentionAutocompleteMatch.value.query)
    : ''
)

const activeAgentMentionEntries = computed(() =>
  [...subagentPanels.value]
    .filter(panel => isSubagentActiveStatus(panel.status))
    .sort((left, right) => left.firstSeenAt - right.firstSeenAt)
    .map((panel) => ({
      threadId: panel.threadId,
      name: panel.name,
      role: panel.role ?? null,
      status: panel.status
    } satisfies AgentMentionAutocompleteEntry))
)

const agentMentionAccentIndexByThreadId = computed(() => {
  const entries = new Map<string, number>()

  for (const [index, panel] of activeAgentMentionEntries.value.entries()) {
    entries.set(panel.threadId, index)
  }

  return entries
})

const filteredAgentMentionResults = computed(() =>
  activeMentionAutocompleteMatch.value
    ? filterAgentMentionEntries(activeAgentMentionEntries.value, activeMentionAutocompleteMatch.value.query)
    : []
)

const filteredPluginMentionResults = computed(() =>
  activeMentionAutocompleteMatch.value
    ? filterPluginMentionEntries(pluginMentionCatalog.value, activeMentionAutocompleteMatch.value.query)
      .slice(0, activeMentionAutocompleteMatch.value.query.trim() ? 8 : 6)
    : []
)

const visibleMentionFileResults = computed(() =>
  activeMentionAutocompleteMatch.value && normalizedMentionAutocompleteQuery.value
    ? fileAutocompleteResults.value
      .filter((match: NormalizedFuzzyFileSearchMatch) => match.matchType === 'file')
      .slice(0, 8)
    : []
)

const mentionAutocompleteOpen = computed(() =>
  !reviewDrawerOpen.value
  && Boolean(activeMentionAutocompleteMatch.value)
  && activeMentionAutocompleteMatchKey.value !== dismissedMentionAutocompleteMatchKey.value
)

const mentionAutocompleteSections = computed<MentionAutocompletePaletteSection[]>(() => {
  if (!mentionAutocompleteOpen.value) {
    return []
  }

  const sections: MentionAutocompletePaletteSection[] = []

  if (visibleMentionFileResults.value.length > 0) {
    sections.push({
      key: 'files',
      title: 'Files',
      items: visibleMentionFileResults.value.map((file: NormalizedFuzzyFileSearchMatch) => ({
        kind: 'file',
        key: `file:${file.matchType}:${file.path}`,
        label: file.fileName,
        description: file.path,
        file
      }))
    })
  }

  if (filteredAgentMentionResults.value.length > 0) {
    sections.push({
      key: 'agents',
      title: 'Agents',
      items: filteredAgentMentionResults.value.map((agent) => ({
        kind: 'agent',
        key: `agent:${agent.threadId}`,
        label: agent.name,
        description: agent.role ?? null,
        agent,
        accentIndex: agentMentionAccentIndexByThreadId.value.get(agent.threadId) ?? 0
      }))
    })
  }

  if (filteredPluginMentionResults.value.length > 0) {
    sections.push({
      key: 'plugins',
      title: 'Plugins',
      items: filteredPluginMentionResults.value.map((plugin) => ({
        kind: 'plugin',
        key: `plugin:${plugin.id}`,
        label: plugin.displayName?.trim() || plugin.name,
        description: plugin.shortDescription ?? plugin.longDescription ?? null,
        plugin
      }))
    })
  }

  return sections
})

const flatMentionAutocompleteItems = computed(() =>
  mentionAutocompleteSections.value.flatMap(section => section.items)
)

const resolveMentionAutocompleteItemScore = (
  item: MentionAutocompletePaletteItem,
  query: string
) => {
  if (item.kind === 'agent') {
    return resolveMentionAutocompleteScore(query, [
      item.agent.name,
      item.agent.role
    ])
  }

  if (item.kind === 'plugin') {
    return resolveMentionAutocompleteScore(query, [
      item.plugin.displayName,
      item.plugin.name,
      item.plugin.marketplaceName,
      item.plugin.category,
      item.plugin.shortDescription,
      item.plugin.longDescription,
      item.plugin.developerName
    ])
  }

  return resolveMentionAutocompleteScore(query, [
    item.file.fileName,
    item.file.path
  ])
}

const bestMentionAutocompleteHighlightIndex = computed(() => {
  const items = flatMentionAutocompleteItems.value
  if (items.length === 0) {
    return 0
  }

  const query = activeMentionAutocompleteMatch.value?.query ?? ''
  let bestIndex = 0
  let bestScore = Number.NEGATIVE_INFINITY

  for (const [index, item] of items.entries()) {
    const score = resolveMentionAutocompleteItemScore(item, query)
    if (score > bestScore) {
      bestScore = score
      bestIndex = index
    }
  }

  return bestIndex
})

const effectiveMentionAutocompleteHighlightIndex = computed(() => {
  if (
    mentionAutocompleteUserNavigated.value
    && mentionAutocompleteHighlightIndex.value >= 0
    && mentionAutocompleteHighlightIndex.value < flatMentionAutocompleteItems.value.length
  ) {
    return mentionAutocompleteHighlightIndex.value
  }

  return bestMentionAutocompleteHighlightIndex.value
})

const highlightedMentionAutocompleteItem = computed(() =>
  flatMentionAutocompleteItems.value[effectiveMentionAutocompleteHighlightIndex.value]
  ?? flatMentionAutocompleteItems.value[0]
  ?? null
)

const skillAutocompleteOpen = computed(() =>
  !reviewDrawerOpen.value
  && !mentionAutocompleteOpen.value
  && Boolean(activeSkillAutocompleteMatch.value)
  && activeSkillAutocompleteMatchKey.value !== dismissedSkillAutocompleteMatchKey.value
)

const highlightedSkillAutocompleteResult = computed(() =>
  filteredSkillAutocompleteResults.value[skillAutocompleteHighlightIndex.value]
  ?? filteredSkillAutocompleteResults.value[0]
  ?? null
)

const slashDropdownOpen = computed(() =>
  !reviewDrawerOpen.value
  && !skillAutocompleteOpen.value
  && !mentionAutocompleteOpen.value
  && Boolean(activeSlashMatch.value)
  && activeSlashMatchKey.value !== dismissedSlashMatchKey.value
  && filteredSlashCommands.value.length > 0
)

const highlightedSlashCommand = computed(() =>
  filteredSlashCommands.value[slashHighlightIndex.value] ?? filteredSlashCommands.value[0] ?? null
)

const starterPrompts = computed(() => {
  const project = projectTitle.value

  return [
    {
      title: 'Map the codebase',
      text: `Summarize the structure of ${project} and identify the main entry points.`
    },
    {
      title: 'Find the next task',
      text: `Inspect ${project} and suggest the highest-impact improvement to make next.`
    },
    {
      title: 'Build a plan',
      text: `Read ${project} and propose a concrete implementation plan for the next feature.`
    }
  ]
})

const effectiveModelList = computed(() => visibleModelOptions(availableModels.value))
const selectedModelOption = computed(() =>
  effectiveModelList.value.find(model => model.model === selectedModel.value)
  ?? null
)
const modelSelectItems = computed(() =>
  effectiveModelList.value.map(model => ({
    label: model.displayName,
    value: model.model
  }))
)
const effortOptions = computed(() => resolveEffortOptions(effectiveModelList.value, selectedModel.value))
const effortSelectItems = computed(() =>
  effortOptions.value.map(effort => ({
    label: formatReasoningEffortLabel(effort),
    value: effort
  }))
)
const selectedModelServiceTiers = computed(() => selectedModelOption.value?.serviceTiers ?? [])
const selectedServiceTierOption = computed(() =>
  selectedModelServiceTiers.value.find(tier => tier.id === selectedServiceTier.value)
  ?? null
)
const selectedSpeedLabel = computed(() => selectedServiceTierOption.value?.name ?? 'Standard')
const compactSelectedModelLabel = computed(() =>
  selectedModelOption.value?.displayName
    .replace(/^GPT-/, '')
    .replaceAll('-', ' ')
  ?? null
)
const promptControlsSummary = computed(() => {
  if (promptControlsLoading.value) {
    return 'Loading models'
  }
  if (!compactSelectedModelLabel.value) {
    return canLoadDraftPromptControls.value ? 'Choose model' : 'Models unavailable'
  }

  return `${compactSelectedModelLabel.value} ${formatReasoningEffortLabel(selectedEffort.value)}`
})
const promptControlsAriaLabel = computed(() =>
  `Model settings: ${promptControlsSummary.value}, Speed ${selectedSpeedLabel.value}`
)
const toggleSelectedServiceTier = (tierId: string) => {
  selectedServiceTier.value = selectedServiceTier.value === tierId ? null : tierId
}
const contextWindowState = computed(() =>
  resolveContextWindowState(tokenUsage.value, modelContextWindow.value)
)
const showContextIndicator = computed(() => shouldShowContextWindowIndicator(contextWindowState.value))
const contextUsedPercent = computed(() => contextWindowState.value.usedPercent ?? 0)
const contextIndicatorLabel = computed(() => {
  const remainingPercent = contextWindowState.value.remainingPercent
  return remainingPercent == null ? 'ctx' : `${Math.round(remainingPercent)}%`
})

const mentionAutocompleteEmptyState = computed(() => {
  if (!mentionAutocompleteOpen.value) {
    return null
  }

  if (mentionAutocompleteSections.value.length > 0) {
    return null
  }

  if (pluginMentionLoading.value) {
    return 'Loading mention targets...'
  }

  if (pluginMentionError.value) {
    return pluginMentionError.value
  }

  if (normalizedMentionAutocompleteQuery.value) {
    if (!selectedProject.value?.projectPath) {
      return 'Project runtime is not ready yet.'
    }

    if (fileAutocompleteLoading.value) {
      return 'Searching mention targets...'
    }

    if (fileAutocompleteError.value) {
      return fileAutocompleteError.value
    }

    return 'No matching mentions.'
  }

  return 'No active agents or enabled plugins.'
})

const skillAutocompleteEmptyState = computed(() => {
  if (!skillAutocompleteOpen.value) {
    return null
  }

  if (!selectedProject.value?.projectPath) {
    return 'Project runtime is not ready yet.'
  }

  if (skillAutocompleteLoading.value) {
    return 'Loading available skills...'
  }

  if (skillAutocompleteError.value && filteredSkillAutocompleteResults.value.length === 0) {
    return skillAutocompleteError.value
  }

  if (filteredSkillAutocompleteResults.value.length === 0) {
    return activeSkillAutocompleteMatch.value?.query
      ? 'No matching skills.'
      : 'No available skills were found for this workspace.'
  }

  return null
})

// Resume the server's saved workspace and permissions, including fork settings.
const buildThreadResumeParams = (threadId: string): ThreadResumeParams => ({ threadId })

const loadPromptControls = async (options?: { force?: boolean }) => {
  const threadId = routeThreadId.value ?? activeThreadId.value
  if (threadId && !promptCatalog.matchesThread(threadId)) {
    throw new Error('Waiting for the thread model provider.')
  }
  await promptCatalog.load(workspaceId.value ? getRuntimeClient() : null, async () => {
    await ensureProjectRuntime()
    return { client: getRuntimeClient(), cwd: selectedProject.value?.projectPath ?? null }
  }, options?.force)
}

const retryPromptControls = () => {
  void loadPromptControls({ force: true }).catch(() => {})
}

const updatePromptControlsPopoverOpen = (open: boolean) => {
  if (!open) {
    promptControlsPopoverOpen.value = false
    return
  }

  if (hasValidPromptControlSelection.value) {
    promptControlsPopoverOpen.value = true
    return
  }

  if (!canLoadDraftPromptControls.value) {
    return
  }

  void loadPromptControls().then(() => {
    if (hasValidPromptControlSelection.value) {
      promptControlsPopoverOpen.value = true
    }
  }).catch(() => {})
}

const ensurePromptControlsReady = async () => {
  if (pendingThreadHydration && routeThreadId.value) await pendingThreadHydration
  if (!hasValidPromptControlSelection.value) {
    await loadPromptControls()
  }
  if (!hasValidPromptControlSelection.value) {
    const readinessError = resolvePromptControlsReadinessError(promptControlsError.value)
    promptControlsError.value = readinessError
    throw new Error(readinessError)
  }
}

const optimisticAttachmentSnapshots = new Map<string, DraftAttachment[]>()
let pendingThreadHydration: Promise<void> | null = null
let releaseServerRequestHandler: (() => void) | null = null
let releaseRuntimeNotificationSubscription: (() => void) | null = null
let releaseRealtimeVoiceConnectionStateSubscription: (() => void) | null = null
let releaseWorkspaceGitBranchEnvironmentListeners: (() => void) | null = null
let releaseThreadReactivationListeners: (() => void) | null = null
let runtimeSubscriptionKey: string | null = null
const linkedChatThreadIds = new Set<string>()
let footerResizeObserver: ResizeObserver | null = null
let transcriptContentResizeObserver: ResizeObserver | null = null
let scrollToBottomFrame: number | null = null
let lastScrollMetrics: ChatScrollMetrics | null = null
let lastWorkspaceDeactivatedAt: number | null = null
let lastThreadReactivationSyncAt = 0
let skillAutocompleteRequestSequence = 0
let pluginMentionRequestSequence = 0
let fileAutocompleteRequestSequence = 0

const THREAD_REACTIVATION_SYNC_MIN_INTERVAL_MS = 8_000
const THREAD_REACTIVATION_INACTIVE_GRACE_MS = 500

const currentLiveStream = () =>
  session.liveStream?.threadId === activeThreadId.value
    ? session.liveStream
    : null

const hasActiveTurnEngagement = () =>
  Boolean(currentLiveStream()?.turnId || session.pendingLiveStream)

const shouldSubmitWithTurnSteer = () =>
  !currentThreadCollaborationModeMask.value
  && shouldSubmitViaTurnSteer({
    activeThreadId: activeThreadId.value,
    liveStreamThreadId: session.liveStream?.threadId ?? null,
    liveStreamTurnId: session.liveStream?.turnId ?? null,
    status: status.value
  })

const rejectLiveStreamTurnWaiters = (liveStream: LiveStream, error: Error) => {
  const waiters = liveStream.turnIdWaiters.splice(0, liveStream.turnIdWaiters.length)
  for (const waiter of waiters) {
    waiter.reject(error)
  }
}

const createLiveStreamState = (
  threadId: string,
  bufferedNotifications: CodexRpcNotification[] = []
): LiveStream => ({
  threadId,
  turnId: null,
  lockedTurnId: null,
  bufferedNotifications,
  observedSubagentThreadIds: new Set<string>(),
  pendingUserMessageIds: [],
  turnIdWaiters: [],
  interruptRequested: false,
  interruptAcknowledged: false,
  unsubscribe: null
})

const subscribeThreadNotifications = (threadId: string, liveStream: LiveStream) => {
  const client = getRuntimeClient()
  liveStream.unsubscribe = client.subscribe((notification) => {
    // Names and predictions can arrive after completion. The workspace subscription
    // owns them so they never enter the next live turn’s notification buffer.
    if (notification.method === 'thread/name/updated' || notification.method === 'thread/prediction/updated') {
      return
    }

    const targetThreadId = notificationThreadId(notification)
    if (!targetThreadId) {
      return
    }

    if (targetThreadId && targetThreadId !== threadId) {
      if (liveStream.observedSubagentThreadIds.has(targetThreadId) || getSubagentPanel(targetThreadId)) {
        applySubagentNotification(targetThreadId, notification)
      }
      return
    }

    if (shouldApplyNotificationWithoutTurnId(notification.method)) {
      applyNotification(notification)
      return
    }

    if (!liveStream.turnId) {
      liveStream.bufferedNotifications.push(notification)
      return
    }

    const turnId = notificationTurnId(notification)
    if (!shouldApplyNotificationToCurrentTurn({
      liveStreamTurnId: liveStream.turnId,
      lockedTurnId: liveStream.lockedTurnId,
      notificationMethod: notification.method,
      notificationTurnId: turnId
    })) {
      return
    }

    applyNotification(notification)
  })
}

const setSessionLiveStream = (liveStream: LiveStream | null) => {
  session.liveStream = liveStream
  interruptRequested.value = liveStream?.interruptRequested === true
}

const setLiveStreamInterruptRequested = (liveStream: LiveStream, nextValue: boolean) => {
  liveStream.interruptRequested = nextValue

  if (session.liveStream === liveStream) {
    interruptRequested.value = nextValue
  }
}

const setLiveStreamTurnId = (liveStream: LiveStream, turnId: string | null) => {
  liveStream.turnId = turnId

  if (!turnId) {
    liveStream.lockedTurnId = null
    return
  }

  liveStream.interruptAcknowledged = false
  const waiters = liveStream.turnIdWaiters.splice(0, liveStream.turnIdWaiters.length)
  for (const waiter of waiters) {
    waiter.resolve(turnId)
  }
}

const lockLiveStreamTurnId = (liveStream: LiveStream, turnId: string | null) => {
  liveStream.lockedTurnId = turnId
  setLiveStreamTurnId(liveStream, turnId)
}

const waitForLiveStreamTurnId = async (liveStream: LiveStream) => {
  if (liveStream.turnId) {
    return liveStream.turnId
  }

  return await new Promise<string>((resolve, reject) => {
    liveStream.turnIdWaiters.push({ resolve, reject })
  })
}

const queuePendingUserMessage = (liveStream: LiveStream, messageId: string) => {
  if (liveStream.pendingUserMessageIds.includes(messageId)) {
    return
  }

  liveStream.pendingUserMessageIds.push(messageId)
}

const replayBufferedNotifications = (liveStream: LiveStream) => {
  const trackedTurnId = liveStream.lockedTurnId ?? liveStream.turnId
  for (const notification of liveStream.bufferedNotifications.splice(0, liveStream.bufferedNotifications.length)) {
    const turnId = notificationTurnId(notification)
    if (turnId && trackedTurnId && turnId !== trackedTurnId) {
      continue
    }

    applyNotification(notification)
  }
}

const restoreHydratedLiveStreamTurn = (
  liveStream: LiveStream,
  activeTurnId: string
) => {
  setLiveStreamTurnId(liveStream, activeTurnId)
  liveStream.bufferedNotifications = pendingHistoryNotifications(liveStream.bufferedNotifications, messages.value)
  replayBufferedNotifications(liveStream)

  return session.liveStream === liveStream ? liveStream.turnId : null
}

const clearLiveStream = (reason?: Error) => {
  const liveStream = session.liveStream
  if (!liveStream) {
    interruptRequested.value = false
    return null
  }

  liveStream.unsubscribe?.()
  rejectLiveStreamTurnWaiters(liveStream, reason ?? new Error('The active turn is no longer available.'))
  setSessionLiveStream(null)
  return liveStream
}

const completeLiveStreamTurn = (liveStream: LiveStream | null) => {
  if (!liveStream) {
    return
  }

  liveStream.lockedTurnId = null
  setLiveStreamTurnId(liveStream, null)
}

const ensurePendingLiveStream = async () => {
  const existingLiveStream = currentLiveStream()
  if (existingLiveStream) {
    return existingLiveStream
  }

  if (session.pendingLiveStream) {
    return await session.pendingLiveStream
  }

  const pendingLiveStream = (async () => {
    await ensureProjectRuntime()
    const { threadId, created } = await ensureThread()
    const buffered: CodexRpcNotification[] = []
    clearLiveStream()

    const liveStream = createLiveStreamState(threadId, buffered)
    subscribeThreadNotifications(threadId, liveStream)

    setSessionLiveStream(liveStream)

    if (created && !routeThreadId.value) {
      pendingThreadId.value = threadId
    }

    return liveStream
  })()

  session.pendingLiveStream = pendingLiveStream

  try {
    return await pendingLiveStream
  } finally {
    if (session.pendingLiveStream === pendingLiveStream) {
      session.pendingLiveStream = null
    }
  }
}

const ensureObservedThreadSubscription = async () => {
  if (session.liveStream && session.liveStream.threadId === activeThreadId.value) {
    return session.liveStream
  }

  const threadId = activeThreadId.value
  if (!threadId) {
    return null
  }

  await ensureProjectRuntime()
  const liveStream = createLiveStreamState(threadId)
  subscribeThreadNotifications(threadId, liveStream)
  setSessionLiveStream(liveStream)
  return liveStream
}

const createOptimisticMessageId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `local-user-${crypto.randomUUID()}`
    : `local-user-${Date.now()}-${Math.random().toString(16).slice(2)}`

const buildOptimisticMessage = (text: string, submittedAttachments: DraftAttachment[]): ChatMessage => ({
  id: createOptimisticMessageId(),
  role: 'user',
  parts: [
    ...(text.trim()
      ? [{
          type: 'text' as const,
          text,
          state: 'done' as const
        }]
      : []),
    ...submittedAttachments.map((attachment) => ({
      type: 'attachment' as const,
      attachment: {
        kind: 'image' as const,
        name: attachment.name,
        mediaType: attachment.mediaType,
        url: attachment.previewUrl
      }
    }))
  ]
})

const rememberOptimisticAttachments = (messageId: string, submittedAttachments: DraftAttachment[]) => {
  if (submittedAttachments.length === 0) {
    return
  }

  optimisticAttachmentSnapshots.set(messageId, submittedAttachments)
}

const updateThreadTitleFromUserInput = (threadId: string, text: string) => {
  const nextTitle = normalizeThreadTitleCandidate(text)
  if (!nextTitle) {
    return
  }

  const fallbackTitle = `Thread ${threadId}`
  const currentTitle = threadTitle.value?.trim() ?? ''
  if (currentTitle && currentTitle !== fallbackTitle && currentTitle !== defaultChatTitle) {
    return
  }

  threadTitle.value = nextTitle
  updateThreadSummaryTitle(threadId, nextTitle)
  const currentChatTitle = selectedChat.value?.title?.trim() ?? ''
  if (!currentChatTitle || currentChatTitle === defaultChatTitle) {
    syncChatSessionTitle(nextTitle)
  }
}

const syncChatSessionTitle = (title: string) => {
  if (!isChatSessionWorkspace.value) {
    return
  }

  const chatId = workspaceId.value
  if (!chatId) {
    return
  }

  void renameChat(chatId, title).catch(() => {
    // Keep the live UI responsive even if marker persistence fails.
  })
}

const syncChatSessionTitleFromThread = (thread: { name: string | null, preview: string }) => {
  if (!isChatSessionWorkspace.value) {
    return
  }

  const generatedTitle = normalizeThreadTitleCandidate(thread.name)
  if (generatedTitle) {
    syncChatSessionTitle(generatedTitle)
    return
  }

  const currentChatTitle = selectedChat.value?.title?.trim() ?? ''
  if (!currentChatTitle || currentChatTitle === defaultChatTitle) {
    const initialTitle = normalizeThreadTitleCandidate(thread.preview)
    if (initialTitle) {
      syncChatSessionTitle(initialTitle)
    }
  }
}

const isTextareaElement = (value: unknown): value is HTMLTextAreaElement =>
  typeof HTMLTextAreaElement !== 'undefined'
  && value instanceof HTMLTextAreaElement

const getPromptTextarea = () => {
  const exposed = chatPromptRef.value?.textareaRef
  if (isTextareaElement(exposed)) {
    return exposed
  }

  if (
    typeof exposed === 'object'
    && exposed !== null
    && 'value' in exposed
    && isTextareaElement(exposed.value)
  ) {
    return exposed.value
  }

  return null
}

useComposerHighlights({
  getTextarea: getPromptTextarea,
  text: input,
  skills: insertedSkillMentions,
  mentions: insertedMentionSelections
})

const syncPromptSelectionFromDom = () => {
  const textarea = getPromptTextarea()
  promptSelectionStart.value = textarea?.selectionStart ?? input.value.length
  promptSelectionEnd.value = textarea?.selectionEnd ?? input.value.length

  if (!activeSlashMatchKey.value || activeSlashMatchKey.value !== dismissedSlashMatchKey.value) {
    dismissedSlashMatchKey.value = null
  }

  if (!activeSkillAutocompleteMatchKey.value || activeSkillAutocompleteMatchKey.value !== dismissedSkillAutocompleteMatchKey.value) {
    dismissedSkillAutocompleteMatchKey.value = null
  }

  if (!activeMentionAutocompleteMatchKey.value || activeMentionAutocompleteMatchKey.value !== dismissedMentionAutocompleteMatchKey.value) {
    dismissedMentionAutocompleteMatchKey.value = null
  }
}

const focusPromptAt = async (position?: number) => {
  await nextTick()
  const textarea = getPromptTextarea()
  if (!textarea) {
    return
  }

  const nextPosition = position ?? textarea.value.length
  textarea.focus()
  textarea.setSelectionRange(nextPosition, nextPosition)
  promptSelectionStart.value = nextPosition
  promptSelectionEnd.value = nextPosition
  isPromptFocused.value = true
}

const shouldRetainPromptFocus = (nextFocused: EventTarget | null | undefined) =>
  isFocusWithinContainer(nextFocused, slashDropdownRef.value)
  || isFocusWithinContainer(nextFocused, skillAutocompleteDropdownRef.value)
  || isFocusWithinContainer(nextFocused, mentionAutocompleteDropdownRef.value)

const handlePromptBlur = (event: FocusEvent) => {
  // Composer suggestion popups must stay focusless. If focus ever moves into
  // the overlay, the textarea selection state no longer matches the active
  // token and the menu collapses while the draft still contains `/` or `@`.
  if (shouldRetainPromptFocus(event.relatedTarget)) {
    void focusPromptAt(promptSelectionStart.value)
    return
  }

  isPromptFocused.value = false
}

const handleSlashDropdownPointerDown = (event: PointerEvent) => {
  // Fundamental rule for slash commands: the popup is only a visual chooser.
  // Selection happens through the textarea's keyboard handlers, and mouse/touch
  // clicks must not transfer DOM focus into popup items.
  event.preventDefault()
  void focusPromptAt(promptSelectionStart.value)
}

const handleSkillAutocompletePointerDown = (event: PointerEvent) => {
  event.preventDefault()
  void focusPromptAt(promptSelectionStart.value)
}

const handleMentionAutocompletePointerDown = (event: PointerEvent) => {
  // Mention suggestions follow the same inert-overlay rule as slash commands.
  // Keeping focus anchored in the textarea avoids collapsing the popup while
  // the active `@token` is still being edited.
  event.preventDefault()
  void focusPromptAt(promptSelectionStart.value)
}

const onPromptEnterCapture = (event: KeyboardEvent) => {
  if (mentionAutocompleteOpen.value) {
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()

    const item = highlightedMentionAutocompleteItem.value
    if (item) {
      void selectMentionAutocompleteItem(item)
    }
    return
  }

  if (skillAutocompleteOpen.value) {
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()

    const skill = highlightedSkillAutocompleteResult.value
    if (skill) {
      void selectSkillAutocompleteResult(skill)
    }
    return
  }

}

const setComposerError = (messageText: string) => {
  markAwaitingAssistantOutput(false)
  error.value = messageText
  status.value = 'error'
}

const clearSlashCommandDraft = () => {
  // Successful slash commands consume the draft immediately. Leaving `/usage`
  // or `/review` in the prompt after opening the modal/drawer makes the next
  // edit start from stale command text and feels like the action did not finish.
  input.value = ''
  insertedSkillMentions.value = []
  insertedMentionSelections.value = []
  clearAttachments({ revoke: false })
  dismissedSlashMatchKey.value = null
}

const cloneSkillMentions = (mentions = insertedSkillMentions.value) =>
  mentions.map(mention => ({ ...mention }))

const cloneMentionSelections = (selections = insertedMentionSelections.value) =>
  selections.map(selection => ({ ...selection }))

const applyDraftTextState = (
  nextText: string,
  nextMentions: SkillAutocompleteSelection[] = [],
  nextMentionSelections: MentionAutocompleteSelection[] = []
) => {
  draftText.value = nextText
  insertedSkillMentions.value = cloneSkillMentions(nextMentions)
  insertedMentionSelections.value = cloneMentionSelections(nextMentionSelections)
}

useThreadDraft({
  threadId: routeThreadId,
  drafts: session.drafts,
  read: () => ({
    text: input.value,
    skills: cloneSkillMentions(),
    mentions: cloneMentionSelections(),
    attachments: attachments.value,
    model: selectedModel.value,
    effort: selectedEffort.value,
    serviceTier: selectedServiceTier.value
  }),
  restore: draft => {
    applyDraftTextState(draft?.text ?? '', draft?.skills, draft?.mentions)
    replaceAttachments(draft?.attachments ?? [])
    attachmentError.value = null
  }
})

const moveSlashHighlight = (delta: number) => {
  if (!filteredSlashCommands.value.length) {
    slashHighlightIndex.value = 0
    return
  }

  const maxIndex = filteredSlashCommands.value.length - 1
  const nextIndex = slashHighlightIndex.value + delta
  if (nextIndex < 0) {
    slashHighlightIndex.value = maxIndex
    return
  }

  if (nextIndex > maxIndex) {
    slashHighlightIndex.value = 0
    return
  }

  slashHighlightIndex.value = nextIndex
}

const moveSkillAutocompleteHighlight = (delta: number) => {
  if (!filteredSkillAutocompleteResults.value.length) {
    skillAutocompleteHighlightIndex.value = 0
    return
  }

  const maxIndex = filteredSkillAutocompleteResults.value.length - 1
  const nextIndex = skillAutocompleteHighlightIndex.value + delta
  if (nextIndex < 0) {
    skillAutocompleteHighlightIndex.value = maxIndex
    return
  }

  if (nextIndex > maxIndex) {
    skillAutocompleteHighlightIndex.value = 0
    return
  }

  skillAutocompleteHighlightIndex.value = nextIndex
}

const moveMentionAutocompleteHighlight = (delta: number) => {
  if (!flatMentionAutocompleteItems.value.length) {
    mentionAutocompleteHighlightIndex.value = 0
    mentionAutocompleteUserNavigated.value = false
    return
  }

  mentionAutocompleteUserNavigated.value = true
  const maxIndex = flatMentionAutocompleteItems.value.length - 1
  const nextIndex = effectiveMentionAutocompleteHighlightIndex.value + delta
  if (nextIndex < 0) {
    mentionAutocompleteHighlightIndex.value = maxIndex
    return
  }

  if (nextIndex > maxIndex) {
    mentionAutocompleteHighlightIndex.value = 0
    return
  }

  mentionAutocompleteHighlightIndex.value = nextIndex
}

const resolveSlashCommandIcon = (command: SlashCommandDefinition) => {
  if (command.name === 'plan') {
    return 'i-lucide-list-checks'
  }

  if (command.name === 'review') {
    return 'i-lucide-search-check'
  }

  if (command.name === 'goal') {
    return 'i-lucide-flag'
  }

  if (command.name === 'usage' || command.name === 'status') {
    return 'i-lucide-gauge'
  }

  return 'i-lucide-terminal'
}

const completeSlashCommand = async (command: SlashCommandDefinition) => {
  const match = activeSlashMatch.value
  if (!match) {
    return
  }

  dismissedSlashMatchKey.value = null
  const completion = toSlashCommandCompletion(command)
  input.value = `${input.value.slice(0, match.start)}${completion}${input.value.slice(match.end)}`
  await focusPromptAt(match.start + completion.length)
}

const resolveSkillAutocompleteDescription = (skill: SkillAutocompleteEntry) =>
  skill.shortDescription ?? skill.description

const resolveSkillAutocompleteLabel = (skill: SkillAutocompleteEntry) =>
  skill.displayName?.trim() || skill.name

const resolveAgentMentionDescription = (agent: AgentMentionAutocompleteEntry) => {
  const parts = [
    agent.role,
    agent.status ? agent.status.replace(/^pendingInit$/u, 'pending') : null
  ].filter((value): value is string => Boolean(value))

  return parts.length > 0 ? parts.join(' · ') : null
}

const resolvePluginMentionLabel = (plugin: PluginMentionAutocompleteEntry) =>
  plugin.displayName?.trim() || plugin.name

const resolvePluginMentionAvatarText = (plugin: PluginMentionAutocompleteEntry) => {
  const normalized = resolvePluginMentionLabel(plugin).replace(/\s+/gu, '').trim()
  return Array.from(normalized || 'PL').slice(0, 2).join('').toUpperCase()
}

const resolvePluginMentionAvatarSrc = (plugin: PluginMentionAutocompleteEntry) =>
  resolvePluginMentionIconUrl({
    workspace: workspaceScope.value,
    path: plugin.composerIcon ?? plugin.logo,
    configuredBase: String(runtimeConfig.public.serverBase ?? '')
  })

const resolvePluginMentionPath = (plugin: PluginMentionAutocompleteEntry) =>
  `plugin://${plugin.name}@${plugin.marketplaceName}`

const resolveSkillAutocompleteIcon = (skill: SkillAutocompleteEntry) => {
  const haystack = [
    skill.name,
    skill.displayName,
    skill.shortDescription,
    skill.description,
    skill.path
  ]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ')
    .toLowerCase()

  if (haystack.includes('github') || haystack.includes('gh-') || /\bci\b/.test(haystack) || haystack.includes('actions')) {
    return 'i-lucide-github'
  }

  if (haystack.includes('image') || haystack.includes('figma') || haystack.includes('bitmap')) {
    return 'i-lucide-image'
  }

  if (haystack.includes('calendar') || haystack.includes('schedule')) {
    return 'i-lucide-calendar'
  }

  if (haystack.includes('gmail') || haystack.includes('email') || haystack.includes('mailbox')) {
    return 'i-lucide-mail'
  }

  if (haystack.includes('slack')) {
    return 'i-lucide-message-square'
  }

  if (haystack.includes('excel') || haystack.includes('sheet') || haystack.includes('csv') || haystack.includes('spreadsheet')) {
    return 'i-lucide-table-properties'
  }

  if (haystack.includes('powerpoint') || haystack.includes('slide') || haystack.includes('presentation') || haystack.includes('canva')) {
    return 'i-lucide-presentation'
  }

  if (haystack.includes('cloudflare') || haystack.includes('worker')) {
    return 'i-lucide-cloud'
  }

  if (haystack.includes('plugin')) {
    return 'i-lucide-plug'
  }

  return 'i-lucide-badge-plus'
}

const selectSkillAutocompleteResult = async (skill: SkillAutocompleteEntry) => {
  const activeMatch = activeSkillAutocompleteMatch.value
  if (!activeMatch) {
    return
  }

  dismissedSkillAutocompleteMatchKey.value = null
  skillAutocompleteError.value = null
  const completion = toSkillAutocompleteCompletion(skill)
  const nextDraft = replaceActiveSkillAutocompleteMatch(input.value, activeMatch, completion)
  const nextMentions = reconcileSkillAutocompleteSelections(
    input.value,
    nextDraft.value,
    insertedSkillMentions.value
  )
  const nextMentionSelections = reconcileMentionAutocompleteSelections(
    input.value,
    nextDraft.value,
    insertedMentionSelections.value
  )

  nextMentions.push({
    start: nextDraft.tokenStart,
    end: nextDraft.tokenEnd,
    name: skill.name,
    path: skill.path
  })

  applyDraftTextState(nextDraft.value, nextMentions, nextMentionSelections)
  await focusPromptAt(nextDraft.caret)
}

const resolveFileAutocompleteIcon = (match: Pick<NormalizedFuzzyFileSearchMatch, 'matchType'>) =>
  match.matchType === 'directory' ? 'i-lucide-folder-open' : 'i-lucide-file-code-2'

const renderFileAutocompletePathSegments = (
  match: Pick<NormalizedFuzzyFileSearchMatch, 'path' | 'indices'>
): FileAutocompletePathSegment[] =>
  buildFileAutocompletePathSegments(match)

const selectAgentMentionEntry = async (agent: AgentMentionAutocompleteEntry) => {
  const activeMatch = activeMentionAutocompleteMatch.value
  if (!activeMatch) {
    return
  }

  dismissedMentionAutocompleteMatchKey.value = null
  fileAutocompleteError.value = null
  const replacement = toAgentMentionToken(agent)
  const nextDraft = replaceActiveMentionAutocompleteMatch(input.value, activeMatch, replacement)
  const nextSkillMentions = reconcileSkillAutocompleteSelections(
    input.value,
    nextDraft.value,
    insertedSkillMentions.value
  )
  const nextMentionSelections = reconcileMentionAutocompleteSelections(
    input.value,
    nextDraft.value,
    insertedMentionSelections.value
  )

  nextMentionSelections.push({
    start: nextDraft.tokenStart,
    end: nextDraft.tokenEnd,
    kind: 'agent',
    token: replacement,
    name: agent.name,
    threadId: agent.threadId
  })

  applyDraftTextState(nextDraft.value, nextSkillMentions, nextMentionSelections)
  await focusPromptAt(nextDraft.caret)
}

const selectPluginMentionEntry = async (plugin: PluginMentionAutocompleteEntry) => {
  const activeMatch = activeMentionAutocompleteMatch.value
  if (!activeMatch) {
    return
  }

  dismissedMentionAutocompleteMatchKey.value = null
  fileAutocompleteError.value = null
  const replacement = toPluginMentionToken(plugin)
  const nextDraft = replaceActiveMentionAutocompleteMatch(input.value, activeMatch, replacement)
  const nextSkillMentions = reconcileSkillAutocompleteSelections(
    input.value,
    nextDraft.value,
    insertedSkillMentions.value
  )
  const nextMentionSelections = reconcileMentionAutocompleteSelections(
    input.value,
    nextDraft.value,
    insertedMentionSelections.value
  )

  nextMentionSelections.push({
    start: nextDraft.tokenStart,
    end: nextDraft.tokenEnd,
    kind: 'plugin',
    token: replacement,
    name: resolvePluginMentionLabel(plugin),
    path: resolvePluginMentionPath(plugin)
  })

  applyDraftTextState(nextDraft.value, nextSkillMentions, nextMentionSelections)
  await focusPromptAt(nextDraft.caret)
}

const selectFileAutocompleteResult = async (match: NormalizedFuzzyFileSearchMatch) => {
  const activeMatch = activeMentionAutocompleteMatch.value
  if (!activeMatch) {
    return
  }

  dismissedMentionAutocompleteMatchKey.value = null
  fileAutocompleteError.value = null
  const replacement = toFileAutocompleteHandle(match)
  const nextDraft = replaceActiveFileAutocompleteMatch(input.value, activeMatch, replacement)
  const nextSkillMentions = reconcileSkillAutocompleteSelections(
    input.value,
    nextDraft.value,
    insertedSkillMentions.value
  )
  const nextMentionSelections = reconcileMentionAutocompleteSelections(
    input.value,
    nextDraft.value,
    insertedMentionSelections.value
  )

  applyDraftTextState(nextDraft.value, nextSkillMentions, nextMentionSelections)
  fileAutocompleteResults.value = []
  await focusPromptAt(nextDraft.caret)
}

const selectMentionAutocompleteItem = async (item: MentionAutocompletePaletteItem) => {
  if (item.kind === 'agent') {
    await selectAgentMentionEntry(item.agent)
    return
  }

  if (item.kind === 'plugin') {
    await selectPluginMentionEntry(item.plugin)
    return
  }

  await selectFileAutocompleteResult(item.file)
}

const syncMentionAutocompleteScroll = async () => {
  await nextTick()

  const selected = mentionAutocompleteListRef.value?.querySelector<HTMLElement>(
    '[data-mention-autocomplete-option][aria-selected="true"]'
  )
  selected?.scrollIntoView({
    block: 'nearest'
  })
}

const resolveMentionAutocompleteIndex = (item: MentionAutocompletePaletteItem) =>
  flatMentionAutocompleteItems.value.findIndex(candidate => candidate.key === item.key)

const syncSkillAutocompleteScroll = async () => {
  await nextTick()

  const selected = skillAutocompleteListRef.value?.querySelector<HTMLElement>(
    '[data-skill-autocomplete-option][aria-selected="true"]'
  )
  selected?.scrollIntoView({
    block: 'nearest'
  })
}

const shouldReloadPluginMentionCatalog = (projectPath: string) =>
  pluginMentionCatalogCwd.value !== projectPath

const loadPluginMentionCatalog = async (options?: {
  projectPath?: string | null
  requestSequence?: number | null
}) => {
  const projectPath = options?.projectPath ?? selectedProject.value?.projectPath ?? null
  if (!projectPath) {
    pluginMentionCatalog.value = []
    pluginMentionCatalogCwd.value = null
    pluginMentionError.value = null
    return []
  }

  await ensureProjectRuntime()
  const response = await getRuntimeClient().request('plugin/list', {
    cwds: [projectPath]
  })
  const plugins = normalizePluginListResponse(response)

  if (options?.requestSequence != null && options.requestSequence !== pluginMentionRequestSequence) {
    return pluginMentionCatalog.value
  }

  pluginMentionCatalog.value = plugins
  pluginMentionCatalogCwd.value = projectPath
  pluginMentionError.value = null
  return plugins
}

const shouldReloadSkillAutocompleteCatalog = (projectPath: string) =>
  skillAutocompleteCatalogCwd.value !== projectPath
  || skillAutocompleteCatalogVersion.value !== skillAutocompleteInvalidationVersion.value

const isLatestSkillAutocompleteRequest = (requestSequence?: number | null) =>
  requestSequence == null || requestSequence === skillAutocompleteRequestSequence

const loadSkillAutocompleteCatalog = async (options?: {
  forceReload?: boolean
  projectPath?: string | null
  requestSequence?: number | null
}) => {
  const projectPath = options?.projectPath ?? selectedProject.value?.projectPath ?? null
  if (!projectPath) {
    skillAutocompleteCatalog.value = []
    skillAutocompleteCatalogCwd.value = null
    skillAutocompleteCatalogVersion.value = -1
    skillAutocompleteError.value = null
    return []
  }

  await ensureProjectRuntime()
  const response = await getRuntimeClient().request('skills/list', {
    cwds: [projectPath],
    forceReload: options?.forceReload ? true : undefined
  })

  const entries = normalizeSkillsListResponse(response)
  const entry = entries.find(candidate => candidate.cwd === projectPath) ?? entries[0] ?? null
  const skills = entry?.skills.filter(skill => skill.enabled) ?? []
  const nextError = skills.length === 0 && entry?.errors.length
    ? entry.errors.map(errorEntry => errorEntry.message).join('\n')
    : null

  if (!isLatestSkillAutocompleteRequest(options?.requestSequence)) {
    return skillAutocompleteCatalog.value
  }

  skillAutocompleteCatalog.value = skills
  skillAutocompleteCatalogCwd.value = projectPath
  skillAutocompleteCatalogVersion.value = skillAutocompleteInvalidationVersion.value
  skillAutocompleteError.value = nextError

  return skills
}

const ensureSkillAutocompleteCatalogCurrent = async () => {
  const projectPath = selectedProject.value?.projectPath ?? null
  if (!projectPath) {
    return skillAutocompleteCatalog.value
  }

  if (!shouldReloadSkillAutocompleteCatalog(projectPath)) {
    return skillAutocompleteCatalog.value
  }

  const requestSequence = ++skillAutocompleteRequestSequence
  return await loadSkillAutocompleteCatalog({
    forceReload: skillAutocompleteCatalogCwd.value === projectPath,
    projectPath,
    requestSequence
  })
}

type SlashCommandSubmissionResult = {
  consumed: boolean
  replacementText?: string
}

const handleSlashCommandSubmission = async (
  rawText: string,
  submittedAttachments: DraftAttachment[]
): Promise<SlashCommandSubmissionResult> => {
  const slashCommand = parseSubmittedSlashCommand(rawText)
  if (!slashCommand) {
    return {
      consumed: false
    }
  }

  if (!slashCommands.value.some(candidate => candidate.name === slashCommand.name)) {
    return {
      consumed: false
    }
  }

  const dispatchAction = resolveSlashCommandDispatch({
    slashCommand,
    attachmentsCount: submittedAttachments.length,
    planModeAvailable: Boolean(planCollaborationModeMask.value) || !collaborationModesLoaded.value,
    planModeUnavailableMessage: collaborationModesError.value
  })

  switch (dispatchAction.type) {
    case 'passThrough':
      return {
        consumed: false
      }
    case 'error':
      setComposerError(dispatchAction.message)
      return {
        consumed: true
      }
    case 'openReview':
      error.value = null
      status.value = 'ready'
      clearSlashCommandDraft()
      openReviewDrawer(rawText.trim())
      await focusPromptAt(0)
      return {
        consumed: true
      }
    case 'openUsageStatus':
      error.value = null
      status.value = 'ready'
      clearSlashCommandDraft()
      usageStatusModalOpen.value = true
      return {
        consumed: true
      }
    case 'openGoal':
      error.value = null
      status.value = 'ready'
      clearSlashCommandDraft()
      await openGoalSummary()
      await focusPromptAt(0)
      return {
        consumed: true
      }
    case 'setGoalObjective': {
      const succeeded = await setGoalObjective(dispatchAction.objective)
      if (succeeded) {
        error.value = null
        status.value = 'ready'
        clearSlashCommandDraft()
        await focusPromptAt(0)
      }
      return {
        consumed: true
      }
    }
    case 'setGoalStatus': {
      const succeeded = await setGoalStatus(dispatchAction.status)
      if (succeeded) {
        error.value = null
        status.value = 'ready'
        clearSlashCommandDraft()
        await focusPromptAt(0)
      }
      return {
        consumed: true
      }
    }
    case 'clearGoal': {
      const succeeded = await clearGoal()
      if (succeeded) {
        error.value = null
        status.value = 'ready'
        clearSlashCommandDraft()
        await focusPromptAt(0)
      }
      return {
        consumed: true
      }
    }
    case 'editGoal':
      error.value = null
      status.value = 'ready'
      clearSlashCommandDraft()
      await openGoalEditor()
      return {
        consumed: true
      }
    case 'activatePlanMode':
      try {
        await setCurrentThreadCollaborationMode('plan')
      } catch (caughtError) {
        setComposerError(caughtError instanceof Error ? caughtError.message : String(caughtError))
        return {
          consumed: true
        }
      }

      error.value = null
      status.value = 'ready'
      clearSlashCommandDraft()
      closePlanImplementationPrompt()
      await focusPromptAt(0)
      return {
        consumed: true
      }
    case 'submitPlanPrompt':
      try {
        await ensurePlanModeAvailable()
        setThreadCollaborationModeMask(activeThreadId.value ?? routeThreadId.value, planCollaborationModeMask.value)
      } catch (caughtError) {
        setComposerError(caughtError instanceof Error ? caughtError.message : String(caughtError))
        return {
          consumed: true
        }
      }

      error.value = null
      status.value = 'ready'
      closePlanImplementationPrompt()
      return {
        consumed: false,
        replacementText: dispatchAction.text
      }
  }
}

const activateSlashCommand = async (
  command: SlashCommandDefinition,
  mode: 'complete' | 'execute'
) => {
  if (mode === 'complete') {
    await completeSlashCommand(command)
    return
  }

  await handleSlashCommandSubmission(`/${command.name}`, attachments.value.slice())
}

const handleUsageStatusOpenChange = (open: boolean) => {
  usageStatusModalOpen.value = open
}

const removeOptimisticMessage = (messageId: string) => {
  messages.value = removeChatMessage(messages.value, messageId)
  optimisticAttachmentSnapshots.delete(messageId)
}

const markAwaitingAssistantOutput = (nextValue: boolean) => {
  awaitingAssistantOutput.value = nextValue
}

const markAssistantOutputStartedForItem = (item: ThreadItem) => {
  if (item.type !== 'userMessage') {
    markAwaitingAssistantOutput(false)
  }
}

const applySelectedThreadSettings = async (threadId: string) => {
  await getRuntimeClient().request<ThreadSettingsUpdateResponse>('thread/settings/update', {
    threadId,
    model: selectedModel.value,
    effort: selectedEffort.value,
    serviceTier: selectedServiceTier.value
  } satisfies ThreadSettingsUpdateParams)
}

const restoreDraftIfPristine = (
  text: string,
  submittedAttachments: DraftAttachment[],
  submittedSkillMentions: SkillAutocompleteSelection[] = [],
  submittedMentionSelections: MentionAutocompleteSelection[] = []
) => {
  if (!input.value.trim()) {
    applyDraftTextState(text, submittedSkillMentions, submittedMentionSelections)
  }

  if (attachments.value.length === 0 && submittedAttachments.length > 0) {
    replaceAttachments(submittedAttachments)
  }
}

const reviewWorkflow = useChatReviewWorkflow({
  projectId: workspaceId.value,
  serverBase: String(runtimeConfig.public.serverBase ?? ''),
  input,
  attachments,
  hasPendingRequest,
  isWorkflowBusy: computed(() => isWorkflowBusy.value || sendMessageLocked.value),
  supportsGit: supportsWorkspaceGit,
  error,
  status,
  tokenUsage,
  messages,
  setComposerError,
  markAwaitingAssistantOutput,
  clearAttachments,
  restoreDraftIfPristine: (text, submittedAttachments) =>
    restoreDraftIfPristine(text, submittedAttachments),
  ensurePendingLiveStream: async () => {
    await ensurePromptControlsReady()
    if (pendingThreadHydration && shouldAwaitThreadHydration({
      hasPendingThreadHydration: true,
      routeThreadId: routeThreadId.value
    })) {
      await pendingThreadHydration
    }
    const liveStream = await ensurePendingLiveStream()
    await applySelectedThreadSettings(liveStream.threadId)
    return liveStream
  },
  getClient: () => getRuntimeClient(),
  lockLiveStreamTurnId,
  replayBufferedNotifications,
  clearDismissedSlashMatch: () => {
    dismissedSlashMatchKey.value = null
  }
})

const {
  reviewDrawerOpen,
  reviewDrawerMode,
  reviewBaseBranches,
  reviewCurrentBranch,
  reviewBranchesLoading,
  reviewBranchesError,
  reviewStartPending,
  openReviewDrawer,
  openBaseBranchPicker,
  startReview,
  handleReviewDrawerOpenChange,
  handleReviewDrawerBack
} = reviewWorkflow

const goalWorkflow = useChatGoalWorkflow({
  activeThreadId,
  threadGoals,
  ensurePendingLiveStream,
  getClient: () => getRuntimeClient(),
  setComposerError
})

const {
  goalDrawerOpen,
  goalDrawerMode,
  goalDrawerLoading,
  goalDrawerSubmitting,
  goalDrawerError,
  goalDraftObjective,
  currentThreadGoal,
  applyThreadGoalUpdatedNotification,
  applyThreadGoalClearedNotification,
  openGoalSummary,
  setGoalObjective,
  setGoalStatus,
  clearGoal,
  openGoalEditor,
  saveGoalEdit,
  handleGoalDrawerOpenChange
} = goalWorkflow

const planWorkflow = useChatPlanWorkflow({
  projectId: workspaceId.value,
  routeThreadId,
  activeThreadId,
  hasPendingRequest,
  isBusy: computed(() => isWorkflowBusy.value || reviewStartPending.value),
  selectedProjectStatus: computed(() => selectedProject.value?.status ?? null),
  selectedModel,
  selectedEffort,
  threadPlans,
  threadCollaborationModeMasks,
  collaborationModeMasks,
  collaborationModesLoaded,
  collaborationModesLoading,
  collaborationModesError,
  latestPlanTurnId,
  queuedPlanImplementationPromptTurnId,
  queuedPlanImplementationPromptThreadId,
  planImplementationPromptTurnId,
  planImplementationPromptThreadId,
  shownPlanImplementationPromptTurnIds: session.shownPlanImplementationPromptTurnIds,
  ensureProjectRuntime,
  getClient: () => getRuntimeClient()
})

const {
  currentThreadCollaborationModeMask,
  planCollaborationModeMask,
  currentCollaborationModeLabel,
  isPlanModeActive,
  currentThreadPlan,
  isPlanImplementationPromptOpen,
  setThreadPlanPanelOpen,
  clearThreadPlanState,
  updateThreadPlanState,
  shouldResetThreadPlanForTurn,
  setThreadCollaborationModeMask,
  moveDraftCollaborationModeToThread,
  buildCurrentTurnCollaborationMode,
  ensurePlanModeAvailable,
  setCurrentThreadCollaborationMode,
  closePlanImplementationPrompt,
  maybeQueuePlanImplementationPrompt
} = planWorkflow

const subagentPanelsController = useSubagentPanelsController({
  workspace: workspaceScope,
  activeThreadId,
  projectId: workspaceId.value,
  subagentPanels,
  ensureProjectRuntime,
  getClient: () => getRuntimeClient(),
  isActiveTurnStatus,
  currentLiveStream
})

const {
  getSubagentPanel,
  createSubagentPanelState,
  upsertSubagentPanel,
  rememberObservedSubagentThread,
  bootstrapSubagentPanel,
  applySubagentActivityItem,
  rebuildSubagentPanelsFromThread,
  applySubagentNotification
} = subagentPanelsController
const history = useTranscriptHistory({
  getClient: getRuntimeClient,
  threadId: activeThreadId,
  viewport: scrollViewport,
  messages,
  pinned: pinnedToBottom,
  discoverEarlierSubagents: subagentPanelsController.discoverEarlierSubagents
})
const {
  cursor: historyCursor, loading: loadingHistory, error: historyError,
  rows: displayMessages, sourcePage, selectedId: selectedSourceId
} = history
const findOpen = ref(false)
const delivery = useVisibleReceipt({
  receipts, getClient: getRuntimeClient, threadId: activeThreadId,
  viewport: scrollViewport, history, finding: findOpen, messages
})
const { unread, marker: unreadMarker, jumping, notice: readNotice } = delivery
const findPanel = ref<InstanceType<typeof ThreadFind>>()
const findUnsupported = ref(false)
const canFind = () => Boolean(activeThreadId.value && history.paginated.value !== false && !findUnsupported.value)
const openFind = () => {
  findOpen.value = true
  requestAnimationFrame(() => findPanel.value?.focus())
}
useThreadAction(workspaceScope, {
  id: 'find', label: 'Find in thread', icon: 'i-lucide-search', onSelect: openFind,
  visible: () => Boolean(activeThreadId.value), disabled: () => !canFind()
})
const searchOccurrences = (params: ThreadSearchOccurrencesParams) =>
  getRuntimeClient().request<ThreadSearchOccurrencesResponse>('thread/searchOccurrences', params)
const isVisibleHit = (hit: ThreadSearchOccurrence) => {
  const row = findSourceRow(displayMessages.value, hit)
  if (!row || row.redacted || row.questions?.length || row.role === 'system') return false
  const match = hit.snippet.slice(hit.snippetMatchRange.start, hit.snippetMatchRange.end)
  return row.parts.some(part => part.type === 'text' && part.text.toLowerCase().includes(match.toLowerCase()))
}
const handleFindShortcut = (event: KeyboardEvent) => {
  const viewport = scrollViewport.value
  if (!canFind() || !viewport || !isTranscriptFind(event, viewport)) return
  event.preventDefault()
  openFind()
}
onMounted(() => document.addEventListener('keydown', handleFindShortcut))
onBeforeUnmount(() => document.removeEventListener('keydown', handleFindShortcut))
watch([activeThreadId, routeThreadId, workspaceId], () => {
  findOpen.value = false
  findUnsupported.value = false
  history.leaveSource()
}, { flush: 'sync' })

const libraryConnected = ref(false)
const libraryThreadId = computed(() => {
  const id = activeThreadId.value
  return id && id === session.loadedThreadId.value && id === routeThreadId.value && workspaceId.value && libraryConnected.value
    ? id
    : null
})
const { panel: libraryPanel, memory, readMemory, close: closeLibrary } = useThreadLibrary(
  workspaceScope, libraryThreadId, getRuntimeClient
)

const isBusy = computed(() =>
  isWorkflowBusy.value
  || reviewStartPending.value
)
const isWorkspaceBranchControlDisabled = computed(() =>
  hasPendingRequest.value
  || isBusy.value
  || sendMessageLocked.value
)

const refreshWorkspaceGitBranchesInBackground = (activity: string) => {
  void refreshWorkspaceGitBranchesForActivity(activity)
}

const refreshWorkspaceGitBranchesFromEnvironment = (signal: string) => {
  if (!import.meta.client || document.visibilityState !== 'visible') {
    return
  }

  void refreshWorkspaceGitBranchesForEnvironmentSignal(signal)
}

const untrackPendingUserMessage = (messageId: string) => {
  const liveStream = currentLiveStream()
  if (!liveStream) {
    return
  }

  liveStream.pendingUserMessageIds = removePendingUserMessageId(liveStream.pendingUserMessageIds, messageId)
}

const reconcilePendingUserMessage = (
  confirmedMessage: ChatMessage,
  clientUserMessageId?: string | null
) => {
  const liveStream = currentLiveStream()
  const optimisticMessageId = resolvePendingUserMessageId(
    liveStream?.pendingUserMessageIds ?? [],
    clientUserMessageId
  )
  if (!optimisticMessageId) {
    messages.value = upsertStreamingMessage(messages.value, confirmedMessage)
    return
  }

  if (liveStream) {
    liveStream.pendingUserMessageIds = removePendingUserMessageId(
      liveStream.pendingUserMessageIds,
      optimisticMessageId
    )
  }

  const pendingAttachments = optimisticAttachmentSnapshots.get(optimisticMessageId)
  if (pendingAttachments) {
    discardSnapshot(pendingAttachments)
    optimisticAttachmentSnapshots.delete(optimisticMessageId)
  }

  messages.value = reconcileOptimisticUserMessage(messages.value, optimisticMessageId, confirmedMessage)
}

const clearPendingOptimisticMessages = (liveStream: LiveStream | null, options?: { discardSnapshots?: boolean }) => {
  if (!liveStream) {
    return
  }

  for (const messageId of liveStream.pendingUserMessageIds) {
    messages.value = removeChatMessage(messages.value, messageId)
    const pendingAttachments = optimisticAttachmentSnapshots.get(messageId)
    if (options?.discardSnapshots && pendingAttachments) {
      discardSnapshot(pendingAttachments)
    }
    optimisticAttachmentSnapshots.delete(messageId)
  }

  liveStream.pendingUserMessageIds = []
}

const submitTurnStart = async (input: {
  client: ReturnType<typeof getRuntimeClient>
  liveStream: LiveStream
  text: string
  submittedAttachments: DraftAttachment[]
  additionalInput?: ReturnType<typeof buildMentionAutocompleteSubmission>['pluginInput']
  collaborationMode?: CollaborationMode | null
  uploadedAttachments?: PersistedProjectAttachment[]
  optimisticMessageId: string
  queueOptimisticMessage?: boolean
  expectedThreadId?: string
}) => {
  const {
    client,
    liveStream,
    text,
    submittedAttachments,
    additionalInput = [],
    collaborationMode = null,
    uploadedAttachments: existingUploadedAttachments,
    optimisticMessageId,
    queueOptimisticMessage: shouldQueueOptimisticMessage = true
  } = input

  if (shouldQueueOptimisticMessage) {
    queuePendingUserMessage(liveStream, optimisticMessageId)
  }

  const uploadedAttachments = existingUploadedAttachments
    ?? await uploadAttachments(liveStream.threadId, submittedAttachments)
  assertAnswerThread(input.expectedThreadId, liveStream.threadId)
  const turnStart = await client.request<TurnStartResponse>('turn/start', {
    threadId: liveStream.threadId,
    clientUserMessageId: optimisticMessageId,
    input: buildTurnStartInput(text, uploadedAttachments, additionalInput),
    collaborationMode,
    ...buildTurnOverrides(selectedModel.value, selectedEffort.value, selectedServiceTier.value)
  } satisfies TurnStartParams)

  tokenUsage.value = null
  setLiveStreamTurnId(liveStream, turnStart.turn.id)
  replayBufferedNotifications(liveStream)
}

const sendMentionedAgentMessage = async (input: {
  threadId: string
  text: string
  submittedAttachments: DraftAttachment[]
  additionalInput: ReturnType<typeof buildMentionAutocompleteSubmission>['pluginInput']
}) => {
  const client = getRuntimeClient()
  const { threadId, text, submittedAttachments, additionalInput } = input

  await ensureObservedThreadSubscription()
  await bootstrapSubagentPanel(threadId)
  rememberObservedSubagentThread(threadId)
  const uploadedAttachments = await uploadAttachments(threadId, submittedAttachments)
  const currentTurnId = getSubagentPanel(threadId)?.turnId ?? null

  if (currentTurnId) {
    try {
      await client.request<TurnSteerResponse>('turn/steer', {
        threadId,
        expectedTurnId: currentTurnId,
        input: buildTurnStartInput(text, uploadedAttachments, additionalInput)
      } satisfies TurnSteerParams)
      return
    } catch (caughtError) {
      const errorToHandle = caughtError instanceof Error ? caughtError : new Error(String(caughtError))
      if (!shouldRetrySteerWithTurnStart(errorToHandle.message)) {
        throw errorToHandle
      }
    }
  }

  const turnStart = await client.request<TurnStartResponse>('turn/start', {
    threadId,
    input: buildTurnStartInput(text, uploadedAttachments, additionalInput),
    cwd: selectedProject.value?.projectPath ?? null,
    approvalPolicy: 'never',
    ...buildTurnOverrides(selectedModel.value, selectedEffort.value, selectedServiceTier.value)
  } satisfies TurnStartParams)

  upsertSubagentPanel(threadId, (panel) => ({
    ...(panel ?? createSubagentPanelState(threadId)),
    turnId: turnStart.turn.id,
    status: 'running',
    bootstrapped: panel?.bootstrapped ?? true,
    lastSeenAt: Date.now()
  }))
}

const isTextPart = (part: ChatPart): part is Extract<ChatPart, { type: 'text' }> =>
  part.type === 'text'

const isItemPart = (part: ChatPart): part is Extract<ChatPart, { type: typeof ITEM_PART }> =>
  part.type === ITEM_PART

const getFallbackItemData = (message: ChatMessage) => {
  const itemPart = message.parts.find(isItemPart)
  if (!itemPart) {
    throw new Error('Expected fallback item part.')
  }

  return itemPart.data
}

const readChatScrollMetrics = (viewport: HTMLElement): ChatScrollMetrics => ({
  clientHeight: viewport.clientHeight,
  scrollHeight: viewport.scrollHeight,
  scrollTop: viewport.scrollTop
})

const updatePinnedState = () => {
  const viewport = scrollViewport.value
  if (!viewport) {
    return
  }

  const currentMetrics = readChatScrollMetrics(viewport)
  pinnedToBottom.value = !selectedSourceId.value && resolveChatScrollPinnedState({
    current: currentMetrics,
    previous: lastScrollMetrics,
    wasPinned: pinnedToBottom.value
  })
  lastScrollMetrics = currentMetrics
}

const onTranscriptScroll = () => {
  const previous = lastScrollMetrics
  delivery.check()
  history.releaseOnScroll()
  updatePinnedState()
  if (!selectedSourceId.value && !historyError.value && lastScrollMetrics && shouldLoadEarlier(lastScrollMetrics, previous)) {
    void history.loadEarlier()
  }
}

const scrollToBottom = (behavior: ScrollBehavior = 'auto') => {
  const viewport = scrollViewport.value
  if (!viewport) {
    return
  }

  viewport.scrollTo({
    top: viewport.scrollHeight,
    behavior
  })
  pinnedToBottom.value = true
  lastScrollMetrics = readChatScrollMetrics(viewport)
}

const clearFind = () => {
  const selected = selectedSourceId.value
  history.leaveSource()
  if (selected) {
    pinnedToBottom.value = true
    void scheduleScrollToBottom()
  }
}
const closeFind = () => {
  findOpen.value = false
  clearFind()
  scrollViewport.value?.focus({ preventScroll: true })
}
const jumpToChatBottom = () => {
  // Closing a selected source already schedules a scroll after restoring live rows.
  const hadSelection = Boolean(selectedSourceId.value)
  if (findOpen.value || hadSelection) closeFind()
  if (!hadSelection) scrollToBottom('smooth')
}

const ensureChatSession = async () => {
  if (workspaceKind !== 'chat') {
    return null
  }

  if (activeChatId.value) {
    return activeChatId.value
  }

  const chat = await createChat()
  activeChatId.value = chat.chatId
  return chat.chatId
}

const promoteDraftChatSession = (chatId: string) => {
  if (workspaceKind !== 'chat' || initialWorkspaceId !== 'draft') {
    return
  }

  const nextWorkspaceSessionKey = `chat:${chatId}`
  promoteChatSession(workspaceSessionKey, nextWorkspaceSessionKey)
  promoteSharedRealtimeConversation(workspaceSessionKey, nextWorkspaceSessionKey)
  promoteThreadSummaries(workspaceSessionKey, nextWorkspaceSessionKey)
  promotePendingUserRequestSessions(workspaceSessionKey, nextWorkspaceSessionKey)
}

const routeDraftChatToSession = async () => {
  if (workspaceKind !== 'chat' || routeChatId.value || !activeChatId.value) {
    return
  }

  promoteDraftChatSession(activeChatId.value)
  await router.replace(toChatRoute(activeChatId.value))
}

const scheduleScrollToBottom = async (behavior: ScrollBehavior = 'auto') => {
  await nextTick()

  if (!import.meta.client) {
    scrollToBottom(behavior)
    return
  }

  if (scrollToBottomFrame !== null) {
    window.cancelAnimationFrame(scrollToBottomFrame)
  }

  scrollToBottomFrame = requestAnimationFrame(() => {
    scrollToBottomFrame = null
    if (pinnedToBottom.value) {
      scrollToBottom(behavior)
    }
  })
}

const maintainBottomScrollIfPinned = () => {
  history.restorePosition()
  delivery.check()
  updatePinnedState()
  if (pinnedToBottom.value) {
    void scheduleScrollToBottom('auto')
  }
}

async function ensureProjectRuntime() {
  if (workspaceKind === 'chat') {
    const chatId = await ensureChatSession()
    if (!chatId) {
      throw new Error('Chat session could not be created.')
    }
    ensureRuntimeSubscriptions()

    if (!chatsLoaded.value) {
      await refreshChats()
    }
    if (selectedProject.value?.status === 'running') {
      return
    }
    await startChat(chatId)
    return
  }

  if (!loaded.value) {
    await refreshProjects()
  }
  if (selectedProject.value?.status === 'running') {
    return
  }

  await startProject(workspaceId.value)
}

const rememberThreadLastTurnStatus = (
  threadId: string | null,
  turnStatus: Thread['turns'][number]['status'] | null | undefined
) => {
  if (!threadId) {
    return
  }
  if (turnStatus) {
    threadLastTurnStatuses.value[threadId] = turnStatus
  } else {
    delete threadLastTurnStatuses.value[threadId]
  }
}

let lifecycleVersion = 0
const syncThreadSnapshot = (response: HistorySnapshot, before: ChatMessage[], version: number, receiptVersion: number) => {
  const { thread } = response
  if (thread.id !== activeThreadId.value) throw new Error('Codex returned history for a different thread.')
  session.loadedThreadId.value = thread.status.type === 'notLoaded' ? null : thread.id
  sample.sync(thread, version === lifecycleVersion)
  history.sync(response, before)
  delivery.snapshot(response, receiptVersion)
  if (pinnedToBottom.value) void scheduleScrollToBottom('auto')
  threadTitle.value = resolveThreadSummaryTitle(thread)
  syncThreadSummary(thread)
  syncChatSessionTitleFromThread(thread)
  rebuildSubagentPanelsFromThread(thread)
  // A queue read on a cold runtime can race thread/resume.
  if (threadQueueError.value) void threadQueue.refresh()
  if (version !== lifecycleVersion) return false
  const lastTurnStatus = thread.turns.at(-1)?.status
  rememberThreadLastTurnStatus(thread.id, lastTurnStatus)
  threadQueue.restoreFromTurnStatus(lastTurnStatus)
  const latest = thread.turns.slice(-1)
  latestPlanTurnId.value = findLatestPlanTurnId(latest)
  const question = latest[0]?.items.findLast(item => item.type === 'agentMessage' || item.type === 'userMessage')
  if (question?.type === 'agentMessage' && canDisplayAgentMessage(question) && question.questions?.length) {
    asyncQuestions.receive({ id: question.id, questions: question.questions }, latest[0]?.id ?? null)
  }
  maybeQueuePlanImplementationPrompt({
    threadId: thread.id,
    turnId: findLatestCompletedPlanTurnId(latest),
    turnStatus: 'completed'
  })
  return true
}

const hydrateThread = async (threadId: string) => {
  const hydratePromise = (async () => {
    const requestVersion = loadVersion.value + 1
    loadVersion.value = requestVersion
    const previousTier = promptCatalog.matchesThread(threadId) ? selectedServiceTier.value : null
    promptCatalog.reset()
    session.loadedThreadId.value = null
    if (activeThreadId.value !== threadId) {
      history.reset()
      clearLiveStream()
      messages.value = []
      subagentPanels.value = []
      pinnedToBottom.value = true
      lastScrollMetrics = null
    }
    const before = messages.value.slice()
    const receiptVersion = receipts.begin()
    error.value = null
    tokenUsage.value = null
    latestPlanTurnId.value = null

    try {
      await ensureProjectRuntime()
      if (disposed || loadVersion.value !== requestVersion) return
      const client = getRuntimeClient()
      activeThreadId.value = threadId
      const version = lifecycleVersion

      if (session.liveStream && session.liveStream.threadId !== threadId) {
        clearLiveStream()
      }

      if (!session.liveStream) {
        const nextLiveStream = createLiveStreamState(threadId)

        subscribeThreadNotifications(threadId, nextLiveStream)
        setSessionLiveStream(nextLiveStream)
      }

      const { resumeResponse, response } = await runThreadHydrationWithoutPromptControlsGate(
        async () => {
          const shouldResumeThread = !(
            realtimeVoiceActiveWorkspaceKey.value === workspaceSessionKey
            && realtimeVoiceOwningThreadId.value === threadId
          )
          const {
            resumeResponse,
            readResponse
          } = await hydrateThreadView(client, buildThreadResumeParams(threadId), {
            resume: shouldResumeThread
          })
          return { resumeResponse, response: readResponse }
        },
        async ({ resumeResponse, response }) => {
          if (
            disposed || loadVersion.value !== requestVersion
            || activeThreadId.value !== threadId
          ) {
            return
          }

          const selection = threadSelection(response.thread, resumeResponse, previousTier)
          const draft = session.drafts.get(threadId)
          promptCatalog.reset(draft?.model ? {
            ...selection, model: draft.model, effort: draft.effort, serviceTier: draft.serviceTier
          } : selection)
          await loadPromptControls()
        }
      )

      if (disposed || loadVersion.value !== requestVersion || activeThreadId.value !== threadId) {
        return
      }

      permissionProfile.value = resumeResponse?.activePermissionProfile?.id ?? null
      refreshWorkspaceGitBranchesInBackground('thread/resume')
      realtimeVoiceContextEpoch.value += 1
      if (!syncThreadSnapshot(response, before, version, receiptVersion)) return
      markAwaitingAssistantOutput(false)
      if (response.thread.forkedFromId) void goalWorkflow.getGoal(threadId).catch(() => {})
      const activeTurn = resolveHydratedActiveTurn({
        readThread: response.thread,
        resumeThread: resumeResponse?.thread
      })
      const liveStream = session.liveStream
      const activeTurnId = activeTurn?.id ?? null

      if (!activeTurnId) {
        if (session.liveStream === liveStream) {
          clearLiveStream()
        }
        if (!error.value) {
          status.value = 'ready'
        }
        return
      }

      const restoredTurnId = liveStream
        ? restoreHydratedLiveStreamTurn(liveStream, activeTurnId)
        : activeTurnId

      if (!restoredTurnId) {
        if (!error.value) {
          status.value = 'ready'
        }
        return
      }

      status.value = 'streaming'
    } catch (caughtError) {
      if (disposed || loadVersion.value !== requestVersion) return
      clearLiveStream()
      const errorMessage = caughtError instanceof Error ? caughtError.message : String(caughtError)
      if (workspaceKind === 'chat' && /no rollout found for thread id/i.test(errorMessage)) {
        const chatId = workspaceId.value
        if (chatId) {
          await setChatThread(chatId, null).catch(() => null)
        }
        resetDraftThread()
        return
      }

      error.value = errorMessage
      status.value = 'error'
    }
  })()

  pendingThreadHydration = hydratePromise

  try {
    await hydratePromise
  } finally {
    if (pendingThreadHydration === hydratePromise) {
      pendingThreadHydration = null
    }
  }
}

const hasPotentiallyMissedThreadOutput = () =>
  Boolean(
    activeThreadId.value
    && (
      currentLiveStream()
      || status.value === 'submitted'
      || status.value === 'streaming'
    )
  )

const performActiveThreadReactivation = async (reason: ThreadReactivationReason) => {
  const threadId = activeThreadId.value
  if (!threadId) {
    return true
  }

  const requestVersion = loadVersion.value
  const before = messages.value.slice()
  const receiptVersion = receipts.begin()
  const version = lifecycleVersion
  const stale = () => activeThreadId.value !== threadId || disposed || loadVersion.value !== requestVersion
  const client = getRuntimeClient()
  const shouldReconcileThread = hasPotentiallyMissedThreadOutput()
  lastThreadReactivationSyncAt = Date.now()

  try {
    await ensureProjectRuntime()
    if (stale()) return true
    if (!shouldReconcileThread) {
      await recoverThreadAfterReactivation(
        client,
        buildThreadResumeParams(threadId),
        { reconcileThread: false }
      )
      if (activeThreadId.value === threadId) {
        lastWorkspaceDeactivatedAt = null
      }
      return true
    }

    await ensureObservedThreadSubscription()
    if (stale()) return true

    const { resumeResponse, readResponse } = await runThreadHydrationWithoutPromptControlsGate(
      async () => {
        const recoveredThread = await recoverThreadAfterReactivation(
          client,
          buildThreadResumeParams(threadId),
          { reconcileThread: true }
        )
        if (!recoveredThread) {
          throw new Error('The active thread did not return a recovery snapshot.')
        }
        return recoveredThread
      },
      async ({ resumeResponse, readResponse }) => {
        if (stale()) return
        promptCatalog.reset(threadSelection(readResponse.thread, resumeResponse, selectedServiceTier.value))
        await loadPromptControls()
      }
    )
    if (stale()) {
      return true
    }

    permissionProfile.value = resumeResponse.activePermissionProfile?.id ?? null
    refreshWorkspaceGitBranchesInBackground('thread/resume')
    if (!syncThreadSnapshot(readResponse, before, version, receiptVersion)) return true
    markAwaitingAssistantOutput(false)
    lastWorkspaceDeactivatedAt = null

    const activeTurn = resolveHydratedActiveTurn({
      readThread: readResponse.thread,
      resumeThread: resumeResponse.thread
    })
    const liveStream = await ensureObservedThreadSubscription()
    if (stale() || version !== lifecycleVersion) return true
    const activeTurnId = activeTurn?.id ?? null

    if (!activeTurnId) {
      if (session.liveStream === liveStream) {
        clearLiveStream()
      }
      if (!error.value) {
        status.value = 'ready'
      }
      if (pinnedToBottom.value) {
        void scheduleScrollToBottom('auto')
      }
      return true
    }

    const restoredTurnId = liveStream
      ? restoreHydratedLiveStreamTurn(liveStream, activeTurnId)
      : activeTurnId

    if (!restoredTurnId) {
      if (!error.value) {
        status.value = 'ready'
      }
      if (pinnedToBottom.value) {
        void scheduleScrollToBottom('auto')
      }
      return true
    }

    status.value = 'streaming'
    if (pinnedToBottom.value) {
      void scheduleScrollToBottom('auto')
    }
    return true
  } catch (caughtError) {
    if (stale()) {
      return true
    }

    const messageText = caughtError instanceof Error ? caughtError.message : String(caughtError)
    if (!shouldReconcileThread) {
      realtimeVoiceCapability.value = {
        status: 'failed',
        message: `Could not restore the Codex RPC connection after ${reason}: ${messageText}`
      }
      return false
    }

    error.value = `Could not resume the live thread after ${reason}: ${messageText}`
    status.value = 'error'
    return false
  }
}

const threadReactivationRecovery = createThreadReactivationRecoveryCoordinator({
  recover: performActiveThreadReactivation
})

const syncActiveThreadAfterReactivation = (reason: ThreadReactivationReason) => {
  const threadId = activeThreadId.value
  if (!threadId) {
    return null
  }

  if (sendMessageLocked.value || pendingThreadHydration || session.pendingLiveStream) {
    return null
  }

  if (import.meta.client && document.visibilityState === 'hidden') {
    return null
  }

  if (import.meta.client && navigator.onLine === false) {
    return null
  }

  const client = getRuntimeClient()
  const now = Date.now()
  const deactivatedAt = lastWorkspaceDeactivatedAt
  const hadDocumentDeactivation = deactivatedAt !== null
  if (!shouldAttemptThreadReactivationSync({
    reason,
    browserRequiresDeferredSync: isConstrainedBrowserRequiringDeferredSync(),
    transportConnected: client.isConnected(),
    hadDocumentDeactivation
  })) {
    return null
  }

  const delayMs = resolveThreadReactivationDelay({
    now,
    lastRecoveryAt: lastThreadReactivationSyncAt,
    deactivatedAt,
    minimumIntervalMs: THREAD_REACTIVATION_SYNC_MIN_INTERVAL_MS,
    inactiveGraceMs: THREAD_REACTIVATION_INACTIVE_GRACE_MS
  })

  return threadReactivationRecovery.request(reason, delayMs)
}

const resetDraftThread = () => {
  if (!workspaceId.value) promptCatalog.reset()
  else promptCatalog.resetDraft()
  loadVersion.value++
  history.reset()
  clearLiveStream()
  session.pendingLiveStream = null
  activeThreadId.value = null
  session.loadedThreadId.value = null
  threadTitle.value = null
  pendingThreadId.value = null
  autoRedirectThreadId.value = null
  pendingRealtimeVoiceConnectThreadId.value = null
  pendingRealtimeVoiceMicrophoneActivation.value = false
  messages.value = []
  subagentPanels.value = []
  threadGoals.value = {}
  error.value = null
  tokenUsage.value = null
  latestPlanTurnId.value = null
  closePlanImplementationPrompt()
  markAwaitingAssistantOutput(false)
  status.value = 'ready'
}

watch(routeChatId, (chatId) => {
  if (workspaceKind !== 'chat') {
    return
  }

  activeChatId.value = chatId
  if (!chatId) {
    resetDraftThread()
  }
})

const ensureThread = async () => {
  if (activeThreadId.value) {
    return {
      threadId: activeThreadId.value,
      created: false
    }
  }

  await ensurePromptControlsReady()

  await ensureProjectRuntime()
  const client = getRuntimeClient()
  const developerInstructions = await readCodoriDeveloperInstructions(
    client,
    selectedProject.value?.projectPath ?? null
  )
  const response = await client.request<ThreadStartResponse>('thread/start', {
    model: selectedModel.value,
    serviceTier: selectedServiceTier.value,
    cwd: selectedProject.value?.projectPath ?? null,
    projectId: workspaceKind === 'project' ? workspaceId.value : null,
    approvalPolicy: 'never',
    developerInstructions,
    experimentalRawEvents: false
  } satisfies ThreadStartParams)

  promptCatalog.bindStartedThread(threadSelection(response.thread, response, selectedServiceTier.value))
  activeThreadId.value = response.thread.id
  permissionProfile.value = response.activePermissionProfile?.id ?? null
  session.loadedThreadId.value = response.thread.id
  sample.sync(response.thread)
  refreshWorkspaceGitBranchesInBackground('thread/start')
  moveDraftCollaborationModeToThread(response.thread.id)
  threadTitle.value = resolveThreadSummaryTitle(response.thread)
  syncThreadSummary(response.thread)
  syncChatSessionTitleFromThread(response.thread)
  return {
    threadId: response.thread.id,
    created: true
  }
}

const seedStreamingMessage = (item: ThreadItem) => {
  const [seed] = itemToMessages(item, {
    webSearchStatus: item.type === 'webSearch' ? 'inProgress' : undefined
  })
  if (!seed) {
    return
  }

  messages.value = upsertStreamingMessage(messages.value, {
    ...seed,
    pending: true
  })
}

const updateMessage = (
  messageId: string,
  fallbackMessage: ChatMessage,
  transform: (message: ChatMessage) => ChatMessage
) => {
  const existing = messages.value.find(message => message.id === messageId)
  messages.value = upsertStreamingMessage(messages.value, transform(existing ?? fallbackMessage))
}

const appendTextPartDelta = (
  messageId: string,
  delta: string,
  fallbackMessage: ChatMessage
) => {
  updateMessage(messageId, fallbackMessage, (message) => {
    const partIndex = message.parts.findIndex(isTextPart)
    const existingTextPart = partIndex === -1 ? null : message.parts[partIndex] as Extract<ChatPart, { type: 'text' }>
    const nextText = existingTextPart ? `${existingTextPart.text}${delta}` : delta
    const nextTextPart: Extract<ChatPart, { type: 'text' }> = {
      type: 'text',
      text: nextText,
      state: 'streaming'
    }
    const nextParts = partIndex === -1
      ? [...message.parts, nextTextPart]
      : message.parts.map((part, index) => index === partIndex ? nextTextPart : part)

    return {
      ...message,
      pending: true,
      parts: nextParts
    }
  })
}

const appendPlanPartDelta = (
  messageId: string,
  delta: string,
  fallbackMessage: ChatMessage
) => {
  updateMessage(messageId, fallbackMessage, (message) => {
    const partIndex = message.parts.findIndex(part => part.type === 'plan')
    const existingPlanPart = partIndex === -1 ? null : message.parts[partIndex] as Extract<ChatPart, { type: 'plan' }>
    const nextText = existingPlanPart ? `${existingPlanPart.text}${delta}` : delta
    const nextPlanPart: Extract<ChatPart, { type: 'plan' }> = {
      type: 'plan',
      text: nextText,
      state: 'streaming'
    }
    const nextParts = partIndex === -1
      ? [...message.parts, nextPlanPart]
      : message.parts.map((part, index) => index === partIndex ? nextPlanPart : part)

    return {
      ...message,
      pending: true,
      parts: nextParts
    }
  })
}

const updateItemPart = (
  messageId: string,
  fallbackMessage: ChatMessage,
  transform: (itemData: ItemData) => ItemData
) => {
  updateMessage(messageId, fallbackMessage, (message) => {
    const partIndex = message.parts.findIndex(isItemPart)
    const existingData = partIndex === -1 ? null : (message.parts[partIndex] as Extract<ChatPart, { type: typeof ITEM_PART }>).data
    const nextData = transform(existingData ?? getFallbackItemData(fallbackMessage))
    const nextPart: Extract<ChatPart, { type: typeof ITEM_PART }> = {
      type: ITEM_PART,
      data: nextData
    }
    const nextParts = partIndex === -1
      ? [...message.parts, nextPart]
      : message.parts.map((part, index) => index === partIndex ? nextPart : part)

    return {
      ...message,
      pending: true,
      parts: nextParts
    }
  })
}

const fallbackCommandMessage = (itemId: string): ChatMessage => ({
  id: itemId,
  role: 'system',
  pending: true,
  parts: [{
    type: ITEM_PART,
    data: createFallbackCommandItemData(itemId)
  }]
})

const fallbackFileChangeMessage = (itemId: string): ChatMessage => ({
  id: itemId,
  role: 'system',
  pending: true,
  parts: [{
    type: ITEM_PART,
    data: createFallbackFileChangeItemData(itemId)
  }]
})

const fallbackMcpToolMessage = (itemId: string): ChatMessage => ({
  id: itemId,
  role: 'system',
  pending: true,
  parts: [{
    type: ITEM_PART,
    data: createFallbackMcpToolItemData(itemId)
  }]
})

const pushEventMessage = (kind: 'turn.failed' | 'stream.error', messageText: string) => {
  messages.value = upsertStreamingMessage(
    messages.value,
    eventToMessage(`event-${kind}-${Date.now()}`, kind === 'turn.failed'
      ? {
          kind,
          error: {
            message: messageText
          }
        }
      : {
          kind,
          message: messageText
        })
  )
}

const updateWebSearchMessageStatus = (
  chatMessages: ChatMessage[],
  status: WebSearchStatus
) => chatMessages.map((message) => {
  const partIndex = message.parts.findIndex(isItemPart)
  if (partIndex === -1) {
    return message
  }

  const itemPart = message.parts[partIndex] as Extract<ChatPart, { type: typeof ITEM_PART }>
  if (itemPart.data.kind !== 'web_search') {
    return message
  }
  if (!message.pending && itemPart.data.status !== 'inProgress') {
    return message
  }

  const nextPart: Extract<ChatPart, { type: typeof ITEM_PART }> = {
    ...itemPart,
    data: {
      ...itemPart.data,
      status
    }
  }

  return {
    ...message,
    pending: status === 'inProgress',
    parts: message.parts.map((part, index) => index === partIndex ? nextPart : part)
  }
})

const applyTurnStartedNotification = (
  notification: CodexRpcNotification,
  liveStream: LiveStream | null
) => {
  const threadId = notificationThreadId(notification) ?? currentLiveStream()?.threadId ?? activeThreadId.value
  const nextTurnId = notificationTurnId(notification)
  if (liveStream && !shouldAdvanceLiveStreamTurn({
    lockedTurnId: liveStream.lockedTurnId,
    nextTurnId
  })) {
    return
  }
  lifecycleVersion++
  rememberThreadLastTurnStatus(threadId, 'inProgress')

  if (threadId && shouldResetThreadPlanForTurn(threadId, nextTurnId)) {
    clearThreadPlanState(threadId)
  }

  if (nextTurnId) {
    latestPlanTurnId.value = null
  }
  closePlanImplementationPrompt()

  if (liveStream) {
    setLiveStreamTurnId(liveStream, nextTurnId)
    setLiveStreamInterruptRequested(liveStream, false)
  }
  messages.value = upsertStreamingMessage(
    messages.value,
    eventToMessage(`event-turn-started-${nextTurnId ?? Date.now()}`, {
      kind: 'turn.started'
    })
  )
  status.value = 'streaming'
}

const applyItemStartedNotification = (notification: CodexRpcNotification) => {
  const params = notification.params as { item: ThreadItem }
  if (params.item.type === 'collabAgentToolCall' || params.item.type === 'subAgentActivity') {
    applySubagentActivityItem(params.item)
  }
  if (params.item.type === 'plan') {
    latestPlanTurnId.value = notificationTurnId(notification) ?? currentLiveStream()?.turnId ?? null
  }
  if (params.item.type === 'userMessage') {
    for (const nextMessage of itemToMessages(params.item)) {
      reconcilePendingUserMessage({
        ...nextMessage,
        turnId: notificationTurnId(notification) ?? currentLiveStream()?.turnId ?? undefined,
        pending: false
      }, params.item.clientId)
    }
    status.value = 'streaming'
    return
  }
  markAssistantOutputStartedForItem(params.item)
  seedStreamingMessage(params.item)
  status.value = 'streaming'
}

const applyItemCompletedNotification = (notification: CodexRpcNotification) => {
  const params = notification.params as { item: ThreadItem }
  if (params.item.type === 'collabAgentToolCall' || params.item.type === 'subAgentActivity') {
    applySubagentActivityItem(params.item)
  }
  if (params.item.type === 'plan') {
    latestPlanTurnId.value = notificationTurnId(notification) ?? currentLiveStream()?.turnId ?? null
  }
  if (params.item.type === 'agentMessage') {
    messages.value = removeSyntheticReviewOutputMessagesInLatestTurn(messages.value, params.item.text)
    if (canDisplayAgentMessage(params.item) && params.item.questions?.length) {
      asyncAnswerError.value = null
      asyncQuestions.receive({ id: params.item.id, questions: params.item.questions }, notificationTurnId(notification))
    }
  }
  markAssistantOutputStartedForItem(params.item)
  for (const nextMessage of itemToMessages(params.item, {
    includeReviewOutput: params.item.type === 'exitedReviewMode'
      ? !hasAssistantTextMessageWithTextInLatestTurn(messages.value, params.item.review)
      : undefined
  })) {
    const confirmedMessage = {
      ...nextMessage,
      turnId: notificationTurnId(notification) ?? currentLiveStream()?.turnId ?? undefined,
      pending: false
    }
    if (params.item.type === 'userMessage') {
      reconcilePendingUserMessage(confirmedMessage, params.item.clientId)
      continue
    }

    messages.value = replaceStreamingMessage(messages.value, confirmedMessage)
  }
}

const applyTerminalNotification = (
  kind: 'turn.failed' | 'stream.error',
  messageText: string,
  liveStream: LiveStream | null
) => {
  markAwaitingAssistantOutput(false)
  pushEventMessage(kind, messageText)
  clearPendingOptimisticMessages(liveStream, { discardSnapshots: true })
  if (liveStream) {
    liveStream.lockedTurnId = null
  }
  clearLiveStream(new Error(messageText))
  rememberThreadLastTurnStatus(liveStream?.threadId ?? activeThreadId.value, 'failed')
  lifecycleVersion++
  if (kind === 'stream.error') threadQueue.markTurnCompleted('failed')
  error.value = messageText
  status.value = 'error'
}

const applyTurnCompletedNotification = (
  notification: CodexRpcNotification,
  liveStream: LiveStream | null
) => {
  lifecycleVersion++
  const turnStatus = notificationTurnStatus(notification)
  const completedId = notificationTurnId(notification) ?? liveStream?.turnId
  if (completedId) messages.value = markBranchPoint(messages.value, completedId, turnStatus)
  rememberThreadLastTurnStatus(
    notificationThreadId(notification) ?? liveStream?.threadId ?? activeThreadId.value,
    turnStatus
  )
  if (turnStatus === 'failed') {
    messages.value = updateWebSearchMessageStatus(messages.value, 'failed')
  }
  maybeQueuePlanImplementationPrompt({
    threadId: notificationThreadId(notification) ?? liveStream?.threadId ?? activeThreadId.value,
    turnId: notificationTurnId(notification) ?? liveStream?.turnId ?? null,
    turnStatus: notificationTurnStatus(notification)
  })
  markAwaitingAssistantOutput(false)
  clearPendingOptimisticMessages(liveStream, { discardSnapshots: true })
  if (liveStream) {
    liveStream.lockedTurnId = null
  }
  error.value = null
  status.value = 'ready'
  completeLiveStreamTurn(liveStream)
}
const applyNotification = (notification: CodexRpcNotification) => {
  const liveStream = currentLiveStream()
  if (liveStream?.interruptAcknowledged && shouldIgnoreNotificationAfterInterrupt(notification.method)) {
    return
  }

  switch (notification.method) {
    case 'thread/started': {
      const nextThreadId = notificationThreadId(notification)
      if (!nextThreadId) {
        return
      }

      activeThreadId.value = nextThreadId
      if (workspaceKind === 'chat' && linkedChatThreadIds.has(nextThreadId)) {
        refreshWorkspaceGitBranchesInBackground('thread/start')
        return
      }
      pendingThreadId.value = pendingThreadId.value ?? nextThreadId
      refreshWorkspaceGitBranchesInBackground('thread/start')
      return
    }
    case 'thread/name/updated': {
      applyActiveThreadTitleNotification(notification, {
        activeThreadId: activeThreadId.value,
        setThreadTitle: title => { threadTitle.value = title },
        syncSessionTitle: syncChatSessionTitle,
        updateThreadSummaryTitle
      })
      return
    }
    case 'thread/goal/updated': {
      applyThreadGoalUpdatedNotification(notification.params)
      return
    }
    case 'thread/goal/cleared': {
      applyThreadGoalClearedNotification(notification.params)
      return
    }
    case 'serverRequest/resolved': {
      const requestId = notificationRequestId(notification)
      if (requestId == null) {
        return
      }

      markRequestResolved(requestId, notificationThreadId(notification))
      return
    }
    case 'turn/started': {
      refreshWorkspaceGitBranchesInBackground('turn/start')
      applyTurnStartedNotification(notification, liveStream)
      return
    }
    case 'item/started': {
      refreshWorkspaceGitBranchesInBackground('item/start')
      applyItemStartedNotification(notification)
      return
    }
    case 'item/completed': {
      refreshWorkspaceGitBranchesInBackground('item/completed')
      applyItemCompletedNotification(notification)
      return
    }
    case 'item/agentMessage/delta': {
      const params = notification.params as { itemId: string, delta: string }
      markAwaitingAssistantOutput(false)
      appendTextPartDelta(params.itemId, params.delta, {
        id: params.itemId,
        role: 'assistant',
        pending: true,
        parts: [{
          type: 'text',
          text: '',
          state: 'streaming'
        }]
      })
      status.value = 'streaming'
      return
    }
    case 'item/plan/delta': {
      const params = notification.params as { itemId: string, delta: string }
      latestPlanTurnId.value = notificationTurnId(notification) ?? currentLiveStream()?.turnId ?? null
      markAwaitingAssistantOutput(false)
      appendPlanPartDelta(params.itemId, params.delta, {
        id: params.itemId,
        role: 'assistant',
        pending: true,
        parts: [{
          type: 'plan',
          text: '',
          state: 'streaming'
        }]
      })
      status.value = 'streaming'
      return
    }
    case 'item/reasoning/textDelta':
    case 'item/reasoning/summaryTextDelta': {
      const params = notification.params as { itemId: string, delta: string }
      markAwaitingAssistantOutput(false)
      updateMessage(params.itemId, {
        id: params.itemId,
        role: 'assistant',
        pending: true,
        parts: [{
          type: 'reasoning',
          summary: [],
          content: [],
          state: 'streaming'
        }]
      }, (message) => {
        const partIndex = message.parts.findIndex(part => part.type === 'reasoning')
        const existingPart = partIndex === -1
          ? {
              type: 'reasoning' as const,
              summary: [],
              content: []
            }
          : message.parts[partIndex] as Extract<ChatPart, { type: 'reasoning' }>
        const nextPart: Extract<ChatPart, { type: 'reasoning' }> = {
          type: 'reasoning',
          summary: notification.method === 'item/reasoning/summaryTextDelta'
            ? [...existingPart.summary, params.delta]
            : existingPart.summary,
          content: notification.method === 'item/reasoning/textDelta'
            ? [...existingPart.content, params.delta]
            : existingPart.content,
          state: 'streaming'
        }
        const nextParts = partIndex === -1
          ? [...message.parts, nextPart]
          : message.parts.map((part, index) => index === partIndex ? nextPart : part)

        return {
          ...message,
          pending: true,
          parts: nextParts
        }
      })
      status.value = 'streaming'
      return
    }
    case 'item/commandExecution/outputDelta': {
      const params = notification.params as { itemId: string, delta: string }
      updateItemPart(params.itemId, fallbackCommandMessage(params.itemId), itemData =>
        reduceToolItemDataNotification(
          itemData.kind === 'command_execution' ? itemData : undefined,
          notification
        ) ?? itemData
      )
      status.value = 'streaming'
      return
    }
    case 'item/fileChange/outputDelta': {
      const params = notification.params as { itemId: string, delta: string }
      updateItemPart(params.itemId, fallbackFileChangeMessage(params.itemId), itemData =>
        reduceToolItemDataNotification(
          itemData.kind === 'file_change' ? itemData : undefined,
          notification
        ) ?? itemData
      )
      status.value = 'streaming'
      return
    }
    case 'item/mcpToolCall/progress': {
      const params = notification.params as { itemId: string, message: string }
      updateItemPart(params.itemId, fallbackMcpToolMessage(params.itemId), itemData =>
        reduceToolItemDataNotification(
          itemData.kind === 'mcp_tool_call' ? itemData : undefined,
          notification
        ) ?? itemData
      )
      status.value = 'streaming'
      return
    }
    case 'thread/tokenUsage/updated': {
      const nextUsage = normalizeThreadTokenUsage(notification.params)
      if (nextUsage) {
        tokenUsage.value = nextUsage
        if (nextUsage.modelContextWindow != null) {
          modelContextWindow.value = nextUsage.modelContextWindow
        }
      }
      return
    }
    case 'turn/plan/updated': {
      const threadId = notificationThreadId(notification) ?? currentLiveStream()?.threadId ?? activeThreadId.value
      if (!threadId) {
        return
      }

      latestPlanTurnId.value = notificationTurnId(notification) ?? currentLiveStream()?.turnId ?? latestPlanTurnId.value
      updateThreadPlanState(threadId, notification.params)
      return
    }
    case 'error': {
      const params = notification.params as { error?: { message?: string } }
      applyTerminalNotification('stream.error', params.error?.message ?? 'The stream failed.', liveStream)
      return
    }
    case 'turn/failed': {
      const params = notification.params as { error?: { message?: string } }
      applyTerminalNotification('turn.failed', params.error?.message ?? 'The turn failed.', liveStream)
      return
    }
    case 'stream/error': {
      const params = notification.params as { message?: string }
      applyTerminalNotification('stream.error', params.message ?? 'The stream failed.', liveStream)
      return
    }
    case 'turn/completed': {
      refreshWorkspaceGitBranchesInBackground('turn/completed')
      applyTurnCompletedNotification(notification, liveStream)
      return
    }
    default:
      return
  }
}

const sendMessage = async () => { await submitMessage() }

const assertAnswerThread = (expectedThreadId: string | undefined, actualThreadId: string) => {
  if (expectedThreadId && (activeThreadId.value !== expectedThreadId || actualThreadId !== expectedThreadId)) {
    throw new Error('The active thread changed. Reopen the question to answer it.')
  }
}

const submitMessage = async (asyncAnswer?: { text: string, threadId: string }) => {
  // Nuxt UI's UChatPrompt emits `submit` directly from its internal
  // `keydown.enter.exact` handler, so guarding only in our keydown callback is
  // not sufficient to stop Enter from racing into a send while the mention palette
  // is open. Keep the submit path itself aware of the palette state.
  if (!asyncAnswer && mentionAutocompleteOpen.value) {
    const item = highlightedMentionAutocompleteItem.value
    if (item) {
      await selectMentionAutocompleteItem(item)
    }

    return
  }

  if (!asyncAnswer && skillAutocompleteOpen.value) {
    const skill = highlightedSkillAutocompleteResult.value
    if (skill) {
      await selectSkillAutocompleteResult(skill)
    }

    return
  }

  if (sendMessageLocked.value || hasPendingRequest.value || reviewStartPending.value) {
    return
  }

  if (!hasPromptSubmissionContent(asyncAnswer?.text ?? input.value, asyncAnswer ? 0 : attachments.value.length)) {
    return
  }

  sendMessageLocked.value = true
  try {
    await ensurePromptControlsReady()
  } catch {
    sendMessageLocked.value = false
    return
  }
  refreshWorkspaceGitBranchesInBackground('submit')
  const rawText = asyncAnswer?.text ?? input.value
  const submittedAttachments = asyncAnswer ? [] : attachments.value.slice()
  let submittedSkillMentions = asyncAnswer ? [] : cloneSkillMentions()
  let submittedMentionSelections = asyncAnswer ? [] : cloneMentionSelections()
  const restoreSubmissionDraft = () => {
    if (!asyncAnswer) restoreDraftIfPristine(effectiveRawText, submittedAttachments, submittedSkillMentions, submittedMentionSelections)
  }
  let effectiveRawText = rawText

  if (!effectiveRawText.trim() && submittedAttachments.length === 0) {
    sendMessageLocked.value = false
    return
  }

  const slashResult = asyncAnswer
    ? { consumed: false, replacementText: null }
    : await handleSlashCommandSubmission(effectiveRawText, submittedAttachments)
  if (slashResult.consumed) {
    sendMessageLocked.value = false
    return
  }

  const nextEffectiveRawText = slashResult.replacementText ?? effectiveRawText
  if (nextEffectiveRawText !== effectiveRawText) {
    submittedSkillMentions = reconcileSkillAutocompleteSelections(
      effectiveRawText,
      nextEffectiveRawText,
      submittedSkillMentions
    )
    submittedMentionSelections = reconcileMentionAutocompleteSelections(
      effectiveRawText,
      nextEffectiveRawText,
      submittedMentionSelections
    )
  }
  effectiveRawText = nextEffectiveRawText

  if (!asyncAnswer && hasSkillAutocompleteMentions(effectiveRawText)) {
    try {
      await ensureSkillAutocompleteCatalogCurrent()
    } catch (caughtError) {
      error.value = caughtError instanceof Error ? caughtError.message : String(caughtError)
      status.value = 'error'
      sendMessageLocked.value = false
      return
    }
  }

  const submittedMentionInput = buildMentionAutocompleteSubmission(submittedMentionSelections)
  if (submittedMentionInput.agentThreadIds.length > 1) {
    error.value = multiAgentMentionError.value ?? 'Send to one agent at a time.'
    status.value = 'error'
    sendMessageLocked.value = false
    return
  }

  const text = (asyncAnswer ? effectiveRawText : preprocessSkillMentionsForSubmission(
    effectiveRawText,
    submittedSkillMentions,
    skillAutocompleteCatalog.value
  )).trim()
  if (!text && submittedAttachments.length === 0) {
    sendMessageLocked.value = false
    return
  }

  if (!asyncAnswer) {
    applyDraftTextState('')
    clearAttachments({ revoke: false })
  }

  try {
    await loadPromptControls()
  } catch (caughtError) {
    restoreSubmissionDraft()
    error.value = caughtError instanceof Error ? caughtError.message : String(caughtError)
    status.value = 'error'
    sendMessageLocked.value = false
    return
  }

  try {
    if (pendingThreadHydration && shouldAwaitThreadHydration({
      hasPendingThreadHydration: true,
      routeThreadId: routeThreadId.value
    })) {
      await pendingThreadHydration
    }

    updatePinnedState()
    if (asyncAnswer && activeThreadId.value !== asyncAnswer.threadId) {
      throw new Error('The active thread changed. Reopen the question to answer it.')
    }
    error.value = null
    attachmentError.value = null

    const targetAgentThreadId = submittedMentionInput.agentThreadIds[0] ?? null
    if (targetAgentThreadId) {
      await sendMentionedAgentMessage({
        threadId: targetAgentThreadId,
        text,
        submittedAttachments,
        additionalInput: submittedMentionInput.pluginInput
      })
      status.value = 'ready'
      return true
    }

    const submissionMethod = resolveTurnSubmissionMethod(shouldSubmitWithTurnSteer())
    if (submissionMethod === 'turn/start') {
      status.value = 'submitted'
    }
    const optimisticMessage = buildOptimisticMessage(text, submittedAttachments)
    const optimisticMessageId = optimisticMessage.id
    rememberOptimisticAttachments(optimisticMessageId, submittedAttachments)
    messages.value = [...messages.value, optimisticMessage]
    markAwaitingAssistantOutput(shouldAwaitAssistantOutput(submissionMethod))
    let startedLiveStream: LiveStream | null = null
    let executedSubmissionMethod = submissionMethod
    const collaborationMode = buildCurrentTurnCollaborationMode()

    try {
      const client = getRuntimeClient()

      if (submissionMethod === 'turn/steer') {
        const liveStream = await ensurePendingLiveStream()
        assertAnswerThread(asyncAnswer?.threadId, liveStream.threadId)
        updateThreadTitleFromUserInput(liveStream.threadId, text)
        queuePendingUserMessage(liveStream, optimisticMessageId)
        let uploadedAttachments: PersistedProjectAttachment[] | undefined

        try {
          uploadedAttachments = await uploadAttachments(liveStream.threadId, submittedAttachments)
          const turnId = await waitForLiveStreamTurnId(liveStream)

          assertAnswerThread(asyncAnswer?.threadId, liveStream.threadId)
          await client.request<TurnSteerResponse>('turn/steer', {
            threadId: liveStream.threadId,
            expectedTurnId: turnId,
            clientUserMessageId: optimisticMessageId,
            input: buildTurnStartInput(text, uploadedAttachments, submittedMentionInput.pluginInput)
          } satisfies TurnSteerParams)
          tokenUsage.value = null
        } catch (caughtError) {
          const errorToHandle = caughtError instanceof Error ? caughtError : new Error(String(caughtError))
          if (!shouldRetrySteerWithTurnStart(errorToHandle.message)) {
            throw errorToHandle
          }
          assertAnswerThread(asyncAnswer?.threadId, liveStream.threadId)

          executedSubmissionMethod = 'turn/start'
          startedLiveStream = liveStream
          status.value = 'submitted'
          setLiveStreamTurnId(liveStream, null)
          setLiveStreamInterruptRequested(liveStream, false)

          await submitTurnStart({
            client,
            liveStream,
            text,
            submittedAttachments,
            additionalInput: submittedMentionInput.pluginInput,
            collaborationMode,
            uploadedAttachments,
            optimisticMessageId,
            queueOptimisticMessage: false,
            expectedThreadId: asyncAnswer?.threadId
          })
          await routeDraftChatToSession()
        }
        return true
      }

      const liveStream = await runAfterPromptControlsReady(
        ensurePromptControlsReady,
        ensurePendingLiveStream
      )
      assertAnswerThread(asyncAnswer?.threadId, liveStream.threadId)
      startedLiveStream = liveStream
      updateThreadTitleFromUserInput(liveStream.threadId, text)
      await submitTurnStart({
        client,
        liveStream,
        text,
        submittedAttachments,
        additionalInput: submittedMentionInput.pluginInput,
        collaborationMode,
        optimisticMessageId,
        expectedThreadId: asyncAnswer?.threadId
      })
      await routeDraftChatToSession()
      return true
    } catch (caughtError) {
      const messageText = caughtError instanceof Error ? caughtError.message : String(caughtError)

      markAwaitingAssistantOutput(false)
      untrackPendingUserMessage(optimisticMessageId)
      removeOptimisticMessage(optimisticMessageId)

      if (executedSubmissionMethod === 'turn/start') {
        if (startedLiveStream && session.liveStream === startedLiveStream) {
          clearPendingOptimisticMessages(clearLiveStream(new Error(messageText)))
        }
        session.pendingLiveStream = null
        restoreSubmissionDraft()
        error.value = messageText
        status.value = 'error'
        return
      }

      restoreSubmissionDraft()
      error.value = messageText
      status.value = 'error'
    }
  } finally {
    sendMessageLocked.value = false
  }
}

const openAsyncQuestion = (message: ChatMessage) => {
  if (!message.questions?.length) return
  asyncAnswerError.value = null
  asyncQuestions.open({ id: message.id, questions: message.questions })
}

const respondToAsyncQuestion = async (answer: AsyncUserAnswer) => {
  const request = activeAsyncQuestion.value
  const threadId = activeThreadId.value
  if (!request || !threadId) return
  if (!asyncQuestions.beginAnswer(request.id, answer.questionIndex)) return
  asyncAnswerError.value = null
  try {
    const sent = await submitMessage({ text: answer.text, threadId })
    if (sent) {
      asyncQuestions.answered(request.id, answer.questionIndex, threadId)
    } else if (activeThreadId.value === threadId && activeAsyncQuestion.value?.id === request.id) {
      asyncAnswerError.value = error.value ?? 'The response was not sent. Please try again.'
    }
  } catch (caughtError) {
    if (activeThreadId.value === threadId && activeAsyncQuestion.value?.id === request.id) {
      asyncAnswerError.value = caughtError instanceof Error ? caughtError.message : String(caughtError)
    }
  } finally {
    asyncQuestions.finishAnswer(request.id, answer.questionIndex, threadId)
  }
}

const updateAsyncQuestionDraft = (draft: AsyncUserAnswer) => {
  const request = activeAsyncQuestion.value
  if (request) asyncQuestions.updateDraft(request.id, draft.questionIndex, draft.text)
}

const queueCurrentPrompt = async () => {
  if (sendMessageLocked.value || threadQueueMutating.value || hasPendingRequest.value) {
    return
  }

  const validationError = validateTextThreadQueueDraft({
    text: input.value,
    attachmentCount: attachments.value.length,
    mentionCount: insertedMentionSelections.value.length,
    skillMentionCount: insertedSkillMentions.value.length
  })
  if (validationError) {
    error.value = validationError
    return
  }

  const queuedThreadId = activeThreadId.value
  const queuedText = input.value
  const clientUserMessageId = createThreadQueueClientMessageId()
  sendMessageLocked.value = true
  error.value = null
  try {
    await threadQueue.add(queuedText, clientUserMessageId)
    if (activeThreadId.value === queuedThreadId && input.value === queuedText) {
      applyDraftTextState('')
    }
  } catch (caughtError) {
    if (activeThreadId.value === queuedThreadId) {
      error.value = threadQueueError.value
        ?? (caughtError instanceof Error ? caughtError.message : String(caughtError))
    }
  } finally {
    sendMessageLocked.value = false
  }
}

const updateQueuedPrompt = async (submissionId: string, text: string) => {
  try {
    await threadQueue.update(submissionId, text)
  } catch {
    // The queue controller restores server state and exposes the actionable error.
  }
}

const deleteQueuedPrompt = async (submissionId: string) => {
  try {
    await threadQueue.remove(submissionId)
  } catch {
    // The queue controller restores server state and exposes the actionable error.
  }
}

const reorderQueuedPrompts = async (submissionIds: string[]) => {
  try {
    await threadQueue.reorder(submissionIds)
  } catch {
    // The queue controller restores server state and exposes the actionable error.
  }
}

const startQueuedPrompt = async (submissionId?: string) => {
  const queuedThreadId = activeThreadId.value
  try {
    const started = await startObservedThreadQueueSubmission({
      ensureObserved: ensureObservedThreadSubscription,
      isCurrent: liveStream => activeThreadId.value === queuedThreadId
        && liveStream.threadId === queuedThreadId
        && session.liveStream === liveStream,
      start: () => threadQueue.start(submissionId)
    })
    if (!started) {
      return
    }
    setLiveStreamTurnId(started.liveStream, started.turn.id)
    setLiveStreamInterruptRequested(started.liveStream, false)
    status.value = 'streaming'
  } catch {
    // The queue controller restores server state and exposes the actionable error.
  }
}

const toast = useToast()
const newThreadsSupported = ref(false)
let disposed = false
const destination = createThreadDestination({
  createChat,
  startChat,
  fetchChat,
  setChatThread,
  getClient: getWorkspaceClient,
  syncProject: syncThreadSummary,
  navigate: async route => {
    if (await router.push(route)) throw new Error('Could not open the new thread.')
  },
  report: (cause, recovery) => {
    const message = cause instanceof Error ? cause.message : String(cause)
    toast.add({
      title: recovery ? 'Thread created. Check it before continuing.' : 'Could not create a thread',
      description: recovery ? `${message} Thread ${recovery.threadId}` : message,
      color: 'error',
      duration: recovery ? 0 : 8000,
      actions: recovery ? [{ label: 'Open existing thread', onClick: recovery.open }] : []
    })
  }
})
const { busy: creatingThread } = destination
const captureSource = () => {
  const sourceId = activeThreadId.value
  const source = workspaceScope.value
  const cwd = selectedProject.value?.projectPath
  const route = router.currentRoute.value
  if (!sourceId || !cwd || !source.id || !newThreadsSupported.value) return
  const current = () => !disposed && router.currentRoute.value === route
    && workspaceId.value === source.id && activeThreadId.value === sourceId && routeThreadId.value === sourceId
  if (current()) return { source, sourceId, cwd, current }
}

const branchActions = (message: ChatMessage) => {
  const turnId = message.turnId
  if (!turnId || !message.branchable) return []
  const source = captureSource()
  if (!source) return []
  const branch = (boundary: 'through' | 'before') => {
    if (!displayMessages.value.some(row => row.id === message.id && row.turnId === turnId && row.branchable)) return
    void destination.run({
      ...source,
      kind: 'branch',
      create: branchThread(source.sourceId, turnId, boundary)
    })
  }
  return [
    { label: 'Branch through this turn', icon: 'i-lucide-git-fork', onSelect: () => branch('through') },
    { label: 'Branch before this prompt', icon: 'i-lucide-undo-2', onSelect: () => branch('before') }
  ]
}

const displayedPlan = computed(() => isPlanImplementationPromptOpen.value
  ? completedPlan(messages.value, planImplementationPromptTurnId.value)
  : null)
const newThreadPlanError = computed(() => {
  if (!newThreadsSupported.value) return 'Starting a new thread requires Codex 0.177.4 or later.'
  const threadId = planImplementationPromptThreadId.value
  if (!threadId || threadLastTurnStatuses.value[threadId] !== 'completed'
    || latestPlanTurnId.value !== planImplementationPromptTurnId.value || isBusy.value || hasPendingRequest.value) {
    return 'The plan is no longer ready. Wait for the latest turn to finish.'
  }
  return approvedPlanError(displayedPlan.value?.markdown)
})

const implementPlanInNewThread = async () => {
  const source = captureSource()
  const plan = displayedPlan.value
  if (!source || !plan || creatingThread.value || newThreadPlanError.value) return
  let created = false
  await destination.run({
    ...source,
    kind: 'plan',
    current: () => source.current() && !newThreadPlanError.value
      && planImplementationPromptThreadId.value === source.sourceId
      && displayedPlan.value?.turnId === plan.turnId
      && displayedPlan.value.itemId === plan.itemId && displayedPlan.value.markdown === plan.markdown,
    create: async target => {
      const result = await startImplementationThread(target)
      created = true
      return result
    },
    afterCreate: (target, result) => submitApprovedPlan(target, result, plan.markdown)
  })
  if (created && planImplementationPromptThreadId.value === source.sourceId
    && planImplementationPromptTurnId.value === plan.turnId) closePlanImplementationPrompt()
}

const implementCurrentPlan = async () => {
  if (hasDraftContent.value) {
    setComposerError('Clear the current draft before starting plan implementation.')
    return
  }

  try {
    await setCurrentThreadCollaborationMode('default')
  } catch (caughtError) {
    setComposerError(caughtError instanceof Error ? caughtError.message : String(caughtError))
    return
  }

  closePlanImplementationPrompt()
  applyDraftTextState('Implement the plan.')
  await nextTick()
  await sendMessage()
}

const requestPlanRevision = async (prompt: string) => {
  if (hasDraftContent.value) {
    setComposerError('Clear the current draft before requesting a plan update.')
    return
  }

  try {
    await setCurrentThreadCollaborationMode('plan')
  } catch (caughtError) {
    setComposerError(caughtError instanceof Error ? caughtError.message : String(caughtError))
    return
  }

  closePlanImplementationPrompt()
  applyDraftTextState(prompt)
  await nextTick()
  await sendMessage()
}

const stopActiveTurn = async () => {
  if (!hasActiveTurnEngagement()) {
    return
  }

  let liveStream: LiveStream | null = null

  try {
    liveStream = await ensurePendingLiveStream()
    if (liveStream.interruptRequested) {
      return
    }

    setLiveStreamInterruptRequested(liveStream, true)
    error.value = null
    const client = getRuntimeClient()
    const turnId = await waitForLiveStreamTurnId(liveStream)
    await client.request('turn/interrupt', {
      threadId: liveStream.threadId,
      turnId
    })
    liveStream.interruptAcknowledged = true
  } catch (caughtError) {
    if (liveStream) {
      setLiveStreamInterruptRequested(liveStream, false)
    }
    error.value = caughtError instanceof Error ? caughtError.message : String(caughtError)
  }
}

const sendStarterPrompt = async (text: string) => {
  if (isBusy.value || hasPendingRequest.value) {
    return
  }

  input.value = text
  await sendMessage()
}

const respondToPendingRequest = (payload: { requestId: string | number, response: unknown }) => {
  error.value = null
  if (!resolveRequest(payload.requestId, payload.response)) {
    error.value = 'The pending request could not be matched to the active session.'
  }
}

const prediction = usePromptPrediction({
  threadId: activeThreadId,
  route: () => router.currentRoute.value.fullPath,
  blocked: () =>
    input.value !== ''
    || attachments.value.length > 0
    || composing.value
    || isComposerDisabled.value
    || Boolean(composerError.value)
    || sendMessageLocked.value
    || slashDropdownOpen.value
    || skillAutocompleteOpen.value
    || mentionAutocompleteOpen.value
    || promptControlsPopoverOpen.value
    || threadQueueMutating.value
    || threadQueueSubmissions.value.length > 0
    || Boolean(threadQueueError.value)
    || Boolean(activeAsyncQuestion.value)
    || asyncQuestionSubmitting.value
    || isPlanImplementationPromptOpen.value,
  waitForQueue: async () => {
    if (threadQueueLoading.value) await threadQueue.refresh()
  },
  applyDraft: (text) => {
    applyDraftTextState(text)
    void focusPromptAt(text.length)
  }
})
const { supported: predictionSupported, optedIn: predictionOptedIn, suggestion } = prediction

const onPromptKeydown = (event: KeyboardEvent) => {
  if (mentionAutocompleteOpen.value) {
    if (event.key === 'ArrowDown') {
      if (flatMentionAutocompleteItems.value.length === 0) {
        return
      }

      event.preventDefault()
      moveMentionAutocompleteHighlight(1)
      return
    }

    if (event.key === 'ArrowUp') {
      if (flatMentionAutocompleteItems.value.length === 0) {
        return
      }

      event.preventDefault()
      moveMentionAutocompleteHighlight(-1)
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      dismissedMentionAutocompleteMatchKey.value = activeMentionAutocompleteMatchKey.value
      isPromptFocused.value = true
      void focusPromptAt(promptSelectionStart.value)
      return
    }

    if (event.key === 'Tab') {
      const item = highlightedMentionAutocompleteItem.value
      if (!item) {
        return
      }

      event.preventDefault()
      void selectMentionAutocompleteItem(item)
      return
    }
  }

  if (skillAutocompleteOpen.value) {
    if (event.key === 'ArrowDown') {
      if (filteredSkillAutocompleteResults.value.length === 0) {
        return
      }

      event.preventDefault()
      moveSkillAutocompleteHighlight(1)
      return
    }

    if (event.key === 'ArrowUp') {
      if (filteredSkillAutocompleteResults.value.length === 0) {
        return
      }

      event.preventDefault()
      moveSkillAutocompleteHighlight(-1)
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      dismissedSkillAutocompleteMatchKey.value = activeSkillAutocompleteMatchKey.value
      isPromptFocused.value = true
      void focusPromptAt(promptSelectionStart.value)
      return
    }

    if (event.key === 'Tab') {
      const skill = highlightedSkillAutocompleteResult.value
      if (!skill) {
        return
      }

      event.preventDefault()
      void selectSkillAutocompleteResult(skill)
      return
    }
  }

  if (!slashDropdownOpen.value) {
    prediction.handleKeydown(event)
    return
  }

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveSlashHighlight(1)
    return
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveSlashHighlight(-1)
    return
  }

  if (event.key === 'Escape') {
    event.preventDefault()
    dismissedSlashMatchKey.value = activeSlashMatchKey.value
    isPromptFocused.value = true
    void focusPromptAt(promptSelectionStart.value)
    return
  }

  if (event.key === 'Tab' || event.key === ' ') {
    const command = highlightedSlashCommand.value
    if (!command || (event.key === ' ' && !command.completeOnSpace)) {
      return
    }

    event.preventDefault()
    void activateSlashCommand(command, 'complete')
  }
}

const onPromptEnter = (event: KeyboardEvent) => {
  if (!shouldSubmit(event)) {
    return
  }

  if (mentionAutocompleteOpen.value) {
    event.preventDefault()
    const item = highlightedMentionAutocompleteItem.value
    if (item) {
      void selectMentionAutocompleteItem(item)
    }

    return
  }

  if (skillAutocompleteOpen.value) {
    event.preventDefault()
    const skill = highlightedSkillAutocompleteResult.value
    if (skill) {
      void selectSkillAutocompleteResult(skill)
    }

    return
  }

  if (slashDropdownOpen.value) {
    const command = highlightedSlashCommand.value
    if (command) {
      event.preventDefault()
      const isExactMatch = activeSlashMatch.value?.query === command.name
      const action = isExactMatch && command.executeOnEnter && !command.supportsInlineArgs
        ? 'execute'
        : 'complete'
      void activateSlashCommand(command, action)
      return
    }
  }

  event.preventDefault()
  void sendMessage()
}

const onPromptKeydownCapture = (event: KeyboardEvent) => {
  routePromptKeydownCapture(event, {
    handleEnterCapture: onPromptEnterCapture,
    handleNavigation: onPromptKeydown,
    handleEnter: onPromptEnter
  })
}

const ensureRuntimeSubscriptions = () => {
  const scope = workspaceScope.value
  if (!scope.id) {
    return false
  }

  const nextKey = `${scope.kind}:${scope.id}`
  const client = getRuntimeClient()
  if (runtimeSubscriptionKey === nextKey) {
    return true
  }

  const replacingRuntimeClient = runtimeSubscriptionKey !== null
  releaseServerRequestHandler?.()
  releaseRuntimeNotificationSubscription?.()
  releaseRealtimeVoiceConnectionStateSubscription?.()
  releaseServerRequestHandler = client.setServerRequestHandler(handleServerRequest)
  releaseRuntimeNotificationSubscription = client.subscribe((notification) => {
    if (notification.method === 'account/updated') closeLibrary()
    if (notification.method === 'thread/readState/changed') {
      const { threadId, readState } = notification.params
      receipts.hydrate(threadId, readState)
      return
    }
    const lifecycleThreadId = notificationThreadId(notification)
    if (lifecycleThreadId && lifecycleThreadId === activeThreadId.value) {
      if (notification.method === 'thread/closed'
        || (notification.method === 'thread/status/changed' && notification.params.status.type === 'notLoaded')) {
        session.loadedThreadId.value = null
      }
      if (notification.method === 'turn/started') {
        // An idle thread may start elsewhere with no local live stream.
        if (isPlanImplementationPromptOpen.value && notificationTurnId(notification) !== planImplementationPromptTurnId.value) {
          closePlanImplementationPrompt()
        }
        asyncQuestions.turnStarted(notificationTurnId(notification))
        rememberThreadLastTurnStatus(lifecycleThreadId, 'inProgress')
      } else if (notification.method === 'turn/completed') {
        rememberThreadLastTurnStatus(lifecycleThreadId, notificationTurnStatus(notification))
        delivery.completed(notification.params.turn)
      } else if (notification.method === 'turn/failed') {
        rememberThreadLastTurnStatus(lifecycleThreadId, 'failed')
      }
    }
    sample.handleNotification(notification)
    threadQueue.handleNotification(notification)
    prediction.handleNotification(notification)
    if (notification.method === 'thread/name/updated') {
      applyActiveThreadTitleNotification(notification, {
        activeThreadId: activeThreadId.value,
        setThreadTitle: title => { threadTitle.value = title },
        syncSessionTitle: syncChatSessionTitle,
        updateThreadSummaryTitle
      })
      return
    }
    if (notification.method === 'skills/changed') {
      skillAutocompleteInvalidationVersion.value += 1
    }
  })
  let realtimeVoiceRpcWasDisconnected = false
  releaseRealtimeVoiceConnectionStateSubscription = client.subscribeConnectionState((connectionState) => {
    prediction.setConnection(connectionState === 'connected' ? client : null)
    libraryConnected.value = connectionState === 'connected'
    newThreadsSupported.value = connectionState === 'connected'
      && supportsNewThreads(client.getInitializeResponse()?.userAgent)
    threadQueue.handleConnectionState(connectionState)
    if (connectionState === 'disconnected') {
      sample.reset()
      realtimeVoiceRpcWasDisconnected = true
      return
    }
    if (connectionState === 'connected' && realtimeVoiceRpcWasDisconnected) {
      realtimeVoiceRpcWasDisconnected = false
      if (activeThreadId.value && receipts.states.has(activeThreadId.value)) {
        void receipts.refresh(client, activeThreadId.value).catch(() => {})
      }
      void realtimeVoice.recoverTransportFailure().finally(() => {
        realtimeVoiceRpcConnectionEpoch.value += 1
      })
    }
  })
  runtimeSubscriptionKey = nextKey
  if (replacingRuntimeClient) {
    realtimeVoiceRpcConnectionEpoch.value += 1
  }
  void client.connect().catch(() => {})
  return true
}

onMounted(() => {
  if (!loaded.value) {
    void refreshProjects()
  }
  if (workspaceKind === 'chat' && !chatsLoaded.value) {
    void refreshChats()
  }

  ensureRuntimeSubscriptions()
  watch(needsDraftCatalog, (needed) => {
    if (needed) void loadPromptControls().catch(() => {})
  }, { immediate: true })
  refreshWorkspaceGitBranchesInBackground('mount')
  void scheduleScrollToBottom('auto')

  if (import.meta.client) {
    const stopRealtimeVoiceForPageHide = (event: PageTransitionEvent) => {
      if (!shouldDisposeRealtimeVoiceOnPageHide(event.persisted)) {
        return
      }
      void realtimeVoice.dispose()
    }
    const stopRealtimeVoiceBeforeUnload = () => {
      void realtimeVoice.dispose()
    }
    window.addEventListener('pagehide', stopRealtimeVoiceForPageHide)
    window.addEventListener('beforeunload', stopRealtimeVoiceBeforeUnload)
    releaseRealtimeVoicePageListeners = () => {
      window.removeEventListener('pagehide', stopRealtimeVoiceForPageHide)
      window.removeEventListener('beforeunload', stopRealtimeVoiceBeforeUnload)
    }

    const handleWorkspaceVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshWorkspaceGitBranchesFromEnvironment('window/visible')
      }
    }
    const handleWorkspaceFocus = () => {
      refreshWorkspaceGitBranchesFromEnvironment('window/focus')
    }
    const handleWorkspaceInteraction = () => {
      refreshWorkspaceGitBranchesFromEnvironment('window/interaction')
    }

    document.addEventListener('visibilitychange', handleWorkspaceVisibilityChange)
    window.addEventListener('focus', handleWorkspaceFocus)
    window.addEventListener('pointermove', handleWorkspaceInteraction, { passive: true })
    window.addEventListener('keydown', handleWorkspaceInteraction)
    releaseWorkspaceGitBranchEnvironmentListeners = () => {
      document.removeEventListener('visibilitychange', handleWorkspaceVisibilityChange)
      window.removeEventListener('focus', handleWorkspaceFocus)
      window.removeEventListener('pointermove', handleWorkspaceInteraction)
      window.removeEventListener('keydown', handleWorkspaceInteraction)
    }

    const markThreadWorkspaceDeactivated = () => {
      lastWorkspaceDeactivatedAt = Date.now()
    }
    const handleThreadWorkspaceVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncActiveThreadAfterReactivation('window/visible')
      } else {
        markThreadWorkspaceDeactivated()
      }
    }
    const handleThreadWorkspaceFocus = () => {
      void syncActiveThreadAfterReactivation('window/focus')
    }
    const handleThreadWorkspaceResume = () => {
      void syncActiveThreadAfterReactivation('document/resume')
    }
    const handleThreadWorkspacePageShow = () => {
      void syncActiveThreadAfterReactivation('window/pageshow')
    }
    const handleThreadWorkspaceInteraction = () => {
      void syncActiveThreadAfterReactivation('window/interaction')
    }
    const handleThreadWorkspaceOnline = () => {
      void syncActiveThreadAfterReactivation('window/online')
    }

    document.addEventListener('visibilitychange', handleThreadWorkspaceVisible)
    document.addEventListener('freeze', markThreadWorkspaceDeactivated)
    document.addEventListener('resume', handleThreadWorkspaceResume)
    window.addEventListener('pagehide', markThreadWorkspaceDeactivated)
    window.addEventListener('pageshow', handleThreadWorkspacePageShow)
    window.addEventListener('focus', handleThreadWorkspaceFocus)
    window.addEventListener('online', handleThreadWorkspaceOnline)
    window.addEventListener('pointerdown', handleThreadWorkspaceInteraction, { passive: true })
    window.addEventListener('keydown', handleThreadWorkspaceInteraction)
    releaseThreadReactivationListeners = () => {
      document.removeEventListener('visibilitychange', handleThreadWorkspaceVisible)
      document.removeEventListener('freeze', markThreadWorkspaceDeactivated)
      document.removeEventListener('resume', handleThreadWorkspaceResume)
      window.removeEventListener('pagehide', markThreadWorkspaceDeactivated)
      window.removeEventListener('pageshow', handleThreadWorkspacePageShow)
      window.removeEventListener('focus', handleThreadWorkspaceFocus)
      window.removeEventListener('online', handleThreadWorkspaceOnline)
      window.removeEventListener('pointerdown', handleThreadWorkspaceInteraction)
      window.removeEventListener('keydown', handleThreadWorkspaceInteraction)
    }

    footerResizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0]
      const borderBoxSize = entry?.borderBoxSize[0]?.blockSize
      const nextHeight = borderBoxSize ?? entry?.target.getBoundingClientRect().height
      if (typeof nextHeight === 'number' && Number.isFinite(nextHeight)) {
        stickyFooterHeight.value = Math.ceil(nextHeight)
        maintainBottomScrollIfPinned()
      }
    })

    if (stickyFooterRef.value) {
      footerResizeObserver.observe(stickyFooterRef.value)
      stickyFooterHeight.value = Math.ceil(stickyFooterRef.value.getBoundingClientRect().height)
    }
  }
})

onBeforeUnmount(() => {
  // A new route can already be hydrating this shared project session.
  disposed = true
  history.reset()
  prediction.setConnection(null)
  threadQueue.dispose()
  if (realtimeVoiceSessionKind.value === 'preview'
    && ownsRealtimeVoiceSession.value) {
    void realtimeVoice.stop()
  }
  releaseRealtimeVoicePageListeners?.()
  releaseRealtimeVoicePageListeners = null
  releaseServerRequestHandler?.()
  releaseServerRequestHandler = null
  releaseRuntimeNotificationSubscription?.()
  releaseRuntimeNotificationSubscription = null
  releaseRealtimeVoiceConnectionStateSubscription?.()
  releaseRealtimeVoiceConnectionStateSubscription = null
  runtimeSubscriptionKey = null
  releaseWorkspaceGitBranchEnvironmentListeners?.()
  releaseWorkspaceGitBranchEnvironmentListeners = null
  releaseThreadReactivationListeners?.()
  releaseThreadReactivationListeners = null
  threadReactivationRecovery.dispose()
  footerResizeObserver?.disconnect()
  footerResizeObserver = null
  transcriptContentResizeObserver?.disconnect()
  transcriptContentResizeObserver = null
  if (scrollToBottomFrame !== null) {
    window.cancelAnimationFrame(scrollToBottomFrame)
    scrollToBottomFrame = null
  }
})

useRealtimeVoiceCapabilityLifecycle({
  activeThreadId,
  rpcConnectionEpoch: realtimeVoiceRpcConnectionEpoch,
  contextEpoch: realtimeVoiceContextEpoch,
  activeElsewhere: realtimeVoiceActiveElsewhere,
  capability: realtimeVoiceCapability,
  cancelPendingRefresh: () => {
    realtimeVoiceCapabilityRequest += 1
  },
  refreshThreadCapability: async (threadId) => {
    // Hydration triggers a context refresh once thread/resume has finished.
    if (pendingThreadHydration) {
      const epoch = realtimeVoiceContextEpoch.value
      await pendingThreadHydration
      if (epoch !== realtimeVoiceContextEpoch.value) return
    }
    if (activeThreadId.value === threadId) {
      await refreshRealtimeVoiceCapability(threadId)
    }
  },
  refreshDraftCatalog: async () => {
    if (!activeThreadId.value) {
      await refreshDraftRealtimeVoiceCatalog()
    }
  },
  beforeContextRefresh: (threadId) => {
    if (realtimeVoiceSessionKind.value === 'preview'
      && ownsRealtimeVoiceSession.value
      && realtimeVoiceOwningThreadId.value !== threadId) {
      void realtimeVoice.stop()
    }
  }
})

watch([
  activeThreadId,
  workspaceScope
], ([threadId, workspace]) => {
  if (!threadId || !workspace.id) {
    return
  }

  rememberRealtimeVoiceWorkspaceContext({
    workspace,
    workspaceKey: `${workspace.kind}:${workspace.id}`,
    threadId,
    cwd: selectedProject.value?.projectPath ?? null
  })
}, { immediate: true })

watch([
  pendingRealtimeVoiceConnectThreadId,
  () => props.threadId ?? null,
  activeThreadId,
  () => realtimeVoiceCapability.value.status
], ([voiceThreadId, routeThreadId, threadId, capabilityStatus]) => {
  const action = resolveRealtimeVoiceHandoffAction({
    pendingThreadId: voiceThreadId,
    routeThreadId,
    activeThreadId: threadId,
    capabilityStatus
  })
  if (action === 'wait') {
    return
  }

  pendingRealtimeVoiceConnectThreadId.value = null
  if (action === 'connect') {
    void connectRealtimeVoice()
  } else if (action === 'clear') {
    pendingRealtimeVoiceMicrophoneActivation.value = false
  }
}, { immediate: true })

watch(realtimeVoiceState, (voiceState) => {
  if (voiceState === 'connected'
    && realtimeVoiceSessionKind.value === 'conversation'
    && pendingRealtimeVoiceMicrophoneActivation.value) {
    pendingRealtimeVoiceMicrophoneActivation.value = false
    realtimeVoice.setMicrophoneEnabled(true)
    return
  }

  if (voiceState === 'closed' || voiceState === 'error' || voiceState === 'idle') {
    pendingRealtimeVoiceMicrophoneActivation.value = false
  }
})

// A saved chat can mount before its thread ID arrives. Wait for its record
// rather than briefly enabling the default catalog on an existing thread.
const needsDraftCatalog = computed(() =>
  Boolean(workspaceId.value)
  && !routeThreadId.value
  && !activeThreadId.value
  && (workspaceKind !== 'chat' || Boolean(selectedChat.value && !selectedChat.value.threadId))
  && !promptControlsLoaded.value
  && !promptControlsLoading.value
  && !promptControlsError.value
)

watch(() => props.threadId ?? null, (threadId) => {
  refreshWorkspaceGitBranchesInBackground('thread/load')

  if (!threadId) {
    if (isBusy.value || pendingThreadId.value) {
      return
    }

    resetDraftThread()
    return
  }

  if (workspaceKind === 'chat' && activeThreadId.value === threadId && promptCatalog.matchesThread(threadId)) {
    autoRedirectThreadId.value = null
    pendingThreadId.value = null
    return
  }

  if (shouldSkipAutoRedirectThreadHydration({
    autoRedirectThreadId: autoRedirectThreadId.value,
    activeThreadId: activeThreadId.value,
    routeThreadId: threadId
  })) {
    autoRedirectThreadId.value = null
    pendingThreadId.value = null
    return
  }

  void hydrateThread(threadId)
}, { immediate: true })

watch(pendingThreadId, async (threadId) => {
  if (!threadId) {
    return
  }

  if (routeThreadId.value === threadId) {
    pendingThreadId.value = null
    autoRedirectThreadId.value = null
    return
  }

  autoRedirectThreadId.value = threadId
  if (workspaceKind === 'chat') {
    const chatId = workspaceId.value
    if (chatId) {
      linkedChatThreadIds.add(threadId)
      await setChatThread(chatId, threadId)
    }
    pendingThreadId.value = null
    autoRedirectThreadId.value = null
    return
  }

  await router.push(toProjectThreadRoute(workspaceId.value, threadId))
  pendingThreadId.value = null
})

if (import.meta.client) {
  watch(transcriptContentRef, (element) => {
    transcriptContentResizeObserver?.disconnect()
    transcriptContentResizeObserver = null

    if (!element) {
      return
    }

    transcriptContentResizeObserver = new ResizeObserver(maintainBottomScrollIfPinned)
    transcriptContentResizeObserver.observe(element)
    maintainBottomScrollIfPinned()
  }, { flush: 'post' })
}

watch(messages, () => {
  void scheduleScrollToBottom(status.value === 'streaming' ? 'auto' : 'smooth')
}, { flush: 'post' })

watch(status, (nextStatus, previousStatus) => {
  if (nextStatus === previousStatus) {
    return
  }

  void scheduleScrollToBottom(nextStatus === 'streaming' ? 'auto' : 'smooth')
}, { flush: 'post' })

watch(filteredSlashCommands, (commands) => {
  if (!commands.length) {
    slashHighlightIndex.value = 0
    return
  }

  if (slashHighlightIndex.value >= commands.length) {
    slashHighlightIndex.value = 0
  }
}, { flush: 'sync' })

watch(filteredSkillAutocompleteResults, (results) => {
  if (!results.length) {
    skillAutocompleteHighlightIndex.value = 0
    return
  }

  if (skillAutocompleteHighlightIndex.value >= results.length) {
    skillAutocompleteHighlightIndex.value = 0
  }
}, { flush: 'sync' })

watch(flatMentionAutocompleteItems, (items) => {
  if (!items.length) {
    mentionAutocompleteHighlightIndex.value = 0
    mentionAutocompleteUserNavigated.value = false
    return
  }

  if (mentionAutocompleteHighlightIndex.value >= items.length) {
    mentionAutocompleteHighlightIndex.value = 0
    mentionAutocompleteUserNavigated.value = false
  }
}, { flush: 'sync' })

watch(
  [mentionAutocompleteOpen, effectiveMentionAutocompleteHighlightIndex, flatMentionAutocompleteItems],
  async ([open, highlightIndex, items]) => {
    if (!open || !items.length || highlightIndex >= items.length) {
      return
    }

    await syncMentionAutocompleteScroll()
  },
  { flush: 'post' }
)

watch(activeMentionAutocompleteMatchKey, () => {
  mentionAutocompleteUserNavigated.value = false
  mentionAutocompleteHighlightIndex.value = 0
}, { flush: 'sync' })

watch(
  [skillAutocompleteOpen, skillAutocompleteHighlightIndex, filteredSkillAutocompleteResults],
  async ([open, highlightIndex, results]) => {
    if (!open || !results.length || highlightIndex >= results.length) {
      return
    }

    await syncSkillAutocompleteScroll()
  },
  { flush: 'post' }
)

watch([selectedModel, availableModels], () => {
  if (effectiveModelList.value.length === 0) {
    selectedModel.value = ''
    selectedServiceTier.value = null
    return
  }

  const nextSelection = coercePromptSelection(effectiveModelList.value, selectedModel.value, selectedEffort.value)
  if (selectedModel.value !== nextSelection.model) {
    selectedModel.value = nextSelection.model
    return
  }

  if (selectedEffort.value !== nextSelection.effort) {
    selectedEffort.value = nextSelection.effort
  }

  const nextServiceTier = resolveSelectedServiceTier(
    effectiveModelList.value,
    nextSelection.model,
    selectedServiceTier.value
  )
  if (selectedServiceTier.value !== nextServiceTier) {
    selectedServiceTier.value = nextServiceTier
  }
}, { flush: 'sync' })

watch(input, async () => {
  await nextTick()
  syncPromptSelectionFromDom()
}, { flush: 'post' })

watch(
  [mentionAutocompleteOpen, () => selectedProject.value?.projectPath ?? null],
  async ([open, projectPath]) => {
    const requestSequence = ++pluginMentionRequestSequence

    if (!open) {
      pluginMentionLoading.value = false
      pluginMentionError.value = null
      return
    }

    if (!projectPath) {
      pluginMentionLoading.value = false
      pluginMentionCatalog.value = []
      pluginMentionCatalogCwd.value = null
      pluginMentionError.value = null
      return
    }

    if (!shouldReloadPluginMentionCatalog(projectPath)) {
      pluginMentionLoading.value = false
      pluginMentionError.value = null
      return
    }

    pluginMentionLoading.value = true
    pluginMentionError.value = null

    try {
      await loadPluginMentionCatalog({
        projectPath,
        requestSequence
      })
    } catch (caughtError) {
      if (requestSequence !== pluginMentionRequestSequence) {
        return
      }

      pluginMentionError.value = caughtError instanceof Error
        ? caughtError.message
        : 'Failed to load enabled plugins.'
    } finally {
      if (requestSequence === pluginMentionRequestSequence) {
        pluginMentionLoading.value = false
      }
    }
  },
  { flush: 'post' }
)

watch(
  [skillAutocompleteOpen, () => selectedProject.value?.projectPath ?? null, skillAutocompleteInvalidationVersion],
  async ([open, projectPath]) => {
    const requestSequence = ++skillAutocompleteRequestSequence

    if (!open) {
      skillAutocompleteLoading.value = false
      skillAutocompleteError.value = null
      return
    }

    if (!projectPath) {
      skillAutocompleteLoading.value = false
      skillAutocompleteCatalog.value = []
      skillAutocompleteCatalogCwd.value = null
      skillAutocompleteCatalogVersion.value = -1
      skillAutocompleteError.value = null
      return
    }

    if (!shouldReloadSkillAutocompleteCatalog(projectPath)) {
      skillAutocompleteLoading.value = false
      skillAutocompleteError.value = null
      return
    }

    skillAutocompleteLoading.value = true
    skillAutocompleteError.value = null

    try {
      await loadSkillAutocompleteCatalog({
        forceReload: skillAutocompleteCatalogCwd.value === projectPath,
        projectPath,
        requestSequence
      })
    } catch (caughtError) {
      if (requestSequence !== skillAutocompleteRequestSequence) {
        return
      }

      skillAutocompleteError.value = caughtError instanceof Error
        ? caughtError.message
        : 'Failed to load available skills.'
    } finally {
      if (requestSequence === skillAutocompleteRequestSequence) {
        skillAutocompleteLoading.value = false
      }
    }
  },
  { flush: 'post' }
)

watch(
  [mentionAutocompleteOpen, normalizedMentionAutocompleteQuery, () => selectedProject.value?.projectPath ?? null],
  async ([open, query, projectPath]) => {
    const requestSequence = ++fileAutocompleteRequestSequence

    if (!open) {
      fileAutocompleteLoading.value = false
      fileAutocompleteError.value = null
      fileAutocompleteResults.value = []
      return
    }

    if (!projectPath) {
      fileAutocompleteLoading.value = false
      fileAutocompleteError.value = null
      fileAutocompleteResults.value = []
      return
    }

    fileAutocompleteError.value = null
    if (!query) {
      fileAutocompleteLoading.value = false
      fileAutocompleteResults.value = []
      return
    }

    fileAutocompleteLoading.value = true
    fileAutocompleteResults.value = []

    try {
      await ensureProjectRuntime()
      const response = await getRuntimeClient().request('fuzzyFileSearch', {
        query,
        roots: [projectPath],
        cancellationToken: `chat-file-autocomplete:${workspaceSessionKey}`
      })

      if (requestSequence !== fileAutocompleteRequestSequence) {
        return
      }

      fileAutocompleteResults.value = normalizeFuzzyFileSearchMatches(response)
    } catch (caughtError) {
      if (requestSequence !== fileAutocompleteRequestSequence) {
        return
      }

      fileAutocompleteResults.value = []
      fileAutocompleteError.value = caughtError instanceof Error
        ? caughtError.message
        : 'Failed to search project files.'
    } finally {
      if (requestSequence === fileAutocompleteRequestSequence) {
        fileAutocompleteLoading.value = false
      }
    }
  },
  { flush: 'post' }
)
</script>

<template>
  <section class="relative flex h-full min-h-0 flex-col bg-default">
    <div
      v-if="!findOpen && (unread || readNotice)"
      class="flex shrink-0 flex-wrap items-center justify-center gap-1 border-b border-default px-2 py-1"
    >
      <UButton
        v-if="unread"
        icon="i-lucide-mail"
        label="Jump to first unread"
        size="sm"
        variant="ghost"
        :loading="jumping"
        @click="delivery.jump"
      />
      <span
        v-if="readNotice"
        role="status"
        class="text-xs text-muted"
      >{{ readNotice }}</span>
    </div>
    <ThreadFind
      v-if="findOpen && activeThreadId"
      ref="findPanel"
      :thread-id="activeThreadId"
      :search="searchOccurrences"
      :reveal="history.revealSource"
      :visible="isVisibleHit"
      @unsupported="findUnsupported = true"
      @clear="clearFind"
      @close="closeFind"
    />
    <div
      ref="scrollViewport"
      tabindex="-1"
      aria-label="Conversation"
      role="region"
      class="min-h-0 flex-1 overflow-y-auto"
      @scroll="onTranscriptScroll"
    >
      <div
        v-if="showWelcomeState"
        class="flex min-h-full items-center justify-center px-6 py-10"
      >
        <div
          v-if="showChatWelcomeState"
          class="flex w-full max-w-5xl flex-col items-center gap-5 text-center"
        >
          <h1 class="text-balance text-3xl font-semibold tracking-tight text-highlighted md:text-4xl">
            What should we work on?
          </h1>

          <div
            v-if="showStarterProjectSelector"
            class="flex w-full max-w-md flex-col items-center gap-3"
          >
            <div class="flex w-full items-center gap-3 text-xs text-muted">
              <span class="h-px flex-1 bg-border" />
              <span>Or</span>
              <span class="h-px flex-1 bg-border" />
            </div>
            <USelectMenu
              :model-value="undefined"
              :items="starterProjectItems"
              value-key="value"
              :filter-fields="['label', 'description']"
              :search-input="{ placeholder: 'Search projects' }"
              :loading="projectsLoading && starterProjectItems.length === 0"
              :disabled="starterProjectItems.length === 0"
              placeholder="Work in a project"
              color="neutral"
              variant="ghost"
              class="w-auto"
              :ui="{ base: 'bg-transparent px-2 text-center shadow-none ring-0 hover:bg-transparent focus-visible:ring-0', content: 'min-w-72' }"
              @update:model-value="selectStarterProject"
            >
              <span class="truncate text-muted">Work in a project</span>
            </USelectMenu>
            <p class="text-xs text-muted">
              Choose a project instead of starting a projectless chat.
            </p>
          </div>
        </div>

        <div
          v-else
          class="flex w-full max-w-4xl flex-col items-center gap-10 text-center"
        >
          <div class="space-y-4">
            <div class="text-xs font-medium text-primary">
              Ready to code
            </div>
            <div class="space-y-2">
              <h1 class="text-balance text-4xl font-semibold tracking-tight text-highlighted md:text-5xl">
                Let's build
              </h1>
              <p class="text-balance text-3xl font-medium tracking-tight text-toned md:text-4xl">
                {{ projectTitle }}
              </p>
            </div>
            <p class="mx-auto max-w-2xl text-base leading-7 text-muted md:text-lg">
              Start with a goal, a bug, or a question. Codori will start the runtime when needed and keep the thread ready to continue.
            </p>
          </div>

          <div class="grid w-full gap-3 md:grid-cols-3">
            <button
              v-for="prompt in starterPrompts"
              :key="prompt.title"
              type="button"
              :disabled="isComposerDisabled"
              class="rounded-3xl border border-default/70 bg-elevated/25 px-5 py-5 text-left transition enabled:hover:border-primary/30 enabled:hover:bg-elevated/45 disabled:cursor-not-allowed disabled:opacity-50"
              @click="sendStarterPrompt(prompt.text)"
            >
              <div class="text-sm font-semibold text-highlighted">
                {{ prompt.title }}
              </div>
              <p class="mt-3 text-sm leading-6 text-muted">
                {{ prompt.text }}
              </p>
            </button>
          </div>
        </div>
      </div>

      <div
        v-else
        ref="transcriptContentRef"
        class="min-h-full"
        :class="{ 'pb-16': selectedSourceId }"
      >
        <div
          v-if="!sourcePage && (historyCursor || historyError)"
          class="flex flex-col items-center gap-1 py-2"
        >
          <span
            v-if="historyError"
            role="alert"
            class="text-xs text-error"
          >{{ historyError }}</span>
          <UButton
            v-if="historyCursor"
            size="sm"
            color="neutral"
            variant="ghost"
            :loading="loadingHistory"
            @click="history.loadEarlier"
          >
            {{ historyError ? 'Retry loading earlier turns' : 'Load earlier turns' }}
          </UButton>
        </div>
        <UChatMessages
          :messages="displayMessages"
          :status="chatMessagesStatus"
          :should-auto-scroll="false"
          :should-scroll-to-bottom="false"
          :auto-scroll="false"
          :spacing-offset="chatSpacingOffset"
          :user="{
            ui: {
              root: 'scroll-mt-4 max-w-none',
              container: 'gap-3 pb-8',
              actions: 'max-md:opacity-100! pointer-coarse:opacity-100! has-[[aria-expanded=true]]:opacity-100!',
              content: 'w-full max-w-5xl px-4 py-3 rounded-2xl min-h-12'
            }
          }"
          :assistant="{
            ui: {
              root: 'max-w-none',
              container: 'pb-3',
              actions: 'hidden',
              content: 'w-full max-w-5xl'
            }
          }"
          :ui="{
            root: chatMessagesRootClass
          }"
          compact
        >
          <template #content="{ message }">
            <div
              v-if="message.id === unreadMarker"
              class="mb-2 border-t border-primary pt-1 text-xs font-medium text-primary"
            >
              First unread
            </div>
            <MessageContent
              :message="message as ChatMessage"
              :class="{ 'rounded-md ring-2 ring-primary/60 ring-offset-4 ring-offset-default': message.id === selectedSourceId }"
              :project-id="workspaceKind === 'project' ? workspaceId : undefined"
              :workspace="{ kind: workspaceKind, id: workspaceId }"
              :workspace-root-path="selectedProject?.projectPath ?? null"
              :allow-async-reply="!sourcePage"
              @answer="openAsyncQuestion"
            />
          </template>
          <template #actions="{ message }">
            <UDropdownMenu
              v-if="newThreadsSupported && (message as ChatMessage).branchable && routeThreadId === activeThreadId"
              :items="branchActions(message as ChatMessage)"
              :content="{ align: 'end' }"
            >
              <UButton
                class="size-8 justify-center text-muted focus-visible:text-highlighted"
                size="sm"
                square
                variant="ghost"
                color="neutral"
                icon="i-lucide-git-fork"
                title="Branch this turn in a new thread"
                aria-label="Branch this turn in a new thread"
                :disabled="creatingThread || sendMessageLocked"
              />
            </UDropdownMenu>
          </template>
          <template #indicator>
            <UChatShimmer
              v-if="showAwaitingAssistantIndicator"
              text="Thinking..."
              class="px-1 py-2"
            />
          </template>
        </UChatMessages>
      </div>
    </div>

    <div
      v-if="showScrollToBottomLink"
      class="pointer-events-none absolute inset-x-0 z-10 flex justify-center px-4 md:px-6"
      :style="{ bottom: `${stickyFooterHeight + 12}px` }"
    >
      <UTooltip text="Jump to latest">
        <UButton
          type="button"
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-lucide-arrow-down"
          label="Jump to latest"
          class="pointer-events-auto rounded-full border border-default bg-default/95 shadow-lg backdrop-blur"
          @click="jumpToChatBottom"
        />
      </UTooltip>
    </div>

    <div
      ref="stickyFooterRef"
      class="sticky bottom-0 shrink-0 px-2.5 sm:px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2 md:px-6 md:pt-2"
    >
      <div class="pointer-events-none absolute inset-x-0 inset-y-0 bg-gradient-to-b from-transparent via-default/88 to-default" />

      <div class="relative mx-auto w-full max-w-5xl">
        <PlanTaskListPanel
          v-if="currentThreadPlan"
          :plan="currentThreadPlan"
          class="mb-3"
          @toggle="setThreadPlanPanelOpen"
        />

        <UAlert
          v-if="composerError"
          color="error"
          variant="soft"
          icon="i-lucide-circle-alert"
          :title="composerError"
          class="mb-3"
        />

        <div
          v-if="promptControlsError"
          class="mb-3 flex items-center gap-3 rounded-xl border border-error/30 bg-error/10 px-3 py-2 text-sm text-error"
        >
          <UIcon
            name="i-lucide-circle-alert"
            class="size-4 shrink-0"
          />
          <span class="min-w-0 flex-1">{{ promptControlsError }}</span>
          <UButton
            type="button"
            color="error"
            variant="soft"
            size="xs"
            label="Retry models"
            :loading="promptControlsLoading"
            @click="retryPromptControls"
          />
        </div>

        <div
          v-if="pendingRequest"
          class="mb-3 rounded-2xl border border-primary/30 bg-primary/8 px-4 py-3 text-sm text-default"
        >
          Codex is waiting for the response in the drawer below. Normal chat sending is paused until you answer it.
        </div>

        <ThreadQueuePanel
          v-if="showThreadQueuePanel"
          :submissions="threadQueueSubmissions"
          :paused="threadQueuePaused"
          :loading="threadQueueLoading"
          :mutating="threadQueueMutating"
          :error="threadQueueError"
          @update="(submissionId, text) => void updateQueuedPrompt(submissionId, text)"
          @remove="(submissionId) => void deleteQueuedPrompt(submissionId)"
          @reorder="(submissionIds) => void reorderQueuedPrompts(submissionIds)"
          @start="(submissionId) => void startQueuedPrompt(submissionId)"
        />

        <div class="group/composer relative">
          <div
            class="pointer-events-none absolute inset-0 z-10 hidden items-center justify-center rounded-3xl border border-dashed border-primary/50 bg-primary/10 text-sm font-medium text-primary backdrop-blur-sm group-has-[[data-dragging=true]]/composer:flex"
          >
            Drop images to attach them
          </div>

          <div
            v-if="mentionAutocompleteOpen"
            ref="mentionAutocompleteDropdownRef"
            role="listbox"
            aria-label="Mentions"
            class="absolute bottom-full left-0 z-20 mb-2 w-full overflow-hidden rounded-lg border border-default bg-default/95 shadow-2xl backdrop-blur"
            @pointerdown="handleMentionAutocompletePointerDown"
          >
            <div
              ref="mentionAutocompleteListRef"
              class="max-h-80 overflow-y-auto p-2"
            >
              <div
                v-if="mentionAutocompleteEmptyState"
                class="px-3 py-2 text-sm leading-6 text-muted"
              >
                {{ mentionAutocompleteEmptyState }}
              </div>
              <template v-else>
                <div
                  v-for="section in mentionAutocompleteSections"
                  :key="section.key"
                  class="mt-2 first:mt-0"
                >
                  <div class="px-3 pb-1 pt-1 text-[11px] font-medium text-muted">
                    {{ section.title }}
                  </div>
                  <div
                    v-for="item in section.items"
                    :key="item.key"
                    role="option"
                    :aria-selected="resolveMentionAutocompleteIndex(item) === effectiveMentionAutocompleteHighlightIndex"
                    data-mention-autocomplete-option=""
                    class="group relative flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-highlighted outline-none transition-colors before:absolute before:inset-px before:z-[-1] before:rounded-md"
                    :class="resolveMentionAutocompleteIndex(item) === effectiveMentionAutocompleteHighlightIndex
                      ? 'before:bg-elevated'
                      : 'hover:before:bg-elevated/60'"
                    @click="void selectMentionAutocompleteItem(item)"
                  >
                    <template v-if="item.kind === 'agent'">
                      <UAvatar
                        :text="toSubagentAvatarText(item.agent.name)"
                        :alt="item.agent.name"
                        size="xs"
                        :class="resolveSubagentAccent(Math.max(0, item.accentIndex)).avatarClass"
                      />
                      <div class="min-w-0 flex flex-1 items-center gap-2">
                        <span
                          class="shrink-0 text-[13px] font-semibold leading-6"
                          :class="resolveSubagentAccent(Math.max(0, item.accentIndex)).textClass"
                        >
                          {{ item.label }}
                        </span>
                        <span class="min-w-0 truncate text-xs text-muted">
                          {{ resolveAgentMentionDescription(item.agent) }}
                        </span>
                      </div>
                    </template>
                    <template v-else-if="item.kind === 'plugin'">
                      <UAvatar
                        :src="resolvePluginMentionAvatarSrc(item.plugin) || undefined"
                        :icon="resolvePluginMentionAvatarSrc(item.plugin) ? undefined : 'i-lucide-plug'"
                        :text="resolvePluginMentionAvatarText(item.plugin)"
                        :alt="item.label"
                        size="xs"
                      />
                      <div class="min-w-0 flex flex-1 items-center gap-2">
                        <span class="shrink-0 text-[13px] font-medium leading-6">
                          {{ item.label }}
                        </span>
                        <span class="min-w-0 truncate text-xs text-muted">
                          {{ item.description }}
                        </span>
                      </div>
                      <span class="shrink-0 text-[11px] text-muted">
                        {{ item.plugin.marketplaceName }}
                      </span>
                    </template>
                    <template v-else>
                      <UIcon
                        :name="resolveFileAutocompleteIcon(item.file)"
                        class="size-4 shrink-0 text-dimmed group-aria-selected:text-highlighted"
                      />
                      <div class="min-w-0 truncate font-mono text-[13px] leading-6">
                        <span
                          v-for="(segment, segmentIndex) in renderFileAutocompletePathSegments(item.file)"
                          :key="`${item.file.path}:${segmentIndex}:${segment.isMatch ? 'match' : 'plain'}`"
                          class="truncate"
                          :class="segment.isMatch ? 'font-semibold text-primary' : 'text-toned'"
                        >
                          {{ segment.text }}
                        </span>
                      </div>
                    </template>
                  </div>
                </div>
              </template>
            </div>
          </div>

          <div
            v-if="skillAutocompleteOpen"
            ref="skillAutocompleteDropdownRef"
            role="listbox"
            aria-label="Skills"
            class="absolute bottom-full left-0 z-20 mb-2 w-full overflow-hidden rounded-lg border border-default bg-default/95 shadow-2xl backdrop-blur"
            @pointerdown="handleSkillAutocompletePointerDown"
          >
            <div
              ref="skillAutocompleteListRef"
              class="max-h-72 overflow-y-auto p-2"
            >
              <div
                v-if="skillAutocompleteEmptyState"
                class="px-3 py-2 text-sm leading-6 text-muted"
              >
                {{ skillAutocompleteEmptyState }}
              </div>
              <div
                v-for="(skill, index) in filteredSkillAutocompleteResults"
                v-else
                :key="`${skill.scope}:${skill.path}`"
                role="option"
                :aria-selected="index === skillAutocompleteHighlightIndex"
                data-skill-autocomplete-option=""
                class="group relative flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-highlighted outline-none transition-colors before:absolute before:inset-px before:z-[-1] before:rounded-md"
                :class="index === skillAutocompleteHighlightIndex
                  ? 'before:bg-elevated'
                  : 'hover:before:bg-elevated/60'"
                @click="void selectSkillAutocompleteResult(skill)"
              >
                <UIcon
                  :name="resolveSkillAutocompleteIcon(skill)"
                  class="size-4 shrink-0 text-dimmed group-aria-selected:text-highlighted"
                />
                <div class="min-w-0 flex flex-1 items-center gap-2">
                  <span class="shrink-0 font-mono text-[13px] leading-6">
                    {{ resolveSkillAutocompleteLabel(skill) }}
                  </span>
                  <span class="min-w-0 truncate text-xs text-muted">
                    {{ resolveSkillAutocompleteDescription(skill) }}
                  </span>
                </div>
                <div class="shrink-0 text-[11px] text-muted">
                  {{ skill.scope }}
                </div>
              </div>
            </div>
          </div>

          <div
            v-if="slashDropdownOpen"
            ref="slashDropdownRef"
            role="listbox"
            aria-label="Slash commands"
            class="absolute bottom-full left-0 z-20 mb-2 w-[90vw] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-default bg-default/95 shadow-2xl backdrop-blur md:w-[min(50vw,52rem)] md:max-w-[min(50vw,52rem)]"
            @pointerdown="handleSlashDropdownPointerDown"
          >
            <!-- Do not swap this back to a focus-managing listbox/palette. Slash
                 suggestions are anchored to the textarea selection state; the
                 popup must remain an inert overlay or the first `/` can move
                 focus out of the composer and permanently collapse matching. -->
            <div class="max-h-72 space-y-1 overflow-y-auto p-2">
              <div
                v-for="(command, index) in filteredSlashCommands"
                :key="command.name"
                role="option"
                :aria-selected="index === slashHighlightIndex"
                data-slash-command-option=""
                class="group relative flex cursor-pointer items-start gap-1.5 px-3 py-2.5 text-sm text-highlighted outline-none transition-colors before:absolute before:inset-px before:z-[-1] before:rounded-md"
                :class="index === slashHighlightIndex
                  ? 'before:bg-elevated'
                  : 'hover:before:bg-elevated/60'"
                @click="void activateSlashCommand(command, command.supportsInlineArgs ? 'complete' : 'execute')"
              >
                <UIcon
                  :name="resolveSlashCommandIcon(command)"
                  class="mt-0.5 size-4 shrink-0 text-dimmed group-aria-selected:text-highlighted"
                />
                <div class="min-w-0">
                  <div class="text-sm font-medium">
                    /{{ command.name }}
                  </div>
                  <div class="text-xs leading-5 text-toned">
                    {{ command.description }}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div
            v-if="currentCollaborationModeLabel"
            class="mb-2 flex items-center gap-2 px-1 text-xs text-primary"
          >
            <UIcon
              name="i-lucide-list-checks"
              class="size-3.5"
            />
            <span>{{ currentCollaborationModeLabel }} mode</span>
          </div>

          <div
            v-if="currentThreadGoal"
            class="mb-2 flex px-1 text-xs text-toned"
          >
            <button
              type="button"
              class="inline-flex max-w-full items-center gap-2 rounded-full border border-default bg-default/70 px-2.5 py-1 text-left transition hover:border-primary/30 hover:text-highlighted"
              @click="void openGoalSummary()"
            >
              <UIcon
                name="i-lucide-flag"
                class="size-3.5 shrink-0 text-primary"
              />
              <span class="shrink-0 font-medium">Goal</span>
              <span class="truncate">{{ currentThreadGoal.objective }}</span>
              <span class="shrink-0 text-muted">
                {{ goalStatusLabel(currentThreadGoal.status) }}
              </span>
            </button>
          </div>

          <UChatPrompt
            ref="chatPromptRef"
            v-model="input"
            v-model:files="promptFiles"
            accept="image/*"
            :placeholder="suggestion ? '' : composerPlaceholder"
            aria-label="Message Codex"
            :error="submitError"
            :disabled="isComposerDisabled"
            :spellcheck="false"
            :ui="{
              root: '@container px-2 pt-2 pb-2 md:px-2.5',
              header: 'min-w-0 border-b border-default/60 pb-1',
              footer: 'min-w-0 flex-col',
              body: suggestion ? 'grid grid-cols-[minmax(0,1fr)]' : '',
              base: 'cd-composer col-start-1 row-start-1 min-h-15 px-2 pt-1 pb-1.5 text-base md:text-sm'
            }"
            autoresize
            @submit.prevent="sendMessage"
            @keydown.capture="onPromptKeydownCapture"
            @input="syncPromptSelectionFromDom"
            @click="syncPromptSelectionFromDom"
            @keyup="syncPromptSelectionFromDom"
            @focus="isPromptFocused = true; syncPromptSelectionFromDom()"
            @blur="handlePromptBlur"
            @select="syncPromptSelectionFromDom"
            @compositionstart="onCompositionStart"
            @compositionend="onCompositionEnd"
          >
            <template #header>
              <div
                role="group"
                aria-label="Workspace"
                class="flex min-w-0 flex-1 items-center gap-1.5 pl-2"
              >
                <span
                  class="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted"
                  :title="isChatSessionWorkspace ? 'No project' : projectTitle"
                >
                  <UIcon
                    :name="isChatSessionWorkspace ? 'i-lucide-message-square' : 'i-lucide-folder'"
                    class="size-4 shrink-0"
                  />
                  <span class="truncate">{{ isChatSessionWorkspace ? 'No project' : projectTitle }}</span>
                </span>
                <WorkspaceBranchControl
                  v-if="showWorkspaceBranchControl"
                  :current-branch="workspaceCurrentBranch"
                  :branches="workspaceAvailableBranches"
                  :loading="workspaceGitBranchLoading"
                  :submitting="workspaceGitBranchSubmitting"
                  :disabled="isWorkspaceBranchControlDisabled"
                  :error="workspaceGitBranchError"
                  @switch-branch="(branch) => void switchWorkspaceGitBranch(branch)"
                  @create-branch="(branch) => void createWorkspaceGitBranch(branch)"
                />

                <UTooltip
                  v-if="workspaceKind === 'chat' && workspaceId && selectedProject?.projectPath"
                  text="Workspace terminal"
                >
                  <UButton
                    type="button"
                    :color="terminalOpen ? 'primary' : 'neutral'"
                    :variant="terminalOpen ? 'soft' : 'ghost'"
                    size="sm"
                    icon="i-lucide-square-terminal"
                    class="size-8 shrink-0 justify-center rounded-full border border-default/70"
                    :ui="{ leadingIcon: 'size-4', base: 'px-0' }"
                    :aria-pressed="terminalOpen"
                    aria-label="Toggle workspace terminal"
                    @click="terminalOpen = !terminalOpen"
                  />
                </UTooltip>
                <span class="flex-1" />
                <UPopover
                  v-if="showContextIndicator"
                  :content="{ side: 'top', align: 'end' }"
                  arrow
                >
                  <button
                    type="button"
                    :aria-label="`Context window: ${contextIndicatorLabel} remaining`"
                    class="flex h-8 shrink-0 items-center gap-2 px-0 text-left text-muted"
                  >
                    <span class="relative flex size-7 items-center justify-center">
                      <svg
                        viewBox="0 0 36 36"
                        class="size-7 -rotate-90"
                        aria-hidden="true"
                      >
                        <circle
                          cx="18"
                          cy="18"
                          r="15.5"
                          fill="none"
                          stroke-width="3"
                          pathLength="100"
                          class="stroke-current text-muted/20"
                          stroke-dasharray="100 100"
                        />
                        <circle
                          cx="18"
                          cy="18"
                          r="15.5"
                          fill="none"
                          stroke-width="3"
                          pathLength="100"
                          class="stroke-current text-primary"
                          stroke-linecap="round"
                          :stroke-dasharray="`${contextUsedPercent} 100`"
                        />
                      </svg>
                      <span class="absolute text-[9px] font-semibold text-highlighted">
                        {{ contextIndicatorLabel }}
                      </span>
                    </span>
                  </button>

                  <template #content>
                    <div class="w-72 space-y-3 p-4 [overflow-wrap:anywhere]">
                      <div class="space-y-1">
                        <div class="text-xs font-semibold text-primary">
                          Context window
                        </div>
                        <div class="text-sm font-medium text-highlighted">
                          {{ selectedModelOption?.displayName ?? 'Selected model' }}
                        </div>
                      </div>

                      <div class="grid grid-cols-2 gap-3 text-sm">
                        <div class="rounded-2xl border border-default bg-elevated/35 px-3 py-2">
                          <div class="text-[11px] font-medium text-muted">
                            Remaining
                          </div>
                          <div class="mt-1 font-semibold text-highlighted">
                            {{ Math.round(contextWindowState.remainingPercent ?? 0) }}%
                          </div>
                          <div class="text-xs text-muted">
                            {{ formatCompactTokenCount(contextWindowState.remainingTokens ?? 0) }} tokens
                          </div>
                        </div>
                        <div class="rounded-2xl border border-default bg-elevated/35 px-3 py-2">
                          <div class="text-[11px] font-medium text-muted">
                            Used
                          </div>
                          <div class="mt-1 font-semibold text-highlighted">
                            {{ formatCompactTokenCount(contextWindowState.usedTokens ?? 0) }}
                          </div>
                          <div class="text-xs text-muted">
                            of {{ formatCompactTokenCount(contextWindowState.contextWindow ?? 0) }}
                          </div>
                        </div>
                      </div>

                      <div class="grid grid-cols-2 gap-3 text-sm">
                        <div class="rounded-2xl border border-default bg-elevated/35 px-3 py-2">
                          <div class="text-[11px] font-medium text-muted">
                            Input
                          </div>
                          <div class="mt-1 font-semibold text-highlighted">
                            {{ formatCompactTokenCount(tokenUsage?.totalInputTokens ?? 0) }}
                          </div>
                          <div class="text-xs text-muted">
                            cached {{ formatCompactTokenCount(tokenUsage?.totalCachedInputTokens ?? 0) }}
                          </div>
                        </div>
                        <div class="rounded-2xl border border-default bg-elevated/35 px-3 py-2">
                          <div class="text-[11px] font-medium text-muted">
                            Output
                          </div>
                          <div class="mt-1 font-semibold text-highlighted">
                            {{ formatCompactTokenCount(tokenUsage?.totalOutputTokens ?? 0) }}
                          </div>
                          <div class="text-xs text-muted">
                            effort {{ formatReasoningEffortLabel(selectedEffort) }}
                          </div>
                        </div>
                      </div>
                    </div>
                  </template>
                </UPopover>
              </div>
            </template>

            <div
              v-if="suggestion"
              role="status"
              class="pointer-events-none col-start-1 row-start-1 line-clamp-3 min-w-0 whitespace-pre-wrap px-2 pt-1 text-base text-muted [overflow-wrap:anywhere] md:text-sm"
            >
              <span class="sr-only">Suggested prompt. Tab to accept, Escape to dismiss. </span>
              {{ suggestion }}
            </div>

            <template #files>
              <UChatAttachment
                v-for="attachment in attachments"
                :key="attachment.id"
                :file="attachment.file"
                :url="attachment.previewUrl"
                size="sm"
                :status="isUploading ? 'uploading' : 'idle'"
                :removable="!isComposerDisabled"
                :ui="{ name: 'max-w-40' }"
                @remove="removeAttachment(attachment.id)"
              />
            </template>

            <template #footer="{ open }">
              <div
                v-if="suggestion"
                class="flex w-full items-center gap-1"
              >
                <UButton
                  type="button"
                  size="sm"
                  variant="soft"
                  icon="i-lucide-corner-down-left"
                  label="Use suggestion"
                  aria-keyshortcuts="Tab"
                  @click="prediction.accept"
                />
                <UButton
                  type="button"
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  label="Dismiss"
                  aria-keyshortcuts="Escape"
                  @click="prediction.dismiss"
                />
              </div>
              <div class="grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-0.5 @lg:gap-1.5">
                <div
                  role="group"
                  aria-label="Prompt tools"
                  class="flex items-center gap-0.5 @lg:gap-1"
                >
                  <UButton
                    type="button"
                    color="neutral"
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-plus"
                    :disabled="isComposerDisabled"
                    class="size-9 shrink-0 justify-center rounded-full md:size-8"
                    :ui="{ leadingIcon: 'size-4', base: 'px-0' }"
                    aria-label="Attach image"
                    @click="open"
                  />

                  <UPopover :content="{ side: 'top', align: 'start' }">
                    <UButton
                      type="button"
                      color="neutral"
                      variant="ghost"
                      size="sm"
                      icon="i-lucide-shield"
                      aria-label="Permissions"
                      class="h-9 justify-center rounded-full px-2 @max-lg:w-9 md:h-8"
                    >
                      <span class="hidden @lg:inline">Permissions</span>
                    </UButton>
                    <template #content>
                      <div class="w-64 space-y-1 p-3 text-sm">
                        <p class="font-medium text-highlighted">
                          Permissions
                        </p>
                        <p
                          v-if="permissionProfile"
                          class="break-all"
                        >
                          Profile: {{ permissionProfile }}
                        </p>
                        <p class="text-muted">
                          Codex runs commands without asking for approval. File and network access depend on the runtime policy.
                        </p>
                      </div>
                    </template>
                  </UPopover>

                  <UTooltip
                    v-if="showQueuePromptAction"
                    text="Queue this text to run after the current turn"
                  >
                    <UButton
                      type="button"
                      color="neutral"
                      variant="ghost"
                      size="sm"
                      icon="i-lucide-list-end"
                      :disabled="sendMessageLocked || threadQueueMutating || !hasDraftContent"
                      class="h-9 shrink-0 justify-center rounded-full px-2 @max-lg:w-9 md:h-8"
                      aria-label="Queue prompt to run after the current turn"
                      @click="void queueCurrentPrompt()"
                    >
                      <span class="hidden @lg:inline">Queue next</span>
                    </UButton>
                  </UTooltip>
                </div>

                <div class="@container/model flex min-w-0 justify-end">
                  <UPopover
                    :open="promptControlsPopoverOpen"
                    :content="{ side: 'top', align: 'end' }"
                    @update:open="updatePromptControlsPopoverOpen"
                  >
                    <UButton
                      type="button"
                      color="neutral"
                      variant="ghost"
                      size="sm"
                      :disabled="isComposerDisabled"
                      :aria-expanded="promptControlsPopoverOpen"
                      :aria-label="promptControlsAriaLabel"
                      :title="promptControlsAriaLabel"
                      class="h-9 min-w-9 max-w-full justify-center gap-1 rounded-full px-1.5 @min-[10rem]/model:px-2 md:h-8"
                    >
                      <UIcon
                        v-if="selectedServiceTier"
                        name="i-lucide-zap"
                        class="size-3.5 shrink-0 text-primary"
                      />
                      <UIcon
                        v-else
                        name="i-lucide-sliders-horizontal"
                        class="size-4 @min-[6rem]/model:hidden"
                      />
                      <span class="hidden truncate @min-[6rem]/model:block">
                        {{ compactSelectedModelLabel || promptControlsSummary }}
                      </span>
                      <span
                        v-if="compactSelectedModelLabel"
                        class="hidden shrink-0 text-muted @min-[10rem]/model:block"
                      >{{ formatReasoningEffortLabel(selectedEffort) }}</span>
                      <UIcon
                        name="i-lucide-chevron-down"
                        class="hidden size-3.5 shrink-0 text-muted @min-[6rem]/model:block"
                      />
                    </UButton>

                    <template #content>
                      <div class="w-[calc(100vw-1rem)] max-w-80 space-y-4 p-4">
                        <div class="grid grid-cols-[4.5rem_1fr] items-center gap-3">
                          <label
                            for="chat-model-select"
                            class="text-xs font-medium text-muted"
                          >Model</label>
                          <USelect
                            id="chat-model-select"
                            v-model="selectedModel"
                            :items="modelSelectItems"
                            aria-label="Model"
                            color="neutral"
                            variant="outline"
                            size="sm"
                            class="min-w-0"
                            :ui="{ itemLabel: 'whitespace-normal [overflow-wrap:anywhere]' }"
                          />
                        </div>

                        <div class="grid grid-cols-[4.5rem_1fr] items-center gap-3">
                          <label
                            for="chat-effort-select"
                            class="text-xs font-medium text-muted"
                          >Effort</label>
                          <USelect
                            id="chat-effort-select"
                            v-model="selectedEffort"
                            :items="effortSelectItems"
                            aria-label="Effort"
                            color="neutral"
                            variant="outline"
                            size="sm"
                            class="min-w-0"
                          />
                        </div>

                        <div class="grid grid-cols-[4.5rem_1fr] items-start gap-3">
                          <span
                            id="chat-speed-label"
                            class="pt-1.5 text-xs font-medium text-muted"
                          >Speed</span>
                          <div
                            role="group"
                            aria-labelledby="chat-speed-label"
                            class="flex min-w-0 flex-wrap gap-2"
                          >
                            <UButton
                              type="button"
                              color="neutral"
                              :variant="selectedServiceTier === null ? 'soft' : 'ghost'"
                              size="xs"
                              label="Standard"
                              :aria-pressed="selectedServiceTier === null"
                              class="rounded-full border border-default/70"
                              @click="() => { selectedServiceTier = null }"
                            />
                            <UTooltip
                              v-for="tier in selectedModelServiceTiers"
                              :key="tier.id"
                              :text="tier.description || tier.name"
                            >
                              <UButton
                                type="button"
                                color="primary"
                                :variant="selectedServiceTier === tier.id ? 'soft' : 'ghost'"
                                size="xs"
                                :label="tier.name"
                                :aria-pressed="selectedServiceTier === tier.id"
                                class="rounded-full border border-default/70"
                                @click="toggleSelectedServiceTier(tier.id)"
                              />
                            </UTooltip>
                            <span
                              v-if="selectedModelServiceTiers.length === 0"
                              class="self-center text-xs text-muted"
                            >
                              No accelerated tier for this model
                            </span>
                          </div>
                        </div>

                        <USwitch
                          v-if="predictionSupported"
                          v-model="predictionOptedIn"
                          label="Suggest next prompts"
                          description="Request a suggestion after each completed turn in this session."
                        />
                      </div>
                    </template>
                  </UPopover>
                </div>

                <VoiceComposerControls
                  :capability="realtimeVoiceCapability"
                  :session-state="realtimeVoiceState"
                  :activity="realtimeVoiceActivity"
                  :microphone-enabled="realtimeVoiceMicrophoneEnabled"
                  :output-muted="realtimeVoiceOutputMuted"
                  :autoplay-blocked="realtimeVoiceAutoplayBlocked"
                  :error="realtimeVoiceError"
                  :active-elsewhere="realtimeVoiceActiveElsewhere"
                  :session-kind="realtimeVoiceSessionKind"
                  @connect="void connectRealtimeVoice()"
                  @toggle-microphone="toggleRealtimeVoiceMicrophone"
                  @toggle-output="void toggleRealtimeVoiceOutput()"
                  @stop="void stopRealtimeVoice()"
                />

                <ComposerSubmitControls
                  :status="status"
                  :has-draft-content="hasDraftContent"
                  :disabled="isComposerDisabled || sendMessageLocked"
                  @stop="stopActiveTurn"
                />
              </div>
            </template>
          </UChatPrompt>
        </div>
      </div>
    </div>

    <WorkspaceTerminalSurface
      v-if="workspaceId && selectedProject?.projectPath"
      v-model:open="terminalOpen"
      :workspace="workspaceScope"
      :cwd="selectedProject.projectPath"
    />
  </section>

  <VoiceHistoryPanel
    v-if="savedVoiceHistory && voiceHistoryReader"
    v-model:open="voiceHistoryOpen"
    :history="savedVoiceHistory"
    @select="voiceHistoryReader.select($event)"
    @browse="void voiceHistoryReader.browseSessions()"
    @load="void voiceHistoryReader.load()"
  />

  <PendingUserRequestDrawer
    :request="pendingRequest"
    :async-request="activeAsyncQuestion"
    :async-submitting="sendMessageLocked || reviewStartPending || asyncQuestionSubmitting"
    :async-error="asyncAnswerError"
    @respond="respondToPendingRequest"
    @async-respond="respondToAsyncQuestion"
    @async-draft-change="updateAsyncQuestionDraft"
    @async-dismiss="asyncQuestions.dismiss()"
  />

  <PlanImplementationPromptDrawer
    :open="isPlanImplementationPromptOpen"
    :creating="creatingThread"
    :new-thread-error="newThreadPlanError"
    @implement="implementCurrentPlan"
    @implement-new="implementPlanInNewThread"
    @revise-plan="requestPlanRevision"
    @update:open="(open) => {
      if (!open) {
        closePlanImplementationPrompt()
      }
    }"
  />

  <ThreadLibraryDrawer
    v-if="libraryPanel && libraryThreadId"
    :memory="libraryPanel === 'memory' ? memory : undefined"
    @close="closeLibrary"
    @refresh="readMemory"
  >
    <ThreadResources
      v-if="libraryPanel === 'resources'"
      :thread-id="libraryThreadId"
      :client="getRuntimeClient()"
      :workspace="workspaceScope"
      :messages="messages"
      :reveal-source="history.revealSource"
      @close="closeLibrary"
    />
  </ThreadLibraryDrawer>
  <ThreadSamplePanel
    v-if="sample.source"
    :sample="sample"
  />

  <LocalFileViewerModal />

  <ReviewStartDrawer
    :open="reviewDrawerOpen"
    :mode="reviewDrawerMode"
    :branches="reviewBaseBranches"
    :current-branch="reviewCurrentBranch"
    :loading="reviewBranchesLoading"
    :submitting="reviewStartPending"
    :error="reviewBranchesError"
    @update:open="handleReviewDrawerOpenChange"
    @choose-current-changes="startReview({ type: 'uncommittedChanges' })"
    @choose-base-branch-mode="openBaseBranchPicker"
    @choose-base-branch="(branch) => startReview({ type: 'baseBranch', branch })"
    @back="handleReviewDrawerBack"
  />

  <GoalDrawer
    v-model:draft-objective="goalDraftObjective"
    :open="goalDrawerOpen"
    :mode="goalDrawerMode"
    :goal="currentThreadGoal"
    :loading="goalDrawerLoading"
    :submitting="goalDrawerSubmitting"
    :error="goalDrawerError"
    @update:open="handleGoalDrawerOpenChange"
    @edit="openGoalEditor"
    @save-objective="saveGoalEdit"
    @pause="setGoalStatus('paused')"
    @resume="setGoalStatus('active')"
    @clear="clearGoal"
  />

  <UsageStatusModal
    v-if="workspaceKind === 'project'"
    :project-id="workspaceId"
    :open="usageStatusModalOpen"
    @update:open="handleUsageStatusOpenChange"
  />
</template>
