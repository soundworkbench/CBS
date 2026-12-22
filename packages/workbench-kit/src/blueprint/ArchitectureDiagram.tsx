import * as React from 'react'
import { Download, Maximize2 } from 'lucide-react'
import { layoutArchitecture, LINE, TYPE, type ArchitectureLayout, type LinkShape } from './architecture-layout'
import { LightboxFrame } from './BlueprintLightbox'
import { arrowHead, roundedPath, type Point } from './diagram-geometry'
import { DiagramText, shapeButton } from './DiagramText'
import { downloadDiagram } from './export-svg'
import type { BlueprintArchitectureSpec } from './types'
import { useElementSize } from './use-element-size'

/** What a selection lights up, and what the line under the diagram says about it. */
interface Selection {
  id: string
  layers: ReadonlySet<number>
  flows: boolean
  data: boolean
  guards: boolean
  title: string
  facts: { label?: string; text: string }[]
}

function resolveSelection(layout: ArchitectureLayout, id: string | null): Selection | null {
  if (!id) return null
  for (const [index, shape] of layout.layers.entries()) {
    const module = shape.modules.find(item => item.id === id)
    if (shape.id !== id && !module) continue
    const { layer } = shape
    return {
      id, layers: new Set([index]), flows: true, data: index === layout.dataLayer, guards: true,
      title: module ? module.name : layer.name,
      facts: [
        ...(module ? [{ label: '所属分层', text: layer.name }] : []),
        { text: layer.responsibility },
        ...(layer.boundaryNote ? [{ label: '边界', text: layer.boundaryNote }] : []),
      ],
    }
  }
  const data = layout.data?.items.find(item => item.id === id)
  if (data) {
    const { boundary } = data
    return {
      id, layers: new Set(data.layers), flows: false, data: true, guards: false, title: boundary.objectName,
      facts: [
        { label: '维护', text: boundary.singleSourceOfTruth },
        ...(boundary.readonlyConsumers.length ? [{ label: '只读使用', text: boundary.readonlyConsumers.join('、') }] : []),
        { label: '约定', text: boundary.contract },
      ],
    }
  }
  const guard = layout.guards?.items.find(item => item.id === id)
  if (guard) {
    return {
      id, layers: new Set(layout.layers.keys()), flows: false, data: false, guards: true, title: '权限与安全',
      facts: [{ text: guard.text }],
    }
  }
  return null
}

function linkPath({ points, hop }: LinkShape): string {
  if (!hop) return roundedPath(points)
  // Step over the guard trunk so that the crossing does not read as a junction.
  const [start, ...rest] = points as [Point, ...Point[]]
  return `M${start.x} ${start.y}L${hop.x - 5} ${hop.y}A5 5 0 0 1 ${hop.x + 5} ${hop.y}${roundedPath([{ x: hop.x + 5, y: hop.y }, ...rest]).replace(/^M[^L]*/, '')}`
}

const corner = (box: { x: number; y: number; w: number; h: number }) => ({ x: box.x, y: box.y, width: box.w, height: box.h })

/** Rounded on the left to follow the band, straight on the right. Inset by the band's border. */
const labelCellPath = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) =>
  `M${x + 12} ${y + 1}H${x + w}V${y + h - 1}H${x + 12}A11 11 0 0 1 ${x + 1} ${y + h - 12}V${y + 12}A11 11 0 0 1 ${x + 12} ${y + 1}Z`

interface CanvasProps {
  layout: ArchitectureLayout
  label: string
  selection: Selection | null
  onSelect: (id: string | null) => void
  svgRef: React.Ref<SVGSVGElement>
  /** Shown size. The drawing scales as a whole. */
  size?: { width: number; height: number }
}

function ArchitectureCanvas({ layout, label, selection, onSelect, svgRef, size }: CanvasProps) {
  const toggle = (id: string) => () => onSelect(selection?.id === id ? null : id)
  const pressed = (id: string) => selection?.id === id
  const state = (active: boolean) => (selection ? (active ? 'active' : 'dimmed') : undefined)
  const inset = 1
  const { data, guards, dataLink, guardLink } = layout
  const dataLit = selection?.data ?? false
  const guardLit = selection?.guards ?? false

  return (
    <svg
      ref={svgRef}
      className="sw-bp-dg"
      viewBox={`${-inset} ${-inset} ${layout.width + 2 * inset} ${layout.height + 2 * inset}`}
      style={size ?? undefined}
      // Not role="img": that would hide the selectable shapes inside from assistive technology.
      role="group"
      aria-label={label}
      data-bp-arch-diagram-svg="true"
      onClick={() => onSelect(null)}
    >
      <g role="img" aria-label={`从上到下依次为${layout.layers.map(({ layer }) => layer.name).join('、')}`}>
        {guardLink && (
          <g className="sw-bp-dg-link" data-tone="guard" data-state={state(guardLit)}>
            {guardLink.lines.map((points, index) => <path key={index} d={roundedPath(points)} />)}
            {guardLink.ticks.map(({ layer, at }) => <circle key={layer} className="sw-bp-dg-dot" cx={at.x} cy={at.y} r={2.5} />)}
          </g>
        )}
        {dataLink && (
          <g className="sw-bp-dg-link" data-tone="data" data-state={state(dataLit)} data-bp-arch-data-link="true">
            <path d={linkPath(dataLink)} />
            <circle className="sw-bp-dg-dot" cx={dataLink.points[0]!.x} cy={dataLink.points[0]!.y} r={2.5} />
          </g>
        )}
        {layout.flows.map(flow => {
          const lit = selection !== null && selection.flows && (selection.layers.has(flow.from) || selection.layers.has(flow.to))
          return (
            <g key={flow.from} className="sw-bp-dg-flow" data-state={state(lit)} data-bp-arch-flow={`${flow.from + 1}-${flow.to + 1}`}>
              <path className="sw-bp-dg-line" d={`M${flow.x} ${flow.y1 + 4}L${flow.x} ${flow.y2 - 9}`} />
              <path className="sw-bp-dg-head" d={arrowHead({ x: flow.x, y: flow.y2 - 3 }, 'down', 8)} />
            </g>
          )
        })}
      </g>

      {layout.layers.map((shape, index) => (
        <g key={shape.id} className="sw-bp-dg-band" data-state={state(selection?.layers.has(index) ?? false)}>
          <g
            className="sw-bp-dg-hit"
            data-bp-arch-layer={index + 1}
            data-active={pressed(shape.id) || undefined}
            {...shapeButton(`${shape.tag} ${shape.layer.name}`, pressed(shape.id), toggle(shape.id))}
          >
            <title>{shape.layer.name}</title>
            <rect className="sw-bp-dg-band-box" {...corner(shape.box)} rx={12} />
            {shape.labelCell && <path className="sw-bp-dg-band-cell" d={labelCellPath(shape.labelCell)} />}
            <DiagramText className="sw-bp-dg-tag" lines={[shape.tag]} x={shape.label.x} y={shape.label.tagY} size={TYPE.tag} lineHeight={LINE.layer} />
            <DiagramText
              className="sw-bp-dg-layer" lines={shape.name.lines} x={shape.label.x + (shape.label.inline ? 26 : 0)} y={shape.label.nameY}
              size={TYPE.layer} lineHeight={LINE.layer}
            />
            {shape.note && (
              <DiagramText className="sw-bp-dg-sub" lines={shape.note.text.lines} x={shape.note.x} y={shape.note.y} size={TYPE.module} lineHeight={LINE.module} />
            )}
          </g>
          {shape.modules.map(module => (
            <g
              key={module.id}
              className="sw-bp-dg-hit"
              data-bp-arch-module={module.name}
              data-active={pressed(module.id) || undefined}
              {...shapeButton(module.name, pressed(module.id), toggle(module.id))}
            >
              <title>{module.name}</title>
              <rect className="sw-bp-dg-node" {...corner(module.box)} rx={8} />
              <DiagramText
                className="sw-bp-dg-label" anchor="middle" lines={module.label.lines} size={TYPE.module} lineHeight={LINE.module}
                x={module.box.x + module.box.w / 2} y={module.box.y + (module.box.h - module.label.lines.length * LINE.module) / 2}
              />
            </g>
          ))}
        </g>
      ))}

      {guards && (
        <g data-bp-arch-panel="guards">
          <Panel box={guards.box} title="权限与安全" tone="guard" />
          {guards.items.map(item => {
            const top = item.box.y + (item.box.h - item.label.lines.length * LINE.item) / 2
            return (
              <g
                key={item.id}
                className="sw-bp-dg-hit"
                data-bp-arch-guard="true"
                data-state={state(guardLit && (selection!.id === item.id || !selection!.id.startsWith('guard:')))}
                data-active={pressed(item.id) || undefined}
                {...shapeButton(item.text, pressed(item.id), toggle(item.id))}
              >
                <title>{item.text}</title>
                <rect className="sw-bp-dg-row" {...corner(item.box)} rx={6} />
                <path className="sw-bp-dg-check" d={`M${item.box.x + 6} ${top + 9.5}l3 3l5.5 -6`} />
                <DiagramText className="sw-bp-dg-guard" lines={item.label.lines} x={item.box.x + 22} y={top} size={TYPE.item} lineHeight={LINE.item} />
              </g>
            )
          })}
        </g>
      )}

      {data && (
        <g data-bp-arch-panel="data">
          <Panel box={data.box} title="数据归属" tone="data" />
          {data.items.map(item => {
            const rows = item.title.lines.length * LINE.item + (item.source ? 4 + LINE.flow : 0) + (item.readers ? LINE.flow : 0)
            const top = item.box.y + (item.box.h - rows) / 2
            const sourceY = top + item.title.lines.length * LINE.item + 4
            const readersY = sourceY + LINE.flow
            const lit = dataLit && (selection!.id === item.id || (!selection!.id.startsWith('data:') && item.layers.some(layer => selection!.layers.has(layer))))
            return (
              <g
                key={item.id}
                className="sw-bp-dg-hit"
                data-bp-arch-data={item.boundary.id}
                data-state={state(lit)}
                data-active={pressed(item.id) || undefined}
                {...shapeButton(item.boundary.objectName, pressed(item.id), toggle(item.id))}
              >
                <title>{item.boundary.objectName}</title>
                <rect className="sw-bp-dg-node" {...corner(item.box)} rx={8} />
                <DiagramText className="sw-bp-dg-item" lines={item.title.lines} x={item.box.x + 12} y={top} size={TYPE.item} lineHeight={LINE.item} />
                {item.source && (
                  <DiagramText className="sw-bp-dg-sub" lines={item.source.lines} x={item.box.x + 12} y={sourceY} size={TYPE.flow} lineHeight={LINE.flow} />
                )}
                {item.readers && (
                  <>
                    <path className="sw-bp-dg-line" d={`M${item.box.x + 13} ${readersY + 8.5}h7`} />
                    <path className="sw-bp-dg-head" d={arrowHead({ x: item.box.x + 25, y: readersY + 8.5 }, 'right', 6)} />
                    <DiagramText className="sw-bp-dg-sub" lines={item.readers.lines} x={item.box.x + 32} y={readersY} size={TYPE.flow} lineHeight={LINE.flow} />
                  </>
                )}
              </g>
            )
          })}
        </g>
      )}
    </svg>
  )
}

function Panel({ box, title, tone }: { box: { x: number; y: number; w: number; h: number }; title: string; tone: 'data' | 'guard' }) {
  return (
    <>
      <rect className="sw-bp-dg-panel" data-tone={tone} {...corner(box)} rx={12} />
      <DiagramText className="sw-bp-dg-panel-title" lines={[title]} x={box.x + 16} y={box.y + 12} size={TYPE.panel} lineHeight={LINE.item} />
    </>
  )
}

function DiagramDetail({ selection }: { selection: Selection | null }) {
  return (
    <div className="sw-bp-dg-detail" aria-live="polite" data-bp-arch-detail={selection ? 'selected' : 'idle'}>
      {selection ? (
        <>
          <strong className="sw-bp-dg-detail-title">{selection.title}</strong>
          {selection.facts.map((fact, index) => (
            <span key={index}>
              {fact.label && <span className="sw-bp-muted">{fact.label}：</span>}
              {fact.text}
            </span>
          ))}
        </>
      ) : (
        <span className="sw-bp-muted">点击图中任意一块查看说明</span>
      )}
    </div>
  )
}

const DEFAULT_WIDTH = 1080

export interface ArchitectureDiagramProps {
  title: string
  architecture?: BlueprintArchitectureSpec
  onExpand: () => void
}

/** The first thing on the architecture tab: the whole system on one page. */
export function ArchitectureDiagram({ title, architecture, onExpand }: ArchitectureDiagramProps) {
  const [frameRef, size] = useElementSize<HTMLDivElement>()
  const svgRef = React.useRef<SVGSVGElement>(null)
  const [selected, setSelected] = React.useState<string | null>(null)
  const layout = React.useMemo(() => layoutArchitecture(architecture, size?.width ?? DEFAULT_WIDTH), [architecture, size?.width])
  const selection = layout && resolveSelection(layout, selected)

  return (
    <section
      className="sw-bp-card"
      data-bp-arch-diagram="true"
      aria-label="系统架构总图"
      onKeyDown={event => {
        if (event.key === 'Escape' && selection) {
          event.stopPropagation()
          setSelected(null)
        }
      }}
    >
      <div className="sw-bp-card-head">
        <h2 className="sw-bp-card-title">系统架构总图</h2>
        {layout && (
          <div className="sw-bp-dg-actions">
            <button type="button" className="sw-bp-icon-btn" aria-label="放大全屏" title="放大全屏" onClick={onExpand}>
              <Maximize2 size={15} aria-hidden />
            </button>
            <ExportButton svgRef={svgRef} title={title} />
          </div>
        )}
      </div>
      <div ref={frameRef} className="sw-bp-dg-frame">
        {layout ? (
          <ArchitectureCanvas layout={layout} label={`${title}架构图`} selection={selection} onSelect={setSelected} svgRef={svgRef} />
        ) : (
          <div className="sw-bp-dg-empty" data-bp-arch-diagram-empty="true">登记系统分层后，这里会自动画出架构图。</div>
        )}
      </div>
      {layout && <DiagramDetail selection={selection} />}
    </section>
  )
}

function ExportButton({ svgRef, title }: { svgRef: React.RefObject<SVGSVGElement>; title: string }) {
  return (
    <button
      type="button"
      className="sw-bp-icon-btn"
      aria-label="导出 SVG"
      title="导出 SVG"
      onClick={() => { if (svgRef.current) downloadDiagram(svgRef.current, `${title} 架构图`) }}
    >
      <Download size={15} aria-hidden />
    </button>
  )
}

/** Pick the drawing width whose proportions make the largest picture in the given space. */
function fitToSpace(architecture: BlueprintArchitectureSpec | undefined, space: { width: number; height: number } | null) {
  if (!space) return { layout: layoutArchitecture(architecture, DEFAULT_WIDTH), size: undefined }
  const fitted = [860, 960, 1080, 1200, 1360, 1520].flatMap(width => {
    const layout = layoutArchitecture(architecture, width)
    return layout ? [{ layout, scale: Math.min(space.width / (layout.width + 2), space.height / (layout.height + 2)) }] : []
  })
  const best = fitted.reduce<(typeof fitted)[number] | null>((a, b) => (!a || b.scale > a.scale ? b : a), null)
  if (best && best.scale >= 0.9) {
    const scale = Math.min(best.scale, 1.6)
    return { layout: best.layout, size: { width: Math.floor((best.layout.width + 2) * scale), height: Math.floor((best.layout.height + 2) * scale) } }
  }
  // Too tall to show whole and still be read: keep the type size and scroll.
  return { layout: layoutArchitecture(architecture, space.width - 2), size: undefined }
}

export interface ArchitectureLightboxProps {
  open: boolean
  title: string
  architecture?: BlueprintArchitectureSpec
  onClose: () => void
}

export function ArchitectureLightbox({ open, title, architecture, onClose }: ArchitectureLightboxProps) {
  const svgRef = React.useRef<SVGSVGElement>(null)
  const [selected, setSelected] = React.useState<string | null>(null)
  const close = () => {
    setSelected(null)
    onClose()
  }
  return (
    <LightboxFrame
      open={open}
      onClose={close}
      title={title}
      label={`架构图预览：${title}`}
      actions={<ExportButton svgRef={svgRef} title={title} />}
      className="sw-bp-lightbox-diagram"
      onEscapeKeyDown={event => {
        if (!selected) return
        event.preventDefault()
        setSelected(null)
      }}
    >
      <FittedDiagram title={title} architecture={architecture} selected={selected} onSelect={setSelected} svgRef={svgRef} />
    </LightboxFrame>
  )
}

/** Mounted with the dialog content, so that the space is measured once it exists. */
function FittedDiagram({ title, architecture, selected, onSelect, svgRef }: {
  title: string
  architecture?: BlueprintArchitectureSpec
  selected: string | null
  onSelect: (id: string | null) => void
  svgRef: React.RefObject<SVGSVGElement>
}) {
  const [frameRef, space] = useElementSize<HTMLDivElement>()
  const { layout, size } = React.useMemo(() => fitToSpace(architecture, space), [architecture, space])
  if (!layout) return null
  const selection = resolveSelection(layout, selected)
  return (
    <>
      <div ref={frameRef} className="sw-bp-lightbox-canvas">
        <ArchitectureCanvas layout={layout} label={`${title}架构图`} selection={selection} onSelect={onSelect} svgRef={svgRef} size={size} />
      </div>
      <DiagramDetail selection={selection} />
    </>
  )
}
