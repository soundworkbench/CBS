import * as React from 'react'

const interactive = 'button, a, input, select, textarea, label, [role="button"], [role^="menu"], [contenteditable]'

/**
 * Opens a card from anywhere on its surface, without nesting its controls in a button. The title
 * holds the real button, for the keyboard and for the focus to return to.
 */
export function useCardOpen(onOpen: () => void) {
  const opener = React.useRef<HTMLButtonElement>(null)
  return {
    opener,
    onClick(event: React.MouseEvent<HTMLElement>) {
      const target = event.target as Element
      // Events of a menu opened from the card arrive here too, although it is rendered elsewhere.
      if (event.defaultPrevented || !event.currentTarget.contains(target) || target.closest(interactive)) return
      // Dragging across the text selects it.
      if (getSelection()?.isCollapsed === false) return
      opener.current?.focus({ preventScroll: true })
      onOpen()
    },
  }
}
