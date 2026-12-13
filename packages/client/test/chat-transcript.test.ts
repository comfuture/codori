import { describe, expect, it, vi } from 'vitest'
import { sampleFixture } from './thread-sample-fixture'
import type { Thread } from '../shared/generated/codex-app-server/v2/Thread'
import { inlineResources } from '../shared/thread-resources'
import type { Turn } from '../shared/generated/codex-app-server/v2/Turn'
import {
  ITEM_PART,
  REALTIME_DELEGATION_PART,
  TOOL_GROUP_PART,
  asAgentMessageItem,
  findLatestCompletedPlanTurnId,
  findLatestPlanTurnId,
  groupTranscriptMessages,
  findSourceRow,
  hasAssistantTextMessageWithText,
  hasAssistantTextMessageWithTextInLatestTurn,
  itemToMessages,
  parseRealtimeDelegation,
  removeSyntheticReviewOutputMessages,
  removeSyntheticReviewOutputMessagesInLatestTurn,
  threadToMessages,
  prependHistoryMessages,
  reconcileHistoryMessages,
  replaceStreamingMessage,
  upsertStreamingMessage,
  type ChatMessage
} from '../shared/codex-chat'
import { mergeThreadSummary, renameThreadSummary } from '../app/composables/useThreadSummaries'
import {
  hasVisibleAssistantOutputAfterLatestUserMessage,
  resolveChatMessagesStatus
} from '../app/utils/chat-messages-status'

const makeTurn = (input: Pick<Turn, 'id' | 'items' | 'status' | 'error'> & Partial<Pick<Turn, 'startedAt' | 'completedAt' | 'durationMs'>>): Turn => ({
  id: input.id,
  items: input.items,
  clientTurnId: null,
  rootTurnId: null,
  itemsView: 'full',
  status: input.status,
  error: input.error,
  startedAt: input.startedAt ?? null,
  completedAt: input.completedAt ?? null,
  durationMs: input.durationMs ?? null
})

const makeThread = (input: Pick<Thread, 'id' | 'preview' | 'cwd' | 'createdAt' | 'updatedAt' | 'name' | 'turns'>): Thread => ({
  id: input.id,
  environments: null,
  model: null,
  reasoningEffort: null,
  originator: null,
  attachedToThreadId: null,
  daybreakProgramPropagationEnrolled: null,
  daybreakEnabled: null,
  extra: null,
  sessionId: input.id,
  forkedFromId: null,
  parentThreadId: null,
  preview: input.preview,
  ephemeral: false,
  section: null,
  sectionEnteredAt: null,
  projectId: null,
  historyMode: 'legacy',
  modelProvider: 'openai',
  createdAt: input.createdAt,
  updatedAt: input.updatedAt,
  recencyAt: input.updatedAt,
  status: { type: 'idle' },
  path: null,
  cwd: input.cwd,
  cliVersion: '0.0.0-test',
  source: 'appServer',
  canAcceptDirectInput: null,
  threadSource: null,
  agentNickname: null,
  agentRole: null,
  gitInfo: null,
  name: input.name,
  turns: input.turns
})

describe('chat transcript stability', () => {
  it('keeps occurrence identity for loaded search results without executing opaque result data', () => {
    const turn = makeTurn({
      id: 'turn', status: 'completed', error: null,
      items: [{
        type: 'webSearch', id: 'search', query: 'query', action: { type: 'openPage', url: 'https://example.test/read' },
        results: [{ url: 'https://example.test/source', title: 'Source' }, { url: 'data:text/html,invalid' }, 42]
      }]
    })
    const messages = threadToMessages({ historyMode: 'paginated', turns: [turn] })
    const rows = messages.flatMap(inlineResources)
    expect(rows.map(row => row.href).filter(Boolean)).toEqual(['https://example.test/read', 'https://example.test/source'])
    expect(rows.every(row => row.itemId === 'search' && row.turnId === 'turn')).toBe(true)
    expect(rows.at(-1)?.unavailable).toBe('Link unavailable')
  })

  it('preserves structured async questions in streamed replacements and reloaded history', () => {
    const item = asAgentMessageItem({
      id: 'question', text: 'Choose a direction', delivery: 'async',
      questions: [{ title: 'Choose a direction', options: ['Small change', 'Redesign'] }]
    })
    const message = itemToMessages(item)[0]!
    expect(message.questions).toEqual(item.questions)
    expect(replaceStreamingMessage([{ ...message, pending: true }], message)[0]?.questions).toEqual(item.questions)
    expect(asAgentMessageItem({ id: 'legacy', text: 'Older message' }).questions).toBeNull()
  })

  it('renders standalone tool outputs as tool content instead of dropping them or calling them user messages', () => {
    const [message] = itemToMessages({
      type: 'functionCallOutput', id: 'output', name: 'run_tests', namespace: 'tools',
      output: [{ type: 'input_text', text: '42 tests passed' },
        { type: 'input_image', image_url: 'https://example.com/test.png' },
        { type: 'input_audio', audio_url: 'https://example.com/test.mp3' },
        { type: 'encrypted_content', encrypted_content: 'must-not-render' }]
    })
    expect(message?.role).toBe('system')
    expect(message?.toolOutput).toEqual({ name: 'run_tests', namespace: 'tools' })
    expect(message?.parts.map(part => part.type)).toEqual(['text', 'attachment', 'attachment', 'text'])
    expect(JSON.stringify(message)).not.toContain('must-not-render')
    expect(itemToMessages({ type: 'functionCallOutput', id: 'string', name: 'check', namespace: null, output: 'OK' })[0]?.parts)
      .toEqual([{ type: 'text', text: 'OK', state: 'done' }])
  })

  it('retains file references without treating opaque IDs as preview URLs or local paths', () => {
    const [user] = itemToMessages({
      type: 'userMessage', id: 'input', clientId: null,
      content: [{ type: 'image', fileId: 'file-1' }, { type: 'audio', fileId: 'file-2' }]
    })
    const [tool] = itemToMessages({
      type: 'functionCallOutput', id: 'output', namespace: null, name: 'media',
      output: [{ type: 'input_image', file_id: 'file-1' }, { type: 'input_audio', file_id: 'file-2' }]
    })
    for (const message of [user, tool]) {
      expect(message?.parts).toMatchObject([
        { type: 'attachment', attachment: { kind: 'image', fileId: 'file-1' } },
        { type: 'attachment', attachment: { kind: 'audio', fileId: 'file-2' } }
      ])
      for (const part of message!.parts) {
        expect(part).not.toHaveProperty('attachment.url')
        expect(part).not.toHaveProperty('attachment.localPath')
      }
    }
  })

  it('replaces streamed text and questions when a completed answer is hidden or blocked', () => {
    const item = asAgentMessageItem({
      id: 'answer', text: 'original answer', questions: [{ title: 'original question', options: null }]
    })
    const draft = itemToMessages(item)
    for (const display of [
      { version: 1, mode: 'hide', replacement: { kind: 'wellbeingPromptHelpline' } },
      { version: 1, mode: 'block', reason: { kind: 'cyber' } }
    ] as const) {
      const [message] = itemToMessages({
        ...item, moderation: { moderated: true, display, promptWellbeingResults: null }
      })
      expect(message?.id).toBe(item.id)
      expect(JSON.stringify(replaceStreamingMessage(draft, message!))).not.toContain('original')
    }
    expect(itemToMessages({
      ...item, moderation: {
        moderated: false, display: { version: 1, mode: 'show', trustedContacts: 'skip' }, promptWellbeingResults: null
      }
    })).toEqual(draft)
  })

  it('preserves asynchronous agent-message delivery for rendering', () => {
    expect(itemToMessages(asAgentMessageItem({
      id: 'agent-async-1',
      text: 'Background update',
      delivery: 'async'
    }))).toEqual<ChatMessage[]>([{
      id: 'agent-async-1',
      role: 'assistant',
      delivery: 'async',
      parts: [{
        type: 'text',
        text: 'Background update',
        state: 'done'
      }]
    }])
  })

  it('maps realtime handoffs to a dedicated system presentation', () => {
    expect(itemToMessages({
      type: 'userMessage',
      id: 'voice-handoff-1',
      clientId: null,
      content: [{
        type: 'text',
        text: [
          '<realtime_delegation>',
          '  <input>Fix &lt;this&gt; &amp; verify it</input>',
          '  <transcript_delta>user: hello\\nassistant: hi</transcript_delta>',
          '</realtime_delegation>'
        ].join('\n'),
        text_elements: []
      }]
    })).toEqual<ChatMessage[]>([{
      id: 'voice-handoff-1',
      role: 'system',
      parts: [{
        type: REALTIME_DELEGATION_PART,
        data: {
          input: 'Fix <this> & verify it',
          transcriptDelta: 'user: hello\\nassistant: hi',
          source: 'handoff'
        }
      }]
    }])
  })

  it('parses transcript-tail and legacy realtime delegation shapes', () => {
    expect(parseRealtimeDelegation([
      '<realtime_delegation>',
      '  <source>transcript_tail_flush</source>',
      '  <input>Continue from voice</input>',
      '  <transcript_delta>user: one</transcript_delta>',
      '</realtime_delegation>'
    ].join('\n'))).toEqual({
      input: 'Continue from voice',
      transcriptDelta: 'user: one',
      source: 'transcript_tail_flush'
    })

    expect(parseRealtimeDelegation(
      '<realtime_delegation>Run tests <transcript_delta>user: Run tests</transcript_delta></realtime_delegation>'
    )).toEqual({
      input: 'Run tests',
      transcriptDelta: 'user: Run tests',
      source: 'handoff'
    })
    expect(parseRealtimeDelegation('Ordinary typed message')).toBeNull()
  })

  it('renders near-miss delegation wrappers as delegations instead of raw markup', () => {
    expect(parseRealtimeDelegation(
      'Heads up: <realtime_delegation><input>Run the tests</input></realtime_delegation> thanks'
    )).toEqual({
      input: 'Run the tests',
      transcriptDelta: null,
      source: 'handoff'
    })

    // An unterminated wrapper is a streaming partial, not ordinary chat text.
    expect(parseRealtimeDelegation('<realtime_delegation><input>Deploy the')).toEqual({
      input: 'Deploy the',
      transcriptDelta: null,
      source: 'handoff',
      parse: 'partial'
    })

    // A body with no usable input keeps the unparsed remainder in the disclosure.
    expect(parseRealtimeDelegation(
      '<realtime_delegation><unknown_field>x</unknown_field></realtime_delegation>'
    )).toEqual({
      input: '',
      transcriptDelta: '<unknown_field>x</unknown_field>',
      source: 'handoff',
      parse: 'partial'
    })

    expect(parseRealtimeDelegation('<realtime_delegation></realtime_delegation>')).toEqual({
      input: '',
      transcriptDelta: null,
      source: 'handoff',
      parse: 'partial'
    })
  })

  it('preserves prose around a delegation wrapper and promotes only pure delegations', () => {
    expect(itemToMessages({
      type: 'userMessage',
      id: 'voice-handoff-2',
      clientId: null,
      content: [{
        type: 'text',
        text: 'Before <realtime_delegation><input>Run tests</input></realtime_delegation> after',
        text_elements: []
      }]
    })).toEqual<ChatMessage[]>([{
      id: 'voice-handoff-2',
      // A surviving text part keeps the message in the user bubble styling.
      role: 'user',
      parts: [{
        type: 'text',
        text: 'Before ',
        state: 'done'
      }, {
        type: REALTIME_DELEGATION_PART,
        data: {
          input: 'Run tests',
          transcriptDelta: null,
          source: 'handoff'
        }
      }, {
        type: 'text',
        text: ' after',
        state: 'done'
      }]
    }])
  })

  it('replaces a streamed text message with the completed server payload', () => {
    const streamedMessages = upsertStreamingMessage([], {
      id: 'agent-1',
      role: 'assistant',
      pending: true,
      parts: [{
        type: 'text',
        text: 'Partial reply',
        state: 'streaming'
      }, {
        type: 'reasoning',
        summary: ['Thinking'],
        content: ['Hidden merge residue'],
        state: 'streaming'
      }]
    })

    expect(replaceStreamingMessage(streamedMessages, {
      id: 'agent-1',
      role: 'assistant',
      pending: false,
      parts: [{
        type: 'text',
        text: 'Final reply',
        state: 'done'
      }]
    })).toEqual<ChatMessage[]>([{
      id: 'agent-1',
      role: 'assistant',
      pending: false,
      parts: [{
        type: 'text',
        text: 'Final reply',
        state: 'done'
      }]
    }])
  })

  it('replaces streamed reasoning with the completed reasoning payload', () => {
    const streamedMessages = upsertStreamingMessage([], {
      id: 'reasoning-1',
      role: 'assistant',
      pending: true,
      parts: [{
        type: 'reasoning',
        summary: ['Thinking...'],
        content: ['step 1'],
        state: 'streaming'
      }]
    })

    expect(replaceStreamingMessage(streamedMessages, {
      id: 'reasoning-1',
      role: 'assistant',
      pending: false,
      parts: [{
        type: 'reasoning',
        summary: ['Plan'],
        content: ['Final explanation'],
        state: 'done'
      }]
    })).toEqual<ChatMessage[]>([{
      id: 'reasoning-1',
      role: 'assistant',
      pending: false,
      parts: [{
        type: 'reasoning',
        summary: ['Plan'],
        content: ['Final explanation'],
        state: 'done'
      }]
    }])
  })

  it('maps plan items to dedicated plan parts and replaces streamed plan content', () => {
    expect(itemToMessages({
      type: 'plan',
      id: 'plan-1',
      text: '## Proposed plan'
    })).toEqual<ChatMessage[]>([{
      id: 'plan-1',
      role: 'assistant',
      parts: [{
        type: 'plan',
        text: '## Proposed plan',
        state: 'done'
      }]
    }])

    const streamedMessages = upsertStreamingMessage([], {
      id: 'plan-1',
      role: 'assistant',
      pending: true,
      parts: [{
        type: 'plan',
        text: '## Partial',
        state: 'streaming'
      }]
    })

    expect(replaceStreamingMessage(streamedMessages, {
      id: 'plan-1',
      role: 'assistant',
      pending: false,
      parts: [{
        type: 'plan',
        text: '## Final plan',
        state: 'done'
      }]
    })).toEqual<ChatMessage[]>([{
      id: 'plan-1',
      role: 'assistant',
      pending: false,
      parts: [{
        type: 'plan',
        text: '## Final plan',
        state: 'done'
      }]
    }])
  })

  it('tracks the latest turn that contains a plan item', () => {
    expect(findLatestPlanTurnId([makeTurn({
      id: 'turn-1',
      status: 'completed',
      error: null,
      items: [asAgentMessageItem({
        id: 'agent-1',
        text: 'hello'
      })]
    }), makeTurn({
      id: 'turn-2',
      status: 'completed',
      error: null,
      items: [{
        type: 'plan',
        id: 'plan-1',
        text: 'first plan'
      }]
    }), makeTurn({
      id: 'turn-3',
      status: 'completed',
      error: null,
      items: [asAgentMessageItem({
        id: 'agent-2',
        text: 'follow-up'
      }), {
        type: 'plan',
        id: 'plan-2',
        text: 'latest plan'
      }]
    })])).toBe('turn-3')

    expect(findLatestPlanTurnId([makeTurn({
      id: 'turn-1',
      status: 'completed',
      error: null,
      items: [asAgentMessageItem({
        id: 'agent-1',
        text: 'hello'
      })]
    })])).toBeNull()
  })

  it('tracks the latest completed turn that contains a plan item', () => {
    expect(findLatestCompletedPlanTurnId([makeTurn({
      id: 'turn-1',
      status: 'completed',
      error: null,
      items: [{
        type: 'plan',
        id: 'plan-1',
        text: 'first plan'
      }]
    }), makeTurn({
      id: 'turn-2',
      status: 'inProgress',
      error: null,
      items: [{
        type: 'plan',
        id: 'plan-2',
        text: 'still streaming'
      }]
    })])).toBe('turn-1')

    expect(findLatestCompletedPlanTurnId([makeTurn({
      id: 'turn-1',
      status: 'inProgress',
      error: null,
      items: [{
        type: 'plan',
        id: 'plan-1',
        text: 'not done'
      }]
    })])).toBeNull()
  })

  it('keeps chat loading state in submitted mode until real assistant output appears', () => {
    expect(resolveChatMessagesStatus('submitted', true)).toBe('submitted')
    expect(resolveChatMessagesStatus('streaming', true)).toBe('submitted')
    expect(resolveChatMessagesStatus('streaming', false)).toBe('streaming')
    expect(resolveChatMessagesStatus('ready', true)).toBe('ready')
  })

  it('detects visible assistant output only after the latest user message', () => {
    expect(hasVisibleAssistantOutputAfterLatestUserMessage([{
      id: 'assistant-previous',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Previous reply',
        state: 'done'
      }]
    }, {
      id: 'user-current',
      role: 'user',
      pending: true,
      parts: [{
        type: 'text',
        text: 'New request',
        state: 'streaming'
      }]
    }])).toBe(false)

    expect(hasVisibleAssistantOutputAfterLatestUserMessage([{
      id: 'user-current',
      role: 'user',
      pending: true,
      parts: [{
        type: 'text',
        text: 'New request',
        state: 'streaming'
      }]
    }, {
      id: 'assistant-empty',
      role: 'assistant',
      pending: true,
      parts: [{
        type: 'reasoning',
        summary: [],
        content: [],
        state: 'streaming'
      }]
    }])).toBe(false)

    expect(hasVisibleAssistantOutputAfterLatestUserMessage([{
      id: 'user-current',
      role: 'user',
      pending: true,
      parts: [{
        type: 'text',
        text: 'New request',
        state: 'streaming'
      }]
    }, {
      id: 'assistant-current',
      role: 'assistant',
      pending: true,
      parts: [{
        type: 'text',
        text: 'Streaming reply',
        state: 'streaming'
      }]
    }])).toBe(true)
  })

  it('updates cached thread summaries in place when a live title arrives', () => {
    expect(renameThreadSummary([{
      id: 'thread-1',
      title: 'Thread abc123',
      updatedAt: 1
    }, {
      id: 'thread-2',
      title: 'Older thread',
      updatedAt: 0
    }], {
      threadId: 'thread-1',
      title: 'Investigate optimistic submit bug',
      updatedAt: 2
    })).toEqual([{
      id: 'thread-1',
      title: 'Investigate optimistic submit bug',
      updatedAt: 2
    }, {
      id: 'thread-2',
      title: 'Older thread',
      updatedAt: 0
    }])
  })

  it('keeps thread summaries ordered by recency when inserting new threads', () => {
    expect(mergeThreadSummary([{
      id: 'thread-1',
      title: 'Existing thread',
      updatedAt: 1
    }], {
      id: 'thread-2',
      title: 'Newest thread',
      updatedAt: 3
    })).toEqual([{
      id: 'thread-2',
      title: 'Newest thread',
      updatedAt: 3
    }, {
      id: 'thread-1',
      title: 'Existing thread',
      updatedAt: 1
    }])
  })

  it('maps review lifecycle items into a banner plus final assistant output', () => {
    expect(itemToMessages({
      type: 'enteredReviewMode',
      id: 'review-1',
      review: 'Reviewing current changes'
    })).toEqual([{
      id: 'review-1-review-started',
      role: 'system',
      parts: [{
        type: 'data-thread-event',
        data: {
          kind: 'review.started',
          summary: 'Reviewing current changes'
        }
      }]
    }])

    expect(itemToMessages({
      type: 'exitedReviewMode',
      id: 'review-1',
      review: 'Final review output'
    })).toEqual([{
      id: 'review-1-review-completed',
      role: 'system',
      parts: [{
        type: 'data-thread-event',
        data: {
          kind: 'review.completed'
        }
      }]
    }, {
      id: 'review-1-review-output',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Final review output',
        state: 'done'
      }]
    }])
  })

  it('hydrates server-provided image inputs without assuming a local path', () => {
    expect(itemToMessages({
      type: 'userMessage',
      id: 'user-image-1',
      clientId: null,
      content: [{
        type: 'image',
        url: 'data:image/png;base64,abc123'
      }]
    })).toEqual<ChatMessage[]>([{
      id: 'user-image-1',
      role: 'user',
      parts: [{
        type: 'attachment',
        attachment: {
          kind: 'image',
          name: 'image',
          mediaType: 'image/png',
          url: 'data:image/png;base64,abc123'
        }
      }]
    }])
  })

  it('hydrates remote and local audio inputs as playable audio attachments', () => {
    expect(itemToMessages({
      type: 'userMessage',
      id: 'user-audio-1',
      clientId: null,
      content: [{
        type: 'audio',
        url: 'data:audio/mpeg;base64,abc123'
      }, {
        type: 'localAudio',
        path: '/tmp/voice-note.webm'
      }]
    })).toEqual<ChatMessage[]>([{
      id: 'user-audio-1',
      role: 'user',
      parts: [{
        type: 'attachment',
        attachment: {
          kind: 'audio',
          name: 'audio',
          mediaType: 'audio/mpeg',
          url: 'data:audio/mpeg;base64,abc123'
        }
      }, {
        type: 'attachment',
        attachment: {
          kind: 'audio',
          name: 'voice-note.webm',
          mediaType: 'audio/*',
          localPath: '/tmp/voice-note.webm'
        }
      }]
    }])
  })

  it('hides the synthetic review bootstrap user message when hydrating a thread', () => {
    expect(threadToMessages(makeThread({
      id: 'thread-1',
      preview: '',
      cwd: '/tmp',
      createdAt: 0,
      updatedAt: 0,
      name: null,
      turns: [makeTurn({
        id: 'turn-1',
        status: 'completed',
        error: null,
        items: [{
          type: 'userMessage',
          id: 'turn-1',
          clientId: null,
          content: [{
            type: 'text',
            text: "changes against 'main'",
            text_elements: []
          }]
        }, {
          type: 'enteredReviewMode',
          id: 'turn-1',
          review: "changes against 'main'"
        }, {
          type: 'userMessage',
          id: 'user-2',
          clientId: null,
          content: [{
            type: 'text',
            text: 'Full review instructions',
            text_elements: []
          }]
        }]
      })]
    }))).toEqual<ChatMessage[]>([{
      id: 'turn-1-review-started',
      turnId: 'turn-1',
      role: 'system',
      parts: [{
        type: 'data-thread-event',
        data: {
          kind: 'review.started',
          summary: "changes against 'main'"
        }
      }]
    }, {
      id: 'user-2',
      turnId: 'turn-1',
      branchable: true,
      role: 'user',
      parts: [{
        type: 'text',
        text: 'Full review instructions',
        state: 'done'
      }]
    }])
  })

  it('does not duplicate review output when the server also sends an assistant message', () => {
    expect(threadToMessages(makeThread({
      id: 'thread-1',
      preview: '',
      cwd: '/tmp',
      createdAt: 0,
      updatedAt: 0,
      name: null,
      turns: [makeTurn({
        id: 'turn-1',
        status: 'completed',
        error: null,
        items: [{
          type: 'exitedReviewMode',
          id: 'review-1',
          review: 'Final review output'
        }, asAgentMessageItem({
          id: 'agent-review-1',
          text: 'Final review output'
        })]
      })]
    }))).toEqual<ChatMessage[]>([{
      id: 'review-1-review-completed',
      turnId: 'turn-1',
      role: 'system',
      parts: [{
        type: 'data-thread-event',
        data: {
          kind: 'review.completed'
        }
      }]
    }, {
      id: 'agent-review-1',
      turnId: 'turn-1',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Final review output',
        state: 'done'
      }]
    }])
  })

  it('removes synthetic review output once the real assistant review message arrives', () => {
    const syntheticReviewOutput: ChatMessage = {
      id: 'review-1-review-output',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Final review output',
        state: 'done'
      }]
    }
    const realReviewOutput: ChatMessage = {
      id: 'agent-review-1',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Final review output',
        state: 'done'
      }]
    }

    expect(hasAssistantTextMessageWithText([syntheticReviewOutput], 'Final review output')).toBe(true)
    expect(removeSyntheticReviewOutputMessages([
      syntheticReviewOutput,
      realReviewOutput
    ], 'Final review output')).toEqual([
      realReviewOutput
    ])
  })

  it('scopes live review output dedupe to the latest turn', () => {
    const previousReviewOutput: ChatMessage = {
      id: 'agent-previous',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Looks good',
        state: 'done'
      }]
    }
    const latestUserMessage: ChatMessage = {
      id: 'user-latest',
      role: 'user',
      parts: [{
        type: 'text',
        text: 'Review again',
        state: 'done'
      }]
    }
    const currentReviewOutput: ChatMessage = {
      id: 'agent-current',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Looks good',
        state: 'done'
      }]
    }

    expect(hasAssistantTextMessageWithTextInLatestTurn([
      previousReviewOutput,
      latestUserMessage
    ], 'Looks good')).toBe(false)
    expect(hasAssistantTextMessageWithTextInLatestTurn([
      previousReviewOutput,
      latestUserMessage,
      currentReviewOutput
    ], 'Looks good')).toBe(true)
  })

  it('only removes matching synthetic review output from the latest turn', () => {
    const previousSyntheticReviewOutput: ChatMessage = {
      id: 'review-previous-review-output',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Looks good',
        state: 'done'
      }]
    }
    const latestUserMessage: ChatMessage = {
      id: 'user-latest',
      role: 'user',
      parts: [{
        type: 'text',
        text: 'Review again',
        state: 'done'
      }]
    }
    const currentSyntheticReviewOutput: ChatMessage = {
      id: 'review-current-review-output',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Looks good',
        state: 'done'
      }]
    }

    expect(removeSyntheticReviewOutputMessagesInLatestTurn([
      previousSyntheticReviewOutput,
      latestUserMessage,
      currentSyntheticReviewOutput
    ], 'Looks good')).toEqual([
      previousSyntheticReviewOutput,
      latestUserMessage
    ])
  })

  it('keeps hydrated web-search items pending for in-progress turns', () => {
    expect(threadToMessages(makeThread({
      id: 'thread-1',
      preview: '',
      cwd: '/tmp',
      createdAt: 0,
      updatedAt: 0,
      name: null,
      turns: [makeTurn({
        id: 'turn-1',
        status: 'inProgress',
        error: null,
        items: [{
          type: 'webSearch',
          id: 'search-1',
          query: 'codori',
          action: null,
          results: null
        }]
      }), makeTurn({
        id: 'turn-2',
        status: 'completed',
        error: null,
        items: [{
          type: 'webSearch',
          id: 'search-2',
          query: 'codex app server',
          action: null,
          results: null
        }]
      })]
    }))).toEqual<ChatMessage[]>([{
      id: 'search-1',
      turnId: 'turn-1',
      role: 'system',
      pending: true,
      parts: [{
        type: ITEM_PART,
        data: {
          kind: 'web_search',
          item: {
            type: 'webSearch',
            id: 'search-1',
            query: 'codori',
            action: null,
            results: null
          },
          status: 'inProgress'
        }
      }]
    }, {
      id: 'search-2',
      turnId: 'turn-2',
      role: 'system',
      pending: false,
      parts: [{
        type: ITEM_PART,
        data: {
          kind: 'web_search',
          item: {
            type: 'webSearch',
            id: 'search-2',
            query: 'codex app server',
            action: null,
            results: null
          },
          status: 'completed'
        }
      }]
    }])
  })

  it('groups consecutive completed tool messages once assistant output follows', () => {
    const command = itemToMessages({
      type: 'commandExecution',
      id: 'cmd-1',
      pluginId: null,
      scriptPath: null,
      command: 'rg groupTranscriptMessages',
      cwd: '/tmp',
      processId: null,
      source: 'agent',
      status: 'completed',
      commandActions: [],
      aggregatedOutput: 'packages/client/shared/codex-chat.ts',
      exitCode: 0,
      durationMs: 42
    })
    const search = itemToMessages({
      type: 'webSearch',
      id: 'search-1',
      query: 'openai codex tool grouping',
      action: null,
      results: null
    })
    const assistant: ChatMessage = {
      id: 'assistant-1',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Done',
        state: 'done'
      }]
    }

    const grouped = groupTranscriptMessages([...command, ...search, assistant])

    expect(grouped).toHaveLength(2)
    expect(grouped[0]?.id).toBe('tool-group:2:cmd-1:search-1')
    expect(grouped[0]?.role).toBe('system')
    expect(grouped[0]?.parts[0]).toMatchObject({
      type: TOOL_GROUP_PART,
      data: {
        summary: '2 tool calls',
        details: '1 command, 1 web search',
        messages: [...command, ...search]
      }
    })
    expect(grouped[1]).toBe(assistant)
  })

  it('keeps context compaction separate from adjacent grouped tool items', () => {
    const compaction = itemToMessages({
      type: 'contextCompaction',
      id: 'compact-1'
    })
    const command = itemToMessages({
      type: 'commandExecution',
      id: 'cmd-1',
      pluginId: null,
      scriptPath: null,
      command: 'pnpm test',
      cwd: '/tmp',
      processId: null,
      source: 'agent',
      status: 'completed',
      commandActions: [],
      aggregatedOutput: 'Tests passed',
      exitCode: 0,
      durationMs: 42
    })
    const search = itemToMessages({
      type: 'webSearch',
      id: 'search-1',
      query: 'openai codex compaction',
      action: null,
      results: null
    })
    const assistant: ChatMessage = {
      id: 'assistant-1',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Done',
        state: 'done'
      }]
    }

    const grouped = groupTranscriptMessages([...compaction, ...command, ...search, assistant])

    expect(grouped).toHaveLength(3)
    expect(grouped[0]).toEqual(compaction[0])
    expect(grouped[1]?.parts[0]).toMatchObject({
      type: TOOL_GROUP_PART,
      data: {
        summary: '2 tool calls',
        details: '1 command, 1 web search',
        messages: [...command, ...search]
      }
    })
    expect(grouped[2]).toBe(assistant)
  })

  it('keeps the active streaming tool tail ungrouped', () => {
    const running = itemToMessages({
      type: 'mcpToolCall',
      id: 'mcp-1',
      server: 'filesystem',
      tool: 'read_file',
      arguments: { path: '/tmp/demo.txt' },
      environmentId: null,
      mcpAppUi: null,
      appContext: null,
      pluginId: null,
      readOnlyHint: null,
      result: null,
      error: null,
      status: 'inProgress',
      durationMs: null
    })
    const completed = itemToMessages({
      type: 'webSearch',
      id: 'search-1',
      query: 'codori',
      action: null,
      results: null
    })
    const assistant: ChatMessage = {
      id: 'assistant-1',
      role: 'assistant',
      parts: [{
        type: 'reasoning',
        summary: ['Checking'],
        content: [],
        state: 'done'
      }]
    }

    expect(groupTranscriptMessages([...running, ...completed, assistant])).toEqual([
      ...running,
      ...completed,
      assistant
    ])
  })

  it('keeps failed and declined tool items out of grouped cards', () => {
    const failedCommand = itemToMessages({
      type: 'commandExecution',
      id: 'cmd-failed',
      pluginId: null,
      scriptPath: null,
      command: 'pnpm test',
      cwd: '/tmp',
      processId: null,
      source: 'agent',
      status: 'failed',
      commandActions: [],
      aggregatedOutput: 'Tests failed',
      exitCode: 1,
      durationMs: 30
    })
    const declinedEdit = itemToMessages({
      type: 'fileChange',
      id: 'edit-declined',
      changes: [],
      status: 'declined'
    })
    const assistant: ChatMessage = {
      id: 'assistant-1',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'I found a failure.',
        state: 'done'
      }]
    }

    expect(groupTranscriptMessages([
      ...failedCommand,
      ...declinedEdit,
      assistant
    ])).toEqual([
      ...failedCommand,
      ...declinedEdit,
      assistant
    ])
  })

  it('does not group single tool items or tool runs before non-assistant boundaries', () => {
    const singleTool = itemToMessages({
      type: 'contextCompaction',
      id: 'compact-1'
    })
    const user: ChatMessage = {
      id: 'user-1',
      role: 'user',
      parts: [{
        type: 'text',
        text: 'Next request',
        state: 'done'
      }]
    }
    const assistant: ChatMessage = {
      id: 'assistant-1',
      role: 'assistant',
      parts: [{
        type: 'text',
        text: 'Done',
        state: 'done'
      }]
    }

    expect(groupTranscriptMessages([...singleTool, assistant])).toEqual([
      ...singleTool,
      assistant
    ])
    expect(groupTranscriptMessages([
      ...itemToMessages({
        type: 'webSearch',
        id: 'search-1',
        query: 'codori',
        action: null,
        results: null
      }),
      ...itemToMessages({
        type: 'webSearch',
        id: 'search-2',
        query: 'openai codex',
        action: null,
        results: null
      }),
      user
    ])).toEqual([
      ...itemToMessages({
        type: 'webSearch',
        id: 'search-1',
        query: 'codori',
        action: null,
        results: null
      }),
      ...itemToMessages({
        type: 'webSearch',
        id: 'search-2',
        query: 'openai codex',
        action: null,
        results: null
      }),
      user
    ])
  })

  it('groups completed tools across display-only review completion events', () => {
    const command = itemToMessages({
      type: 'commandExecution',
      id: 'cmd-1',
      pluginId: null,
      scriptPath: null,
      command: 'pnpm test',
      cwd: '/tmp',
      processId: null,
      source: 'agent',
      status: 'completed',
      commandActions: [],
      aggregatedOutput: 'Tests passed',
      exitCode: 0,
      durationMs: 50
    })
    const edit = itemToMessages({
      type: 'fileChange',
      id: 'edit-1',
      changes: [{
        path: 'packages/client/shared/codex-chat.ts',
        kind: {
          type: 'update',
          move_path: null
        },
        diff: ''
      }],
      status: 'completed'
    })
    const reviewCompleted = itemToMessages({
      type: 'exitedReviewMode',
      id: 'review-1',
      review: 'Final review output'
    })

    const grouped = groupTranscriptMessages([
      ...command,
      ...edit,
      ...reviewCompleted
    ])

    expect(grouped).toHaveLength(3)
    expect(grouped[0]?.parts[0]).toMatchObject({
      type: TOOL_GROUP_PART,
      data: {
        summary: '2 tool calls',
        details: '1 command, 1 edit',
        messages: [...command, ...edit]
      }
    })
    expect(grouped[1]).toEqual(reviewCompleted[0])
    expect(grouped[2]).toEqual(reviewCompleted[1])
  })
})

describe('paged transcript reconciliation', () => {
  const row = (id: string, text = id, pending = false): ChatMessage => ({
    id, role: 'assistant', pending, parts: [{ type: 'text', text }]
  })

  it('fills a gap after a long disconnect without moving pending messages or replacing live data', () => {
    const active = row('120', 'live', true)
    const before = [row('119'), active]
    const refreshed = reconcileHistoryMessages(before, before, [row('131'), row('132')])
    expect(refreshed.map(message => message.id)).toEqual(['119', '120', '131', '132'])
    const result = prependHistoryMessages(refreshed, [row('120'), row('121'), row('121'), row('130')], '131')
    expect(result.map(message => message.id)).toEqual(['119', '120', '121', '130', '131', '132'])
    expect(result[1]).toBe(active)
  })

  it('recovers a completed question when the pending draft already has the full text', () => {
    const item = asAgentMessageItem({
      id: 'question', text: 'Which size?', delivery: 'async',
      questions: [{ title: 'Which size?', options: ['Small', 'Large'] }]
    })
    const snapshot = threadToMessages({
      historyMode: 'paginated',
      turns: [makeTurn({ id: 'turn', status: 'completed', error: null, items: [item] })]
    })
    const draft = upsertStreamingMessage([], row(item.id, item.text, true))
    for (const before of [draft, [row(item.id, 'Which', true)]]) {
      const [recovered] = reconcileHistoryMessages(before, draft, snapshot)
      expect(recovered).toMatchObject({
        turnId: 'turn', delivery: 'async', questions: item.questions,
        parts: [{ type: 'text', text: item.text, state: 'done' }]
      })
      expect(recovered?.pending).toBeFalsy()
    }
  })

  it('keeps a longer live draft when the snapshot covers only its prefix', () => {
    const before = [row('answer', 'Hello', true)]
    const current = upsertStreamingMessage(before, row('answer', 'Hello world', true))
    const snapshot = itemToMessages(asAgentMessageItem({ id: 'answer', text: 'Hello' }))
    expect(reconcileHistoryMessages(before, current, snapshot)[0]).toBe(current[0])
  })

  it('combines recovered and in-flight text once, giving redaction and live completions precedence', () => {
    const before = [row('item', 'A', true)]
    const current = [row('item', 'AC', true)]
    for (const saved of ['AB', 'ABC']) {
      const merged = reconcileHistoryMessages(before, current, [row('item', saved)])
      expect(merged[0]?.parts[0]).toMatchObject({ text: 'ABC' })
    }
    const hidden = { ...row('item', 'Hidden'), redacted: true }
    expect(reconcileHistoryMessages(before, current, [hidden])).toEqual([hidden])
    expect(reconcileHistoryMessages([hidden], [hidden], before)).toEqual([hidden])
    const done = row('item', 'finished')
    expect(reconcileHistoryMessages(before, [done], before)).toEqual([done])
    expect(reconcileHistoryMessages([done], [done], before)).toEqual([done])
  })

  it('keeps earlier pages added during a refresh ahead of the live tail', () => {
    const before = [row('latest')]
    const current = [row('older'), ...before, row('delta')]
    const refreshed = reconcileHistoryMessages(before, current, [row('latest', 'reauthorized')])
    expect(refreshed.map(message => message.id)).toEqual(['older', 'latest', 'delta'])
  })

  it('retains the turn and saved item identities in a tool group', () => {
    const deferredOutput = { threadId: 't', turnId: 'turn', itemId: 'cmd' }
    const turn = {
      id: 'turn', status: 'completed', items: [
        { type: 'commandExecution', id: 'cmd', status: 'completed', deferredOutput },
        { type: 'mcpToolCall', id: 'tool', status: 'completed' }
      ]
    } as unknown as Turn
    const messages = threadToMessages({ historyMode: 'paginated', turns: [turn] })
    expect(messages[0]).toMatchObject({ turnId: 'turn', parts: [{ data: { deferredOutput } }] })
    expect(groupTranscriptMessages([...messages, row('answer')])[0]?.parts[0]).toMatchObject({
      type: TOOL_GROUP_PART, data: { messages }
    })
  })
})

describe('branch boundaries', () => {
  it.each(['legacy', 'paginated'] as const)('retains one real prompt per finished %s turn across pages', historyMode => {
    const turn = (id: string, status: Turn['status']) => makeTurn({
      id, status, error: null,
      items: ['prompt', 'steer'].map(suffix => ({
        type: 'userMessage', id: id + suffix, clientId: null,
        content: [{ type: 'text', text: suffix, text_elements: [] }]
      }))
    })
    const older = threadToMessages({ historyMode, turns: [turn('A', 'completed'), turn('B', 'completed')] })
    const latest = threadToMessages({ historyMode, turns: [turn('C', 'inProgress')] })
    const rows = groupTranscriptMessages(prependHistoryMessages(latest, older, latest[0]!.id))
    expect(rows.filter(row => row.branchable).map(row => [row.id, row.turnId]))
      .toEqual([['Aprompt', 'A'], ['Bprompt', 'B']])
  })
})

it('locates an exact source in a grouped row without matching the same ID in another turn', () => {
  const members = ['one', 'two'].map(id => ({
    id, turnId: 'turn', role: 'system', parts: [{
      type: ITEM_PART, data: { kind: 'command_execution', item: { id, status: 'completed' } }
    }]
  })) as ChatMessage[]
  const rows = groupTranscriptMessages([...members, ...itemToMessages(asAgentMessageItem({ id: 'answer', text: 'ok' }))])
  expect(findSourceRow(rows, { turnId: 'turn', itemId: 'two' })?.id).toContain('tool-group')
  expect(findSourceRow(rows, { turnId: 'other', itemId: 'two' })).toBeUndefined()
})

describe('isolated side questions', () => {
  it('replaces provisional text with the final answer and exposes only the returned usage', async () => {
    const { sample, requestScoped, result, delta } = sampleFixture()
    await sample.ask('  ', false)
    expect(requestScoped).not.toHaveBeenCalled()
    const pending = sample.ask('  Question  ', false)
    expect(requestScoped).toHaveBeenCalledExactlyOnceWith('thread/sample', {
      threadId: 'root', expectedTurnId: 'turn-1', stream: true, prompt: 'Question',
      disableMcp: true, allowInProgressTurn: false
    }, expect.anything())
    delta('pre')
    delta('view')
    expect(sample.text).toBe('preview')
    result.resolve({ sourceTurnId: 'turn-1', text: 'Final', inputTokens: 51, cachedInputTokens: 2, outputTokens: 9 })
    await pending
    expect(sample.text).toBe('Final')
    expect(sample.usage).toBe('51 input · 2 cached · 9 output')
    expect(sample.pending).toBe(false)
    delta('late')
    expect(sample.text).toBe('Final')
  })

  it('requires explicit running consent and rejects changed sources before submission', async () => {
    const { sample, requestScoped, result } = sampleFixture({ running: true })
    await sample.ask('Question', false)
    expect(requestScoped).not.toHaveBeenCalled()
    const pending = sample.ask('Question', true)
    expect(requestScoped.mock.calls[0]![1]).toMatchObject({ allowInProgressTurn: true })
    result.reject(new Error('source mismatch'))
    await pending
    expect(sample.error).toBe('source mismatch')
    sample.handleNotification({
      method: 'turn/started', params: { threadId: 'root', turn: makeTurn({ id: 'turn-2', status: 'inProgress', items: [], error: null }) }
    })
    await sample.ask('Another question', true)
    expect(sample.error).toContain('thread changed')
    expect(requestScoped).toHaveBeenCalledTimes(1)
  })

  it.each(['null', 'wrong turn', 'failure', 'timeout'])('clears provisional text after %s', async kind => {
    vi.useFakeTimers()
    try {
      const { sample, requestScoped, result, delta } = sampleFixture()
      const pending = sample.ask('Question', false)
      delta('discard this')
      if (kind === 'failure') result.reject(new Error('RPC error'))
      else {
        if (kind === 'timeout') {
          vi.advanceTimersByTime(120000)
          expect(requestScoped.mock.calls[0]![2].signal.aborted).toBe(true)
        }
        result.resolve({ sourceTurnId: kind === 'wrong turn' ? 'other' : 'turn-1', text: kind === 'null' ? null : 'late' })
      }
      await pending
      expect(sample.text).toBe('')
      expect(sample.pending).toBe(false)
      expect(sample.error).toBeTruthy()
      expect(requestScoped).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    { enabled: false }, { agent: 'codex/0.154.0' }, { agent: 'unknown' },
    { thread: { ephemeral: true } }, { thread: { parentThreadId: 'parent' } },
    { thread: { attachedToThreadId: 'owner' } }, { thread: { turns: [] } },
    { thread: { status: { type: 'notLoaded' as const } } }
  ])('keeps ineligible experiments unavailable (%j)', async options => {
    const { sample, requestScoped } = sampleFixture(options)
    expect(sample.visible).toBe(false)
    await sample.ask('Question', true)
    expect(requestScoped).not.toHaveBeenCalled()
  })

  it('disables a server that rejects the experimental method without sending a turn', async () => {
    const { sample, requestScoped, result } = sampleFixture()
    const pending = sample.ask('Question', false)
    result.reject(Object.assign(new Error('Unavailable'), { code: -32601 }))
    await pending
    expect(sample.visible).toBe(false)
    expect(sample.error).toContain('does not support')
    expect(requestScoped).toHaveBeenCalledTimes(1)
  })
})
