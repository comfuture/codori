import { effectScope, nextTick, ref, type ComputedRef, type Ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type {
  RealtimeActivity,
  RealtimeAvatarCue,
  RealtimeCapability,
  RealtimeSessionKind,
  RealtimeSessionState,
  RealtimeTranscriptSegment,
  RealtimeVoiceCatalog,
  RealtimeVoicePreviewStatus
} from '../app/composables/useRealtimeConversation'
import type { RealtimeVoice } from '../shared/generated/codex-app-server/RealtimeVoice'
import {
  promoteSharedRealtimeConversation,
  useActiveRealtimeConversation,
  useSharedRealtimeConversation
} from '../app/composables/useSharedRealtimeConversation'
import { useVoiceHistory } from '../app/composables/useVoiceHistory'
import type { CodexRpcClient, CodexRpcConnectionState, CodexRpcNotification } from '../shared/codex-rpc'

type MockController = {
  capability: Ref<RealtimeCapability>
  state: Ref<RealtimeSessionState>
  sessionKind: Ref<RealtimeSessionKind | null>
  activeVoice: Ref<RealtimeVoice | null>
  activity: Ref<RealtimeActivity>
  avatarCue: Ref<RealtimeAvatarCue | null>
  owningThreadId: Ref<string | null>
  generation: Ref<number>
  transcripts: Ref<RealtimeTranscriptSegment[]>
  latestUserTranscript: ComputedRef<string | null>
  error: Ref<string | null>
  outputMuted: Ref<boolean>
  autoplayBlocked: Ref<boolean>
  microphoneEnabled: Ref<boolean>
  remoteAudioActive: Ref<boolean>
  peerConnectionState: Ref<RTCPeerConnectionState | null>
  voiceCatalog: Ref<RealtimeVoiceCatalog>
  previewStatus: ComputedRef<RealtimeVoicePreviewStatus>
  previewError: Ref<string | null>
  refreshCapability: ReturnType<typeof vi.fn>
  refreshVoiceCatalog: ReturnType<typeof vi.fn>
  invalidateVoiceCatalog: ReturnType<typeof vi.fn>
  connect: ReturnType<typeof vi.fn>
  setMicrophoneEnabled: ReturnType<typeof vi.fn>
  setOutputMuted: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  stopForReplacement: ReturnType<typeof vi.fn>
  stopForThreadChange: ReturnType<typeof vi.fn>
  recoverTransportFailure: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
}

const mockControllers = vi.hoisted(() => [] as MockController[])

vi.mock('../app/composables/useRealtimeConversation', async () => {
  const { computed, ref } = await vi.importActual<typeof import('vue')>('vue')

  return {
    useRealtimeConversation: () => {
      const owningThreadId = ref<string | null>(null)
      const sessionKind = ref<RealtimeSessionKind | null>(null)
      const activeVoice = ref<RealtimeVoice | null>(null)
      const controller: MockController = {
        capability: ref({
          status: 'available',
          message: 'Realtime voice is available.'
        }),
        state: ref('idle'),
        sessionKind,
        activeVoice,
        activity: ref('idle'),
        avatarCue: ref(null),
        owningThreadId,
        generation: ref(0),
        transcripts: ref([]),
        latestUserTranscript: computed(() => null),
        error: ref(null),
        outputMuted: ref(false),
        autoplayBlocked: ref(false),
        microphoneEnabled: ref(false),
        remoteAudioActive: ref(false),
        peerConnectionState: ref(null),
        voiceCatalog: ref({
          status: 'ready',
          voices: ['cove'],
          protocolDefault: 'cove',
          error: null
        }),
        previewStatus: computed(() =>
          sessionKind.value === 'preview' ? 'playing' : 'idle'
        ),
        previewError: ref(null),
        refreshCapability: vi.fn(),
        refreshVoiceCatalog: vi.fn(),
        invalidateVoiceCatalog: vi.fn(),
        connect: vi.fn(async (
          threadId: string,
          options?: { kind?: RealtimeSessionKind, voice?: RealtimeVoice }
        ) => {
          owningThreadId.value = threadId
          sessionKind.value = options?.kind ?? 'conversation'
          activeVoice.value = options?.voice ?? null
        }),
        setMicrophoneEnabled: vi.fn(),
        setOutputMuted: vi.fn(),
        stop: vi.fn(async () => {
          owningThreadId.value = null
          sessionKind.value = null
          activeVoice.value = null
        }),
        stopForReplacement: vi.fn(async () => {
          owningThreadId.value = null
          sessionKind.value = null
          activeVoice.value = null
        }),
        stopForThreadChange: vi.fn(),
        recoverTransportFailure: vi.fn(async () => null),
        dispose: vi.fn(async () => {
          owningThreadId.value = null
        })
      }
      mockControllers.push(controller)
      return controller
    }
  }
})

const client = {} as CodexRpcClient

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

describe('shared realtime conversation lifecycle', () => {
  it('keeps ownership synchronization alive after the creating scope stops', async () => {
    const workspaceKey = 'chat:scope-lifecycle'
    const scope = effectScope()
    const conversation = scope.run(() =>
      useSharedRealtimeConversation(workspaceKey, () => client)
    )!

    await conversation.connect('thread-scope-lifecycle')
    expect(useActiveRealtimeConversation().activeWorkspaceKey.value).toBe(workspaceKey)

    scope.stop()
    await conversation.stop()
    await nextTick()

    expect(useActiveRealtimeConversation().activeWorkspaceKey.value).toBeNull()
    expect(useActiveRealtimeConversation().activeThreadId.value).toBeNull()
  })

  it('promotes an active draft conversation to the allocated chat key', async () => {
    const draftKey = 'chat:draft-promotion'
    const chatKey = 'chat:allocated-promotion'
    const draftConversation = useSharedRealtimeConversation(draftKey, () => client)

    await draftConversation.connect('thread-draft-promotion')
    expect(draftConversation.ownsActiveSession.value).toBe(true)
    promoteSharedRealtimeConversation(draftKey, chatKey)

    const active = useActiveRealtimeConversation()
    expect(active.activeWorkspaceKey.value).toBe(chatKey)
    expect(active.activeThreadId.value).toBe('thread-draft-promotion')
    expect(useSharedRealtimeConversation(chatKey, () => client).owningThreadId.value)
      .toBe('thread-draft-promotion')
    expect(draftConversation.ownsActiveSession.value).toBe(true)

    await draftConversation.stop()
    await nextTick()
  })

  it('serializes preview replacement and lets a conversation preempt it', async () => {
    const workspaceKey = 'project:preview-preemption'
    const conversation = useSharedRealtimeConversation(workspaceKey, () => client)

    await conversation.preview('thread-preview', 'cove', 'Preview')
    expect(conversation.sessionKind.value).toBe('preview')
    expect(conversation.activeVoice.value).toBe('cove')

    await conversation.connect('thread-preview', { voice: 'cove' })
    expect(conversation.sessionKind.value).toBe('conversation')
    expect(conversation.activeVoice.value).toBe('cove')

    await conversation.stop()
    await nextTick()
  })

  it('serializes competing preview replacements across workspaces', async () => {
    const controllerOffset = mockControllers.length
    const first = useSharedRealtimeConversation(
      'project:global-preview-first',
      () => client
    )
    const second = useSharedRealtimeConversation(
      'project:global-preview-second',
      () => client
    )
    const third = useSharedRealtimeConversation(
      'project:global-preview-third',
      () => client
    )
    const [firstController, secondController, thirdController] =
      mockControllers.slice(controllerOffset)
    if (!firstController || !secondController || !thirdController) {
      throw new Error('Expected three realtime controller fixtures.')
    }

    await first.preview('thread-global-first', 'cove', 'First')
    const stopped = deferred<void>()
    firstController.stopForReplacement.mockImplementationOnce(async () => {
      await stopped.promise
      firstController.owningThreadId.value = null
      firstController.sessionKind.value = null
      firstController.activeVoice.value = null
    })

    const secondPreview = second.preview('thread-global-second', 'cove', 'Second')
    const thirdPreview = third.preview('thread-global-third', 'cove', 'Third')
    await nextTick()

    expect(firstController.stopForReplacement).toHaveBeenCalledOnce()
    expect(secondController.connect).not.toHaveBeenCalled()
    expect(thirdController.connect).not.toHaveBeenCalled()

    stopped.resolve()
    await Promise.all([secondPreview, thirdPreview])

    expect(secondController.connect).toHaveBeenCalledOnce()
    expect(secondController.stopForReplacement).toHaveBeenCalledOnce()
    expect(secondController.owningThreadId.value).toBeNull()
    expect(thirdController.connect).toHaveBeenCalledOnce()
    expect(thirdController.owningThreadId.value).toBe('thread-global-third')

    await third.stop()
    await nextTick()
  })

  it('clears failed provisional ownership before waking the next workspace', async () => {
    const controllerOffset = mockControllers.length
    const failed = useSharedRealtimeConversation(
      'project:failed-provisional-owner',
      () => client
    )
    const next = useSharedRealtimeConversation(
      'project:next-after-failure',
      () => client
    )
    const [failedController, nextController] = mockControllers.slice(controllerOffset)
    if (!failedController || !nextController) {
      throw new Error('Expected two realtime controller fixtures.')
    }
    failedController.connect.mockRejectedValueOnce(
      new Error('Realtime voice is unavailable.')
    )

    const failedPreview = failed.preview('thread-failed-owner', 'cove', 'Failed')
    const nextPreview = next.preview('thread-next-owner', 'cove', 'Next')

    await expect(failedPreview).rejects.toThrow('Realtime voice is unavailable.')
    await expect(nextPreview).resolves.toBeUndefined()

    expect(failedController.stopForReplacement).not.toHaveBeenCalled()
    expect(nextController.connect).toHaveBeenCalledOnce()
    expect(useActiveRealtimeConversation().activeWorkspaceKey.value)
      .toBe('project:next-after-failure')

    await next.stop()
    await nextTick()
  })

  it('reclaims shared ownership and restores audio state after an RPC transport failure', async () => {
    const controllerOffset = mockControllers.length
    const conversation = useSharedRealtimeConversation(
      'project:transport-recovery',
      () => client
    )
    const [controller] = mockControllers.slice(controllerOffset)
    if (!controller) {
      throw new Error('Expected a realtime controller fixture.')
    }

    await conversation.connect('thread-transport-recovery', {
      voice: 'cove',
      prompt: 'Continue the recovered session.'
    })
    controller.owningThreadId.value = null
    controller.sessionKind.value = null
    controller.activeVoice.value = null
    controller.state.value = 'error'
    await nextTick()

    controller.recoverTransportFailure.mockResolvedValueOnce({
      threadId: 'thread-transport-recovery',
      options: {
        voice: 'cove',
        prompt: 'Continue the recovered session.'
      },
      microphoneEnabled: true,
      outputMuted: true
    })
    controller.connect.mockImplementationOnce(async (threadId: string) => {
      controller.owningThreadId.value = threadId
      controller.sessionKind.value = 'conversation'
      controller.activeVoice.value = 'cove'
      controller.state.value = 'connected'
    })

    await expect(conversation.recoverTransportFailure()).resolves.toBe(true)

    expect(controller.connect).toHaveBeenLastCalledWith(
      'thread-transport-recovery',
      {
        voice: 'cove',
        prompt: 'Continue the recovered session.'
      }
    )
    expect(controller.setMicrophoneEnabled).toHaveBeenCalledWith(true)
    expect(controller.setOutputMuted).toHaveBeenCalledWith(true)
    expect(useActiveRealtimeConversation().activeThreadId.value)
      .toBe('thread-transport-recovery')

    await conversation.stop()
    await nextTick()
  })
})

describe('saved captions and shared voice ownership', () => {
  it('recovers the interrupted session without taking ownership or replaying speech', async () => {
    let notify!: (notification: CodexRpcNotification) => void
    let connection!: (state: CodexRpcConnectionState) => void
    const request = vi.fn(async () => ({
      coverage: 'ready', snapshotEnd: 8, projectedThroughItemIndex: 8,
      data: [
        { position: 6, item: { type: 'turnInputAccepted', realtimeSessionId: 'call', input: 'Do work' } },
        { position: 7, item: { type: 'transcriptSegment', id: 'id', realtimeSessionId: 'call', role: 'assistant', text: 'Done' } }
      ]
    }))
    const rpc = {
      request,
      subscribe: (listener: typeof notify) => { notify = listener; return () => {} },
      subscribeConnectionState: (listener: typeof connection) => { connection = listener; return () => {} }
    } as unknown as CodexRpcClient
    const scope = effectScope()
    const conversation = useSharedRealtimeConversation('chat:saved', () => rpc)
    const controller = mockControllers.at(-1)!
    const panel = scope.run(() => useVoiceHistory(
      ref({ kind: 'chat' as const, id: 'saved' }), ref('thread'), () => rpc
    ))!
    notify({ method: 'thread/realtime/started', params: { threadId: 'thread', realtimeSessionId: 'call', version: 'v2' } })
    connection('disconnected')
    connection('connected')
    await nextTick()
    expect(request).toHaveBeenCalledExactlyOnceWith('thread/realtime/list', {
      threadId: 'thread', sessionId: 'call', order: 'position', limit: 100
    })
    expect(panel.history.value?.captions.map(c => c.text)).toEqual(['Done'])
    expect(panel.open.value).toBe(false)
    expect(conversation.transcripts.value).toEqual([])
    expect(conversation.ownsActiveSession.value).toBe(false)
    expect(controller.connect).not.toHaveBeenCalled()
    expect(controller.setMicrophoneEnabled).not.toHaveBeenCalled()
    expect(controller.recoverTransportFailure).not.toHaveBeenCalled()
    scope.stop()
  })
})
