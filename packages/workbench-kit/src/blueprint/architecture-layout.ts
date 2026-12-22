import { fitHeadline, fitNames, fitText, type Box, type FittedText, type Point } from './diagram-geometry'
import type { BlueprintArchitectureLayer, BlueprintArchitectureSpec, BlueprintDataBoundarySpec } from './types'

/** Type sizes in the diagram. The SVG is laid out for the width it is shown at, so these are real pixels. */
export const TYPE = { tag: 11, layer: 14, module: 13, item: 13, flow: 12, panel: 13 } as const
export const LINE = { layer: 19, module: 17, item: 18, flow: 17 } as const

const BAND_PAD = 14
const NODE_GAP = 10
const NODE_MIN_WIDTH = 116
const FLOW_GAP = 30
const RAIL_GUTTER = 56
/** Links stop short of the band, in a small ring that marks the joint. */
const DOT = 5
const PANEL_HEAD = 42
const PANEL_PAD = 12
const PANEL_GAP = 16

export interface ModuleShape { id: string; name: string; label: FittedText; box: Box }

export interface LayerShape {
  id: string
  tag: string
  layer: BlueprintArchitectureLayer
  box: Box
  name: FittedText
  /** The tinted cell on the left that carries the name. Null when the name sits above the modules. */
  labelCell: Box | null
  /** Baseline block for the tag and the name, already centred in the band. */
  label: { x: number; tagY: number; nameY: number; inline: boolean }
  modules: ModuleShape[]
  /** Stands in for the modules of a layer that lists none. */
  note: { text: FittedText; x: number; y: number } | null
}

export interface DataShape {
  id: string
  boundary: BlueprintDataBoundarySpec
  box: Box
  title: FittedText
  /** Where the record is kept and who reads it. Null when there is no room for it. */
  source: FittedText | null
  readers: FittedText | null
  /** Indexes of the layers this record touches. */
  layers: number[]
}

export interface GuardShape { id: string; text: string; box: Box; label: FittedText }

export interface PanelShape<T> { box: Box; items: T[] }

export interface LinkShape {
  points: Point[]
  /** Where the line passes over another one. */
  hop?: Point
}

export interface ArchitectureLayout {
  width: number
  height: number
  rail: 'right' | 'below' | 'none'
  layers: LayerShape[]
  flows: { from: number; to: number; x: number; y1: number; y2: number }[]
  data: PanelShape<DataShape> | null
  guards: PanelShape<GuardShape> | null
  dataLink: LinkShape | null
  dataLayer: number
  guardLink: { lines: Point[][]; ticks: { layer: number; at: Point }[] } | null
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

const STORAGE = /数据|存储|正本|持久|postgres|database|storage/i

/** The layer that keeps the records: the last one named after storage, else the bottom one. */
function findDataLayer(layers: readonly BlueprintArchitectureLayer[]): number {
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    if (STORAGE.test(layers[index]!.name)) return index
  }
  return layers.length - 1
}

/** Layers a record names as its keeper or reader, plus the storage layer. */
function layersTouched(boundary: BlueprintDataBoundarySpec, layers: readonly BlueprintArchitectureLayer[], dataLayer: number): number[] {
  const parties = [boundary.singleSourceOfTruth, ...boundary.readonlyConsumers]
  return layers.flatMap((layer, index) => {
    const names = [layer.name, ...layer.components].filter(name => name.length > 1)
    return index === dataLayer || names.some(name => parties.some(party => party.includes(name))) ? [index] : []
  })
}

interface BandPlan {
  name: FittedText
  labels: FittedText[]
  note: FittedText | null
  rows: number[]
  nodeHeight: number
  labelHeight: number
  height: number
}

/** Even rows: seven modules over two rows give four and three, never six and one. */
function splitRows(count: number, maxColumns: number): number[] {
  if (count === 0) return []
  const rowCount = Math.ceil(count / maxColumns)
  const base = Math.floor(count / rowCount)
  const extra = count % rowCount
  return Array.from({ length: rowCount }, (_, row) => base + (row < extra ? 1 : 0))
}

function planBand(layer: BlueprintArchitectureLayer, gridWidth: number, labelWidth: number, inline: boolean): BandPlan {
  const name = fitText(layer.name, inline ? gridWidth - 32 : labelWidth - 8, TYPE.layer, inline ? 2 : 3)
  const mostColumns = Math.max(1, Math.floor((gridWidth + NODE_GAP) / (NODE_MIN_WIDTH + NODE_GAP)))
  const arrange = (columns: number) => {
    const rows = splitRows(layer.components.length, columns)
    const labels: FittedText[] = []
    for (const count of rows) {
      const width = (gridWidth - (count - 1) * NODE_GAP) / count
      for (let column = 0; column < count; column += 1) {
        labels.push(fitText(layer.components[labels.length]!, width - 20, TYPE.module, 2))
      }
    }
    return { rows, labels }
  }
  // Wider nodes over more rows when that is what it takes to show every name in full.
  let { rows, labels } = arrange(mostColumns)
  for (let columns = mostColumns - 1; columns > 0 && labels.some(label => label.shortened); columns -= 1) {
    const wider = arrange(columns)
    if (wider.labels.filter(label => label.shortened).length < labels.filter(label => label.shortened).length) ({ rows, labels } = wider)
  }
  const nodeHeight = labels.some(label => label.lines.length > 1) ? 50 : 40
  const note = rows.length === 0 ? fitText(layer.responsibility, gridWidth - 8, TYPE.module, 2) : null
  const gridHeight = rows.length ? rows.length * nodeHeight + (rows.length - 1) * NODE_GAP : note!.lines.length * LINE.module
  const labelHeight = inline ? name.lines.length * LINE.layer : 20 + name.lines.length * LINE.layer
  const height = 2 * BAND_PAD + (inline ? labelHeight + 10 + gridHeight : Math.max(labelHeight, gridHeight))
  return { name, labels, note, rows, nodeHeight, labelHeight, height }
}

function planData(boundary: BlueprintDataBoundarySpec, width: number, compact: boolean) {
  const inner = width - 24
  const title = fitHeadline(boundary.objectName, inner, TYPE.item, 2)
  const source = compact ? null : fitHeadline(boundary.singleSourceOfTruth, inner, TYPE.flow, 1)
  const readers = compact || boundary.readonlyConsumers.length === 0 ? null : fitNames(boundary.readonlyConsumers, inner - 20, TYPE.flow)
  const lines = title.lines.length * LINE.item + (source ? 4 + LINE.flow : 0) + (readers ? LINE.flow : 0)
  return { title, source, readers, height: lines + 18 }
}

function planGuard(text: string, width: number) {
  const label = fitHeadline(text, width - 26, TYPE.item, 2)
  return { label, height: label.lines.length * LINE.item + 10 }
}

/**
 * Lay out the layer stack, with the data and security panels beside it, or beneath it when the
 * diagram is narrow or the panels would dwarf the stack. Returns null when there are no layers.
 */
export function layoutArchitecture(architecture: BlueprintArchitectureSpec | undefined, requestedWidth: number): ArchitectureLayout | null {
  const layers = architecture?.layers ?? []
  if (layers.length === 0) return null
  const boundaries = architecture?.dataBoundaries ?? []
  const guards = architecture?.permissionMatrix?.securityGuards ?? []
  const width = Math.max(280, Math.round(requestedWidth))
  const dataLayer = findDataLayer(layers)
  const hasRail = boundaries.length + guards.length > 0

  const planLayers = (mainWidth: number) => {
    const inline = mainWidth < 520
    const labelWidth = inline ? 0 : clamp(Math.round(mainWidth * 0.2), 124, 176)
    const gridX = inline ? BAND_PAD : BAND_PAD + labelWidth + 18
    const gridWidth = mainWidth - gridX - BAND_PAD
    const bands = layers.map(layer => planBand(layer, gridWidth, labelWidth, inline))
    return { inline, gridX, gridWidth, bands, height: sum(bands.map(band => band.height)) + (bands.length - 1) * FLOW_GAP }
  }
  const planRail = (railWidth: number, compact: boolean) => {
    const inner = railWidth - 2 * PANEL_PAD
    const data = boundaries.map(boundary => planData(boundary, inner, compact))
    const guard = guards.map(text => planGuard(text, inner))
    const panelHeight = (items: readonly { height: number }[], gap: number) =>
      items.length ? PANEL_HEAD + sum(items.map(item => item.height)) + (items.length - 1) * gap + PANEL_PAD : 0
    const dataHeight = panelHeight(data, 8)
    const guardHeight = panelHeight(guard, 4)
    return { data, guard, dataHeight, guardHeight, height: dataHeight + guardHeight + (dataHeight && guardHeight ? PANEL_GAP : 0) }
  }

  const railWidth = clamp(Math.round(width * 0.27), 236, 340)
  let rail: ArchitectureLayout['rail'] = !hasRail ? 'none' : width >= 760 ? 'right' : 'below'
  let main = planLayers(rail === 'right' ? width - railWidth - RAIL_GUTTER : width)
  let side = planRail(railWidth, false)
  if (rail === 'right' && side.height > Math.max(main.height * 1.6, 620)) side = planRail(railWidth, true)
  if (rail === 'right' && side.height > Math.max(main.height * 2, 620)) {
    rail = 'below'
    main = planLayers(width)
  }

  // Beside each other, the shorter of the two grows to the height of the other.
  const height = rail === 'right' ? Math.max(main.height, side.height) : main.height
  const spare = height - main.height
  const flowGap = FLOW_GAP + (layers.length > 1 ? Math.min(10, spare / (layers.length - 1)) : 0)
  const perBand = (spare - (flowGap - FLOW_GAP) * (layers.length - 1)) / layers.length
  const mainWidth = rail === 'right' ? width - railWidth - RAIL_GUTTER : width

  let y = 0
  const layerShapes = layers.map((layer, index): LayerShape => {
    const plan = main.bands[index]!
    const box = { x: 0, y, w: mainWidth, h: plan.height + perBand }
    y += box.h + flowGap
    const nodeHeight = plan.nodeHeight + (plan.rows.length ? Math.min(16, perBand / plan.rows.length) : 0)
    const gridHeight = plan.rows.length
      ? plan.rows.length * nodeHeight + (plan.rows.length - 1) * NODE_GAP
      : plan.note!.lines.length * LINE.module
    const blockTop = main.inline
      ? box.y + (box.h - plan.labelHeight - 10 - gridHeight) / 2
      : box.y + (box.h - plan.labelHeight) / 2
    const gridTop = main.inline ? blockTop + plan.labelHeight + 10 : box.y + (box.h - gridHeight) / 2
    const modules: ModuleShape[] = []
    plan.rows.forEach((count, row) => {
      const w = (main.gridWidth - (count - 1) * NODE_GAP) / count
      for (let column = 0; column < count; column += 1) {
        const position = modules.length
        modules.push({
          id: `module:${layer.id}:${position}`,
          name: layer.components[position]!,
          label: plan.labels[position]!,
          box: { x: main.gridX + column * (w + NODE_GAP), y: gridTop + row * (nodeHeight + NODE_GAP), w, h: nodeHeight },
        })
      }
    })
    return {
      id: `layer:${layer.id}`,
      tag: `L${index + 1}`,
      layer,
      box,
      name: plan.name,
      labelCell: main.inline ? null : { x: box.x, y: box.y, w: main.gridX - 10, h: box.h },
      label: { x: BAND_PAD + 4, tagY: blockTop, nameY: main.inline ? blockTop : blockTop + 20, inline: main.inline },
      modules,
      note: plan.note && { text: plan.note, x: main.gridX, y: gridTop },
    }
  })

  const flowX = main.gridX + main.gridWidth / 2
  const flows = layerShapes.slice(1).map((next, index) => {
    const above = layerShapes[index]!.box
    return { from: index, to: index + 1, x: flowX, y1: above.y + above.h, y2: next.box.y }
  })

  const layout: ArchitectureLayout = {
    width, height, rail, layers: layerShapes, flows, data: null, guards: null, dataLink: null, dataLayer, guardLink: null,
  }
  if (rail === 'none') return layout

  const placeData = (box: Box, plans: typeof side.data, grow: number): PanelShape<DataShape> => {
    let top = box.y + PANEL_HEAD
    return {
      box,
      items: plans.map((plan, index) => {
        const boundary = boundaries[index]!
        const item = { x: box.x + PANEL_PAD, y: top, w: box.w - 2 * PANEL_PAD, h: plan.height + grow }
        top += item.h + 8
        return {
          id: `data:${boundary.id}`, boundary, box: item, title: plan.title, source: plan.source, readers: plan.readers,
          layers: layersTouched(boundary, layers, dataLayer),
        }
      }),
    }
  }
  const placeGuards = (box: Box, plans: typeof side.guard, grow: number): PanelShape<GuardShape> => {
    let top = box.y + PANEL_HEAD
    return {
      box,
      items: plans.map((plan, index) => {
        const item = { x: box.x + PANEL_PAD, y: top, w: box.w - 2 * PANEL_PAD, h: plan.height + grow }
        top += item.h + 4
        return { id: `guard:${index}`, text: guards[index]!, box: item, label: plan.label }
      }),
    }
  }

  if (rail === 'below') {
    // Two panels share a row when both have room for a readable line.
    const paired = boundaries.length > 0 && guards.length > 0 && width >= 600
    const panelWidth = paired ? (width - PANEL_GAP) / 2 : width
    const plan = planRail(panelWidth, false)
    const top = height + FLOW_GAP
    if (paired) {
      const h = Math.max(plan.dataHeight, plan.guardHeight)
      layout.guards = placeGuards({ x: 0, y: top, w: panelWidth, h }, plan.guard, 0)
      layout.data = placeData({ x: panelWidth + PANEL_GAP, y: top, w: panelWidth, h }, plan.data, 0)
      layout.height = top + h
    } else {
      let next = top
      if (guards.length) {
        layout.guards = placeGuards({ x: 0, y: next, w: width, h: plan.guardHeight }, plan.guard, 0)
        next += plan.guardHeight + PANEL_GAP
      }
      if (boundaries.length) {
        layout.data = placeData({ x: 0, y: next, w: width, h: plan.dataHeight }, plan.data, 0)
        next += plan.dataHeight + PANEL_GAP
      }
      layout.height = next - PANEL_GAP
    }
    const drop = (panel: PanelShape<unknown> | null) => {
      if (!panel || panel.box.y !== top) return null
      const x = panel.box.x + panel.box.w / 2
      return { points: [{ x, y: height }, { x, y: top }] }
    }
    layout.dataLink = drop(layout.data)
    const guardDrop = drop(layout.guards)
    layout.guardLink = guardDrop && { lines: [guardDrop.points], ticks: [] }
    return layout
  }

  // Beside the stack: guards on top, records at the bottom next to the storage layer.
  const railX = width - railWidth
  const itemCount = side.data.length + side.guard.length
  const railSpare = height - side.height
  const grow = Math.min(10, railSpare / itemCount)
  const both = side.data.length > 0 && side.guard.length > 0
  const guardHeight = both ? side.guardHeight + grow * side.guard.length : height
  const dataHeight = both ? side.dataHeight + grow * side.data.length : height
  if (side.guard.length) layout.guards = placeGuards({ x: railX, y: 0, w: railWidth, h: guardHeight }, side.guard, grow)
  if (side.data.length) layout.data = placeData({ x: railX, y: height - dataHeight, w: railWidth, h: dataHeight }, side.data, grow)

  // Guards hold for every layer: one trunk in the gutter with a tick into each band.
  const trunkX = mainWidth + 20
  const shared = layout.guards !== null && layout.data !== null
  const tickY = (index: number) => {
    const { box } = layerShapes[index]!
    return box.y + box.h * (shared && index === dataLayer ? 0.3 : 0.5)
  }
  let trunkBottom = -Infinity
  if (layout.guards) {
    const { box } = layout.guards
    const ys = layerShapes.map((_, index) => tickY(index))
    const start = ys.find(value => value > box.y + 20 && value < box.y + box.h - 20) ?? box.y + box.h / 2
    const first = Math.min(...ys, start)
    trunkBottom = Math.max(...ys, start)
    const end = mainWidth + DOT
    // The outer two ticks and the trunk are one line, so that dashes never overlap.
    const reach = (value: number) => (ys.includes(value) ? [{ x: end, y: value }, { x: trunkX, y: value }] : [{ x: trunkX, y: value }])
    const inner = ys.filter(value => value > first && value < trunkBottom)
    layout.guardLink = {
      lines: [
        first === trunkBottom ? reach(first) : [...reach(first), ...reach(trunkBottom).reverse()],
        ...inner.map(value => [{ x: trunkX, y: value }, { x: end, y: value }]),
        [{ x: trunkX, y: start }, { x: railX, y: start }],
      ],
      ticks: ys.map((value, layer) => ({ layer, at: { x: end, y: value } })),
    }
  }
  if (layout.data) {
    const { box } = layout.data
    const band = layerShapes[dataLayer]!.box
    const from = band.y + band.h * (shared ? 0.7 : 0.5)
    const to = clamp(from, box.y + 20, box.y + box.h - 20)
    const elbow = mainWidth + 38
    layout.dataLink = {
      points: from === to
        ? [{ x: mainWidth + DOT, y: from }, { x: railX, y: to }]
        : [{ x: mainWidth + DOT, y: from }, { x: elbow, y: from }, { x: elbow, y: to }, { x: railX, y: to }],
      hop: from < trunkBottom ? { x: trunkX, y: from } : undefined,
    }
  }
  return layout
}
