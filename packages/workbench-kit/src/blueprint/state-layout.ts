import { fitText, textWidth, type Box, type Direction, type FittedText, type Point } from './diagram-geometry'
import type { BlueprintStateMachineSpec } from './types'

export const STATE_TYPE = 13
export const STATE_LINE = 17

const GAP_MIN = 36
const GAP_MAX = 88
const LANE = 12
/** Room between a state and its nearest lane, enough for an arrowhead. */
const LANE_START = 18
const EDGE = 2

export interface StateShape { index: number; name: string; label: FittedText; box: Box }

export interface StateEdge {
  from: number
  to: number
  /** Index in the machine's transitions. Null for the order in which states are listed, with no condition given. */
  transition: number | null
  points: Point[]
  heading: Direction
}

export interface StateFlowLayout { width: number; height: number; states: StateShape[]; edges: StateEdge[] }

type Side = 'top' | 'bottom'

/** Transitions that share a start or an end run along one line, like a bus with a branch per state. */
interface Bus {
  hub: number
  members: number[]
  /** True when the arrows leave the hub. */
  out: boolean
  side: Side
}

/** States the transitions never mention still belong to the sequence, unless it already ended. */
function listedOrder(count: number, pairs: readonly { from: number; to: number }[]): [number, number][] {
  const enters = new Set(pairs.map(pair => pair.to))
  const leaves = new Set(pairs.map(pair => pair.from))
  const known = (index: number) => enters.has(index) || leaves.has(index)
  const steps: [number, number][] = []
  for (let start = 0; start < count; start += 1) {
    if (known(start)) continue
    let end = start
    while (end + 1 < count && !known(end + 1)) end += 1
    const next = end + 1
    const ends = next < count && !leaves.has(next)
    if (!ends) {
      if (start > 0) steps.push([start - 1, start])
      for (let index = start; index < end; index += 1) steps.push([index, index + 1])
      if (next < count) steps.push([end, next])
    }
    start = end
  }
  return steps
}

function groupBuses(pairs: readonly { from: number; to: number }[]): Bus[] {
  const buses: Bus[] = []
  let rest = [...pairs]
  while (rest.length > 0) {
    let best: { hub: number; out: boolean; size: number } | null = null
    for (const pair of rest) {
      for (const out of [true, false]) {
        const hub = out ? pair.from : pair.to
        const size = rest.filter(other => (out ? other.from : other.to) === hub).length
        if (!best || size > best.size) best = { hub, out, size }
      }
    }
    const { hub, out, size } = best!
    const taken = rest.filter(pair => (out ? pair.from : pair.to) === hub)
    rest = rest.filter(pair => !taken.includes(pair))
    const members = taken.map(pair => (out ? pair.to : pair.from))
    // Moving on goes above the states and coming back goes below them.
    const forward = size === 1 ? taken[0]!.to > taken[0]!.from : out
    buses.push({ hub, members, out, side: forward ? 'top' : 'bottom' })
  }
  return buses
}

/** Place the states in reading order, wrapping as needed, and route every declared transition around them. */
export function layoutStateFlow(machine: BlueprintStateMachineSpec, requestedWidth: number): StateFlowLayout | null {
  const count = machine.states.length
  if (count === 0) return null
  const available = Math.max(240, Math.round(requestedWidth))

  const pairs: { from: number; to: number; transition: number }[] = []
  machine.transitions.forEach(({ from, to }, transition) => {
    const pair = { from: machine.states.indexOf(from), to: machine.states.indexOf(to), transition }
    const known = pairs.some(other => other.from === pair.from && other.to === pair.to)
    if (pair.from >= 0 && pair.to >= 0 && pair.from !== pair.to && !known) pairs.push(pair)
  })
  const transitionOf = (from: number, to: number) => pairs.find(pair => pair.from === from && pair.to === to)!.transition

  const widest = Math.max(...machine.states.map(state => textWidth(state, STATE_TYPE)))
  const roomy = Math.min(176, Math.max(84, Math.ceil(widest) + 28))
  // Prefer one row with two-line labels to a second row.
  const oneRow = (available - 2 * EDGE - (count - 1) * GAP_MIN) / count
  const nodeWidth = roomy <= oneRow ? roomy : oneRow >= Math.min(roomy, 104) ? Math.floor(oneRow) : Math.min(roomy, 132)
  const labels = machine.states.map(state => fitText(state, nodeWidth - 20, STATE_TYPE, 2))
  const nodeHeight = labels.some(label => label.lines.length > 1) ? 50 : 36

  // Routes that span rows run down the left margin, one track each.
  const buildRows = (margin: number) => {
    const room = available - 2 * EDGE - margin
    const perRow = Math.max(1, Math.min(count, Math.floor((room + GAP_MIN) / (nodeWidth + GAP_MIN))))
    return { room, perRow }
  }
  let margin = 0
  let { room, perRow } = buildRows(margin)
  let buses: Bus[] = []
  let straight: typeof pairs = []
  let turns: typeof pairs = []
  // The margin only ever grows, and never past one track per line, so this settles.
  for (;;) {
    const rowOf = (index: number) => Math.floor(index / perRow)
    const besides = (pair: { from: number; to: number }) => Math.abs(pair.from - pair.to) === 1 && rowOf(pair.from) === rowOf(pair.to)
    straight = pairs.filter(besides)
    turns = pairs.filter(pair => !besides(pair) && pair.to === pair.from + 1)
    buses = groupBuses(pairs.filter(pair => !straight.includes(pair) && !turns.includes(pair)))
    const tracks = buses.filter(bus => bus.members.some(member => rowOf(member) !== rowOf(bus.hub))).length
    const needed = tracks ? tracks * LANE + 8 : 0
    if (needed <= margin) break
    margin = needed
    ;({ room, perRow } = buildRows(margin))
  }
  const rowOf = (index: number) => Math.floor(index / perRow)
  const rowCount = Math.ceil(count / perRow)
  const gap = perRow > 1 ? Math.min(GAP_MAX, (room - perRow * nodeWidth) / (perRow - 1)) : 0
  const left = EDGE + margin + (rowCount === 1 ? Math.max(0, (room - perRow * nodeWidth - (perRow - 1) * gap) / 2) : 0)
  const nodeX = (index: number) => left + (index % perRow) * (nodeWidth + gap)

  // Every line that touches the top or bottom of a state gets its own point there.
  const ports = new Map<string, { key: string; toward: number }[]>()
  const addPort = (index: number, side: Side, key: string, toward: number) => {
    const slot = `${index}:${side}`
    ports.set(slot, [...(ports.get(slot) ?? []), { key, toward }])
  }
  const centre = (index: number) => nodeX(index) + nodeWidth / 2
  buses.forEach((bus, id) => {
    const inRow = (index: number) => (rowOf(index) === rowOf(bus.hub) ? centre(index) : 0)
    addPort(bus.hub, bus.side, `bus${id}`, bus.members.map(inRow).reduce((a, b) => a + b, 0) / bus.members.length)
    for (const member of bus.members) addPort(member, bus.side, `bus${id}`, rowOf(member) === rowOf(bus.hub) ? centre(bus.hub) : 0)
  })
  const dotted = listedOrder(count, pairs)
  const wraps = [
    ...turns.map(pair => ({ from: pair.from, to: pair.to, transition: pair.transition as number | null })),
    ...dotted.filter(([from, to]) => rowOf(from) !== rowOf(to)).map(([from, to]) => ({ from, to, transition: null })),
  ]
  wraps.forEach((wrap, id) => {
    addPort(wrap.from, 'bottom', `wrap${id}`, 0)
    addPort(wrap.to, 'top', `wrap${id}`, available)
  })
  const portX = (index: number, side: Side, key: string) => {
    const list = [...ports.get(`${index}:${side}`)!].sort((a, b) => a.toward - b.toward)
    return nodeX(index) + (nodeWidth * (list.findIndex(port => port.key === key) + 1)) / (list.length + 1)
  }

  // One lane per line in each channel. Shorter runs sit closer to the states.
  const track = new Map<number, number>()
  const channels = new Map<string, { key: string; start: number; end: number }[]>()
  const addRun = (row: number, side: Side, key: string, xs: number[]) => {
    const channel = `${row}:${side}`
    channels.set(channel, [...(channels.get(channel) ?? []), { key, start: Math.min(...xs), end: Math.max(...xs) }])
  }
  buses.forEach((bus, id) => {
    const stops = [bus.hub, ...bus.members]
    const rows = new Set(stops.map(rowOf))
    if (rows.size > 1) track.set(id, EDGE + track.size * LANE + 1)
    for (const row of rows) {
      const xs = stops.filter(stop => rowOf(stop) === row).map(stop => portX(stop, bus.side, `bus${id}`))
      if (rows.size > 1) xs.push(track.get(id)!)
      addRun(row, bus.side, `bus${id}`, xs)
    }
  })
  wraps.forEach((wrap, id) => {
    addRun(rowOf(wrap.from), 'bottom', `wrap${id}`, [portX(wrap.from, 'bottom', `wrap${id}`), portX(wrap.to, 'top', `wrap${id}`)])
  })
  const lanes = new Map<string, number>()
  const channelHeight = new Map<string, number>()
  for (const [channel, runs] of channels) {
    const placed: (typeof runs)[] = []
    for (const run of [...runs].sort((a, b) => a.end - a.start - (b.end - b.start))) {
      let lane = placed.findIndex(others => others.every(other => run.end + 8 < other.start || run.start - 8 > other.end))
      if (lane < 0) lane = placed.push([]) - 1
      placed[lane]!.push(run)
      lanes.set(`${channel}:${run.key}`, lane)
    }
    channelHeight.set(channel, LANE_START + (placed.length - 1) * LANE + 4)
  }

  const rowY: number[] = []
  let y = EDGE
  for (let row = 0; row < rowCount; row += 1) {
    const above = channelHeight.get(`${row}:top`) ?? 0
    y += above
    rowY.push(y)
    const below = channelHeight.get(`${row}:bottom`) ?? 0
    // A line that turns into the next row needs room for its arrowhead even without a channel there.
    const into = row + 1 < rowCount && !channelHeight.has(`${row + 1}:top`) ? (below ? 14 : 24) : 0
    y += nodeHeight + below + into
  }
  const laneY = (row: number, side: Side, key: string) => {
    const offset = LANE_START + lanes.get(`${row}:${side}:${key}`)! * LANE
    return side === 'top' ? rowY[row]! - offset : rowY[row]! + nodeHeight + offset
  }
  const sideY = (index: number, side: Side) => rowY[rowOf(index)]! + (side === 'top' ? 0 : nodeHeight)

  const edges: StateEdge[] = []
  const middle = (index: number) => rowY[rowOf(index)]! + nodeHeight / 2
  const addStraight = (from: number, to: number, transition: number | null) => {
    const forward = to > from
    const paired = straight.some(pair => pair.from === to && pair.to === from)
    const lineY = middle(from) + (paired ? (forward ? -7 : 7) : 0)
    edges.push({
      from, to, transition, heading: forward ? 'right' : 'left',
      points: [{ x: forward ? nodeX(from) + nodeWidth : nodeX(from), y: lineY }, { x: forward ? nodeX(to) : nodeX(to) + nodeWidth, y: lineY }],
    })
  }
  for (const pair of straight) addStraight(pair.from, pair.to, pair.transition)
  for (const [from, to] of dotted) if (rowOf(from) === rowOf(to)) addStraight(from, to, null)
  wraps.forEach((wrap, id) => {
    const key = `wrap${id}`
    const x1 = portX(wrap.from, 'bottom', key)
    const x2 = portX(wrap.to, 'top', key)
    const lane = laneY(rowOf(wrap.from), 'bottom', key)
    edges.push({
      ...wrap, heading: 'down',
      points: [{ x: x1, y: sideY(wrap.from, 'bottom') }, { x: x1, y: lane }, { x: x2, y: lane }, { x: x2, y: sideY(wrap.to, 'top') }],
    })
  })
  buses.forEach((bus, id) => {
    const key = `bus${id}`
    const hubRow = rowOf(bus.hub)
    const hubX = portX(bus.hub, bus.side, key)
    const hubLane = laneY(hubRow, bus.side, key)
    for (const member of bus.members) {
      const row = rowOf(member)
      const x = portX(member, bus.side, key)
      const lane = laneY(row, bus.side, key)
      const across = row === hubRow ? [] : [{ x: track.get(id)!, y: hubLane }, { x: track.get(id)!, y: lane }]
      const points = [{ x: hubX, y: sideY(bus.hub, bus.side) }, { x: hubX, y: hubLane }, ...across, { x, y: lane }, { x, y: sideY(member, bus.side) }]
      const from = bus.out ? bus.hub : member
      const to = bus.out ? member : bus.hub
      edges.push({
        from, to, transition: transitionOf(from, to),
        points: bus.out ? points : points.reverse(),
        heading: bus.side === 'top' ? 'down' : 'up',
      })
    }
  })

  return {
    width: available,
    height: y + EDGE,
    states: machine.states.map((name, index) => ({
      index, name, label: labels[index]!, box: { x: nodeX(index), y: rowY[rowOf(index)]!, w: nodeWidth, h: nodeHeight },
    })),
    edges,
  }
}
