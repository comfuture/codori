import { ref } from 'vue'
import { areThreadWorkspacePathsEqual } from './codex-thread-discovery'
import { toChatRoute, toProjectThreadRoute, type ChatSessionRecord } from '~~/shared/codori'
import type { RpcWorkspace } from '~~/shared/workspace'
import type { Thread, ThreadReadResponse, ThreadStartResponse } from '~~/shared/generated/codex-app-server/v2'

export type DestinationClient = {
  request<T>(method: string, params: unknown): Promise<T>
  connect(): Promise<void>
  getInitializeResponse(): { userAgent: string } | null
}

export type Destination = {
  client: DestinationClient
  projectId: string | null
  cwd: string
  assertCurrent: () => void
}

type Chat = Pick<ChatSessionRecord, 'chatId' | 'chatPath' | 'threadId'>
type DestinationOptions = {
  createChat: () => Promise<Chat>
  startChat: (id: string) => Promise<Chat>
  fetchChat: (id: string) => Promise<Chat>
  setChatThread: (id: string, threadId: string) => Promise<Chat>
  getClient: (workspace: RpcWorkspace) => DestinationClient
  syncProject: (thread: Thread) => void
  navigate: (route: string) => Promise<void>
  report: (error: unknown, recovery?: { threadId: string, open: () => Promise<void> }) => void
}

type DestinationRequest = {
  source: RpcWorkspace
  kind: 'branch' | 'plan'
  sourceId: string
  cwd: string
  current: () => boolean
  create: (target: Destination) => Promise<ThreadStartResponse>
  afterCreate?: (target: Destination, result: ThreadStartResponse) => Promise<void>
}

// Boundary fields are silently ignored on old servers. Check the connected
// runtime, never the CLI version recorded when a historical thread was made.
export const supportsNewThreads = (agent?: string) => {
  const version = agent?.match(/^[^ ]+(?: [^/]+)?\/(\d+)\.(\d+)\.(\d+)(?:\s|$)/)
  return Boolean(version && (Number(version[1]) > 0 || Number(version[2]) > 177
    || (Number(version[2]) === 177 && Number(version[3]) >= 4)))
}

const isFreshPlanThread = (thread: Thread) =>
  thread.ephemeral === false && thread.forkedFromId === null
  && !thread.attachedToThreadId && !thread.parentThreadId
  && thread.status.type === 'idle' && thread.canAcceptDirectInput === true
  && !thread.preview && thread.turns.length === 0

export const createThreadDestination = (options: DestinationOptions) => {
  const busy = ref(false)

  const run = async (request: DestinationRequest) => {
    if (busy.value || !request.current()) return
    busy.value = true
    const assertCurrent = () => {
      if (!request.current()) throw new Error('The source conversation changed. Check the new thread before continuing.')
    }
    let recovery: Parameters<DestinationOptions['report']>[1]
    try {
      const { source, sourceId } = request
      const projectId = source.kind === 'project' ? source.id : null
      let workspace = source
      let cwd = request.cwd
      if (source.kind === 'chat') {
        const chat = await options.createChat()
        if (!chat.chatId || chat.chatId === source.id || chat.threadId || !chat.chatPath || chat.chatPath === cwd) {
          throw new Error('Could not create a separate chat.')
        }
        workspace = { kind: 'chat', id: chat.chatId }
        cwd = chat.chatPath
        const started = await options.startChat(chat.chatId)
        if (started.chatId !== chat.chatId || started.chatPath !== cwd || started.threadId) {
          throw new Error('The new chat workspace changed.')
        }
      }
      const client = options.getClient(workspace)
      await client.connect()
      if (!supportsNewThreads(client.getInitializeResponse()?.userAgent)) {
        throw new Error('This action requires Codex 0.177.4 or later.')
      }
      assertCurrent()
      const target = { client, projectId, cwd, assertCurrent }
      const result = await request.create(target)
      const threadId = result.thread.id
      if (!threadId || threadId === sourceId) throw new Error('Codex did not return a separate thread.')

      const route = projectId ? toProjectThreadRoute(projectId, threadId) : toChatRoute(workspace.id)
      const verifyAndLink = async () => {
        const { thread: read } = await client.request<ThreadReadResponse>('thread/read', { threadId, includeTurns: false })
        // Codex 0.177.4 can omit the project assignment on a metadata read
        // before the first turn. Only trust the verified start of this plan.
        const freshPlan = request.kind === 'plan' && projectId !== null
        if (freshPlan && (result.thread.projectId !== projectId
          || !areThreadWorkspacePathsEqual(result.thread.cwd, cwd)
          || !areThreadWorkspacePathsEqual(result.cwd, cwd))) {
          throw new Error('Could not verify the new thread’s workspace.')
        }
        const thread = freshPlan && read.projectId === null
          && isFreshPlanThread(result.thread) && isFreshPlanThread(read)
          ? { ...read, projectId }
          : read
        const expectedFork = request.kind === 'branch' ? sourceId : null
        if (thread.forkedFromId !== expectedFork || thread.id !== threadId || thread.ephemeral || thread.attachedToThreadId || thread.parentThreadId
          || thread.projectId !== projectId || !areThreadWorkspacePathsEqual(thread.cwd, result.cwd)
          || (!projectId && !areThreadWorkspacePathsEqual(thread.cwd, cwd))) {
          throw new Error('Could not verify the new thread’s workspace.')
        }
        if (projectId) {
          options.syncProject(thread)
          return thread
        }
        const chat = await options.fetchChat(workspace.id)
        if (chat.chatId !== workspace.id || chat.chatPath !== cwd || (chat.threadId && chat.threadId !== threadId)) {
          throw new Error('The destination chat changed. Its thread was left untouched.')
        }
        if (!chat.threadId) await options.setChatThread(workspace.id, threadId)
        const linked = await options.fetchChat(workspace.id)
        if (linked.chatId !== workspace.id || linked.chatPath !== cwd || linked.threadId !== threadId) {
          throw new Error('Could not verify the new chat’s thread.')
        }
        return thread
      }
      // Recovery can repair a failed link or navigation, never repeat a
      // creation, preparation or a potentially acknowledged turn/start.
      recovery = {
        threadId,
        open: async () => {
          if (busy.value) return
          busy.value = true
          try {
            await verifyAndLink()
            await options.navigate(route)
          } catch (error) {
            options.report(error, recovery)
          } finally {
            busy.value = false
          }
        }
      }
      const thread = await verifyAndLink()
      assertCurrent()
      await request.afterCreate?.(target, { ...result, thread })
      assertCurrent()
      await options.navigate(route)
    } catch (error) {
      options.report(error, recovery)
    } finally {
      busy.value = false
    }
  }

  return { busy, run }
}
