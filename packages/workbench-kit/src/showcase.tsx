import * as React from 'react'
import {
  AnnotationBanner,
  AnnotationDrawer,
  AnnotationHeaderActions,
  AnnotationProvider,
} from '../lab/Annotations'
import { Gallery } from '../lab/Gallery'
import { useNavigation, type PageKey } from '../lab/navigation'
import { WorkbenchPage, WorkbenchPageHeader } from './patterns'

const EMBEDDED_SECTION_TITLES: Record<PageKey, string> = {
  foundation: '基础控件',
  collection: '数据视图',
  feed: '信息流',
  metrics: '指标与对比',
  standards: '规范与能力',
  record: '页面样板',
  triage: '页面样板',
  lines: '页面样板',
  relations: '页面样板',
}

export interface DesignShowcaseViewProps {
  locale?: string
  /** Shown until the address names a component. `samples` is the former name of the first view. */
  initialTab?: PageKey | 'samples'
  /** Compact embedded mode for host shells that already render top-level navigation. Defaults to false. */
  embedded?: boolean
}

function EmbeddedShowcaseHeader({ initialPage }: { initialPage: PageKey }) {
  const { page } = useNavigation(initialPage)
  return <header className="sw-showcase-embedded-header" data-slot="showcase-embedded-header">
    <h1 className="sw-showcase-embedded-title">{EMBEDDED_SECTION_TITLES[page]}</h1>
    <div className="sw-showcase-embedded-actions">
      <AnnotationHeaderActions />
    </div>
  </header>
}

export function DesignShowcaseView({
  locale = 'zh-CN',
  initialTab = 'foundation',
  embedded = false,
}: DesignShowcaseViewProps) {
  const initialPage: PageKey = initialTab === 'samples' ? 'collection' : initialTab
  return <AnnotationProvider initialPage={initialPage}>
    <WorkbenchPage
      className={embedded ? 'sw-showcase sw-showcase-embedded' : 'sw-showcase'}
      data-embedded={embedded ? 'true' : undefined}
      lang={locale}
    >
      {embedded ? (
        <EmbeddedShowcaseHeader initialPage={initialPage} />
      ) : (
        <WorkbenchPageHeader
          title="设计系统"
          description="CBS 全司统一设计系统：开源技术底座、单点设计令牌、交互规范与活组件库，适用于 CBS 各业务工作台及公司其他独立 Web 应用。"
          actions={<AnnotationHeaderActions />}
        />
      )}
      <AnnotationBanner />
      <Gallery initialPage={initialPage} embedded={embedded} />
      <AnnotationDrawer />
    </WorkbenchPage>
  </AnnotationProvider>
}

export default DesignShowcaseView
