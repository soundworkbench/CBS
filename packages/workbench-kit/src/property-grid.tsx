import * as React from 'react'
import { Check, Copy } from 'lucide-react'

export interface PropertyGridItem {
  id?: string
  label: string
  value?: React.ReactNode
  emptyText?: string
  mono?: boolean
  tabular?: boolean
  span?: 1 | 2 | 3
  copyText?: string
}

export interface PropertyGridProps {
  title?: string
  columns?: 1 | 2 | 3
  items: readonly PropertyGridItem[]
  /** Replaces the clipboard write. Reject or throw to report failure. */
  onCopy?: (text: string) => void | Promise<void>
}

function CopyValue({ label, text, onCopy }: {
  label: string
  text: string
  onCopy: PropertyGridProps['onCopy']
}) {
  const [state, setState] = React.useState<'idle' | 'pending' | 'copied' | 'failed'>('idle')
  React.useEffect(() => {
    if (state !== 'copied' && state !== 'failed') return
    const timer = setTimeout(() => setState('idle'), 1800)
    return () => clearTimeout(timer)
  }, [state])

  async function copy() {
    if (state === 'pending') return
    setState('pending')
    try {
      if (onCopy) await onCopy(text)
      else if (navigator.clipboard) await navigator.clipboard.writeText(text)
      else {
        setState('failed')
        return
      }
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  return (
    <button type="button" className="sw-rc-copy" data-state={state} aria-label={`复制${label}`}
      aria-busy={state === 'pending'} onClick={copy}>
      {state === 'copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      <span aria-live="polite">{state === 'copied' ? '已复制' : state === 'failed' ? '复制失败' : ''}</span>
    </button>
  )
}

export function PropertyGrid({ title, columns = 2, items, onCopy }: PropertyGridProps) {
  return (
    <section className="sw-rc-properties" data-slot="property-grid" data-columns={columns} aria-label={title}>
      {title && <h3 className="sw-rc-detail-title">{title}</h3>}
      <dl>
        {items.map(({ id, label, value, emptyText, mono, tabular, span = 1, copyText }, index) => {
          const empty = value == null || typeof value === 'boolean' || (typeof value === 'string' && !value.trim())
          return (
            <div key={id ?? `${label}-${index}`} data-slot="property-item" data-span={Math.min(span, columns)}>
              <dt>{label}</dt>
              <dd>
                <div className="sw-rc-property-value" data-empty={empty || undefined}
                  data-mono={mono} data-tabular={tabular}>
                  {empty ? emptyText ?? '—' : value}
                </div>
                {copyText != null && <CopyValue key={copyText} label={label} text={copyText} onCopy={onCopy} />}
              </dd>
            </div>
          )
        })}
      </dl>
    </section>
  )
}
