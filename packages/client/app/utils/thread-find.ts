import type { ThreadSearchOccurrence } from '~~/shared/generated/codex-app-server/v2'

export const splitOccurrence = ({ snippet, snippetMatchRange: { start, end } }: ThreadSearchOccurrence) => {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > snippet.length) return null
  return { before: snippet.slice(0, start), match: snippet.slice(start, end), after: snippet.slice(end) }
}

export const isTranscriptFind = (event: KeyboardEvent, viewport: HTMLElement) => {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey
    || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return false
  const target = event.target
  if (target === document.body || target === document.documentElement) {
    return !document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')
  }
  return target instanceof HTMLElement && viewport.contains(target)
    && !target.closest('input,textarea,select,[contenteditable],[role="textbox"],[role="dialog"]')
}
