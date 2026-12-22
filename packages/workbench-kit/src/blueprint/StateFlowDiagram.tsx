import * as React from 'react'
import { arrowHead, roundedPath } from './diagram-geometry'
import { DiagramText, shapeButton } from './DiagramText'
import { layoutStateFlow, STATE_LINE, STATE_TYPE, type StateEdge } from './state-layout'
import type { BlueprintStateMachineSpec } from './types'
import { useElementSize } from './use-element-size'

const DEFAULT_WIDTH = 1000

export interface StateFlowDiagramProps {
  machine: BlueprintStateMachineSpec
  selected: string | null
  onSelect: (state: string | null) => void
}

/** States as rounded nodes, with every declared transition drawn around them. */
export function StateFlowDiagram({ machine, selected, onSelect }: StateFlowDiagramProps) {
  const [frameRef, size] = useElementSize<HTMLDivElement>()
  const layout = React.useMemo(() => layoutStateFlow(machine, size?.width ?? DEFAULT_WIDTH), [machine, size?.width])
  if (!layout) return null

  const current = selected === null ? -1 : machine.states.indexOf(selected)
  const touches = (edge: StateEdge) => edge.from === current || edge.to === current
  const near = new Set(layout.edges.filter(touches).flatMap(edge => [edge.from, edge.to]))
  const state = (active: boolean) => (current < 0 ? undefined : active ? 'active' : 'dimmed')
  // The lines of the chosen state are drawn last, on top of any they share a lane with.
  const edges = [...layout.edges].sort((a, b) => Number(touches(a)) - Number(touches(b)))
  const describe = (edge: StateEdge) => {
    const path = `${machine.states[edge.from]} 到 ${machine.states[edge.to]}`
    const transition = edge.transition === null ? null : machine.transitions[edge.transition]!
    return transition ? `${path}，触发：${transition.trigger}，条件：${transition.guard}` : path
  }

  return (
    <div ref={frameRef} className="sw-bp-sf-frame">
      <svg
        className="sw-bp-dg"
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="group"
        aria-label={`${machine.objectName} 状态流转图`}
        data-bp-state-flow={machine.id}
        onClick={() => onSelect(null)}
      >
        <g role="img" aria-label={`${machine.objectName} 共 ${machine.states.length} 个状态`}>
          {edges.map(edge => {
            const tip = edge.points[edge.points.length - 1]!
            const back = { up: [0, 5], down: [0, -5], left: [5, 0], right: [-5, 0] }[edge.heading] as [number, number]
            const line = roundedPath([...edge.points.slice(0, -1), { x: tip.x + back[0], y: tip.y + back[1] }])
            return (
              <g
                key={`${edge.from}-${edge.to}`}
                className="sw-bp-dg-flow"
                data-state={state(touches(edge))}
                data-bp-state-edge={`${machine.states[edge.from]}>${machine.states[edge.to]}`}
                data-listed={edge.transition === null || undefined}
              >
                <title>{describe(edge)}</title>
                <path className="sw-bp-dg-reach" data-export="skip" d={line} />
                <path className="sw-bp-dg-line" d={line} />
                <path className="sw-bp-dg-head" d={arrowHead(tip, edge.heading)} />
              </g>
            )
          })}
        </g>
        {layout.states.map(shape => (
          <g
            key={shape.index}
            className="sw-bp-dg-hit"
            data-bp-state-node={shape.name}
            data-state={state(shape.index === current || near.has(shape.index))}
            data-active={shape.index === current || undefined}
            {...shapeButton(shape.name, shape.index === current, () => onSelect(shape.index === current ? null : shape.name))}
          >
            <title>{layout.edges.filter(edge => edge.from === shape.index || edge.to === shape.index).map(describe).join('\n') || shape.name}</title>
            <rect className="sw-bp-dg-node" x={shape.box.x} y={shape.box.y} width={shape.box.w} height={shape.box.h} rx={Math.min(18, shape.box.h / 2)} />
            <DiagramText
              className="sw-bp-dg-label" anchor="middle" lines={shape.label.lines} size={STATE_TYPE} lineHeight={STATE_LINE}
              x={shape.box.x + shape.box.w / 2} y={shape.box.y + (shape.box.h - shape.label.lines.length * STATE_LINE) / 2}
            />
          </g>
        ))}
      </svg>
    </div>
  )
}
