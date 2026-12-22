import * as React from 'react'
import { WorkbenchPage } from '../src/patterns'
import { Blocks } from '../src/shared-icons'
import { Gallery } from './Gallery'
import { densities, usePreference } from './navigation'
import { Choice } from './Sample'

const themes = [{ key: 'light', label: '浅色' }, { key: 'dark', label: '深色' }] as const

export function Lab() {
  const [theme, setTheme] = usePreference('theme', themes, true)
  const [density, setDensity] = usePreference('density', densities, true)

  React.useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.classList.toggle('dark', theme === 'dark')
    root.dataset.density = density
  }, [theme, density])

  return <>
    <a className="lab-skip" href="#lab-content">跳至样例</a>
    <header className="lab-bar">
      <div className="lab-width lab-tools">
        <strong className="lab-brand"><Blocks size={20} aria-hidden />共享组件实验室</strong>
        <div className="lab-row lab-preferences">
          <Choice label="主题" items={themes} value={theme} onChange={setTheme} />
          <Choice label="密度" items={densities} value={density} onChange={setDensity} />
        </div>
      </div>
    </header>
    <WorkbenchPage className="lab-width">
      <Gallery standalone />
    </WorkbenchPage>
  </>
}
