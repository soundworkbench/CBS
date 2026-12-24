import * as React from 'react'
import {
  Activity,
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  CornerDownLeft,
  FileText,
  Loader2,
  MessageSquare,
  Pencil,
  Send,
  Trash2,
} from 'lucide-react'
import { Button } from './controls'
import { WorkbenchEmpty } from './patterns'
import { StatusPill } from './status-pill'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'
import { cn } from './utils'

/* -------------------------------------------------------------------------- */
/*  Shared Types & Helpers                                                    */
/* -------------------------------------------------------------------------- */

export type CollaborationLocale = 'zh-CN' | 'en-US'

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

function toDate(value: string | number | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatAbsoluteTime(value: string | number | Date): string {
  const date = toDate(value)
  if (!date) return String(value)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function formatRelativeTime(
  value: string | number | Date,
  nowInput: Date | number | undefined,
  locale: CollaborationLocale,
): string {
  const date = toDate(value)
  if (!date) return String(value)
  const nowMs = nowInput == null ? Date.now() : (nowInput instanceof Date ? nowInput.getTime() : nowInput)
  const diffSec = Math.floor((nowMs - date.getTime()) / 1000)
  if (diffSec < 60 && diffSec >= -60) {
    return locale === 'en-US' ? 'Just now' : '刚刚'
  }
  if (diffSec >= 60 && diffSec < 3600) {
    const mins = Math.floor(diffSec / 60)
    return locale === 'en-US' ? `${mins}m ago` : `${mins} 分钟前`
  }
  if (diffSec >= 3600 && diffSec < 86400) {
    const hours = Math.floor(diffSec / 3600)
    return locale === 'en-US' ? `${hours}h ago` : `${hours} 小时前`
  }
  if (diffSec >= 86400 && diffSec < 7 * 86400) {
    const days = Math.floor(diffSec / 86400)
    return locale === 'en-US' ? `${days}d ago` : `${days} 天前`
  }
  return formatAbsoluteTime(date)
}

function getDateGroupKey(value: string | number | Date): string {
  const date = toDate(value)
  if (!date) return String(value)
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function getAvatarInitial(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  const first = Array.from(trimmed)[0] ?? '?'
  return first.toUpperCase()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface ActiveMentionTrigger {
  start: number
  end: number
  query: string
}

function findActiveMention(text: string, caret: number): ActiveMentionTrigger | null {
  const safeCaret = Math.max(0, Math.min(caret, text.length))
  const before = text.slice(0, safeCaret)
  const atIndex = before.lastIndexOf('@')
  if (atIndex === -1) return null
  if (atIndex > 0) {
    const prev = before[atIndex - 1]
    if (prev !== undefined && /[A-Za-z0-9._%+-]/.test(prev)) return null
  }
  const query = before.slice(atIndex + 1)
  if (/\s/.test(query)) return null
  return { start: atIndex, end: safeCaret, query }
}

function textContainsMentionToken(text: string, token: string): boolean {
  const trimmed = token.trim()
  if (!trimmed) return false
  const escaped = escapeRegExp(trimmed)
  const pattern = new RegExp(`(?:^|[^A-Za-z0-9._%+-])@${escaped}(?=$|[\\s,.;:!?()\\[\\]{}，。；：！？（）【】、])`)
  return pattern.test(text)
}

function syncMentionsFromText(
  text: string,
  candidates: readonly MentionCandidate[],
  priorIds: readonly string[],
): string[] {
  const enabledCandidates = candidates.filter(candidate => !candidate.disabled)
  const priorSet = new Set(priorIds)

  const nameMatchedByKey = new Map<string, MentionCandidate[]>()
  const matchedIds = new Set<string>()

  for (const candidate of enabledCandidates) {
    if (candidate.handle && textContainsMentionToken(text, candidate.handle)) {
      matchedIds.add(candidate.id)
    }
    if (textContainsMentionToken(text, candidate.name)) {
      const key = candidate.name.trim()
      const group = nameMatchedByKey.get(key)
      if (group) group.push(candidate)
      else nameMatchedByKey.set(key, [candidate])
    }
  }

  for (const group of nameMatchedByKey.values()) {
    if (group.length === 1) {
      matchedIds.add(group[0]!.id)
      continue
    }
    for (const candidate of group) {
      if (priorSet.has(candidate.id)) {
        matchedIds.add(candidate.id)
      }
    }
  }

  const ordered: string[] = []
  const seen = new Set<string>()
  for (const id of priorIds) {
    if (seen.has(id)) continue
    if (matchedIds.has(id)) {
      seen.add(id)
      ordered.push(id)
    }
  }
  for (const id of matchedIds) {
    if (!seen.has(id)) {
      seen.add(id)
      ordered.push(id)
    }
  }
  return ordered
}

function renderHighlightedContent(
  content: string,
  mentionNames?: readonly string[],
): React.ReactNode[] {
  if (!content) return []
  const explicit = (mentionNames ?? [])
    .map(name => name.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)

  const tokenBody = explicit.length > 0
    ? `(?:${explicit.join('|')}|[\\p{L}\\p{N}_-]+)`
    : '[\\p{L}\\p{N}_-]+'

  const regex = new RegExp(`(^|[^A-Za-z0-9._%+-])(@${tokenBody})`, 'gu')
  const nodes: React.ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(content)) !== null) {
    const prefix = match[1] ?? ''
    const mentionText = match[2] ?? ''
    if (!mentionText) continue
    const matchStart = match.index
    const mentionStart = matchStart + prefix.length

    if (mentionStart > lastIndex) {
      nodes.push(content.slice(lastIndex, mentionStart))
    }
    nodes.push(
      <span
        key={`mention-${mentionStart}`}
        data-slot="comment-mention"
        className="sw-comment-mention"
      >
        {mentionText}
      </span>,
    )
    lastIndex = mentionStart + mentionText.length
  }

  if (lastIndex < content.length) {
    nodes.push(content.slice(lastIndex))
  }
  return nodes
}

/* -------------------------------------------------------------------------- */
/*  1. MentionComposer                                                        */
/* -------------------------------------------------------------------------- */

export interface MentionCandidate {
  id: string
  name: string
  role?: string
  department?: string
  handle?: string
  disabled?: boolean
}

export interface MentionSubmitPayload {
  content: string
  mentions: string[]
}

export interface MentionComposerLabels {
  placeholder: string
  submit: string
  submitting: string
  shortcutHint: string
  emptyCandidates: string
  mentionListLabel: string
  characterLimitExceeded: string
  composerLabel: string
}

const MENTION_COMPOSER_COPY: Record<CollaborationLocale, MentionComposerLabels> = {
  'zh-CN': {
    placeholder: '输入评论内容，输入 @ 可提及同事',
    submit: '发送评论',
    submitting: '发送中…',
    shortcutHint: 'Ctrl/Cmd + Enter 发送',
    emptyCandidates: '未找到匹配的同事',
    mentionListLabel: '提及同事候选列表',
    characterLimitExceeded: '已超出字数上限',
    composerLabel: '评论输入框',
  },
  'en-US': {
    placeholder: 'Write a comment, type @ to mention a teammate',
    submit: 'Post comment',
    submitting: 'Posting…',
    shortcutHint: 'Ctrl/Cmd + Enter to post',
    emptyCandidates: 'No matching members',
    mentionListLabel: 'Mention candidates',
    characterLimitExceeded: 'Character limit exceeded',
    composerLabel: 'Comment composer',
  },
}

export interface MentionComposerProps {
  value: string
  onChange(value: string, mentions: string[]): void
  mentions?: readonly string[]
  onMentionsChange?(mentions: string[]): void
  candidates: readonly MentionCandidate[]
  onSubmit?(payload: MentionSubmitPayload): void | Promise<void>
  maxLength?: number
  submitting?: boolean
  disabled?: boolean
  rows?: number
  autoFocus?: boolean
  placeholder?: string
  submitLabel?: string
  locale?: CollaborationLocale
  labels?: Partial<MentionComposerLabels>
  'aria-label'?: string
  className?: string
}

export function MentionComposer({
  value,
  onChange,
  mentions: controlledMentions,
  onMentionsChange,
  candidates,
  onSubmit,
  maxLength,
  submitting = false,
  disabled = false,
  rows = 1,
  autoFocus = false,
  placeholder,
  submitLabel,
  locale = 'zh-CN',
  labels,
  'aria-label': ariaLabel,
  className,
}: MentionComposerProps) {
  const copy: MentionComposerLabels = {
    ...MENTION_COMPOSER_COPY[locale],
    ...labels,
  }

  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const selectedOption = React.useRef<HTMLButtonElement | null>(null)
  const pendingSelectionRef = React.useRef<{ value: string; caret: number } | null>(null)
  const listboxId = React.useId()
  const mountedRef = React.useRef(true)
  const inFlightRef = React.useRef(false)
  const [internalSubmitting, setInternalSubmitting] = React.useState(false)
  const [internalMentions, setInternalMentions] = React.useState<string[]>(() =>
    syncMentionsFromText(value, candidates, controlledMentions ?? []),
  )
  const [trigger, setTrigger] = React.useState<ActiveMentionTrigger | null>(null)
  const [dismissedAt, setDismissedAt] = React.useState<number | null>(null)
  const [activeIndex, setActiveIndex] = React.useState(0)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const activeMentions = React.useMemo(
    () => (controlledMentions ? [...controlledMentions] : internalMentions),
    [controlledMentions, internalMentions],
  )

  const filteredCandidates = React.useMemo(() => {
    if (!trigger) return []
    const q = trigger.query.trim().toLowerCase()
    return candidates.filter(candidate => {
      if (candidate.disabled) return false
      if (!q) return true
      return (
        candidate.name.toLowerCase().includes(q) ||
        candidate.id.toLowerCase().includes(q) ||
        (candidate.handle?.toLowerCase().includes(q) ?? false) ||
        (candidate.role?.toLowerCase().includes(q) ?? false) ||
        (candidate.department?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [candidates, trigger])

  const popoverOpen = Boolean(!disabled && trigger && dismissedAt !== trigger.start)

  React.useEffect(() => {
    setActiveIndex(prev => {
      if (filteredCandidates.length === 0) return 0
      return prev >= filteredCandidates.length ? 0 : prev
    })
  }, [filteredCandidates.length])

  const updateTriggerFromCaret = React.useCallback((nextValue: string, caret: number) => {
    const found = findActiveMention(nextValue, caret)
    setTrigger(found)
    if (!found || found.start !== dismissedAt) {
      setDismissedAt(null)
    }
    if (found) {
      setActiveIndex(0)
    }
  }, [dismissedAt])

  const emitChange = React.useCallback(
    (nextValue: string, nextMentions: string[]) => {
      if (!controlledMentions) {
        setInternalMentions(nextMentions)
      }
      onChange(nextValue, nextMentions)
      onMentionsChange?.(nextMentions)
    },
    [controlledMentions, onChange, onMentionsChange],
  )

  useIsomorphicLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    if (el.scrollHeight > 0) {
      el.style.height = `${Math.min(el.scrollHeight, 88)}px`
    }
  }, [value])

  useIsomorphicLayoutEffect(() => {
    const pending = pendingSelectionRef.current
    if (!pending) return
    if (value !== pending.value) {
      pendingSelectionRef.current = null
      return
    }
    const el = textareaRef.current
    if (!el || el.value !== pending.value) return
    pendingSelectionRef.current = null
    if (document.activeElement !== el) {
      el.focus()
    }
    el.setSelectionRange(pending.caret, pending.caret)
  }, [value])

  const handleTextChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    pendingSelectionRef.current = null
    const nextValue = event.target.value
    const caret = event.target.selectionStart ?? nextValue.length
    const nextMentions = syncMentionsFromText(nextValue, candidates, activeMentions)
    emitChange(nextValue, nextMentions)
    updateTriggerFromCaret(nextValue, caret)
  }

  const selectCandidate = React.useCallback(
    (candidate: MentionCandidate) => {
      if (!trigger || candidate.disabled) return
      const insertion = `@${candidate.name} `
      const nextValue = value.slice(0, trigger.start) + insertion + value.slice(trigger.end)
      const nextCaret = trigger.start + insertion.length
      const baseMentions = syncMentionsFromText(nextValue, candidates, [...activeMentions, candidate.id])
      const nextMentions = baseMentions.includes(candidate.id)
        ? baseMentions
        : [...baseMentions, candidate.id]

      pendingSelectionRef.current = { value: nextValue, caret: nextCaret }
      setTrigger(null)
      setDismissedAt(null)
      setActiveIndex(0)
      emitChange(nextValue, nextMentions)
    },
    [activeMentions, candidates, emitChange, trigger, value],
  )

  const charCount = value.length
  const isOverLimit = maxLength != null && charCount > maxLength
  const isSubmitting = Boolean(submitting || internalSubmitting)
  const canSubmit = !disabled && !isSubmitting && value.trim().length > 0 && !isOverLimit

  const handleSubmit = React.useCallback(async () => {
    if (!onSubmit || !canSubmit || inFlightRef.current) return
    inFlightRef.current = true
    setInternalSubmitting(true)
    setTrigger(null)
    const syncedMentions = syncMentionsFromText(value, candidates, activeMentions)
    try {
      await onSubmit({ content: value, mentions: syncedMentions })
    } finally {
      inFlightRef.current = false
      if (mountedRef.current) {
        setInternalSubmitting(false)
      }
    }
  }, [activeMentions, canSubmit, candidates, onSubmit, value])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      setTrigger(null)
      void handleSubmit()
      return
    }

    if (!popoverOpen) return

    if (event.key === 'Escape') {
      event.preventDefault()
      if (trigger) setDismissedAt(trigger.start)
      return
    }

    if (filteredCandidates.length === 0) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex(prev => (prev + 1) % filteredCandidates.length)
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(prev => (prev - 1 + filteredCandidates.length) % filteredCandidates.length)
      return
    }

    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      const chosen = filteredCandidates[activeIndex] ?? filteredCandidates[0]
      if (chosen) selectCandidate(chosen)
    }
  }

  const handleCaretSync = (event: React.SyntheticEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget
    const caret = el.selectionStart ?? value.length
    const found = findActiveMention(value, caret)
    if (!found) {
      setTrigger(null)
      setDismissedAt(null)
    } else if (!trigger || trigger.start !== found.start || trigger.query !== found.query) {
      setTrigger(found)
      if (found.start !== dismissedAt) {
        setDismissedAt(null)
      }
    }
  }

  const activeCandidate = popoverOpen && filteredCandidates.length > 0
    ? filteredCandidates[activeIndex]
    : undefined

  useIsomorphicLayoutEffect(() => {
    const option = selectedOption.current
    const list = option?.parentElement
    if (!option || !list) return
    const bottom = option.offsetTop + option.offsetHeight
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
  }, [activeCandidate?.id, activeIndex])

  return (
    <div
      data-slot="mention-composer"
      data-compact={rows === 1 ? 'true' : undefined}
      data-submitting={isSubmitting ? 'true' : undefined}
      data-over-limit={isOverLimit ? 'true' : undefined}
      className={cn('sw-mention-composer', className)}
    >
      <div className="sw-mention-row">
        <div className="sw-mention-input-wrap">
          <textarea
            ref={textareaRef}
            autoComplete="off"
            aria-autocomplete="list"
            aria-keyshortcuts="Control+Enter Meta+Enter"
            data-slot="mention-textarea"
            className="sw-mention-textarea"
            value={value}
            rows={rows}
            autoFocus={autoFocus}
            disabled={disabled || isSubmitting}
            placeholder={placeholder ?? copy.placeholder}
            aria-label={ariaLabel ?? copy.composerLabel}
            aria-expanded={popoverOpen}
            aria-controls={popoverOpen ? listboxId : undefined}
            aria-activedescendant={
              activeCandidate ? `${listboxId}-opt-${activeCandidate.id}` : undefined
            }
            aria-invalid={isOverLimit ? 'true' : undefined}
            aria-describedby={maxLength != null ? `${listboxId}-count` : undefined}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            onClick={handleCaretSync}
            onKeyUp={event => {
              if (
                event.key === 'ArrowLeft' ||
                event.key === 'ArrowRight' ||
                event.key === 'Home' ||
                event.key === 'End'
              ) {
                handleCaretSync(event)
              }
            }}
          />

          {popoverOpen && (
            <div
              id={listboxId}
              role="listbox"
              aria-label={copy.mentionListLabel}
              data-slot="mention-popover"
              className="sw-mention-popover"
            >
              {filteredCandidates.length === 0 ? (
                <div className="sw-mention-empty" data-slot="mention-empty">
                  {copy.emptyCandidates}
                </div>
              ) : (
                filteredCandidates.map((candidate, index) => {
                  const isActive = index === activeIndex
                  return (
                    <button
                      key={candidate.id}
                      ref={isActive ? selectedOption : undefined}
                      tabIndex={-1}
                      id={`${listboxId}-opt-${candidate.id}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-slot="mention-option"
                      data-active={isActive ? 'true' : undefined}
                      className={cn('sw-mention-option', isActive && 'sw-mention-option-active')}
                      onMouseDown={event => {
                        event.preventDefault()
                      }}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => selectCandidate(candidate)}
                    >
                      <span className="sw-mention-option-avatar" aria-hidden="true">
                        {getAvatarInitial(candidate.name)}
                      </span>
                      <span className="sw-mention-option-main">
                        <span className="sw-mention-option-name">{candidate.name}</span>
                        {(candidate.role || candidate.department) && (
                          <span className="sw-mention-option-meta">
                            {[candidate.role, candidate.department].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </span>
                      {isActive && <Check className="sw-mention-check" size={15} aria-hidden />}
                    </button>
                  )
                })
              )}
            </div>
          )}
        </div>

        {onSubmit && (
          <div className="sw-mention-inline-ops">
            <Button
              size="sm"
              variant="default"
              data-slot="mention-submit"
              title={copy.shortcutHint}
              disabled={!canSubmit}
              aria-busy={isSubmitting ? 'true' : undefined}
              onClick={() => void handleSubmit()}
            >
              {isSubmitting ? (
                <Loader2 size={14} aria-hidden className="sw-fallback-spinner" />
              ) : (
                <Send size={13} aria-hidden />
              )}
              <span>{isSubmitting ? copy.submitting : (submitLabel ?? copy.submit)}</span>
            </Button>
          </div>
        )}
      </div>

      {maxLength != null && (
        <div className="sw-mention-footer" data-slot="mention-footer">
          <div className="sw-mention-hints">
            <span className="sw-mention-hint">
              <CornerDownLeft size={12} aria-hidden />
              <span>{copy.shortcutHint}</span>
            </span>
            <span
              data-slot="mention-char-count"
              id={`${listboxId}-count`}
              data-exceeded={isOverLimit ? 'true' : undefined}
              className={cn('sw-mention-char-count', isOverLimit && 'sw-mention-char-count-over')}
            >
              {charCount} / {maxLength}
              {isOverLimit ? ` (${copy.characterLimitExceeded})` : ''}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  2. CommentThread                                                          */
/* -------------------------------------------------------------------------- */

export type CommentFilterMode = 'all' | 'mentions-me'
export type CommentSortOrder = 'asc' | 'desc'

export interface CommentItem {
  id: string
  authorId: string
  authorName: string
  authorRole?: string
  content: string
  mentions?: readonly string[]
  mentionNames?: readonly string[]
  createdAt: string | number | Date
  updatedAt?: string | number | Date
  edited?: boolean
  replyTo?: {
    id: string
    authorName: string
    excerpt?: string
  }
  canEdit?: boolean
  canDelete?: boolean
}

export interface CommentThreadLabels {
  title: string
  filterAll: string
  filterMentionsMe: string
  orderAsc: string
  orderDesc: string
  reply: string
  edit: string
  delete: string
  edited: string
  replyingTo: string
  empty: string
  emptyMentionsMe: string
  deleteConfirmTitle: string
  deleteConfirmDescription: string
  deleteConfirmAction: string
  deleteConfirmCancel: string
}

const COMMENT_THREAD_COPY: Record<CollaborationLocale, CommentThreadLabels> = {
  'zh-CN': {
    title: '评论讨论',
    filterAll: '全部',
    filterMentionsMe: '仅看 @我',
    orderAsc: '正序',
    orderDesc: '倒序',
    reply: '回复',
    edit: '编辑',
    delete: '删除',
    edited: '已编辑',
    replyingTo: '回复',
    empty: '暂无评论，输入 @ 可提及同事发起协作讨论',
    emptyMentionsMe: '暂无 @我 的评论',
    deleteConfirmTitle: '确认删除这条评论？',
    deleteConfirmDescription: '删除后该评论将无法恢复。',
    deleteConfirmAction: '确认删除',
    deleteConfirmCancel: '取消',
  },
  'en-US': {
    title: 'Comments',
    filterAll: 'All',
    filterMentionsMe: 'Mentions me',
    orderAsc: 'Oldest',
    orderDesc: 'Newest',
    reply: 'Reply',
    edit: 'Edit',
    delete: 'Delete',
    edited: 'Edited',
    replyingTo: 'Replying to',
    empty: 'No comments yet',
    emptyMentionsMe: 'No comments mentioning you',
    deleteConfirmTitle: 'Delete this comment?',
    deleteConfirmDescription: 'This action cannot be undone.',
    deleteConfirmAction: 'Delete',
    deleteConfirmCancel: 'Cancel',
  },
}

export interface CommentThreadProps {
  comments: readonly CommentItem[]
  currentUserId?: string
  order?: CommentSortOrder
  defaultOrder?: CommentSortOrder
  onOrderChange?(order: CommentSortOrder): void
  allowOrderToggle?: boolean
  filter?: CommentFilterMode
  defaultFilter?: CommentFilterMode
  onFilterChange?(filter: CommentFilterMode): void
  showFilter?: boolean
  timeDisplay?: 'relative' | 'absolute'
  now?: Date | number
  locale?: CollaborationLocale
  labels?: Partial<CommentThreadLabels>
  onReply?(comment: CommentItem): void
  onEdit?(comment: CommentItem): void
  onDelete?(comment: CommentItem): void
  onRequestDelete?(comment: CommentItem): void
  confirmDelete?: boolean
  emptyMessage?: React.ReactNode
  emptyMentionMessage?: React.ReactNode
  headerExtra?: React.ReactNode
  footer?: React.ReactNode
  className?: string
}

export function CommentThread({
  comments,
  currentUserId,
  order: controlledOrder,
  defaultOrder = 'desc',
  onOrderChange,
  allowOrderToggle = true,
  filter: controlledFilter,
  defaultFilter = 'all',
  onFilterChange,
  showFilter = true,
  timeDisplay = 'relative',
  now,
  locale = 'zh-CN',
  labels,
  onReply,
  onEdit,
  onDelete,
  onRequestDelete,
  confirmDelete = true,
  emptyMessage,
  emptyMentionMessage,
  headerExtra,
  footer,
  className,
}: CommentThreadProps) {
  const copy: CommentThreadLabels = {
    ...COMMENT_THREAD_COPY[locale],
    ...labels,
  }

  const [uncontrolledOrder, setUncontrolledOrder] = React.useState<CommentSortOrder>(defaultOrder)
  const [uncontrolledFilter, setUncontrolledFilter] = React.useState<CommentFilterMode>(defaultFilter)
  const [pendingDelete, setPendingDelete] = React.useState<CommentItem | null>(null)

  const activeOrder = controlledOrder ?? uncontrolledOrder
  const activeFilter = controlledFilter ?? uncontrolledFilter

  const setOrder = (next: CommentSortOrder) => {
    if (controlledOrder === undefined) setUncontrolledOrder(next)
    onOrderChange?.(next)
  }

  const setFilter = (next: CommentFilterMode) => {
    if (controlledFilter === undefined) setUncontrolledFilter(next)
    onFilterChange?.(next)
  }

  const mentionsMeCount = React.useMemo(() => {
    if (!currentUserId) return 0
    return comments.filter(item => item.mentions?.includes(currentUserId)).length
  }, [comments, currentUserId])

  const visibleComments = React.useMemo(() => {
    const filtered = activeFilter === 'mentions-me'
      ? (currentUserId ? comments.filter(item => item.mentions?.includes(currentUserId)) : [])
      : [...comments]

    return filtered
      .map((item, idx) => ({ item, idx, ts: toDate(item.createdAt)?.getTime() ?? 0 }))
      .sort((a, b) => {
        if (a.ts === b.ts) return activeOrder === 'asc' ? a.idx - b.idx : b.idx - a.idx
        return activeOrder === 'asc' ? a.ts - b.ts : b.ts - a.ts
      })
      .map(entry => entry.item)
  }, [activeFilter, activeOrder, comments, currentUserId])

  const handleDeleteClick = (comment: CommentItem) => {
    if (onRequestDelete) {
      onRequestDelete(comment)
      return
    }
    if (!onDelete) return
    if (confirmDelete) {
      setPendingDelete(comment)
    } else {
      onDelete(comment)
    }
  }

  return (
    <section
      data-slot="comment-thread"
      data-filter={activeFilter}
      data-order={activeOrder}
      className={cn('sw-comment-thread', className)}
    >
      {(showFilter || allowOrderToggle || headerExtra) && (
        <div className="sw-comment-thread-toolbar" data-slot="comment-thread-toolbar">
          {showFilter && (
            <div
              className="sw-collab-filter-group"
              role="group"
              aria-label={copy.title}
              data-slot="comment-filter-group"
            >
              <button
                type="button"
                data-slot="comment-filter-btn"
                data-filter-value="all"
                aria-pressed={activeFilter === 'all'}
                className={cn('sw-collab-chip', activeFilter === 'all' && 'sw-collab-chip-active')}
                onClick={() => setFilter('all')}
              >
                <span>{copy.filterAll}</span>
                <span className="sw-collab-chip-count">{comments.length}</span>
              </button>
              <button
                type="button"
                data-slot="comment-filter-btn"
                data-filter-value="mentions-me"
                aria-pressed={activeFilter === 'mentions-me'}
                className={cn(
                  'sw-collab-chip',
                  activeFilter === 'mentions-me' && 'sw-collab-chip-active',
                )}
                onClick={() => setFilter('mentions-me')}
              >
                <span>{copy.filterMentionsMe}</span>
                <span className="sw-collab-chip-count">{mentionsMeCount}</span>
              </button>
            </div>
          )}

          <div className="sw-comment-thread-actions">
            {headerExtra}
            {allowOrderToggle && (
              <Button
                size="sm"
                variant="ghost"
                data-slot="comment-order-toggle"
                onClick={() => setOrder(activeOrder === 'desc' ? 'asc' : 'desc')}
              >
                <ArrowRightLeft size={13} aria-hidden />
                <span>{activeOrder === 'desc' ? copy.orderDesc : copy.orderAsc}</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {visibleComments.length === 0 ? (
        <WorkbenchEmpty
          message={
            activeFilter === 'mentions-me'
              ? (emptyMentionMessage ?? copy.emptyMentionsMe)
              : (emptyMessage ?? copy.empty)
          }
        />
      ) : (
        <ol className="sw-comment-list" data-slot="comment-list">
          {visibleComments.map(comment => {
            const isMentionedMe = Boolean(
              currentUserId && comment.mentions?.includes(currentUserId),
            )
            const absTime = formatAbsoluteTime(comment.createdAt)
            const displayTime =
              timeDisplay === 'absolute'
                ? absTime
                : formatRelativeTime(comment.createdAt, now, locale)
            const showEdit = Boolean(onEdit && comment.canEdit !== false)
            const showDelete = Boolean((onDelete || onRequestDelete) && comment.canDelete !== false)

            return (
              <li
                key={comment.id}
                data-slot="comment-item"
                data-comment-id={comment.id}
                data-reply={comment.replyTo ? 'true' : undefined}
                data-mentioned-me={isMentionedMe ? 'true' : undefined}
                className={cn('sw-comment-card', isMentionedMe && 'sw-comment-card-mentioned')}
              >
                <div className="sw-comment-card-header">
                  <span className="sw-comment-avatar" data-slot="comment-avatar" aria-hidden="true">
                    {getAvatarInitial(comment.authorName)}
                  </span>
                  <div className="sw-comment-author-meta">
                    <div className="sw-comment-author-row">
                      <span className="sw-comment-author" data-slot="comment-author">
                        {comment.authorName}
                      </span>
                      {comment.authorRole && (
                        <StatusPill tone="neutral" className="sw-comment-role">
                          {comment.authorRole}
                        </StatusPill>
                      )}
                    </div>
                    <div className="sw-comment-time-row">
                      <time
                        data-slot="comment-time"
                        className="sw-comment-time"
                        dateTime={toDate(comment.createdAt)?.toISOString()}
                        title={absTime}
                      >
                        {displayTime}
                      </time>
                      {comment.edited && (
                        <span className="sw-comment-edited" data-slot="comment-edited">
                          {copy.edited}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {comment.replyTo && (
                  <div className="sw-comment-reply-quote" data-slot="comment-reply-quote">
                    <span className="sw-comment-reply-label">
                      {copy.replyingTo} @{comment.replyTo.authorName}
                    </span>
                    {comment.replyTo.excerpt && (
                      <span className="sw-comment-reply-excerpt">{comment.replyTo.excerpt}</span>
                    )}
                  </div>
                )}

                <div className="sw-comment-content" data-slot="comment-content">
                  {renderHighlightedContent(comment.content, comment.mentionNames)}
                </div>

                {(onReply || showEdit || showDelete) && (
                  <div className="sw-comment-actions" data-slot="comment-actions">
                    {onReply && (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-slot="comment-action-reply"
                        onClick={() => onReply(comment)}
                      >
                        <CornerDownLeft size={13} aria-hidden />
                        <span>{copy.reply}</span>
                      </Button>
                    )}
                    {showEdit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-slot="comment-action-edit"
                        onClick={() => onEdit?.(comment)}
                      >
                        <Pencil size={13} aria-hidden />
                        <span>{copy.edit}</span>
                      </Button>
                    )}
                    {showDelete && (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-slot="comment-action-delete"
                        onClick={() => handleDeleteClick(comment)}
                      >
                        <Trash2 size={13} aria-hidden />
                        <span>{copy.delete}</span>
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}

      {footer && (
        <div className="sw-comment-thread-footer" data-slot="comment-thread-footer">
          {footer}
        </div>
      )}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={open => {
          if (!open) setPendingDelete(null)
        }}
      >
        <AlertDialogContent data-slot="comment-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{copy.deleteConfirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>{copy.deleteConfirmDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{copy.deleteConfirmCancel}</AlertDialogCancel>
            <AlertDialogAction asChild data-variant="destructive">
              <Button
                variant="destructive"
                data-slot="comment-delete-confirm"
                onClick={() => {
                  const target = pendingDelete
                  setPendingDelete(null)
                  if (target) onDelete?.(target)
                }}
              >
                {copy.deleteConfirmAction}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

/* -------------------------------------------------------------------------- */
/*  3. ActivityTimeline                                                       */
/* -------------------------------------------------------------------------- */

export type ActivityEventType =
  | 'status_change'
  | 'approval'
  | 'field_edit'
  | 'comment'
  | 'attachment'
  | 'system'

export type ActivityTone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger'

export interface ActivityFieldDiff {
  field: string
  before?: React.ReactNode
  after?: React.ReactNode
}

export interface ActivityEvent {
  id: string
  type: ActivityEventType
  title: React.ReactNode
  description?: React.ReactNode
  actorName?: string
  actorRole?: string
  createdAt: string | number | Date
  tone?: ActivityTone
  diffs?: readonly ActivityFieldDiff[]
  meta?: React.ReactNode
}

export interface ActivityTimelineLabels {
  title: string
  filterAll: string
  typeLabels: Record<ActivityEventType, string>
  empty: string
  emptyFiltered: string
  loadMore: string
  loadingMore: string
  emptyValue: string
}

const DEFAULT_FILTER_TYPES: readonly ActivityEventType[] = [
  'status_change',
  'approval',
  'field_edit',
  'comment',
  'attachment',
]

const ACTIVITY_TIMELINE_COPY: Record<CollaborationLocale, ActivityTimelineLabels> = {
  'zh-CN': {
    title: '对象动态',
    filterAll: '全部',
    typeLabels: {
      status_change: '状态变更',
      approval: '审批流转',
      field_edit: '字段编辑',
      comment: '评论',
      attachment: '附件变更',
      system: '系统记录',
    },
    empty: '暂无动态记录',
    emptyFiltered: '当前筛选条件下暂无动态记录',
    loadMore: '加载更多',
    loadingMore: '加载中...',
    emptyValue: '空',
  },
  'en-US': {
    title: 'Activity',
    filterAll: 'All',
    typeLabels: {
      status_change: 'Status',
      approval: 'Approval',
      field_edit: 'Field edit',
      comment: 'Comment',
      attachment: 'Attachment',
      system: 'System',
    },
    empty: 'No activity yet',
    emptyFiltered: 'No activity matches the selected filter',
    loadMore: 'Load more',
    loadingMore: 'Loading...',
    emptyValue: 'Empty',
  },
}

const DEFAULT_EVENT_TONE: Record<ActivityEventType, ActivityTone> = {
  status_change: 'info',
  approval: 'ok',
  field_edit: 'neutral',
  comment: 'info',
  attachment: 'warn',
  system: 'neutral',
}

function renderActivityIcon(type: ActivityEventType): React.ReactNode {
  switch (type) {
    case 'status_change':
      return <ArrowRightLeft size={13} aria-hidden />
    case 'approval':
      return <CheckCircle2 size={13} aria-hidden />
    case 'field_edit':
      return <Pencil size={13} aria-hidden />
    case 'comment':
      return <MessageSquare size={13} aria-hidden />
    case 'attachment':
      return <FileText size={13} aria-hidden />
    default:
      return <Activity size={13} aria-hidden />
  }
}

export interface ActivityTimelineProps {
  events: readonly ActivityEvent[]
  activeType?: ActivityEventType | 'all'
  defaultType?: ActivityEventType | 'all'
  onTypeChange?(type: ActivityEventType | 'all'): void
  filterTypes?: readonly ActivityEventType[]
  showFilter?: boolean
  groupByDate?: boolean
  formatGroupLabel?(dateKey: string): React.ReactNode
  timeDisplay?: 'relative' | 'absolute'
  now?: Date | number
  pageSize?: number
  hasMore?: boolean
  loadingMore?: boolean
  onLoadMore?(): void
  locale?: CollaborationLocale
  labels?: Partial<Omit<ActivityTimelineLabels, 'typeLabels'>> & {
    typeLabels?: Partial<Record<ActivityEventType, string>>
  }
  emptyMessage?: React.ReactNode
  headerExtra?: React.ReactNode
  className?: string
}

export function ActivityTimeline({
  events,
  activeType: controlledType,
  defaultType = 'all',
  onTypeChange,
  filterTypes = DEFAULT_FILTER_TYPES,
  showFilter = true,
  groupByDate = true,
  formatGroupLabel,
  timeDisplay = 'relative',
  now,
  pageSize,
  hasMore,
  loadingMore = false,
  onLoadMore,
  locale = 'zh-CN',
  labels,
  emptyMessage,
  headerExtra,
  className,
}: ActivityTimelineProps) {
  const baseCopy = ACTIVITY_TIMELINE_COPY[locale]
  const copy: ActivityTimelineLabels = {
    ...baseCopy,
    ...labels,
    typeLabels: {
      ...baseCopy.typeLabels,
      ...labels?.typeLabels,
    },
  }

  const [uncontrolledType, setUncontrolledType] = React.useState<ActivityEventType | 'all'>(defaultType)
  const [visibleCount, setVisibleCount] = React.useState<number>(() =>
    pageSize != null && pageSize > 0 ? pageSize : Number.POSITIVE_INFINITY,
  )

  React.useEffect(() => {
    setVisibleCount(pageSize != null && pageSize > 0 ? pageSize : Number.POSITIVE_INFINITY)
  }, [pageSize])

  const selectedType = controlledType ?? uncontrolledType

  const setSelectedType = (next: ActivityEventType | 'all') => {
    if (controlledType === undefined) setUncontrolledType(next)
    onTypeChange?.(next)
  }

  const filteredEvents = React.useMemo(() => {
    if (selectedType === 'all') return events
    return events.filter(event => event.type === selectedType)
  }, [events, selectedType])

  const slicedEvents = React.useMemo(() => {
    if (!Number.isFinite(visibleCount)) return filteredEvents
    return filteredEvents.slice(0, visibleCount)
  }, [filteredEvents, visibleCount])

  const hasLocalMore = Number.isFinite(visibleCount) && filteredEvents.length > visibleCount
  const canLoadMore = Boolean(hasMore || hasLocalMore)

  const handleLoadMore = () => {
    if (loadingMore) return
    if (pageSize != null && pageSize > 0) {
      setVisibleCount(prev => prev + pageSize)
    }
    onLoadMore?.()
  }

  const groups = React.useMemo(() => {
    if (!groupByDate) {
      return [{ key: 'all', items: slicedEvents }]
    }
    const map = new Map<string, ActivityEvent[]>()
    for (const event of slicedEvents) {
      const key = getDateGroupKey(event.createdAt)
      const list = map.get(key)
      if (list) list.push(event)
      else map.set(key, [event])
    }
    return Array.from(map.entries()).map(([key, items]) => ({ key, items }))
  }, [groupByDate, slicedEvents])

  return (
    <section
      data-slot="activity-timeline"
      data-active-type={selectedType}
      className={cn('sw-activity-timeline', className)}
    >
      {(showFilter || headerExtra) && (
        <div className="sw-activity-toolbar" data-slot="activity-toolbar">
          {showFilter && (
            <div
              className="sw-collab-filter-group"
              role="group"
              aria-label={copy.title}
              data-slot="activity-filter-group"
            >
              <button
                type="button"
                data-slot="activity-filter-btn"
                data-filter-type="all"
                aria-pressed={selectedType === 'all'}
                className={cn('sw-collab-chip', selectedType === 'all' && 'sw-collab-chip-active')}
                onClick={() => setSelectedType('all')}
              >
                <span>{copy.filterAll}</span>
                <span className="sw-collab-chip-count">{events.length}</span>
              </button>
              {filterTypes.map(type => {
                const count = events.filter(item => item.type === type).length
                const active = selectedType === type
                return (
                  <button
                    key={type}
                    type="button"
                    data-slot="activity-filter-btn"
                    data-filter-type={type}
                    aria-pressed={active}
                    className={cn('sw-collab-chip', active && 'sw-collab-chip-active')}
                    onClick={() => setSelectedType(type)}
                  >
                    <span>{copy.typeLabels[type]}</span>
                    <span className="sw-collab-chip-count">{count}</span>
                  </button>
                )
              })}
            </div>
          )}
          {headerExtra && <div className="sw-activity-header-extra">{headerExtra}</div>}
        </div>
      )}

      {slicedEvents.length === 0 ? (
        <WorkbenchEmpty
          message={
            emptyMessage ?? (selectedType === 'all' ? copy.empty : copy.emptyFiltered)
          }
        />
      ) : (
        <div className="sw-activity-groups" data-slot="activity-groups">
          {groups.map(group => (
            <div
              key={group.key}
              className="sw-activity-group"
              data-slot="activity-group"
              data-group-key={group.key}
            >
              {groupByDate && (
                <div className="sw-activity-group-heading" data-slot="activity-group-heading">
                  {formatGroupLabel ? formatGroupLabel(group.key) : group.key}
                </div>
              )}
              <ol className="sw-activity-list" data-slot="activity-list">
                {group.items.map(event => {
                  const tone = event.tone ?? DEFAULT_EVENT_TONE[event.type]
                  const absTime = formatAbsoluteTime(event.createdAt)
                  const displayTime =
                    timeDisplay === 'absolute'
                      ? absTime
                      : formatRelativeTime(event.createdAt, now, locale)

                  return (
                    <li
                      key={event.id}
                      data-slot="activity-item"
                      data-event-id={event.id}
                      data-event-type={event.type}
                      data-tone={tone}
                      className="sw-activity-item"
                    >
                      <div className="sw-activity-rail" aria-hidden="true">
                        <span
                          className="sw-activity-icon"
                          data-slot="activity-icon"
                          data-tone={tone}
                        >
                          {renderActivityIcon(event.type)}
                        </span>
                        <span
                          className="sw-activity-marker"
                          data-slot="activity-marker"
                          data-tone={tone}
                        />
                      </div>

                      <div className="sw-activity-body">
                        <div className="sw-activity-header">
                          <div className="sw-activity-meta-left">
                            {event.actorName && (
                              <span className="sw-activity-actor" data-slot="activity-actor">
                                {event.actorName}
                              </span>
                            )}
                            {event.actorRole && (
                              <span className="sw-activity-actor-role">{event.actorRole}</span>
                            )}
                            <StatusPill tone={tone} className="sw-activity-type-pill">
                              {copy.typeLabels[event.type]}
                            </StatusPill>
                          </div>
                          <time
                            data-slot="activity-time"
                            className="sw-activity-time"
                            dateTime={toDate(event.createdAt)?.toISOString()}
                            title={absTime}
                          >
                            {displayTime}
                          </time>
                        </div>

                        <div className="sw-activity-title" data-slot="activity-title">
                          {event.title}
                        </div>

                        {event.description != null && (
                          <div className="sw-activity-description" data-slot="activity-description">
                            {event.description}
                          </div>
                        )}

                        {event.diffs && event.diffs.length > 0 && (
                          <div className="sw-activity-diffs" data-slot="activity-diffs">
                            {event.diffs.map((diff, index) => (
                              <span
                                key={`${event.id}-diff-${index}`}
                                data-slot="activity-diff-pill"
                                className="sw-activity-diff-pill"
                              >
                                <span className="sw-activity-diff-field">{diff.field}</span>
                                <span className="sw-activity-diff-before">
                                  {diff.before != null && diff.before !== '' ? diff.before : copy.emptyValue}
                                </span>
                                <ArrowRight size={11} aria-hidden className="sw-activity-diff-arrow" />
                                <span className="sw-activity-diff-after">
                                  {diff.after != null && diff.after !== '' ? diff.after : copy.emptyValue}
                                </span>
                              </span>
                            ))}
                          </div>
                        )}

                        {event.meta != null && (
                          <div className="sw-activity-extra" data-slot="activity-extra">
                            {event.meta}
                          </div>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </div>
          ))}
        </div>
      )}

      {canLoadMore && (
        <div className="sw-activity-load-more" data-slot="activity-load-more">
          <Button
            size="sm"
            variant="outline"
            disabled={loadingMore}
            aria-busy={loadingMore ? 'true' : undefined}
            onClick={handleLoadMore}
          >
            {loadingMore && <Loader2 size={14} aria-hidden className="sw-fallback-spinner" />}
            <span>{loadingMore ? copy.loadingMore : copy.loadMore}</span>
          </Button>
        </div>
      )}
    </section>
  )
}
