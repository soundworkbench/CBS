import * as React from 'react'

export interface BlueprintTabsProps<Id extends string> {
  /** Shared by the tab and panel ids. The panel is `${idBase}-panel-${value}`. */
  idBase: string
  label: string
  items: ReadonlyArray<{ id: Id; label: string }>
  value: Id
  onChange: (next: Id) => void
  className: string
  tabClassName: string
}

/** Plain-text tabs with one Tab stop. Arrow keys, Home and End move both focus and selection. */
export function BlueprintTabs<Id extends string>({
  idBase,
  label,
  items,
  value,
  onChange,
  className,
  tabClassName,
}: BlueprintTabsProps<Id>) {
  const buttons = React.useRef<Array<HTMLButtonElement | null>>([])

  const handleKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const last = items.length - 1
    const target = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key]
    const next = target === undefined ? undefined : items[target]
    if (!next) return
    event.preventDefault()
    onChange(next.id)
    buttons.current[target!]?.focus()
  }

  return (
    <div className={className} role="tablist" aria-label={label}>
      {items.map((item, index) => {
        const active = item.id === value
        return (
          <button
            key={item.id}
            ref={element => {
              buttons.current[index] = element
            }}
            id={`${idBase}-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={active ? `${idBase}-panel-${item.id}` : undefined}
            tabIndex={active ? 0 : -1}
            className={tabClassName}
            onClick={() => onChange(item.id)}
            onKeyDown={event => handleKeyDown(event, index)}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
