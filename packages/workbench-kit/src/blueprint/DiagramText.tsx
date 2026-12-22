import * as React from 'react'

interface DiagramTextProps {
  lines: readonly string[]
  x: number
  /** Top of the text block, not a baseline: slide software ignores baseline alignment. */
  y: number
  size: number
  lineHeight: number
  anchor?: 'start' | 'middle'
  className: string
}

export function DiagramText({ lines, x, y, size, lineHeight, anchor, className }: DiagramTextProps) {
  return (
    <>
      {lines.map((line, index) => (
        <text
          key={index}
          className={className}
          x={x}
          y={Math.round((y + index * lineHeight + lineHeight / 2 + size * 0.36) * 10) / 10}
          fontSize={size}
          textAnchor={anchor}
        >
          {line}
        </text>
      ))}
    </>
  )
}

/** Mouse and keyboard behaviour of one selectable shape. */
export function shapeButton(label: string, pressed: boolean, onToggle: () => void) {
  return {
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
    'aria-pressed': pressed,
    onClick: (event: React.MouseEvent) => {
      event.stopPropagation()
      onToggle()
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      onToggle()
    },
  } as const
}
