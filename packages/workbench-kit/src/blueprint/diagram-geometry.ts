/** Text fitting and path helpers shared by the blueprint diagrams. All of it is pure and DOM free. */

export interface Point { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }

/** Lines that fit their box, and whether anything had to be left out. */
export interface FittedText { lines: string[]; shortened: boolean }

const WIDE = /[\u1100-\u115f\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3ffff}]/u
const NO_LINE_START = /^[-_，。、；：！？）》」』”’,.;:!?)\]}%/]/

/** Estimated advance of one character, in ems. Errs on the wide side so that no system font overflows. */
function advance(char: string): number {
  if (WIDE.test(char)) return 1
  if (/[mwMW@%—…“”]/.test(char)) return 0.95
  if (/[A-Z&#+=<>~]/.test(char)) return 0.72
  if (/[ijl.,:;'|!()[\]{} /tfr-]/.test(char)) return 0.4
  return 0.6
}

export function textWidth(text: string, fontSize: number): number {
  let ems = 0
  for (const char of text) ems += advance(char)
  return ems * fontSize
}

const WORDS = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null

/** Split where a line may break: between words, after separators and at camelCase humps, never before closing punctuation. */
function breakable(text: string): string[] {
  const words = WORDS ? Array.from(WORDS.segment(text), item => item.segment) : [...text]
  const pieces: string[] = []
  let previous = ''
  for (const word of words) {
    for (const part of word.split(/(?<=[a-z\d])(?=[A-Z])|(?<=[_.\-])/)) {
      const joined = previous === '' || NO_LINE_START.test(part) || part === ' ' || /[（(《「『“‘[{]$/.test(previous)
        // Without a segmenter every character arrives alone, so Latin words are put back together here.
        || (/[A-Za-z\d]$/.test(previous) && /^[a-z\d]/.test(part)) || (/[A-Z]$/.test(previous) && /^[A-Z]/.test(part))
      if (joined && pieces.length) pieces[pieces.length - 1] += part
      else pieces.push(part)
      previous = part
    }
  }
  return pieces
}

function wrap(text: string, maxWidth: number, fontSize: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const piece of breakable(text)) {
    if (textWidth((line + piece).trimEnd(), fontSize) <= maxWidth) {
      line += piece
      continue
    }
    if (line.trim()) lines.push(line.trim())
    line = ''
    // One unbreakable run wider than the box, such as a long hash: cut it by character.
    for (const char of piece.trimStart()) {
      if (line && textWidth(line + char, fontSize) > maxWidth) {
        lines.push(line)
        line = ''
      }
      line += char
    }
  }
  if (line.trim()) lines.push(line.trim())
  return lines
}

function ellipsize(text: string, maxWidth: number, fontSize: number): string {
  const chars = [...text]
  while (chars.length > 1 && textWidth(`${chars.join('')}…`, fontSize) > maxWidth) chars.pop()
  return `${chars.join('').trimEnd()}…`
}

/** Wrap into at most `maxLines` lines of similar length. Longer text ends in an ellipsis. */
export function fitText(text: string, maxWidth: number, fontSize: number, maxLines: number): FittedText {
  const clean = text.replace(/\s+/g, ' ').trim()
  const lines = wrap(clean, maxWidth, fontSize)
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    // Cut from the original text, which still has the spaces that wrapping dropped.
    const start = kept.slice(0, -1).reduce((from, line) => clean.indexOf(line, from) + line.length, 0)
    kept[maxLines - 1] = ellipsize(clean.slice(start).trim(), maxWidth, fontSize)
    return { lines: kept, shortened: true }
  }
  if (lines.length < 2) return { lines, shortened: false }
  // Narrow the measure while the line count holds, so that no line is left with one lone character.
  let balanced = lines
  for (let width = maxWidth - fontSize; width > maxWidth * 0.5; width -= fontSize / 2) {
    const next = wrap(clean, width, fontSize)
    if (next.length > lines.length) break
    balanced = next
  }
  return { lines: balanced, shortened: false }
}

/** The text itself when it fits. Otherwise its opening clause without asides, which reads better than a cut sentence. */
export function fitHeadline(text: string, maxWidth: number, fontSize: number, maxLines: number): FittedText {
  const full = fitText(text, maxWidth, fontSize, maxLines)
  if (!full.shortened) return full
  const plain = text.replace(/（[^（）]*）|\([^()]*\)/g, '')
  const clause = plain.split(/[：，。；]/)[0]!.trim()
  const headline = clause.length >= 4 ? clause : plain
  const fitted = fitText(headline, maxWidth, fontSize, maxLines)
  // One more line is better than a clause cut in half.
  return { ...(fitted.shortened && maxLines > 1 ? fitText(headline, maxWidth, fontSize, maxLines + 1) : fitted), shortened: true }
}

/** As many names as fit on one line, then a count of all of them. */
export function fitNames(names: readonly string[], maxWidth: number, fontSize: number): FittedText {
  const all = names.join('、')
  if (textWidth(all, fontSize) <= maxWidth) return { lines: all ? [all] : [], shortened: false }
  const short = names.map(name => name.replace(/（[^（）]*）|\([^()]*\)/g, '').trim() || name)
  const total = names.length > 1 ? ` 等 ${names.length} 处` : ''
  for (let count = names.length; count > 0; count -= 1) {
    const line = short.slice(0, count).join('、') + (count < names.length ? total : '')
    if (textWidth(line, fontSize) <= maxWidth) return { lines: [line], shortened: true }
  }
  return { lines: [ellipsize(short[0]!, maxWidth - textWidth(total, fontSize), fontSize) + total], shortened: true }
}

const round = (value: number) => Math.round(value * 100) / 100

/** An orthogonal polyline with rounded corners. */
export function roundedPath(points: readonly Point[], radius = 6): string {
  const path = points.filter((point, index) => {
    const previous = points[index - 1]
    return !previous || previous.x !== point.x || previous.y !== point.y
  })
  return path.map((point, index) => {
    const previous = path[index - 1]
    const next = path[index + 1]
    if (!previous) return `M${round(point.x)} ${round(point.y)}`
    if (!next) return `L${round(point.x)} ${round(point.y)}`
    const before = Math.hypot(point.x - previous.x, point.y - previous.y)
    const after = Math.hypot(next.x - point.x, next.y - point.y)
    const r = Math.min(radius, before / 2, after / 2)
    const start = { x: point.x - ((point.x - previous.x) / before) * r, y: point.y - ((point.y - previous.y) / before) * r }
    const end = { x: point.x + ((next.x - point.x) / after) * r, y: point.y + ((next.y - point.y) / after) * r }
    return `L${round(start.x)} ${round(start.y)}Q${round(point.x)} ${round(point.y)} ${round(end.x)} ${round(end.y)}`
  }).join('')
}

export type Direction = 'up' | 'down' | 'left' | 'right'

/** A filled arrowhead with its tip on the point. Drawn as a shape because slide software drops SVG markers. */
export function arrowHead(tip: Point, direction: Direction, size = 7): string {
  const half = size * 0.6
  const [dx, dy] = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] }[direction] as [number, number]
  const base = { x: tip.x + dx * size, y: tip.y + dy * size }
  return `M${round(tip.x)} ${round(tip.y)}L${round(base.x + dy * half)} ${round(base.y + dx * half)}L${round(base.x - dy * half)} ${round(base.y - dx * half)}Z`
}
