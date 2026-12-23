import * as React from 'react'
import { Gallery } from '../lab/Gallery'
import { type PageKey } from '../lab/navigation'
import { WorkbenchPage, WorkbenchPageHeader } from './patterns'

export interface DesignShowcaseViewProps {
  locale?: string
  /** Shown until the address names a component. `samples` is the former name of the first view. */
  initialTab?: PageKey | 'samples'
}

export function DesignShowcaseView({ locale = 'zh-CN', initialTab = 'foundation' }: DesignShowcaseViewProps) {
  return <WorkbenchPage className="sw-showcase" lang={locale}>
    <WorkbenchPageHeader title="设计组件" description="全司共用的 UI 规范与活组件库。每个组件有独立链接，可直接试用并切换各种状态。" />
    <Gallery initialPage={initialTab === 'samples' ? 'collection' : initialTab} />
  </WorkbenchPage>
}

export default DesignShowcaseView
