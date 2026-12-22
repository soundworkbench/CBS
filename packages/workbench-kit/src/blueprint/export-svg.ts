/** Turn a diagram on screen into a file that looks the same without the page's style sheet. */

const PAINT = ['fill', 'stroke'] as const
const PLAIN = ['stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-size', 'font-weight', 'text-anchor'] as const
const FONTS = `"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif`

interface Rgba { hex: string; alpha: number }

/** Computed colours come as rgb() or color(srgb …). Slide software reads neither reliably, so both become hex. */
export function toHexColor(value: string): Rgba | null {
  const parts = value.match(/^(rgba?|color)\((?:srgb\s+)?([^)]+)\)$/)
  if (!parts) return null
  const scale = parts[1] === 'color' ? 255 : 1
  const numbers = parts[2]!.split(/[\s,/]+/).filter(Boolean).map(part => (part.endsWith('%') ? Number.parseFloat(part) / 100 : Number(part)))
  if (numbers.length < 3 || numbers.some(Number.isNaN)) return null
  const hex = numbers.slice(0, 3)
    .map(channel => Math.round(Math.min(255, Math.max(0, channel * scale))).toString(16).padStart(2, '0'))
    .join('')
  return { hex: `#${hex}`, alpha: numbers[3] ?? 1 }
}

/** Any other notation goes through a canvas, which always answers in plain pixels. */
function paintedColor(value: string): Rgba | null {
  const direct = toHexColor(value)
  if (direct) return direct
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return null
  context.fillStyle = value
  context.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
  return toHexColor(`rgba(${r}, ${g}, ${b}, ${(a ?? 255) / 255})`)
}

function inlineStyle(element: Element) {
  const style = getComputedStyle(element)
  for (const name of PAINT) {
    const value = style.getPropertyValue(name)
    if (!value) continue
    const color = value === 'none' ? null : paintedColor(value)
    element.setAttribute(name, color ? color.hex : value)
    if (color && color.alpha < 1) element.setAttribute(`${name}-opacity`, String(Math.round(color.alpha * 1000) / 1000))
  }
  for (const name of PLAIN) {
    const value = style.getPropertyValue(name)
    if (value) element.setAttribute(name, value)
  }
}

/** Serialise the diagram at rest: no selection, no focus ring, every colour resolved for the current theme. */
export function serializeDiagram(svg: SVGSVGElement, title: string): string {
  const copy = svg.cloneNode(true) as SVGSVGElement
  // Styles only resolve inside the page. The copy sits there unseen, and being new it has no running transitions.
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden'
  for (const element of [copy, ...copy.querySelectorAll('*')]) {
    for (const name of ['data-state', 'data-active', 'tabindex', 'role', 'aria-pressed', 'aria-label', 'aria-labelledby', 'id']) {
      element.removeAttribute(name)
    }
  }
  copy.querySelectorAll('[data-export="skip"]').forEach(element => element.remove())
  svg.parentElement!.append(host)
  try {
    host.append(copy)
    const surface = paintedColor(getComputedStyle(copy).getPropertyValue('background-color'))
    copy.querySelectorAll('rect, path, circle, text').forEach(inlineStyle)

    const { width, height } = svg.viewBox.baseVal ?? {}
    const [, , boxWidth, boxHeight] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number)
    const w = width || boxWidth || 0
    const h = height || boxHeight || 0
    const pad = 24
    const make = (name: string) => document.createElementNS('http://www.w3.org/2000/svg', name)
    if (surface && surface.alpha > 0) {
      const background = make('rect')
      for (const [name, value] of Object.entries({ x: -pad, y: -pad, width: w + 2 * pad, height: h + 2 * pad, fill: surface.hex })) {
        background.setAttribute(name, String(value))
      }
      copy.prepend(background)
    }
    const heading = make('title')
    heading.textContent = title
    copy.prepend(heading)
    copy.setAttribute('role', 'img')
    copy.setAttribute('viewBox', `${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}`)
    copy.setAttribute('width', String(w + 2 * pad))
    copy.setAttribute('height', String(h + 2 * pad))
    copy.setAttribute('font-family', FONTS)
    for (const element of [copy, ...copy.querySelectorAll('*')]) {
      element.removeAttribute('class')
      element.removeAttribute('style')
      for (const { name } of [...element.attributes]) if (name.startsWith('data-')) element.removeAttribute(name)
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(copy)}\n`
  } finally {
    host.remove()
  }
}

export function downloadDiagram(svg: SVGSVGElement, title: string) {
  const url = URL.createObjectURL(new Blob([serializeDiagram(svg, title)], { type: 'image/svg+xml;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${title.replace(/[\\/:*?"<>|\s]+/g, '-')}.svg`
  link.click()
  // Safari still reads the URL after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
