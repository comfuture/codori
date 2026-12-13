import { splitOccurrence } from '../app/utils/thread-find'
import { describe, expect, it } from 'vitest'
import {
  CHAT_SCROLL_BOTTOM_THRESHOLD_PX,
  captureChatScrollAnchor,
  restoreChatScrollAnchor,
  shouldLoadEarlier,
  chatScrollDistanceFromBottom,
  isChatScrollNearBottom,
  resolveChatScrollPinnedState
} from '../app/utils/chat-scroll'

describe('chat scroll state', () => {
  it('treats scroll positions within 20px of the bottom as pinned', () => {
    expect(isChatScrollNearBottom({
      scrollHeight: 1000,
      scrollTop: 480,
      clientHeight: 500
    })).toBe(true)
    expect(chatScrollDistanceFromBottom({
      scrollHeight: 1000,
      scrollTop: 480,
      clientHeight: 500
    })).toBe(CHAT_SCROLL_BOTTOM_THRESHOLD_PX)
  })

  it('does not treat positions outside the threshold as pinned', () => {
    expect(isChatScrollNearBottom({
      scrollHeight: 1000,
      scrollTop: 479,
      clientHeight: 500
    })).toBe(false)
  })

  it('preserves the existing pin state before the first scroll measurement', () => {
    expect(resolveChatScrollPinnedState({
      wasPinned: true,
      previous: null,
      current: {
        scrollHeight: 1000,
        scrollTop: 0,
        clientHeight: 500
      }
    })).toBe(true)
  })

  it('keeps the transcript pinned when content grows after reaching the bottom', () => {
    expect(resolveChatScrollPinnedState({
      wasPinned: true,
      previous: {
        scrollHeight: 1000,
        scrollTop: 500,
        clientHeight: 500
      },
      current: {
        scrollHeight: 1120,
        scrollTop: 500,
        clientHeight: 500
      }
    })).toBe(true)
  })

  it('keeps the transcript pinned when the viewport shrinks after reaching the bottom', () => {
    expect(resolveChatScrollPinnedState({
      wasPinned: true,
      previous: {
        scrollHeight: 1000,
        scrollTop: 500,
        clientHeight: 500
      },
      current: {
        scrollHeight: 1000,
        scrollTop: 500,
        clientHeight: 440
      }
    })).toBe(true)
  })

  it('keeps the transcript pinned when collapsing content clamps scrollTop upward', () => {
    expect(resolveChatScrollPinnedState({
      wasPinned: true,
      previous: {
        scrollHeight: 1200,
        scrollTop: 700,
        clientHeight: 500
      },
      current: {
        scrollHeight: 1000,
        scrollTop: 500,
        clientHeight: 500
      }
    })).toBe(true)
  })

  it('does not stay pinned when the user scrolls upward', () => {
    expect(resolveChatScrollPinnedState({
      wasPinned: true,
      previous: {
        scrollHeight: 1000,
        scrollTop: 500,
        clientHeight: 500
      },
      current: {
        scrollHeight: 1000,
        scrollTop: 450,
        clientHeight: 500
      }
    })).toBe(false)
  })

  it('does not pin layout changes when the transcript was already unpinned', () => {
    expect(resolveChatScrollPinnedState({
      wasPinned: false,
      previous: {
        scrollHeight: 1000,
        scrollTop: 300,
        clientHeight: 500
      },
      current: {
        scrollHeight: 1120,
        scrollTop: 300,
        clientHeight: 500
      }
    })).toBe(false)
  })
})

describe('loading earlier turns', () => {
  it('only triggers on upward movement near the top', () => {
    const at = (scrollTop: number) => ({ scrollTop, scrollHeight: 2000, clientHeight: 500 })
    expect(shouldLoadEarlier(at(0), null)).toBe(false)
    expect(shouldLoadEarlier(at(30), at(20))).toBe(false)
    expect(shouldLoadEarlier(at(500), at(550))).toBe(false)
    expect(shouldLoadEarlier(at(60), at(170))).toBe(true)
  })

  it('anchors the first visible row independently of native scrolling and new output below it', () => {
    let top = 48
    const row = {
      dataset: { chatMessageId: 'assistant' },
      getBoundingClientRect: () => ({ top, bottom: top + 130 })
    }
    const viewport = {
      getBoundingClientRect: () => ({ top: 50 }),
      querySelectorAll: () => [{ dataset: {}, getBoundingClientRect: () => ({ bottom: 49 }) }, row],
      scrollHeight: 1000,
      scrollTop: 70
    } as unknown as HTMLElement
    const anchor = captureChatScrollAnchor(viewport)
    expect(anchor).toMatchObject({ id: 'assistant', offset: -2 })
    Object.assign(viewport, { scrollTop: 100, scrollHeight: 1550 })
    top += 370
    restoreChatScrollAnchor(viewport, anchor)
    expect(viewport.scrollTop).toBe(470)
    top = 48
    restoreChatScrollAnchor(viewport, anchor)
    expect(viewport.scrollTop).toBe(470)
  })

  it('uses height difference if grouping removed the anchor', () => {
    const viewport = {
      getBoundingClientRect: () => ({ top: 0 }),
      querySelectorAll: () => [],
      scrollHeight: 1200,
      scrollTop: 0
    } as unknown as HTMLElement
    restoreChatScrollAnchor(viewport, { height: 900, scrollTop: 50, offset: 0, id: 'old' })
    expect(viewport.scrollTop).toBe(350)
  })
})

it('splits literal UTF-16 ranges after emoji without interpreting markup', () => {
  const hit = {
    turnId: 'a', itemId: 'b', turnCursor: 'cursor',
    snippet: '🙂한글.*[x]<br>', snippetMatchRange: { start: 2, end: 9 }
  }
  expect(splitOccurrence(hit)).toEqual({ before: '🙂', match: '한글.*[x]', after: '<br>' })
  expect(splitOccurrence({ ...hit, snippetMatchRange: { start: -1, end: 9 } })).toBeNull()
})
