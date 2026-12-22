import * as React from 'react'
import { WorkbenchPage, WorkbenchTabs } from '../src/patterns'
import { Blocks } from '../src/shared-icons'
import { LabQuery } from './Sample'
import { Foundation } from './Foundation'
import { AcousticReview } from './AcousticReview'
import { AcousticQuote } from './AcousticQuote'
import { Ledger } from './Ledger'
import { Pipeline } from './Pipeline'
import { Dashboard } from './Dashboard'

const pages = [
  { key: 'foundation', label: '基础组件', View: Foundation },
  { key: 'sample-a', label: 'A · 项目台账', View: Ledger },
  { key: 'sample-b', label: 'B · 商机看板', View: Pipeline },
  { key: 'sample-c', label: 'C · 经营驾驶舱', View: Dashboard },
] as const
const themes = [{ key: 'light', label: '浅色' }, { key: 'dark', label: '深色' }] as const
const densities = [{ key: 'comfortable', label: '常规' }, { key: 'compact', label: '紧凑' }] as const

const labQuery = {
  get: (key: string) => new URLSearchParams(location.search).get(key),
  set(key: string, value: string | null) {
    const url = new URL(location.href)
    if (value === null) url.searchParams.delete(key)
    else url.searchParams.set(key, value)
    history.replaceState(history.state, '', url)
  },
  catalogPath() {
    const catalog = new URLSearchParams(location.search)
    catalog.set('page', 'sample-a')
    catalog.set('view', 'card')
    return `?${catalog}`
  },
}

function initialSettings() {
  const params = new URLSearchParams(location.search)
  return {
    page: pages.find(item => item.key === params.get('page'))?.key ??
      (params.get('view') === 'tree' ? 'sample-a' : params.get('detail') === '3col' ? 'sample-b' : 'foundation'),
    theme: themes.find(item => item.key === params.get('theme'))?.key ?? 'light',
    density: densities.find(item => item.key === params.get('density'))?.key ?? 'comfortable',
  }
}

export function Lab() {
  const [settings, setSettings] = React.useState(initialSettings)
  const { page, theme, density } = settings
  const { View } = pages.find(item => item.key === page)!

  React.useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.classList.toggle('dark', theme === 'dark')
    root.dataset.density = density
    const url = new URL(location.href)
    url.searchParams.set('page', page)
    url.searchParams.set('theme', theme)
    url.searchParams.set('density', density)
    history.replaceState(history.state, '', url)
  }, [page, theme, density])

  return <>
    <a className="lab-skip" href="#content">跳至样例</a>
    <header className="lab-bar">
      <div className="lab-width lab-tools">
        <strong className="lab-brand"><Blocks size={20} aria-hidden />共享组件实验室</strong>
        <WorkbenchTabs label="实验室页面" items={pages} value={page}
          onChange={page => setSettings({ ...settings, page })} />
        <div className="lab-row lab-preferences">
          <WorkbenchTabs label="主题" items={themes} value={theme}
            onChange={theme => setSettings({ ...settings, theme })} />
          <WorkbenchTabs label="密度" items={densities} value={density}
            onChange={density => setSettings({ ...settings, density })} />
        </div>
      </div>
    </header>
    <WorkbenchPage as="main" className="lab-width" id="content" tabIndex={-1}>
      <LabQuery.Provider value={labQuery}>
        <View />
        {page === 'foundation' && <AcousticReview />}
        {page === 'foundation' && <AcousticQuote />}
      </LabQuery.Provider>
    </WorkbenchPage>
  </>
}
