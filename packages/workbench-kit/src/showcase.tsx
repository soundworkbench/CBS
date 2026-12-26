import * as React from 'react'
import {
  AnnotationBanner,
  AnnotationDrawer,
  AnnotationHeaderActions,
  AnnotationProvider,
  useAnnotations,
} from '../lab/Annotations'
import { Gallery, templatePages } from '../lab/Gallery'
import { pageDef, type PageKey } from '../lab/navigation'
import { WorkbenchPage, WorkbenchPageHeader } from './patterns'

export interface DesignShowcaseViewProps {
  locale?: string
  /** The host workspace supplies the main menu. */
  embedded?: boolean
  /** Shown until the address names a component. `samples` is the former name of the first view. */
  initialTab?: PageKey | 'samples'
}

function ShowcaseHeader({ embedded }: { embedded: boolean }) {
  const { currentPage } = useAnnotations()!
  const title = templatePages.includes(currentPage) ? '页面样板' : pageDef(currentPage).label
  return <WorkbenchPageHeader
    title={embedded ? title : '设计系统'}
    description={embedded ? undefined : 'CBS 全司统一设计系统：开源技术底座、单点设计令牌、交互规范与活组件库，适用于 CBS 各业务工作台及公司其他独立 Web 应用。'}
    actions={<AnnotationHeaderActions />}
  />
}

export function DesignShowcaseView({ locale = 'zh-CN', initialTab = 'foundation', embedded = true }: DesignShowcaseViewProps) {
  const initialPage: PageKey = initialTab === 'samples' ? 'collection' : initialTab
  return <AnnotationProvider initialPage={initialPage}>
    <WorkbenchPage className="sw-showcase" lang={locale} data-embedded={embedded || undefined}>
      <ShowcaseHeader embedded={embedded} />
      <AnnotationBanner />
      <Gallery initialPage={initialPage} embedded={embedded} />
      <AnnotationDrawer />
    </WorkbenchPage>
  </AnnotationProvider>
}

export default DesignShowcaseView
