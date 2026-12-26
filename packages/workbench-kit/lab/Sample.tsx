import * as React from 'react'
import { DataCard, PageHeader, WorkbenchError, WorkbenchLoading, type PageHeaderProps } from '../src/patterns'
import { pageDef, pageHref, scenes, type PageKey, type LinkOptions, type SceneKey } from './navigation'

export interface Showcase {
  page?: PageKey
  /** The standalone lab has no page header of its own. */
  standalone: boolean
  /** Compact embedded mode for host shells that already provide navigation. */
  embedded?: boolean
  scene: SceneKey
  setScene(scene: SceneKey): void
  /** Loads for a moment, then shows the regular data. */
  retry(): void
  open(page: PageKey, link?: LinkOptions): void
  getParam(key: string): string | null
  setParam(key: string, value: string | null): void
}

// Examples also render on their own, without navigation or scenes.
export const ShowcaseContext = React.createContext<Showcase>({
  standalone: false, embedded: false, scene: 'normal', setScene() {}, retry() {}, open() {}, getParam: () => null, setParam() {},
})
export const useShowcase = () => React.useContext(ShowcaseContext)

/** Whether a click should stay in the page instead of opening a tab or window. */
export const isPlainClick = (event: React.MouseEvent) =>
  event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)

export function PageLink({ page, link, ...rest }: React.ComponentPropsWithoutRef<'a'> & {
  page: PageKey; link?: LinkOptions
}) {
  const { open } = useShowcase()
  return <a {...rest} href={pageHref(page, link)} onClick={event => {
    rest.onClick?.(event)
    if (!isPlainClick(event)) return
    event.preventDefault()
    open(page, link)
  }} />
}

export function Choice<Key extends string>({ label, items, value, onChange }: {
  label: string
  items: readonly { key: Key; label: string }[]
  value: Key
  onChange(key: Key): void
}) {
  const name = React.useId()
  return <div className="lab-choice" role="radiogroup" aria-label={label}>
    {items.map(item => <label key={item.key}>
      <input type="radio" name={name} value={item.key} checked={item.key === value}
        onChange={() => onChange(item.key)} />
      {item.label}
    </label>)}
  </div>
}

const hints: Partial<Record<PageKey, string>> = {
  collection: '抽屉里已有未保存的指标。按 ↑↓ 换项目，或按 Esc 关闭，都会先询问。',
  lines: '改动明细后保存，第一次会失败并保留草稿，再次保存即可成功。',
  record: '点「记跟进」填写后保存，第一次会失败并保留草稿，再次保存即可成功。',
}

/** Switches the example below between its states. Part of the lab, not of the components. */
export function SceneBar() {
  const { page, embedded, scene, setScene, getParam } = useShowcase()
  const keys = page && pageDef(page).scenes
  if (!keys) return null
  const isCatalog = page === 'collection'
    && (getParam('view') === 'catalog' || getParam('page') === 'catalog' || getParam('section') === 'catalog')
  const hint = scene === 'draft'
    ? (isCatalog ? '带左侧目录形态以只读目录检索为主，切回「常规台账」可体验未保存草稿拦截。' : hints[page])
    : undefined
  return <div
    className={embedded ? 'lab-scenes lab-scenes-embedded' : 'lab-scenes'}
    data-embedded={embedded ? 'true' : undefined}
  >
    <span aria-hidden>场景</span>
    <Choice label="场景" items={keys.map(key => ({ key, label: scenes[key] }))} value={scene} onChange={setScene} />
    {hint && <span className="lab-note">{hint}</span>}
  </div>
}

export function SampleHeader(props: PageHeaderProps) {
  const { standalone } = useShowcase()
  return <>
    {standalone ? <PageHeader {...props} /> : <div className="sw-showcase-heading">
      <div>
        <div className="lab-row"><h2>{props.title}</h2>{props.badge}</div>
        {props.description && <p>{props.description}</p>}
      </div>
      {props.actions ?? props.primaryAction}
    </div>}
    <SceneBar />
  </>
}

/** Stands in for a component that leaves loading and errors to its page. */
export function SceneState({ name, children }: React.PropsWithChildren<{ name: string }>) {
  const { scene, retry } = useShowcase()
  if (scene === 'loading') return <DataCard><WorkbenchLoading message={`正在读取${name}…`} /></DataCard>
  if (scene === 'error') {
    return <DataCard><WorkbenchError message={`${name}读取失败，请重试。`} retryLabel="重试" onRetry={retry} /></DataCard>
  }
  return <>{children}</>
}

/** Fails the first time in the draft scene, to show that the input survives. */
export function useSave() {
  const { scene } = useShowcase()
  const failed = React.useRef(false)
  return async () => {
    await new Promise(resolve => setTimeout(resolve, scene === 'draft' ? 400 : 0))
    if (scene !== 'draft' || failed.current) return
    failed.current = true
    throw new Error('示例保存失败')
  }
}
