// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  ActivityTimeline,
  CommentThread,
  MentionComposer,
  type ActivityEvent,
  type CommentItem,
  type MentionCandidate,
  type MentionSubmitPayload,
} from '../src'

const CANDIDATES: readonly MentionCandidate[] = [
  { id: 'u-1', name: '林清', role: '系统架构师', department: '平台组', handle: 'linqing' },
  { id: 'u-2', name: '陈默', role: '测试工程师', department: '质量组', handle: 'chenmo' },
  { id: 'u-3', name: '周远', role: '产品经理', department: '规划组', handle: 'zhouyuan' },
]

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.hasPointerCapture = () => false
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('filters mention candidates in real time, supports keyboard navigation (Arrow/Enter/Tab/Esc) and mouse click, and keeps mentions deduplicated', async () => {
  const user = userEvent.setup()
  let latestMentions: string[] = []

  function Harness() {
    const [value, setValue] = React.useState('')
    const [mentions, setMentions] = React.useState<string[]>([])
    return (
      <MentionComposer
        value={value}
        mentions={mentions}
        candidates={CANDIDATES}
        onChange={(nextValue, nextMentions) => {
          setValue(nextValue)
          setMentions(nextMentions)
          latestMentions = nextMentions
        }}
      />
    )
  }

  render(<Harness />)
  const textarea = screen.getByRole('textbox', { name: '评论输入框' }) as HTMLTextAreaElement

  await user.type(textarea, '请 @')
  const listbox = screen.getByRole('listbox', { name: '提及同事候选列表' })
  expect(listbox.querySelectorAll('[role="option"]').length).toBe(3)

  // ArrowDown moves selection from 林清 -> 陈默, Enter inserts @陈默
  await user.keyboard('{ArrowDown}{Enter}')
  expect(textarea.value).toBe('请 @陈默 ')
  expect(latestMentions).toEqual(['u-2'])
  expect(screen.queryByRole('listbox')).toBeNull()

  // Filter by department/name query and select via Tab
  await user.type(textarea, '与 @平台')
  const filteredOptions = screen.getAllByRole('option')
  expect(filteredOptions.length).toBe(1)
  expect(filteredOptions[0]?.textContent).toContain('林清')
  await user.keyboard('{Tab}')
  expect(textarea.value).toBe('请 @陈默 与 @林清 ')
  expect(latestMentions).toEqual(['u-2', 'u-1'])

  // Mentioning the same person again via mouse click deduplicates mentions list
  await user.type(textarea, '再次确认 @林')
  const option = screen.getByRole('option')
  await user.click(option)
  expect(textarea.value).toBe('请 @陈默 与 @林清 再次确认 @林清 ')
  expect(latestMentions).toEqual(['u-2', 'u-1'])

  // Escape closes popover without inserting
  await user.type(textarea, '@周')
  expect(screen.getByRole('listbox')).toBeTruthy()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('supports Ctrl/Cmd+Enter submit, character limit validation, and prevents duplicate in-flight submission', async () => {
  const user = userEvent.setup()
  const deferred: { resolve?: () => void } = {}
  const onSubmit = vi.fn(
    (_payload: MentionSubmitPayload) =>
      new Promise<void>(resolve => {
        deferred.resolve = resolve
      }),
  )

  function Harness() {
    const [value, setValue] = React.useState('请 @林清 复核')
    return (
      <MentionComposer
        value={value}
        candidates={CANDIDATES}
        maxLength={20}
        onChange={next => setValue(next)}
        onSubmit={onSubmit}
      />
    )
  }

  render(<Harness />)
  const textarea = screen.getByRole('textbox', { name: '评论输入框' })
  const submitBtn = screen.getByRole('button', { name: '发送评论' })
  expect(submitBtn.hasAttribute('disabled')).toBe(false)

  // Exceeding maxLength disables submit and flags char count
  await user.type(textarea, '一段非常非常长的补充说明文字超出二十字限制')
  const counter = document.querySelector('[data-slot="mention-char-count"]') as HTMLElement
  expect(counter.dataset.exceeded).toBe('true')
  expect(submitBtn.hasAttribute('disabled')).toBe(true)

  // Trim back within limit and submit twice rapidly via Ctrl+Enter & Cmd+Enter
  await user.clear(textarea)
  await user.type(textarea, '请 @林清 确认')
  fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true })
  fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })
  await user.click(submitBtn)

  expect(onSubmit).toHaveBeenCalledTimes(1)
  expect(onSubmit).toHaveBeenCalledWith({
    content: '请 @林清 确认',
    mentions: ['u-1'],
  })
  expect(submitBtn.getAttribute('aria-busy')).toBe('true')

  deferred.resolve?.()
  await waitFor(() => {
    expect(submitBtn.getAttribute('aria-busy')).toBeNull()
  })
})

it('renders CommentThread with mention highlights, sort order, mentions-me filter, WorkbenchEmpty, and controlled delete confirmation', async () => {
  const user = userEvent.setup()
  const now = new Date('2026-12-19T12:00:00Z')
  const comments: CommentItem[] = [
    {
      id: 'c-1',
      authorId: 'u-1',
      authorName: '林清',
      authorRole: '架构师',
      content: '请 @陈默 复核接口契约，抄送 dev@example.com。',
      mentions: ['u-2'],
      createdAt: '2026-12-19T10:00:00Z',
    },
    {
      id: 'c-2',
      authorId: 'u-3',
      authorName: '周远',
      content: '已同步排期至本周五。',
      mentions: [],
      createdAt: '2026-12-19T11:30:00Z',
      edited: true,
    },
  ]

  const onReply = vi.fn()
  const onEdit = vi.fn()
  const onDelete = vi.fn()
  const confirmSpy = vi.spyOn(window, 'confirm')

  render(
    <CommentThread
      comments={comments}
      currentUserId="u-2"
      now={now}
      onReply={onReply}
      onEdit={onEdit}
      onDelete={onDelete}
    />,
  )

  // Default descending order: c-2 before c-1
  const itemsDesc = Array.from(document.querySelectorAll('[data-slot="comment-item"]')) as HTMLElement[]
  expect(itemsDesc.map(el => el.dataset.commentId)).toEqual(['c-2', 'c-1'])

  // Avatar initial and mention highlight (email must not be highlighted as a mention)
  const firstCommentEl = itemsDesc[1]!
  expect(firstCommentEl.querySelector('[data-slot="comment-avatar"]')?.textContent).toBe('林')
  const mentionTags = Array.from(firstCommentEl.querySelectorAll('[data-slot="comment-mention"]'))
  expect(mentionTags.map(el => el.textContent)).toEqual(['@陈默'])

  // Toggle order to ascending
  await user.click(screen.getByRole('button', { name: '倒序' }))
  const itemsAsc = Array.from(document.querySelectorAll('[data-slot="comment-item"]')) as HTMLElement[]
  expect(itemsAsc.map(el => el.dataset.commentId)).toEqual(['c-1', 'c-2'])

  // Filter to "仅看 @我"
  await user.click(screen.getByRole('button', { name: /仅看 @我/ }))
  const filteredItems = Array.from(document.querySelectorAll('[data-slot="comment-item"]')) as HTMLElement[]
  expect(filteredItems.map(el => el.dataset.commentId)).toEqual(['c-1'])

  // Reply and Edit callbacks
  await user.click(screen.getByRole('button', { name: '回复' }))
  expect(onReply).toHaveBeenCalledWith(comments[0])
  await user.click(screen.getByRole('button', { name: '编辑' }))
  expect(onEdit).toHaveBeenCalledWith(comments[0])

  // Controlled delete uses AlertDialog, never window.confirm
  await user.click(screen.getByRole('button', { name: '删除' }))
  expect(confirmSpy).not.toHaveBeenCalled()
  expect(onDelete).not.toHaveBeenCalled()
  expect(screen.getByText('确认删除这条评论？')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '确认删除' }))
  expect(onDelete).toHaveBeenCalledWith(comments[0])

  // Empty state when no comments mention current user
  cleanup()
  render(<CommentThread comments={comments.slice(1)} currentUserId="u-2" defaultFilter="mentions-me" />)
  expect(screen.getByRole('status').textContent).toContain('暂无 @我 的评论')
})

it('renders ActivityTimeline with date grouping, type filtering, diff capsules, load more pagination, empty state, and dark/light theme support', async () => {
  const user = userEvent.setup()
  const now = new Date('2026-12-19T15:00:00Z')
  const events: ActivityEvent[] = [
    {
      id: 'e-1',
      type: 'status_change',
      title: '状态流转为评审中',
      actorName: '林清',
      actorRole: '负责人',
      createdAt: '2026-12-19T14:30:00Z',
      diffs: [{ field: '状态', before: '草稿', after: '评审中' }],
    },
    {
      id: 'e-2',
      type: 'approval',
      title: '通过技术评审节点',
      actorName: '陈默',
      createdAt: '2026-12-19T10:15:00Z',
    },
    {
      id: 'e-3',
      type: 'attachment',
      title: '上传结构评审附件',
      actorName: '周远',
      createdAt: '2026-12-18T09:00:00Z',
      diffs: [{ field: '附件', before: '', after: 'spec-v2.pdf' }],
    },
  ]

  const onLoadMore = vi.fn()
  render(
    <div className="sw-workbench-root" data-theme="dark">
      <ActivityTimeline
        events={events}
        now={now}
        pageSize={2}
        onLoadMore={onLoadMore}
      />
    </div>,
  )

  // Initial pageSize=2 renders 2 items in 1 date group (2026-12-19)
  expect(document.querySelectorAll('[data-slot="activity-item"]').length).toBe(2)
  expect(document.querySelectorAll('[data-slot="activity-group"]').length).toBe(1)

  // Diff capsule renders before -> after
  const diffPill = document.querySelector('[data-slot="activity-diff-pill"]') as HTMLElement
  expect(diffPill.textContent).toContain('状态')
  expect(diffPill.textContent).toContain('草稿')
  expect(diffPill.textContent).toContain('评审中')

  // Load more reveals the 3rd event in a second date group (2026-12-18)
  await user.click(screen.getByRole('button', { name: '加载更多' }))
  expect(onLoadMore).toHaveBeenCalledOnce()
  expect(document.querySelectorAll('[data-slot="activity-item"]').length).toBe(3)
  expect(document.querySelectorAll('[data-slot="activity-group"]').length).toBe(2)

  // Filter by event type: 附件变更
  await user.click(screen.getByRole('button', { name: /附件变更/ }))
  const attachmentItems = Array.from(document.querySelectorAll('[data-slot="activity-item"]')) as HTMLElement[]
  expect(attachmentItems.map(el => el.dataset.eventId)).toEqual(['e-3'])

  // Filter to an event type with no items shows WorkbenchEmpty
  await user.click(screen.getByRole('button', { name: /字段编辑/ }))
  expect(screen.getByRole('status').textContent).toContain('当前筛选条件下暂无动态记录')

  // English locale override
  cleanup()
  render(<ActivityTimeline events={[]} locale="en-US" />)
  expect(screen.getByRole('status').textContent).toContain('No activity yet')
})

it('filters out disabled candidates and disambiguates duplicate-name mention IDs accurately', async () => {
  const user = userEvent.setup()
  const mixedCandidates: readonly MentionCandidate[] = [
    { id: 'u-rd', name: '王明', role: '后端工程师', department: '研发部', handle: 'wangming_rd' },
    { id: 'u-qa', name: '王明', role: '测试工程师', department: '测试部', handle: 'wangming_qa' },
    { id: 'u-off-dup', name: '王明', role: '已离职', department: '历史组', disabled: true },
    { id: 'u-off', name: '离职成员', role: '已离职', department: '历史组', disabled: true },
  ]
  let latestMentions: string[] = []

  function Harness() {
    const [value, setValue] = React.useState('')
    const [mentions, setMentions] = React.useState<string[]>([])
    return (
      <MentionComposer
        value={value}
        mentions={mentions}
        candidates={mixedCandidates}
        onChange={(nextValue, nextMentions) => {
          setValue(nextValue)
          setMentions(nextMentions)
          latestMentions = nextMentions
        }}
      />
    )
  }

  render(<Harness />)
  const textarea = screen.getByRole('textbox', { name: '评论输入框' }) as HTMLTextAreaElement

  // Disabled candidates must not appear in popover
  await user.type(textarea, '@')
  const options = screen.getAllByRole('option')
  expect(options.length).toBe(2)
  expect(options.map(el => el.textContent)).toEqual([
    expect.stringContaining('研发部'),
    expect.stringContaining('测试部'),
  ])

  // Querying a disabled candidate yields empty state and typing it manually never matches its ID
  await user.type(textarea, '离职成员 ')
  expect(screen.queryByRole('option')).toBeNull()
  expect(latestMentions).toEqual([])

  // Select the second same-name candidate (测试部 u-qa) and keep typing immediately
  await user.type(textarea, '请 @测试')
  expect(screen.getAllByRole('option').length).toBe(1)
  await user.keyboard('{Enter}')
  expect(textarea.value).toBe('@离职成员 请 @王明 ')
  expect(latestMentions).toEqual(['u-qa'])

  // Subsequent typing must not pull caret backward or pollute mentions with u-rd / u-off-dup
  await user.type(textarea, '与 @研发')
  expect(screen.getAllByRole('option').length).toBe(1)
  await user.keyboard('{Tab}')
  expect(textarea.value).toBe('@离职成员 请 @王明 与 @王明 ')
  expect(latestMentions).toEqual(['u-qa', 'u-rd'])
})

it('coordinates local pageSize pagination with remote onLoadMore in ActivityTimeline', async () => {
  const user = userEvent.setup()
  const now = new Date('2026-12-19T16:00:00Z')
  const initialEvents: ActivityEvent[] = [
    { id: 'e-1', type: 'status_change', title: '事件一', createdAt: '2026-12-19T15:00:00Z' },
    { id: 'e-2', type: 'approval', title: '事件二', createdAt: '2026-12-19T14:00:00Z' },
    { id: 'e-3', type: 'comment', title: '事件三', createdAt: '2026-12-19T13:00:00Z' },
  ]
  const remoteBatch: ActivityEvent[] = [
    { id: 'e-4', type: 'field_edit', title: '远端事件四', createdAt: '2026-12-18T12:00:00Z' },
    { id: 'e-5', type: 'attachment', title: '远端事件五', createdAt: '2026-12-18T11:00:00Z' },
  ]

  const onRemoteFetch = vi.fn()

  function HybridHarness() {
    const [events, setEvents] = React.useState<ActivityEvent[]>(initialEvents)
    const [hasMore, setHasMore] = React.useState(true)
    const handleLoadMore = () => {
      onRemoteFetch()
      if (hasMore) {
        setEvents(prev => [...prev, ...remoteBatch])
        setHasMore(false)
      }
    }
    return (
      <ActivityTimeline
        events={events}
        now={now}
        pageSize={2}
        hasMore={hasMore}
        onLoadMore={handleLoadMore}
      />
    )
  }

  render(<HybridHarness />)
  expect(document.querySelectorAll('[data-slot="activity-item"]').length).toBe(2)

  // First click reveals next local page (4 visible) and triggers remote load (total becomes 5, hasMore=false)
  await user.click(screen.getByRole('button', { name: '加载更多' }))
  expect(onRemoteFetch).toHaveBeenCalledTimes(1)
  expect(document.querySelectorAll('[data-slot="activity-item"]').length).toBe(4)
  expect(screen.getByRole('button', { name: '加载更多' })).toBeTruthy()

  // Second click reveals remaining 5th item and hides load-more button
  await user.click(screen.getByRole('button', { name: '加载更多' }))
  expect(onRemoteFetch).toHaveBeenCalledTimes(2)
  expect(document.querySelectorAll('[data-slot="activity-item"]').length).toBe(5)
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()

  // Edge case: exact pageSize boundary with hasMore=true reveals newly fetched remote page immediately
  cleanup()
  function ExactBoundaryHarness() {
    const [events, setEvents] = React.useState<ActivityEvent[]>(initialEvents.slice(0, 2))
    const [hasMore, setHasMore] = React.useState(true)
    return (
      <ActivityTimeline
        events={events}
        now={now}
        pageSize={2}
        hasMore={hasMore}
        onLoadMore={() => {
          setEvents(prev => [...prev, ...remoteBatch])
          setHasMore(false)
        }}
      />
    )
  }

  render(<ExactBoundaryHarness />)
  expect(document.querySelectorAll('[data-slot="activity-item"]').length).toBe(2)
  await user.click(screen.getByRole('button', { name: '加载更多' }))
  expect(document.querySelectorAll('[data-slot="activity-item"]').length).toBe(4)
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
})

it('adheres to semantic CSS variables and v2 standard gates without raw confirm/table/emoji/hex', () => {
  const src = readFileSync(path.resolve(__dirname, '../src/collaboration-primitives.tsx'), 'utf8')
  const css = readFileSync(path.resolve(__dirname, '../src/composites.css'), 'utf8')

  expect(src).not.toMatch(/\b(?:window\.)?(?:confirm|alert|prompt)\s*\(/)
  expect(src).not.toMatch(/<table(?:\s|>|\/)/)
  expect(src).not.toMatch(/\p{Extended_Pictographic}/u)
  expect(src).not.toMatch(/--cs-/)
  expect(src).not.toMatch(/#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b/i)

  expect(css).toContain('.sw-mention-composer')
  expect(css).toContain('.sw-comment-thread')
  expect(css).toContain('.sw-activity-timeline')
  expect(css).toContain('.sw-activity-marker')
  expect(css).toMatch(/\.sw-comment-card\[data-reply\]\s*\{[^}]*margin-inline-start:\s*16px;[^}]*border-inline-start:\s*1\.5px solid/s)
  expect(css).toMatch(/\.sw-comment-avatar\s*\{\s*display:\s*none;\s*\}/)
  expect(css).not.toMatch(/--cs-/)
})

it('renders MentionComposer as a compact single-line auto-grow composer by default', () => {
  render(
    <MentionComposer
      value=""
      candidates={CANDIDATES}
      onChange={() => {}}
      onSubmit={() => {}}
    />,
  )
  const composer = document.querySelector<HTMLElement>('[data-slot="mention-composer"]')!
  const textarea = screen.getByRole('textbox', { name: '评论输入框' }) as HTMLTextAreaElement
  expect(composer.dataset.compact).toBe('true')
  expect(textarea.rows).toBe(1)
  expect(textarea.getAttribute('aria-keyshortcuts')).toBe('Control+Enter Meta+Enter')
  expect(document.querySelector('[data-slot="mention-footer"]')).toBeNull()
})
