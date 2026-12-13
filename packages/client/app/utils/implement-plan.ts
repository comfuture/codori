import { readCodoriDeveloperInstructions } from '~~/shared/codori-web-instructions'
import type {
  ThreadPrepareApprovedPlanParams, ThreadPrepareApprovedPlanResponse,
  ThreadStartParams, ThreadStartResponse, TurnStartParams, TurnStartResponse
} from '~~/shared/generated/codex-app-server/v2'
import { isUnsupportedHistoryMethod } from '~~/shared/thread-history'
import { approvedPlanError } from '~~/shared/plan-implementation-prompt'
import type { Destination } from './thread-destination'

export const startImplementationThread = async (
  { client, cwd, projectId, assertCurrent }: Destination,
  model: string,
  serviceTier: string | null
) => {
  const developerInstructions = await readCodoriDeveloperInstructions(client, cwd)
  assertCurrent()
  return client.request<ThreadStartResponse>('thread/start', {
    cwd, projectId, model: model || null, serviceTier, developerInstructions,
    ephemeral: false, experimentalRawEvents: false
  } satisfies ThreadStartParams)
}

export const submitApprovedPlan = async (
  { client, assertCurrent }: Destination,
  { thread, model, reasoningEffort }: ThreadStartResponse,
  markdown: string
) => {
  const error = approvedPlanError(markdown)
  if (error) throw new Error(error)
  if (thread.canAcceptDirectInput === false) throw new Error('This thread does not allow direct input.')
  if (thread.status.type !== 'idle' || thread.turns.length || thread.forkedFromId) {
    throw new Error('Implementation requires an empty, idle thread.')
  }
  assertCurrent()
  const threadId = thread.id
  let prepared: ThreadPrepareApprovedPlanResponse
  try {
    prepared = await client.request<ThreadPrepareApprovedPlanResponse>('thread/prepareApprovedPlan', {
      threadId, markdown
    } satisfies ThreadPrepareApprovedPlanParams)
  } catch (cause) {
    if (isUnsupportedHistoryMethod(cause)) throw new Error('This runtime cannot prepare approved plans.', { cause })
    throw cause
  }
  if (!prepared.prompt?.trim()) throw new Error('Codex returned an empty implementation prompt.')
  assertCurrent()
  await client.request<TurnStartResponse>('turn/start', {
    threadId,
    input: [{ type: 'text', text: prepared.prompt, text_elements: [] }],
    collaborationMode: {
      mode: 'default',
      settings: { model, reasoning_effort: reasoningEffort, developer_instructions: null }
    }
  } satisfies TurnStartParams)
}
