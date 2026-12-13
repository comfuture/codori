import type { ThreadForkParams, ThreadForkResponse } from '~~/shared/generated/codex-app-server/v2'
import type { Destination } from './thread-destination'

export const branchThread = (sourceId: string, turnId: string, boundary: 'through' | 'before') =>
  ({ client, cwd, projectId }: Destination) => client.request<ThreadForkResponse>('thread/fork', {
    threadId: sourceId,
    ...(boundary === 'through' ? { lastTurnId: turnId } : { beforeTurnId: turnId }),
    // Project forks inherit the source's effective working directory. Each
    // projectless chat owns a different directory on the app-server host.
    ...(!projectId ? { cwd, runtimeWorkspaceRoots: [cwd] } : {}),
    ephemeral: false,
    excludeTurns: true,
    deferGoalContinuation: true
  } satisfies ThreadForkParams)
