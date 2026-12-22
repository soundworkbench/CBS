import * as React from 'react'
import { ArrowLeft, ChevronDown, ChevronRight, ChevronLeft } from 'lucide-react'
import { Button } from './controls'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './interaction'

export interface RecordDetailTab {
  id: string
  label: string
  count?: number
  content: React.ReactNode
}

export interface RecordDetailLayoutProps {
  code: string
  title: string
  subtitle?: React.ReactNode
  status?: React.ReactNode
  metric?: React.ReactNode
  actions?: React.ReactNode
  onBack(): void
  backLabel?: string
  properties?: readonly { id: string; title: string; content: React.ReactNode }[]
  tabs: readonly RecordDetailTab[]
  activeTab?: string
  onTabChange?(id: string): void
  composer?: React.ReactNode
  related: React.ReactNode
  alertCount?: number
}

export function RecordDetailLayout({
  code, title, subtitle, status, metric, actions, onBack, backLabel = '返回',
  properties, tabs, activeTab, onTabChange, composer, related, alertCount = 0,
}: RecordDetailLayoutProps) {
  const [expanded, setExpanded] = React.useState(true)
  const [localTab, setLocalTab] = React.useState(tabs[0]?.id)
  const selected = tabs.find(tab => tab.id === (activeTab ?? localTab)) ?? tabs[0]
  const relatedId = React.useId()
  const titleId = React.useId()

  return <article data-slot="record-detail-layout" className="sw-rc-detail" aria-labelledby={titleId}>
    <div className="sw-rc-columns" data-expanded={expanded}>
      <section className="sw-rc-detail-summary" aria-label="对象摘要">
        <div className="sw-rc-identity">
          <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft size={15} aria-hidden />{backLabel}</Button>
          <code translate="no">{code}</code>
        </div>
        <header>
          <h2 id={titleId}>{title}</h2>
          {subtitle && <div className="sw-rc-subtitle">{subtitle}</div>}
        </header>
        <div className="sw-rc-highlight">{status}<strong>{metric}</strong></div>
        {actions && <div className="sw-rc-quick-actions" role="group" aria-label="快捷操作">{actions}</div>}
        {properties?.map(section => <details key={section.id} open>
          <summary>{section.title}<ChevronDown size={15} aria-hidden /></summary>
          {section.content}
        </details>)}
      </section>

      <Tabs className="sw-rc-activity" value={selected?.id ?? ''} onValueChange={id => {
        setLocalTab(id)
        onTabChange?.(id)
      }}>
        {selected && <TabsList aria-label="活动筛选">
          {tabs.map(({ id, label, count }) => <TabsTrigger key={id} value={id}
            onClick={event => {
              if (!event.detail && id !== selected.id) event.currentTarget.focus()
            }}>
            {label}{count != null && <span>{count}</span>}
          </TabsTrigger>)}
        </TabsList>}
        {composer}
        {tabs.map(tab => <TabsContent key={tab.id} value={tab.id}>{tab.content}</TabsContent>)}
      </Tabs>

      <aside className="sw-rc-associations" aria-label="关联对象">
        <div className="sw-rc-panel-head">
          <h3>关联对象</h3>
          {alertCount > 0 && <span aria-label={`${alertCount} 项异常`}>{alertCount}</span>}
          <Button size="icon-sm" variant="ghost" aria-expanded={expanded} aria-controls={relatedId}
            aria-label={expanded ? '收起关联对象' : '展开关联对象'} onClick={() => setExpanded(!expanded)}>
            {expanded ? <ChevronRight size={16} aria-hidden /> : <ChevronLeft size={16} aria-hidden />}
          </Button>
        </div>
        <div id={relatedId} hidden={!expanded}>{related}</div>
      </aside>
    </div>
  </article>
}
