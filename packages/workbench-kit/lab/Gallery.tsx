import * as React from 'react'
import { WorkbenchTabs } from '../src/patterns'
import { AcousticQuote } from './AcousticQuote'
import { AcousticReview } from './AcousticReview'
import { CatalogTree } from './CatalogTree'
import { Dashboard } from './Dashboard'
import { Foundation } from './Foundation'
import { Ledger } from './Ledger'
import { Pipeline } from './Pipeline'
import { Capabilities, Guidelines } from './Standards'

export const sections = [
  { key: 'foundation', label: '基础控件' },
  { key: 'samples', label: '通用视图' },
  { key: 'guidelines', label: '交互规范' },
  { key: 'capabilities', label: '共享能力' },
] as const
export const views = [
  { key: 'collection', label: '数据集合' },
  { key: 'tree', label: '层级树表' },
  { key: 'board', label: '状态看板' },
  { key: 'metrics', label: '甘特与指标' },
  { key: 'compare', label: '对比与分诊' },
  { key: 'quote', label: '报价与图谱' },
] as const

export type SectionKey = typeof sections[number]['key']
export type ViewKey = typeof views[number]['key']

const content: Record<ViewKey, React.ComponentType> = {
  collection: Ledger, tree: CatalogTree, board: Pipeline, metrics: Dashboard, compare: AcousticReview, quote: AcousticQuote,
}

/** Shared by the standalone lab and the in-app showcase, so both keep the same navigation. */
export function Gallery({ section, view, onViewChange }: {
  section: SectionKey
  view: ViewKey
  onViewChange(view: ViewKey): void
}) {
  const [showCards, setShowCards] = React.useState(false)
  // A pending item links to its card. Any other navigation starts from the list.
  React.useEffect(() => { if (section !== 'samples' || view !== 'collection') setShowCards(false) }, [section, view])

  if (section === 'foundation') {
    return <Foundation onOpenCatalog={() => { setShowCards(true); onViewChange('collection') }} />
  }
  if (section === 'guidelines') return <Guidelines />
  if (section === 'capabilities') return <Capabilities />
  const View = content[view]
  return <>
    <div className="lab-views"><WorkbenchTabs label="通用视图" items={views} value={view} onChange={onViewChange} /></div>
    {view === 'collection' ? <Ledger initialView={showCards ? 'cards' : 'list'} /> : <View />}
  </>
}
