import * as React from 'react'
import { WorkbenchPage, WorkbenchTabs } from '../src/patterns'
import { Blocks } from '../src/shared-icons'
import { Gallery, sections, views, type SectionKey, type ViewKey } from './Gallery'
import { LabQuery } from './Sample'

const themes = [{ key: 'light', label: '浅色' }, { key: 'dark', label: '深色' }] as const
const densities = [{ key: 'comfortable', label: '常规' }, { key: 'compact', label: '紧凑' }] as const
// Links shared before the views were renamed.
const formerPages: Record<string, ViewKey> = { 'sample-a': 'collection', 'sample-b': 'board', 'sample-c': 'metrics' }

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
    catalog.set('page', 'collection')
    catalog.set('view', 'card')
    return `?${catalog}`
  },
}

function initialPage(params: URLSearchParams): { section: SectionKey; view: ViewKey } {
  const page = params.get('page') ?? ''
  const view = params.get('view') === 'tree' && (!page || page === 'sample-a') ? 'tree'
    : views.find(item => item.key === page)?.key ?? formerPages[page]
      ?? (!page && params.get('detail') === '3col' ? 'board' : undefined)
  if (view) return { section: 'samples', view }
  return { section: sections.find(item => item.key === page)?.key ?? 'foundation', view: 'collection' }
}

function initialSettings() {
  const params = new URLSearchParams(location.search)
  return {
    ...initialPage(params),
    theme: themes.find(item => item.key === params.get('theme'))?.key ?? 'light',
    density: densities.find(item => item.key === params.get('density'))?.key ?? 'comfortable',
  }
}

export function Lab() {
  const [settings, setSettings] = React.useState(initialSettings)
  const { section, view, theme, density } = settings
  const page = section === 'samples' ? view : section

  React.useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.classList.toggle('dark', theme === 'dark')
    root.dataset.density = density
    const url = new URL(location.href)
    url.searchParams.set('page', page)
    url.searchParams.set('theme', theme)
    url.searchParams.set('density', density)
    // The tree has its own page now.
    if (url.searchParams.get('view') === 'tree') url.searchParams.delete('view')
    history.replaceState(history.state, '', url)
  }, [page, theme, density])

  return <>
    <a className="lab-skip" href="#content">跳至样例</a>
    <header className="lab-bar">
      <div className="lab-width lab-tools">
        <strong className="lab-brand"><Blocks size={20} aria-hidden />共享组件实验室</strong>
        <WorkbenchTabs label="设计组件" items={sections} value={section}
          onChange={section => setSettings({ ...settings, section })} />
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
        <Gallery section={section} view={view}
          onViewChange={view => setSettings({ ...settings, section: 'samples', view })} />
      </LabQuery.Provider>
    </WorkbenchPage>
  </>
}
