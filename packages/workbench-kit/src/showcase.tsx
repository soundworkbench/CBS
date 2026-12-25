import * as React from 'react'
import {
  AnnotationBanner,
  AnnotationDrawer,
  AnnotationHeaderActions,
  AnnotationProvider,
} from '../lab/Annotations'
import { Gallery } from '../lab/Gallery'
import { type PageKey } from '../lab/navigation'
import { WorkbenchPage, WorkbenchPageHeader } from './patterns'

export interface DesignShowcaseViewProps {
  locale?: string
  /** Shown until the address names a component. `samples` is the former name of the first view. */
  initialTab?: PageKey | 'samples'
}

export function DesignShowcaseView({ locale = 'zh-CN', initialTab = 'foundation' }: DesignShowcaseViewProps) {
  const initialPage: PageKey = initialTab === 'samples' ? 'collection' : initialTab
  return <AnnotationProvider initialPage={initialPage}>
    <WorkbenchPage className="sw-showcase" lang={locale}>
      <WorkbenchPageHeader
        title="设计系统"
        description="CBS 全司统一设计系统：开源技术底座、单点设计令牌、交互规范与活组件库，适用于 CBS 各业务工作台及公司其他独立 Web 应用。"
        actions={<AnnotationHeaderActions />}
      />
      <AnnotationBanner />
      <Gallery initialPage={initialPage} />
      <AnnotationDrawer />
    </WorkbenchPage>
  </AnnotationProvider>
}

export default DesignShowcaseView
