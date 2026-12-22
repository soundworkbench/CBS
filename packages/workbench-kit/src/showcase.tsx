import * as React from 'react'
import { Gallery, sections, type SectionKey, type ViewKey } from '../lab/Gallery'
import { PageTabs, WorkbenchPage, WorkbenchPageHeader, WorkbenchTabs } from './patterns'

const densities = [{ key: 'comfortable', label: '常规' }, { key: 'compact', label: '紧凑' }] as const
type Density = typeof densities[number]['key']

export interface DesignShowcaseViewProps {
  locale?: string
  initialTab?: SectionKey
}

export function DesignShowcaseView({ locale = 'zh-CN', initialTab = 'foundation' }: DesignShowcaseViewProps) {
  const [section, setSection] = React.useState<SectionKey>(initialTab)
  const [view, setView] = React.useState<ViewKey>('collection')
  const [density, setDensity] = React.useState<Density>('comfortable')

  return <WorkbenchPage className="sw-showcase" lang={locale} data-density={density}>
    <WorkbenchPageHeader title="设计组件" description="全司共用的 UI 规范与活组件库。可直接试用控件，或在通用视图中体验完整交互。"
      actions={<WorkbenchTabs<Density> label="密度" items={densities} value={density} onChange={setDensity} />} />
    <PageTabs<SectionKey> label="设计组件" items={sections} value={section} onChange={setSection}>
      <div className="sw-showcase-content">
        <Gallery section={section} view={view} onViewChange={next => { setView(next); setSection('samples') }} />
      </div>
    </PageTabs>
  </WorkbenchPage>
}

export default DesignShowcaseView
