// @vitest-environment jsdom
import * as React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as mainIndex from '../src/index'
import { POINTER_ACTIVATION_DISTANCE, SortableItem, SortableList } from '../src/dnd'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

interface DemoRow {
  id: string
  label: string
}

const ROWS: DemoRow[] = [
  { id: 'row-1', label: '第一项' },
  { id: 'row-2', label: '第二项' },
  { id: 'row-3', label: '第三项' },
]

describe('SortableList & SortableItem (./dnd)', () => {
  it('stays isolated from the main barrel entry and sets 5px pointer activation distance', () => {
    expect('SortableList' in mainIndex).toBe(false)
    expect('SortableItem' in mainIndex).toBe(false)
    expect(POINTER_ACTIVATION_DISTANCE).toBe(5)
  })

  it('exposes keyboard accessibility attributes on sortable items and dedicated handles', () => {
    const onReorder = vi.fn()
    const { rerender } = render(
      <SortableList
        items={ROWS}
        onReorder={onReorder}
        ariaLabel="任务顺序"
        renderItem={(item) => <span>{item.label}</span>}
      />,
    )

    const list = screen.getByRole('list', { name: '任务顺序' })
    const items = list.querySelectorAll<HTMLElement>('[data-slot="sortable-item"]')
    expect(items).toHaveLength(3)
    expect(items[0]?.getAttribute('aria-roledescription')).toBe('sortable')
    expect(items[0]?.getAttribute('tabindex')).toBe('0')
    expect(items[0]?.getAttribute('aria-describedby')).toBeTruthy()

    rerender(
      <SortableList
        items={ROWS}
        onReorder={onReorder}
        showHandle
        renderItem={(item) => <span>{item.label}</span>}
      />,
    )

    const handles = screen.getAllByRole('button', { name: '拖拽排序' })
    expect(handles).toHaveLength(3)
    expect(handles[0]?.getAttribute('aria-roledescription')).toBe('sortable')
    expect(handles[0]?.getAttribute('tabindex')).toBe('0')
  })

  it('invokes onReorder with moved array and metadata on keyboard sort', async () => {
    const onReorder = vi.fn()
    render(
      <SortableList
        items={ROWS}
        onReorder={onReorder}
        renderItem={(item) => <span>{item.label}</span>}
      />,
    )

    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="sortable-item"]'),
    )
    items.forEach((el, index) => {
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: index * 48,
        width: 320,
        height: 40,
        top: index * 48,
        right: 320,
        bottom: index * 48 + 40,
        left: 0,
        toJSON: () => ({}),
      } as DOMRect)
    })

    const first = items[0]!
    first.focus()
    fireEvent.keyDown(first, { code: 'Space', key: ' ' })

    await waitFor(() => {
      expect(first.getAttribute('data-dragging')).toBe('true')
      expect(document.querySelector('[data-slot="sortable-overlay"]')).toBeTruthy()
    })

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })

    fireEvent.keyDown(document, { code: 'ArrowDown', key: 'ArrowDown' })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })

    fireEvent.keyDown(document, { code: 'Space', key: ' ' })

    await waitFor(() => {
      expect(onReorder).toHaveBeenCalledTimes(1)
    })
    const [nextItems, meta] = onReorder.mock.calls[0]!
    expect(nextItems.map((entry: DemoRow) => entry.id)).toEqual(['row-2', 'row-1', 'row-3'])
    expect(meta).toMatchObject({
      activeId: 'row-1',
      overId: 'row-2',
      oldIndex: 0,
      newIndex: 1,
      item: ROWS[0],
    })
  })

  it('does not trigger drag on normal click below 5px threshold and honors disabled state', () => {
    const onReorder = vi.fn()
    const onClick = vi.fn()

    const { rerender } = render(
      <SortableList items={ROWS} onReorder={onReorder}>
        {ROWS.map((row) => (
          <SortableItem key={row.id} id={row.id}>
            <button
              type="button"
              data-testid={`btn-${row.id}`}
              onClick={() => onClick(row.id)}
            >
              {row.label}
            </button>
          </SortableItem>
        ))}
      </SortableList>,
    )

    const button = screen.getByTestId('btn-row-1')
    fireEvent.pointerDown(button, { clientX: 10, clientY: 10, button: 0, pointerId: 1 })
    fireEvent.pointerMove(button, { clientX: 12, clientY: 11, pointerId: 1 })
    fireEvent.pointerUp(button, { clientX: 12, clientY: 11, pointerId: 1 })
    fireEvent.click(button)

    expect(onClick).toHaveBeenCalledWith('row-1')
    expect(onReorder).not.toHaveBeenCalled()

    rerender(
      <SortableList
        items={ROWS}
        onReorder={onReorder}
        disabled
        renderItem={(item) => <span>{item.label}</span>}
      />,
    )
    const firstItem = document.querySelector<HTMLElement>('[data-slot="sortable-item"]')
    expect(firstItem?.getAttribute('data-disabled')).toBe('true')
    expect(firstItem?.getAttribute('aria-disabled')).toBe('true')
  })
})
