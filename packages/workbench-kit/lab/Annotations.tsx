import * as React from 'react'
import { Button } from '../src/controls'
import {
  Check,
  ClipboardList,
  Copy,
  Download,
  Eye,
  EyeOff,
  MessageSquarePlus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from '../src/shared-icons'
import { groups, pageDef, type LinkOptions, type PageKey } from './navigation'

export type AnnotationCategory = 'ux' | 'visual' | 'copy' | 'bug'

export interface ShowcaseAnnotation {
  id: string
  seq: number
  page: PageKey
  section: string
  xPct: number
  yPct: number
  content: string
  category: AnnotationCategory
  author: string
  resolved: boolean
  createdAt: string
  updatedAt: string
}

export const ANNOTATION_CATEGORIES: readonly { key: AnnotationCategory; label: string }[] = [
  { key: 'ux', label: '体验' },
  { key: 'visual', label: '视觉' },
  { key: 'copy', label: '文案' },
  { key: 'bug', label: 'Bug' },
]

export const ANNOTATIONS_STORAGE_KEY = 'sw-design-showcase-annotations-v1'
const AUTHOR_STORAGE_KEY = 'sw-design-showcase-annotation-author-v1'

const VALID_PAGES = new Set<string>(groups.flatMap(group => group.pages))
const VALID_CATEGORIES = new Set<string>(ANNOTATION_CATEGORIES.map(item => item.key))

export function isValidPageKey(value: unknown): value is PageKey {
  return typeof value === 'string' && VALID_PAGES.has(value)
}

export function isValidCategory(value: unknown): value is AnnotationCategory {
  return typeof value === 'string' && VALID_CATEGORIES.has(value)
}

export function categoryLabel(category: AnnotationCategory): string {
  return ANNOTATION_CATEGORIES.find(item => item.key === category)?.label ?? '体验'
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 50
  const clamped = Math.min(100, Math.max(0, value))
  return Math.round(clamped * 10) / 10
}

function createAnnotationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ann-${crypto.randomUUID()}`
  }
  return `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeRecord(raw: unknown, fallbackSeq: number): ShowcaseAnnotation | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  if (typeof item.id !== 'string' || !item.id.trim()) return null
  if (!isValidPageKey(item.page)) return null
  if (typeof item.content !== 'string' || !item.content.trim()) return null
  const category: AnnotationCategory = isValidCategory(item.category) ? item.category : 'ux'
  const seq = typeof item.seq === 'number' && Number.isInteger(item.seq) && item.seq > 0
    ? item.seq
    : fallbackSeq
  const now = new Date().toISOString()
  return {
    id: item.id.trim(),
    seq,
    page: item.page,
    section: typeof item.section === 'string' && item.section.trim()
      ? item.section.trim()
      : pageDef(item.page).label,
    xPct: clampPct(typeof item.xPct === 'number' ? item.xPct : 50),
    yPct: clampPct(typeof item.yPct === 'number' ? item.yPct : 50),
    content: item.content.trim(),
    category,
    author: typeof item.author === 'string' ? item.author.trim() : '',
    resolved: Boolean(item.resolved),
    createdAt: typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : now,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : now,
  }
}

export function loadAnnotationsFromStorage(): ShowcaseAnnotation[] {
  try {
    const raw = window.localStorage.getItem(ANNOTATIONS_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const result: ShowcaseAnnotation[] = []
    let nextSeq = 1
    for (const entry of parsed) {
      const normalized = normalizeRecord(entry, nextSeq)
      if (!normalized || seen.has(normalized.id)) continue
      seen.add(normalized.id)
      result.push(normalized)
      nextSeq = Math.max(nextSeq + 1, normalized.seq + 1)
    }
    return result
  } catch {
    return []
  }
}

export function saveAnnotationsToStorage(items: ShowcaseAnnotation[]): void {
  try {
    window.localStorage.setItem(ANNOTATIONS_STORAGE_KEY, JSON.stringify(items))
  } catch {
    // Storage may be unavailable or full in restricted contexts.
  }
}

function loadLastAuthor(): string {
  try {
    return window.localStorage.getItem(AUTHOR_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function saveLastAuthor(author: string): void {
  try {
    if (author.trim()) window.localStorage.setItem(AUTHOR_STORAGE_KEY, author.trim())
  } catch {
    // Ignore storage errors.
  }
}

export function mergeImportedAnnotations(
  existing: readonly ShowcaseAnnotation[],
  payload: unknown,
): { merged: ShowcaseAnnotation[]; added: number; skipped: number } {
  const list = Array.isArray(payload)
    ? payload
    : (payload && typeof payload === 'object' && Array.isArray((payload as { annotations?: unknown }).annotations))
      ? (payload as { annotations: unknown[] }).annotations
      : null
  if (!list) {
    throw new Error('JSON 格式无效：需要批注数组或包含 annotations 数组的对象。')
  }
  const seen = new Set(existing.map(item => item.id))
  const usedSeq = new Set(existing.map(item => item.seq))
  let nextSeq = existing.reduce((max, item) => Math.max(max, item.seq), 0) + 1
  const appended: ShowcaseAnnotation[] = []
  let skipped = 0
  for (const raw of list) {
    const normalized = normalizeRecord(raw, nextSeq)
    if (!normalized) {
      skipped += 1
      continue
    }
    if (seen.has(normalized.id)) {
      skipped += 1
      continue
    }
    seen.add(normalized.id)
    if (usedSeq.has(normalized.seq)) {
      normalized.seq = nextSeq
    }
    usedSeq.add(normalized.seq)
    nextSeq = Math.max(nextSeq + 1, normalized.seq + 1)
    appended.push(normalized)
  }
  return {
    merged: [...existing, ...appended],
    added: appended.length,
    skipped,
  }
}

export function formatAnnotationsMarkdown(items: readonly ShowcaseAnnotation[]): string {
  if (items.length === 0) {
    return '# 设计系统评审批注\n\n暂无批注。'
  }
  const unresolved = items.filter(item => !item.resolved).length
  const resolved = items.length - unresolved
  const byPage = new Map<PageKey, ShowcaseAnnotation[]>()
  for (const item of items) {
    const bucket = byPage.get(item.page) ?? []
    bucket.push(item)
    byPage.set(item.page, bucket)
  }
  const lines: string[] = [
    '# 设计系统评审批注',
    '',
    `共 ${items.length} 条（未解决 ${unresolved} 条 / 已解决 ${resolved} 条）`,
  ]
  for (const [page, list] of byPage) {
    lines.push('', `## ${pageDef(page).label} (${page})`, '')
    for (const item of list) {
      const box = item.resolved ? '[x]' : '[ ]'
      const authorPart = item.author ? ` · 评审人：${item.author}` : ''
      lines.push(`- ${box} **#${item.seq} [${categoryLabel(item.category)}]** ${item.section} (${item.xPct}%, ${item.yPct}%)${authorPart}`)
      lines.push(`  ${item.content.replace(/\n+/g, '\n  ')}`)
    }
  }
  return lines.join('\n')
}

function cleanLabel(text: string | null | undefined): string {
  const trimmed = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!trimmed) return ''
  return trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed
}

export function detectNearestSection(
  container: HTMLElement | null,
  clientX: number,
  clientY: number,
  fallbackLabel: string,
): string {
  if (!container) return fallbackLabel

  if (typeof document.elementsFromPoint === 'function') {
    try {
      const hitElements = document.elementsFromPoint(clientX, clientY)
      for (const el of hitElements) {
        if (!container.contains(el)) continue
        if (el.closest('.sw-ann-overlay')) continue
        const card = el.closest('[data-slot="data-card"]')
        if (card && container.contains(card)) {
          const title = cleanLabel(card.querySelector('.sw-data-card-title, h2, h3')?.textContent)
          if (title) return title
        }
        const landmark = el.closest('section[aria-label], [role="region"][aria-label], article[aria-label]')
        if (landmark && container.contains(landmark)) {
          const label = cleanLabel(landmark.getAttribute('aria-label'))
          if (label) return label
        }
      }
    } catch {
      // Fallback below when elementsFromPoint is unavailable.
    }
  }

  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>('h2, h3, .sw-data-card-title, section[aria-label], [role="region"][aria-label]'),
  )
  let bestAbove: { top: number; text: string } | null = null
  let firstText = ''
  for (const node of candidates) {
    if (node.closest('.sw-ann-overlay')) continue
    const label = cleanLabel(node.getAttribute('aria-label') || node.textContent)
    if (!label) continue
    if (!firstText) firstText = label
    const rect = node.getBoundingClientRect()
    if (rect.height === 0 && rect.width === 0) continue
    if (rect.top <= clientY + 8) {
      if (!bestAbove || rect.top >= bestAbove.top) {
        bestAbove = { top: rect.top, text: label }
      }
    }
  }
  return bestAbove?.text || firstText || fallbackLabel
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'))
}

type ActiveEditor =
  | { mode: 'create'; page: PageKey; section: string; xPct: number; yPct: number }
  | { mode: 'edit'; id: string }

interface AnnotationContextValue {
  annotations: ShowcaseAnnotation[]
  currentPage: PageKey
  annotating: boolean
  setAnnotating(next: boolean): void
  drawerOpen: boolean
  setDrawerOpen(next: boolean): void
  pinsVisible: boolean
  setPinsVisible(next: boolean): void
  highlightedId: string | null
  activeEditor: ActiveEditor | null
  setActiveEditor(next: ActiveEditor | null): void
  lastAuthor: string
  syncNavigation(page: PageKey, open: (next: PageKey, link?: LinkOptions) => void): void
  createAnnotation(input: {
    page: PageKey
    section: string
    xPct: number
    yPct: number
    content: string
    category: AnnotationCategory
    author: string
  }): ShowcaseAnnotation
  updateAnnotation(id: string, patch: Partial<Pick<ShowcaseAnnotation, 'content' | 'category' | 'author' | 'resolved'>>): void
  deleteAnnotation(id: string): void
  importAnnotations(payload: unknown): { added: number; skipped: number }
  focusAnnotation(item: ShowcaseAnnotation): void
  unresolvedCount: number
}

const AnnotationContext = React.createContext<AnnotationContextValue | null>(null)

export function useAnnotations(): AnnotationContextValue | null {
  return React.useContext(AnnotationContext)
}

export function AnnotationProvider({
  initialPage = 'foundation',
  children,
}: React.PropsWithChildren<{ initialPage?: PageKey }>) {
  const [annotations, setAnnotations] = React.useState<ShowcaseAnnotation[]>(() => loadAnnotationsFromStorage())
  const [currentPage, setCurrentPage] = React.useState<PageKey>(initialPage)
  const [annotating, setAnnotatingState] = React.useState(false)
  const [drawerOpen, setDrawerOpen] = React.useState(false)
  const [pinsVisible, setPinsVisible] = React.useState(true)
  const [highlightedId, setHighlightedId] = React.useState<string | null>(null)
  const [activeEditor, setActiveEditor] = React.useState<ActiveEditor | null>(null)
  const [lastAuthor, setLastAuthor] = React.useState<string>(() => loadLastAuthor())

  const annotationsRef = React.useRef(annotations)
  annotationsRef.current = annotations
  const openPageRef = React.useRef<(next: PageKey, link?: LinkOptions) => void>(() => {})
  const highlightTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    saveAnnotationsToStorage(annotations)
  }, [annotations])

  React.useEffect(() => () => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
  }, [])

  const setAnnotating = React.useCallback((next: boolean) => {
    setAnnotatingState(next)
    if (next) setPinsVisible(true)
    if (!next) {
      setActiveEditor(current => (current?.mode === 'create' ? null : current))
    }
  }, [])

  const syncNavigation = React.useCallback((page: PageKey, open: (next: PageKey, link?: LinkOptions) => void) => {
    openPageRef.current = open
    setCurrentPage(prev => (prev === page ? prev : page))
  }, [])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        if (activeEditor) {
          event.preventDefault()
          setActiveEditor(null)
          return
        }
        if (annotating) {
          event.preventDefault()
          setAnnotating(false)
          return
        }
        if (drawerOpen) {
          event.preventDefault()
          setDrawerOpen(false)
        }
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if ((event.key === 'c' || event.key === 'C') && !isEditableTarget(event.target)) {
        event.preventDefault()
        setAnnotating(!annotating)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [activeEditor, annotating, drawerOpen, setAnnotating])

  const createAnnotation = React.useCallback((input: {
    page: PageKey
    section: string
    xPct: number
    yPct: number
    content: string
    category: AnnotationCategory
    author: string
  }) => {
    const now = new Date().toISOString()
    const trimmedAuthor = input.author.trim()
    if (trimmedAuthor) {
      setLastAuthor(trimmedAuthor)
      saveLastAuthor(trimmedAuthor)
    }
    let created!: ShowcaseAnnotation
    setAnnotations(prev => {
      const nextSeq = prev.reduce((max, item) => Math.max(max, item.seq), 0) + 1
      created = {
        id: createAnnotationId(),
        seq: nextSeq,
        page: input.page,
        section: input.section.trim() || pageDef(input.page).label,
        xPct: clampPct(input.xPct),
        yPct: clampPct(input.yPct),
        content: input.content.trim(),
        category: input.category,
        author: trimmedAuthor,
        resolved: false,
        createdAt: now,
        updatedAt: now,
      }
      return [...prev, created]
    })
    return created
  }, [])

  const updateAnnotation = React.useCallback((
    id: string,
    patch: Partial<Pick<ShowcaseAnnotation, 'content' | 'category' | 'author' | 'resolved'>>,
  ) => {
    if (typeof patch.author === 'string' && patch.author.trim()) {
      setLastAuthor(patch.author.trim())
      saveLastAuthor(patch.author.trim())
    }
    const now = new Date().toISOString()
    setAnnotations(prev => prev.map(item => {
      if (item.id !== id) return item
      return {
        ...item,
        ...(patch.content !== undefined ? { content: patch.content.trim() } : {}),
        ...(patch.category !== undefined ? { category: patch.category } : {}),
        ...(patch.author !== undefined ? { author: patch.author.trim() } : {}),
        ...(patch.resolved !== undefined ? { resolved: patch.resolved } : {}),
        updatedAt: now,
      }
    }))
  }, [])

  const deleteAnnotation = React.useCallback((id: string) => {
    setAnnotations(prev => prev.filter(item => item.id !== id))
    setActiveEditor(current => (current?.mode === 'edit' && current.id === id ? null : current))
    setHighlightedId(current => (current === id ? null : current))
  }, [])

  const importAnnotations = React.useCallback((payload: unknown) => {
    const result = mergeImportedAnnotations(annotationsRef.current, payload)
    annotationsRef.current = result.merged
    setAnnotations(result.merged)
    return { added: result.added, skipped: result.skipped }
  }, [])

  const focusAnnotation = React.useCallback((item: ShowcaseAnnotation) => {
    setPinsVisible(true)
    setActiveEditor(null)
    if (item.page !== currentPage) {
      openPageRef.current(item.page)
    }
    setHighlightedId(item.id)
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => setHighlightedId(null), 2600)
    requestAnimationFrame(() => {
      const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(item.id)
        : item.id.replace(/["\\]/g, '\\$&')
      const pinEl = document.querySelector<HTMLElement>(`[data-ann-pin-id="${escapedId}"]`)
      pinEl?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    })
  }, [currentPage])

  const unresolvedCount = React.useMemo(
    () => annotations.filter(item => !item.resolved).length,
    [annotations],
  )

  const value = React.useMemo<AnnotationContextValue>(() => ({
    annotations,
    currentPage,
    annotating,
    setAnnotating,
    drawerOpen,
    setDrawerOpen,
    pinsVisible,
    setPinsVisible,
    highlightedId,
    activeEditor,
    setActiveEditor,
    lastAuthor,
    syncNavigation,
    createAnnotation,
    updateAnnotation,
    deleteAnnotation,
    importAnnotations,
    focusAnnotation,
    unresolvedCount,
  }), [
    annotations,
    currentPage,
    annotating,
    setAnnotating,
    drawerOpen,
    pinsVisible,
    highlightedId,
    activeEditor,
    lastAuthor,
    syncNavigation,
    createAnnotation,
    updateAnnotation,
    deleteAnnotation,
    importAnnotations,
    focusAnnotation,
    unresolvedCount,
  ])

  return <AnnotationContext.Provider value={value}>{children}</AnnotationContext.Provider>
}

export function AnnotationHeaderActions() {
  const ctx = useAnnotations()
  if (!ctx) return null
  const {
    annotating,
    setAnnotating,
    drawerOpen,
    setDrawerOpen,
    pinsVisible,
    setPinsVisible,
    annotations,
    unresolvedCount,
  } = ctx

  return <div className="sw-ann-header-tools" role="group" aria-label="批注工具">
    <Button
      size="sm"
      variant={annotating ? 'default' : 'outline'}
      className="sw-ann-toggle-btn"
      data-active={annotating ? 'true' : undefined}
      aria-pressed={annotating}
      onClick={() => setAnnotating(!annotating)}
    >
      <MessageSquarePlus size={14} aria-hidden />
      <span>{annotating ? '退出批注 (Esc)' : '开启批注 (C)'}</span>
    </Button>
    {annotations.length > 0 && (
      <Button
        size="icon-sm"
        variant="outline"
        aria-label={pinsVisible ? '隐藏插针' : '显示插针'}
        aria-pressed={!pinsVisible}
        title={pinsVisible ? '隐藏插针' : '显示插针'}
        onClick={() => setPinsVisible(!pinsVisible)}
      >
        {pinsVisible ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
      </Button>
    )}
    <Button
      size="sm"
      variant="outline"
      aria-expanded={drawerOpen}
      onClick={() => setDrawerOpen(!drawerOpen)}
    >
      <ClipboardList size={14} aria-hidden />
      <span>批注清单</span>
      {unresolvedCount > 0 && (
        <span className="sw-ann-count-badge" aria-label={`未解决 ${unresolvedCount} 条`}>
          {unresolvedCount}
        </span>
      )}
    </Button>
  </div>
}

export function AnnotationBanner() {
  const ctx = useAnnotations()
  if (!ctx || !ctx.annotating) return null

  return <div className="sw-ann-banner" role="status" aria-live="polite">
    <span className="sw-ann-banner-main">
      <span className="sw-ann-banner-dot" aria-hidden />
      <span>批注模式已开启：点击下方画布任意位置落下插针，按 <kbd>Esc</kbd> 退出。</span>
    </span>
    <Button size="sm" variant="ghost" onClick={() => ctx.setAnnotating(false)}>
      <X size={13} aria-hidden />
      退出批注
    </Button>
  </div>
}

function PinEditorPopover({
  editor,
  existing,
}: {
  editor: ActiveEditor
  existing?: ShowcaseAnnotation
}) {
  const ctx = useAnnotations()!
  const [content, setContent] = React.useState(existing?.content ?? '')
  const [category, setCategory] = React.useState<AnnotationCategory>(existing?.category ?? 'ux')
  const [author, setAuthor] = React.useState(existing?.author ?? ctx.lastAuthor)
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)

  React.useEffect(() => {
    setContent(existing?.content ?? '')
    setCategory(existing?.category ?? 'ux')
    setAuthor(existing?.author ?? ctx.lastAuthor)
  }, [existing?.id, editor.mode, ctx.lastAuthor])

  React.useEffect(() => {
    textareaRef.current?.focus()
  }, [editor])

  const xPct = existing ? existing.xPct : (editor.mode === 'create' ? editor.xPct : 50)
  const yPct = existing ? existing.yPct : (editor.mode === 'create' ? editor.yPct : 50)
  const page = existing ? existing.page : (editor.mode === 'create' ? editor.page : ctx.currentPage)
  const section = existing ? existing.section : (editor.mode === 'create' ? editor.section : pageDef(page).label)
  const align = xPct > 62 ? 'left' : 'right'

  function handleSave() {
    if (!content.trim()) return
    if (editor.mode === 'create') {
      ctx.createAnnotation({
        page: editor.page,
        section: editor.section,
        xPct: editor.xPct,
        yPct: editor.yPct,
        content,
        category,
        author,
      })
    } else if (existing) {
      ctx.updateAnnotation(existing.id, { content, category, author })
    }
    ctx.setActiveEditor(null)
  }

  return <div
    className="sw-ann-popover"
    role="dialog"
    aria-label={existing ? `编辑批注 #${existing.seq}` : '新建批注'}
    data-align={align}
    style={{ left: `${xPct}%`, top: `${yPct}%` }}
    onClick={event => event.stopPropagation()}
  >
    <div className="sw-ann-popover-head">
      <span className="sw-ann-popover-title">
        {existing ? `批注 #${existing.seq}` : '新建批注'}
      </span>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="关闭批注编辑"
        onClick={() => ctx.setActiveEditor(null)}
      >
        <X size={14} aria-hidden />
      </Button>
    </div>
    <div className="sw-ann-popover-meta" title={`${pageDef(page).label} · ${section} (${xPct}%, ${yPct}%)`}>
      {pageDef(page).label} · {section} ({xPct}%, {yPct}%)
    </div>
    <div className="sw-ann-cats" role="group" aria-label="批注标签">
      {ANNOTATION_CATEGORIES.map(item => (
        <button
          key={item.key}
          type="button"
          className="sw-ann-cat-btn"
          data-category={item.key}
          aria-pressed={category === item.key}
          onClick={() => setCategory(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
    <textarea
      ref={textareaRef}
      className="sw-ann-textarea"
      aria-label="批注内容"
      placeholder="输入设计评审意见…"
      value={content}
      onChange={event => setContent(event.target.value)}
      onKeyDown={event => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault()
          handleSave()
        }
      }}
    />
    <input
      type="text"
      className="sw-ann-input"
      aria-label="评审人署名"
      placeholder="评审人署名（可选）"
      value={author}
      onChange={event => setAuthor(event.target.value)}
    />
    <div className="sw-ann-popover-footer">
      {existing && (
        <>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              ctx.updateAnnotation(existing.id, { resolved: !existing.resolved })
              ctx.setActiveEditor(null)
            }}
          >
            {existing.resolved ? <RotateCcw size={13} aria-hidden /> : <Check size={13} aria-hidden />}
            {existing.resolved ? '重新打开' : '已解决'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`删除批注 #${existing.seq}`}
            onClick={() => ctx.deleteAnnotation(existing.id)}
          >
            <Trash2 size={13} aria-hidden />
            删除
          </Button>
        </>
      )}
      <div className="sw-ann-popover-actions">
        <Button size="sm" variant="ghost" onClick={() => ctx.setActiveEditor(null)}>
          取消
        </Button>
        <Button size="sm" disabled={!content.trim()} onClick={handleSave}>
          保存
        </Button>
      </div>
    </div>
  </div>
}

export function AnnotationCanvasOverlay({
  page,
  canvasRef,
}: {
  page: PageKey
  canvasRef: React.RefObject<HTMLElement | null>
}) {
  const ctx = useAnnotations()
  if (!ctx) return null

  const {
    annotations,
    annotating,
    pinsVisible,
    highlightedId,
    activeEditor,
    setActiveEditor,
  } = ctx

  const pageAnnotations = annotations.filter(item => item.page === page)
  const editingItem = activeEditor?.mode === 'edit'
    ? pageAnnotations.find(item => item.id === activeEditor.id)
    : undefined

  function handleOverlayClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!annotating) return
    if (event.target !== event.currentTarget) return
    const rect = event.currentTarget.getBoundingClientRect()
    const xPct = rect.width > 0 ? clampPct(((event.clientX - rect.left) / rect.width) * 100) : 50
    const yPct = rect.height > 0 ? clampPct(((event.clientY - rect.top) / rect.height) * 100) : 50
    const section = detectNearestSection(canvasRef.current, event.clientX, event.clientY, pageDef(page).label)
    setActiveEditor({ mode: 'create', page, section, xPct, yPct })
  }

  return <div
    className="sw-ann-overlay"
    data-annotating={annotating ? 'true' : undefined}
    data-testid="annotation-overlay"
    onClick={handleOverlayClick}
  >
    {pinsVisible && pageAnnotations.map(item => (
      <button
        key={item.id}
        type="button"
        className="sw-ann-pin"
        data-ann-pin-id={item.id}
        data-category={item.category}
        data-resolved={item.resolved ? 'true' : undefined}
        data-highlighted={highlightedId === item.id ? 'true' : undefined}
        style={{ left: `${item.xPct}%`, top: `${item.yPct}%` }}
        aria-label={`批注 #${item.seq}（${categoryLabel(item.category)}${item.resolved ? '，已解决' : ''}）：${item.content}`}
        title={`#${item.seq} [${categoryLabel(item.category)}] ${item.section}：${item.content}`}
        onClick={event => {
          event.stopPropagation()
          setActiveEditor({ mode: 'edit', id: item.id })
        }}
      >
        #{item.seq}
      </button>
    ))}

    {activeEditor?.mode === 'create' && activeEditor.page === page && (
      <>
        <span
          className="sw-ann-pin"
          data-draft="true"
          style={{ left: `${activeEditor.xPct}%`, top: `${activeEditor.yPct}%` }}
          aria-hidden
        >
          +
        </span>
        <PinEditorPopover editor={activeEditor} />
      </>
    )}

    {activeEditor?.mode === 'edit' && editingItem && (
      <PinEditorPopover editor={activeEditor} existing={editingItem} />
    )}
  </div>
}

export function AnnotationDrawer() {
  const ctx = useAnnotations()
  const [scope, setScope] = React.useState<'current' | 'all'>('all')
  const [status, setStatus] = React.useState<'open' | 'resolved' | 'all'>('open')
  const [feedback, setFeedback] = React.useState<{ text: string; tone: 'ok' | 'error' | 'info' } | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)

  if (!ctx || !ctx.drawerOpen) return null

  const {
    annotations,
    currentPage,
    highlightedId,
    setDrawerOpen,
    focusAnnotation,
    updateAnnotation,
    deleteAnnotation,
    importAnnotations,
  } = ctx

  const filtered = annotations.filter(item => {
    if (scope === 'current' && item.page !== currentPage) return false
    if (status === 'open' && item.resolved) return false
    if (status === 'resolved' && !item.resolved) return false
    return true
  })

  async function handleCopyMarkdown() {
    const md = formatAnnotationsMarkdown(annotations)
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      setFeedback({ text: '复制失败：当前环境不支持剪贴板写入。', tone: 'error' })
      return
    }
    try {
      await navigator.clipboard.writeText(md)
      setFeedback({ text: `已复制全部 ${annotations.length} 条批注（Markdown）。`, tone: 'ok' })
    } catch {
      setFeedback({ text: '复制失败：剪贴板权限被拒绝。', tone: 'error' })
    }
  }

  function handleExportJson() {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      annotations,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `design-showcase-annotations-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    setFeedback({ text: `已导出 ${annotations.length} 条批注 JSON。`, tone: 'ok' })
  }

  async function handleImportFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const parsed: unknown = JSON.parse(text)
      const { added, skipped } = importAnnotations(parsed)
      setFeedback({
        text: `已导入 ${added} 条批注${skipped > 0 ? `，跳过 ${skipped} 条重复或无效记录` : ''}。`,
        tone: 'ok',
      })
    } catch {
      setFeedback({ text: '导入失败：请选择有效的批注 JSON 文件。', tone: 'error' })
    }
  }

  return <aside
    className="sw-ann-drawer"
    role="dialog"
    aria-label="批注清单"
  >
    <div className="sw-ann-drawer-head">
      <h2 className="sw-ann-drawer-title">
        <ClipboardList size={16} aria-hidden />
        <span>批注清单</span>
        <span className="sw-ann-count-badge">{annotations.length}</span>
      </h2>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="关闭批注清单"
        onClick={() => setDrawerOpen(false)}
      >
        <X size={15} aria-hidden />
      </Button>
    </div>

    <div className="sw-ann-drawer-filters">
      <div className="sw-ann-seg-row">
        <div className="sw-ann-seg" role="group" aria-label="页面范围">
          <button
            type="button"
            className="sw-ann-seg-btn"
            aria-pressed={scope === 'current'}
            onClick={() => setScope('current')}
          >
            当前页面
          </button>
          <button
            type="button"
            className="sw-ann-seg-btn"
            aria-pressed={scope === 'all'}
            onClick={() => setScope('all')}
          >
            全部页面
          </button>
        </div>

        <div className="sw-ann-seg" role="group" aria-label="解决状态">
          <button
            type="button"
            className="sw-ann-seg-btn"
            aria-pressed={status === 'open'}
            onClick={() => setStatus('open')}
          >
            未解决
          </button>
          <button
            type="button"
            className="sw-ann-seg-btn"
            aria-pressed={status === 'resolved'}
            onClick={() => setStatus('resolved')}
          >
            已解决
          </button>
          <button
            type="button"
            className="sw-ann-seg-btn"
            aria-pressed={status === 'all'}
            onClick={() => setStatus('all')}
          >
            全部
          </button>
        </div>
      </div>
    </div>

    <div className="sw-ann-drawer-tools">
      <Button size="sm" variant="outline" onClick={handleCopyMarkdown}>
        <Copy size={13} aria-hidden />
        一键复制全部批注
      </Button>
      <Button size="sm" variant="outline" onClick={handleExportJson}>
        <Download size={13} aria-hidden />
        导出 JSON
      </Button>
      <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
        <Upload size={13} aria-hidden />
        导入 JSON
      </Button>
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        aria-label="导入批注 JSON 文件"
        className="sw-ann-sr-input"
        onChange={handleImportFile}
      />
      {feedback && (
        <div className="sw-ann-feedback" role="status" data-tone={feedback.tone}>
          {feedback.text}
        </div>
      )}
    </div>

    <ul className="sw-ann-list" aria-label="批注条目">
      {filtered.length === 0 ? (
        <li className="sw-ann-empty">
          当前筛选条件下暂无批注。开启批注模式后点击画布任意位置即可添加。
        </li>
      ) : filtered.map(item => (
        <li
          key={item.id}
          className="sw-ann-item"
          data-resolved={item.resolved ? 'true' : undefined}
          data-highlighted={highlightedId === item.id ? 'true' : undefined}
        >
          <button
            type="button"
            className="sw-ann-item-trigger"
            onClick={() => focusAnnotation(item)}
          >
            <div className="sw-ann-item-head">
              <span className="sw-ann-item-seq">#{item.seq}</span>
              <span className="sw-ann-item-tag" data-category={item.category}>
                {categoryLabel(item.category)}
              </span>
              <span className="sw-ann-item-status" data-resolved={item.resolved ? 'true' : undefined}>
                {item.resolved ? '已解决' : '未解决'}
              </span>
            </div>
            <div className="sw-ann-item-loc">
              {pageDef(item.page).label} · {item.section}
            </div>
            <p className="sw-ann-item-body">{item.content}</p>
          </button>
          <div className="sw-ann-item-foot">
            <span className="sw-ann-item-author">
              {item.author || '匿名评审'}
            </span>
            <div className="sw-ann-item-actions">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => updateAnnotation(item.id, { resolved: !item.resolved })}
              >
                {item.resolved ? <RotateCcw size={13} aria-hidden /> : <Check size={13} aria-hidden />}
                {item.resolved ? '重开' : '解决'}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`删除批注 #${item.seq}`}
                onClick={() => deleteAnnotation(item.id)}
              >
                <Trash2 size={13} aria-hidden />
              </Button>
            </div>
          </div>
        </li>
      ))}
    </ul>
  </aside>
}
