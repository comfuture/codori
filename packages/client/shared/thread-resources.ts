import { ITEM_PART, itemToMessages, type ChatMessage } from './codex-chat'
import type {
  ThreadItem, ThreadMetadataEntry, ThreadTurnMetadataWebSearch, UserInput
} from './generated/codex-app-server/v2'

export type ResourceSource = { turnId: string | null, itemId: string | null }
export type ThreadResource = ResourceSource & {
  key: string
  kind: 'Files' | 'Web' | 'Steers'
  label: string
  text: string
  path?: string
  href?: string
  unavailable?: string
}

const webUrl = (value: string) => {
  if (!/^https?:\/\//i.test(value)) return
  try {
    const url = new URL(value)
    if (!url.username && !url.password) return url.href
  } catch {
    return
  }
}

// Only pass native paths to the existing workspace RPC. The server resolves
// symlinks, checks access and applies its preview size and format limits.
const previewPath = (value: string) => {
  if (!value.trim() || value.includes('\0') || /^(?:[a-z][\w+.-]*:|[/\\]{2})/i.test(value.trim())) return
  if (value.split(/[/\\]/).includes('..')) return
  return value
}

type Fact = Omit<ThreadResource, 'key' | 'turnId' | 'itemId'>

const file = (path?: string, label = 'File', name = 'Attachment'): Fact => {
  const allowed = path && previewPath(path)
  return {
    kind: 'Files', label, text: path || name,
    ...(allowed ? { path: allowed } : { unavailable: 'Preview unavailable' })
  }
}

const steer = (input: UserInput): Fact => {
  switch (input.type) {
    case 'text':
      return { kind: 'Steers', label: 'Steer', text: input.text }
    case 'mention':
    case 'skill':
      return { kind: 'Steers', label: 'Steer', text: input.name }
    case 'localImage':
    case 'localAudio':
      return file(input.path, 'Steer')
    case 'image':
    case 'audio':
      return file(undefined, 'Steer', input.type === 'image' ? 'Image' : 'Audio')
  }
}

const link = (label: string, value: string, title?: string | null): Fact => {
  const href = webUrl(value)
  return href
    ? { kind: 'Web', label, text: title?.trim() || href, href }
    : { kind: 'Web', label, text: title?.trim() || 'Web link', unavailable: 'Link unavailable' }
}

const search = (record: ThreadTurnMetadataWebSearch): Fact[] => {
  const facts: Fact[] = []
  for (const query of [record.query, ...record.queries]) {
    if (query?.trim()) facts.push({ kind: 'Web', label: 'Search', text: query })
  }
  if (record.viewedUrl) facts.push(link('Visited', record.viewedUrl))
  for (const result of record.links) facts.push(link('Result', result.url, result.title))
  return facts
}

const identify = (source: ResourceSource, ordinal: number, facts: Fact[], contentIndex?: number): ThreadResource[] =>
  facts.map(fact => ({
    ...source,
    ...fact,
    key: JSON.stringify([source.turnId, source.itemId, ordinal, contentIndex, fact.label, fact.href ?? fact.text])
  }))

export const metadataResources = (entry: ThreadMetadataEntry) => {
  const { turnId, sourceItemId: itemId, firstSeenOrdinal, record } = entry
  const source = { turnId, itemId }
  switch (record.type) {
    case 'attachment':
      return identify(source, firstSeenOrdinal, [file(record.path)])
    case 'webSearch':
      return identify(source, firstSeenOrdinal, search(record))
    case 'steer':
    case 'steerInlineImage':
      return identify(source, firstSeenOrdinal, [
        record.type === 'steer' ? steer(record.input) : file(undefined, 'Steer', 'Inline image')
      ], record.contentIndex)
    default:
      return []
  }
}

const inlineSearch = (item: Extract<ThreadItem, { type: 'webSearch' }>) => {
  const { action } = item
  const links = (item.results ?? []).flatMap(result => {
    if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.url !== 'string') return []
    return [{ url: result.url, title: typeof result.title === 'string' ? result.title : null }]
  })
  return search({
    query: item.query,
    queries: action?.type === 'search' ? action.queries ?? [] : [],
    viewedUrl: action?.type === 'openPage' || action?.type === 'findInPage' ? action.url : null,
    links
  })
}

// Legacy transcripts may have no turn IDs. Never infer a steer from a
// flattened message, or copy inline data URLs and opaque IDs into the list.
export const inlineResources = (message: ChatMessage) => {
  const source = { turnId: message.turnId ?? null, itemId: message.id }
  return message.parts.flatMap((part, index) => {
    if (part.type === 'attachment') {
      return identify(source, index, [file(part.attachment.localPath ?? undefined, 'File', part.attachment.name)])
    }
    if (part.type === ITEM_PART && part.data.kind === 'web_search') {
      return identify(source, index, inlineSearch(part.data.item))
    }
    return []
  })
}

export const itemResources = (turnId: string, item: ThreadItem, isSteer: boolean) => {
  const source = { turnId, itemId: item.id }
  if (item.type === 'imageView') return identify(source, 0, [file(item.path)])
  if (item.type === 'userMessage' && isSteer) {
    return item.content.flatMap((input, index) => identify(source, index, [steer(input)]))
  }
  if (item.type !== 'webSearch' && item.type !== 'userMessage' && item.type !== 'functionCallOutput') return []
  return itemToMessages(item).flatMap(message => inlineResources({ ...message, turnId }))
}
