import type { ModelProviderError } from './generated/codex-app-server/v2/ModelProviderError'

// Only expose known failure categories. Provider responses and diagnostics can
// contain endpoints, credentials or configuration paths.
const messages = {
  modelProviderNotConfigured: 'The model provider is unavailable on this host.',
  modelProviderPolicyConflict: 'Host policy restricts this model provider.',
  modelProviderMismatch: 'The provider does not match this thread. Reopen the thread.'
} satisfies Record<ModelProviderError['type'], string>

export const structuredProviderError = (data: unknown) => {
  if (!data || typeof data !== 'object' || !('type' in data)) return null
  return typeof data.type === 'string' && Object.hasOwn(messages, data.type)
    ? messages[data.type as ModelProviderError['type']]
    : null
}

export const providerErrorMessage = (error: unknown) => {
  if (!error || typeof error !== 'object') return null
  const message = 'message' in error && typeof error.message === 'string' ? error.message : ''
  if (/restart/i.test(message)) {
    return 'Restart Codex on the host to reload provider requirements.'
  }
  const known = structuredProviderError('data' in error ? error.data : null)
  if (known) return known
  if (Object.values(messages).includes(message)) return message
  if (/provider.*(?:not configured|unavailable|not found)/i.test(message)) {
    return messages.modelProviderNotConfigured
  }
  if (/managed|policy|requirements|read.only/i.test(message)) {
    return messages.modelProviderPolicyConflict
  }
  if (('code' in error && error.code === -32601) || /method not found|unknown method|unknown variant .modelProvider\//i.test(message)) {
    return 'This host does not support model provider settings.'
  }
  return null
}
