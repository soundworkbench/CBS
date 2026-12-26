import * as React from 'react'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
  type DraggableAttributes,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'
import { cn } from './utils'

export { arrayMove }
export type { UniqueIdentifier }

/** Default pointer activation distance (px) to prevent accidental drags during clicks. */
export const POINTER_ACTIVATION_DISTANCE = 5

export interface SortableReorderMeta<T> {
  activeId: UniqueIdentifier
  overId: UniqueIdentifier
  oldIndex: number
  newIndex: number
  item: T
}

export interface SortableItemRenderState {
  isDragging: boolean
  attributes: DraggableAttributes
  listeners: Record<string, unknown> | undefined
  setActivatorNodeRef: (element: HTMLElement | null) => void
}

export interface SortableItemProps {
  /** Stable unique identifier matching an entry in `SortableList`. */
  id: UniqueIdentifier
  /** Disable dragging for this item. */
  disabled?: boolean
  /**
   * Render a built-in quiet drag handle button (`GripVertical`) as the sole drag activator
   * so interactive controls inside the item remain directly clickable.
   */
  showHandle?: boolean
  /** Accessible label for the built-in drag handle button. Defaults to `'拖拽排序'`. */
  handleLabel?: string
  /** Optional custom class name on the item container. */
  className?: string
  /** Optional inline styles merged with sortable transform/transition styles. */
  style?: React.CSSProperties
  /** Item content or render function receiving drag handle bindings. */
  children: React.ReactNode | ((state: SortableItemRenderState) => React.ReactNode)
}

/**
 * Individual sortable item built on `@dnd-kit/sortable`.
 *
 * Supports whole-item dragging by default, a built-in quiet drag handle (`showHandle`),
 * or full custom handle wiring via a render-prop child.
 */
export function SortableItem({
  id,
  disabled = false,
  showHandle = false,
  handleLabel = '拖拽排序',
  className,
  style,
  children,
}: SortableItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled })

  const itemStyle: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.45 : undefined,
    ...style,
  }

  const isRenderProp = typeof children === 'function'
  const bindToRoot = !showHandle && !isRenderProp

  return (
    <div
      ref={setNodeRef}
      data-slot="sortable-item"
      data-sortable-id={String(id)}
      data-dragging={isDragging ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      className={cn(
        'sw-sortable-item relative flex items-center gap-2 rounded-md border border-border bg-card transition-colors',
        bindToRoot && !disabled && 'cursor-grab active:cursor-grabbing',
        disabled && 'opacity-60',
        className,
      )}
      style={itemStyle}
      {...(bindToRoot ? attributes : {})}
      {...(bindToRoot ? listeners : {})}
    >
      {showHandle && !isRenderProp ? (
        <button
          ref={setActivatorNodeRef}
          type="button"
          disabled={disabled}
          aria-label={handleLabel}
          data-slot="sortable-handle"
          className={cn(
            'sw-sortable-handle inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            !disabled && 'cursor-grab active:cursor-grabbing',
            disabled && 'cursor-not-allowed opacity-50',
          )}
          {...attributes}
          {...listeners}
        >
          <GripVertical size={15} aria-hidden="true" />
        </button>
      ) : null}
      {isRenderProp
        ? children({
            isDragging,
            attributes,
            listeners,
            setActivatorNodeRef,
          })
        : children}
    </div>
  )
}

export interface SortableListProps<T extends { id: UniqueIdentifier }> {
  /** Ordered list of items; each item must expose a stable `id`. */
  items: readonly T[]
  /** Called with the reordered array and move metadata after a valid drop. */
  onReorder: (nextItems: T[], meta: SortableReorderMeta<T>) => void
  /** Render each item's inner content; automatically wrapped in `SortableItem`. */
  renderItem?: (item: T, index: number) => React.ReactNode
  /** Render the floating CBS 2.0 light-border `DragOverlay` for the active item. */
  renderOverlay?: (item: T) => React.ReactNode
  /** Alternative to `renderItem`: compose `<SortableItem>` elements directly. */
  children?: React.ReactNode
  /** Sorting axis. Defaults to `'vertical'`. */
  direction?: 'vertical' | 'horizontal'
  /** Pointer movement threshold in px before drag starts. Defaults to `5`. */
  activationDistance?: number
  /** Show built-in drag handles when using `renderItem`. Defaults to `false`. */
  showHandle?: boolean
  /** Disable all drag interactions in the list. */
  disabled?: boolean
  /** Accessible label for the list container. */
  ariaLabel?: string
  /** Optional class name for the list container. */
  className?: string
  /** Optional class name for the floating `DragOverlay` surface. */
  overlayClassName?: string
}

const DEFAULT_ANNOUNCEMENTS: Announcements = {
  onDragStart({ active }) {
    return `已开始拖拽排序项 ${String(active.id)}。`
  },
  onDragOver({ active, over }) {
    if (over) {
      return `排序项 ${String(active.id)} 已移动到 ${String(over.id)} 位置。`
    }
    return `排序项 ${String(active.id)} 当前不在可放置区域内。`
  },
  onDragEnd({ active, over }) {
    if (over) {
      return `已将排序项 ${String(active.id)} 放置到 ${String(over.id)} 位置。`
    }
    return `已结束拖拽排序项 ${String(active.id)}。`
  },
  onDragCancel({ active }) {
    return `已取消拖拽排序项 ${String(active.id)}。`
  },
}

const OVERLAY_SURFACE_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--sw-surface, rgb(255, 255, 255))',
  borderColor: 'var(--sw-border, rgb(223, 227, 236))',
  boxShadow: 'var(--sw-shadow-md, 0 8px 20px -6px rgba(24, 28, 38, 0.14))',
}

/**
 * Accessible drag-and-drop sortable list built on `@dnd-kit/core` and `@dnd-kit/sortable`.
 *
 * - Configures `PointerSensor` with a 5px activation threshold so clicks are not hijacked.
 * - Configures `KeyboardSensor` with `sortableKeyboardCoordinates` for full keyboard sorting.
 * - Renders a CBS 2.0 light-border floating `DragOverlay` without heavy shadows or candy fills.
 */
export function SortableList<T extends { id: UniqueIdentifier }>({
  items,
  onReorder,
  renderItem,
  renderOverlay,
  children,
  direction = 'vertical',
  activationDistance = POINTER_ACTIVATION_DISTANCE,
  showHandle = false,
  disabled = false,
  ariaLabel = '可排序列表',
  className,
  overlayClassName,
}: SortableListProps<T>) {
  const [activeId, setActiveId] = React.useState<UniqueIdentifier | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: activationDistance,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  const itemIds = React.useMemo(() => items.map((item) => item.id), [items])
  const activeItem = React.useMemo(
    () => (activeId == null ? null : items.find((item) => item.id === activeId) ?? null),
    [activeId, items],
  )
  const strategy =
    direction === 'horizontal' ? horizontalListSortingStrategy : verticalListSortingStrategy

  const handleDragStart = React.useCallback((event: DragStartEvent) => {
    setActiveId(event.active.id)
  }, [])

  const handleDragCancel = React.useCallback(() => {
    setActiveId(null)
  }, [])

  const handleDragEnd = React.useCallback(
    (event: DragEndEvent) => {
      setActiveId(null)
      if (disabled) return
      const { active, over } = event
      if (!over || active.id === over.id) return

      const oldIndex = items.findIndex((item) => item.id === active.id)
      const newIndex = items.findIndex((item) => item.id === over.id)
      if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return

      const movedItem = items[oldIndex]
      if (movedItem === undefined) return

      const nextItems = arrayMove([...items], oldIndex, newIndex)
      onReorder(nextItems, {
        activeId: active.id,
        overId: over.id,
        oldIndex,
        newIndex,
        item: movedItem,
      })
    },
    [disabled, items, onReorder],
  )

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
      accessibility={{ announcements: DEFAULT_ANNOUNCEMENTS }}
    >
      <SortableContext items={itemIds} strategy={strategy} disabled={disabled}>
        <div
          role="list"
          aria-label={ariaLabel}
          data-slot="sortable-list"
          data-direction={direction}
          data-disabled={disabled ? 'true' : undefined}
          className={cn(
            'sw-sortable-list flex',
            direction === 'horizontal' ? 'flex-row gap-2' : 'flex-col gap-1.5',
            className,
          )}
        >
          {children ??
            items.map((item, index) => (
              <SortableItem
                key={item.id}
                id={item.id}
                disabled={disabled}
                showHandle={showHandle}
              >
                {renderItem ? renderItem(item, index) : String(item.id)}
              </SortableItem>
            ))}
        </div>
      </SortableContext>
      <DragOverlay>
        {activeItem ? (
          <div
            data-slot="sortable-overlay"
            className={cn(
              'sw-sortable-overlay rounded-md border px-3 py-2 text-sm text-foreground',
              overlayClassName,
            )}
            style={OVERLAY_SURFACE_STYLE}
          >
            {renderOverlay
              ? renderOverlay(activeItem)
              : renderItem
                ? renderItem(
                    activeItem,
                    items.findIndex((item) => item.id === activeItem.id),
                  )
                : String(activeItem.id)}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}
