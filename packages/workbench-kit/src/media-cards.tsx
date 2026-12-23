import * as React from 'react'
import { Checkbox } from './controls'
import { AdjacentText, slotText } from './media-primitives'
import { useCardOpen } from './use-card-open'
import { cn } from './utils'

/** `outlined` draws one hairline around each card. `flat` leaves only the picture and its text. */
export type MediaCardAppearance = 'flat' | 'outlined'
const Appearance = React.createContext<MediaCardAppearance>('outlined')

export interface MediaCardGridProps<T> {
  /** Names the list. */
  label: string
  items: readonly T[]
  getKey(item: T): string
  renderItem(item: T): React.ReactNode
  /** The number of columns follows from the room there is. */
  minWidth?: number
  appearance?: MediaCardAppearance
  className?: string
}

export function MediaCardGrid<T>({
  label, items, getKey, renderItem, minWidth = 232, appearance = 'outlined', className,
}: MediaCardGridProps<T>) {
  return <Appearance.Provider value={appearance}>
    <div className={cn('sw-media-cards', className)} data-slot="media-card-grid">
      <ul role="list" aria-label={label} style={{ '--sw-media-min': `${minWidth}px` } as React.CSSProperties}>
        {items.map(item => <li key={getKey(item)}>{renderItem(item)}</li>)}
      </ul>
    </div>
  </Appearance.Provider>
}

export interface EntitySpec {
  /** Tells apart figures that share a label, such as one per condition. */
  id?: string
  label: string
  /** Left out when there is nothing to tell. A measured 0 is a value and stays. */
  value?: string | number | null
  unit?: string
}

/** The figure with its unit, or null when nothing is known. Use it for details and comparisons too, so that 0 dB reads the same everywhere. */
export function formatSpec({ value, unit }: EntitySpec): string | null {
  const known = typeof value === 'number' ? Number.isFinite(value) : !!value && !/^[\s\-–—/]*$/.test(value)
  return known ? String(value) + (unit ? ` ${unit}` : '') : null
}

export interface VisualEntityCardProps {
  title: string
  /** The model or number. Left out when the title already contains it. */
  code?: string
  /** The manufacturer or source, with its mark. */
  vendor?: React.ReactNode
  avatar?: React.ReactNode
  /** Usually a `MediaThumbnail` with `ratio="4/3"`, `fit="contain"` and `fallback="placeholder"`. */
  media?: React.ReactNode
  status?: React.ReactNode
  /** The first three known ones are shown. */
  specs?: readonly EntitySpec[]
  onOpen(): void
  /** The record in the drawer. */
  active?: boolean
  selected?: boolean
  /** Adds a checkbox beside the way to open the card. */
  onSelectedChange?(selected: boolean): void
  /** What selecting is for. */
  selectLabel?: string
  selectDisabled?: boolean
  appearance?: MediaCardAppearance
  /** Lets a `CollectionView` return the focus here once its drawer closes. */
  recordId?: string
  headingLevel?: 2 | 3 | 4
  className?: string
}

export function VisualEntityCard({
  title, code, vendor, avatar, media, status, specs = [], onOpen, active, selected = false, onSelectedChange,
  selectLabel = '选择', selectDisabled, appearance, recordId, headingLevel = 3, className,
}: VisualEntityCardProps) {
  const inherited = React.useContext(Appearance)
  const id = React.useId()
  const { opener, onClick } = useCardOpen(onOpen)
  const Heading = `h${headingLevel}` as 'h3'
  const known = specs.map((spec, index) => ({ key: spec.id ?? `${index} ${spec.label}`, label: spec.label, text: formatSpec(spec) }))
    .filter(spec => spec.text !== null).slice(0, 3)

  return <article className={cn('sw-entity', className)} data-slot="visual-entity-card" aria-labelledby={id}
    data-appearance={appearance ?? inherited} data-active={active || undefined} data-selected={selected || undefined}
    onClick={onClick}>
    {media}
    <div className="sw-entity-body">
      {(vendor || avatar || onSelectedChange) && <div className="sw-entity-top">
        <AdjacentText.Provider value={slotText(vendor)}>{avatar}</AdjacentText.Provider>
        <span className="sw-entity-vendor">{vendor}</span>
        {onSelectedChange && <label className="sw-entity-select">
          <Checkbox checked={selected} disabled={selectDisabled && !selected} aria-label={`${selectLabel}${title}`}
            onCheckedChange={next => onSelectedChange(next === true)} />
          {selectLabel}
        </label>}
      </div>}
      <Heading className="sw-entity-title">
        <button ref={opener} id={id} type="button" data-record-id={recordId} onClick={onOpen}>{title}</button>
      </Heading>
      {(status || (code && !title.includes(code))) && <div className="sw-entity-code">
        {code && !title.includes(code) && <code translate="no">{code}</code>}{status}
      </div>}
      {known.length > 0 && <dl className="sw-entity-specs">
        {known.map(({ key, label, text }) => <div key={key}>
          <dt>{label}</dt><dd>{text}</dd>
        </div>)}
      </dl>}
    </div>
  </article>
}
