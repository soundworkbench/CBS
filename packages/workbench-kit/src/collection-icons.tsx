import * as React from 'react'

export interface CollectionIconProps extends Omit<React.SVGProps<SVGSVGElement>, 'children'> {
  size?: number
}

function createIcon(displayName: string, renderPaths: () => React.ReactNode) {
  const Icon = React.forwardRef<SVGSVGElement, CollectionIconProps>(
    ({ size = 16, fill = 'none', stroke = 'currentColor', strokeWidth = 2, ...props }, ref) => (
      <svg
        ref={ref}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={props['aria-label'] ? undefined : true}
        {...props}
      >
        {renderPaths()}
      </svg>
    ),
  )
  Icon.displayName = displayName
  return Icon
}

export const IconArrowDown = createIcon('IconArrowDown', () => (
  <>
    <path d="M12 5v14" />
    <path d="m19 12-7 7-7-7" />
  </>
))

export const IconArrowLeft = createIcon('IconArrowLeft', () => (
  <>
    <path d="m12 19-7-7 7-7" />
    <path d="M19 12H5" />
  </>
))

export const IconArrowRight = createIcon('IconArrowRight', () => (
  <>
    <path d="M5 12h14" />
    <path d="m12 5 7 7-7 7" />
  </>
))

export const IconArrowUp = createIcon('IconArrowUp', () => (
  <>
    <path d="m5 12 7-7 7 7" />
    <path d="M12 19V5" />
  </>
))

export const IconBuilding = createIcon('IconBuilding', () => (
  <>
    <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
    <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
    <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
    <path d="M10 6h4" />
    <path d="M10 10h4" />
    <path d="M10 14h4" />
    <path d="M10 18h4" />
  </>
))

export const IconCalendar = createIcon('IconCalendar', () => (
  <>
    <path d="M8 2v4" />
    <path d="M16 2v4" />
    <rect width="18" height="18" x="3" y="4" rx="2" />
    <path d="M3 10h18" />
  </>
))

export const IconCheck = createIcon('IconCheck', () => (
  <path d="M20 6 9 17l-5-5" />
))

export const IconChevronDown = createIcon('IconChevronDown', () => (
  <path d="m6 9 6 6 6-6" />
))

export const IconChevronUp = createIcon('IconChevronUp', () => (
  <path d="m18 15-6-6-6 6" />
))

export const IconClock = createIcon('IconClock', () => (
  <>
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </>
))

export const IconDownload = createIcon('IconDownload', () => (
  <>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" x2="12" y1="15" y2="3" />
  </>
))

export const IconFilter = createIcon('IconFilter', () => (
  <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
))

export const IconLock = createIcon('IconLock', () => (
  <>
    <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </>
))

export const IconMoreHorizontal = createIcon('IconMoreHorizontal', () => (
  <>
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
    <circle cx="5" cy="12" r="1" />
  </>
))

export const IconPanelLeft = createIcon('IconPanelLeft', () => (
  <>
    <rect width="18" height="18" x="3" y="3" rx="2" />
    <path d="M9 3v18" />
  </>
))

export const IconPin = createIcon('IconPin', () => (
  <>
    <path d="M12 17v5" />
    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
  </>
))

export const IconPinOff = createIcon('IconPinOff', () => (
  <>
    <path d="M12 17v5" />
    <path d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89" />
    <path d="m2 2 20 20" />
    <path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11" />
  </>
))

export const IconPlus = createIcon('IconPlus', () => (
  <>
    <path d="M5 12h14" />
    <path d="M12 5v14" />
  </>
))

export const IconRotateCcw = createIcon('IconRotateCcw', () => (
  <>
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
  </>
))

export const IconSearch = createIcon('IconSearch', () => (
  <>
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </>
))

export const IconSlidersHorizontal = createIcon('IconSlidersHorizontal', () => (
  <>
    <line x1="21" x2="14" y1="4" y2="4" />
    <line x1="10" x2="3" y1="4" y2="4" />
    <line x1="21" x2="12" y1="12" y2="12" />
    <line x1="8" x2="3" y1="12" y2="12" />
    <line x1="21" x2="16" y1="20" y2="20" />
    <line x1="12" x2="3" y1="20" y2="20" />
    <line x1="14" x2="14" y1="2" y2="6" />
    <line x1="8" x2="8" y1="10" y2="14" />
    <line x1="16" x2="16" y1="18" y2="22" />
  </>
))

export const IconStar = createIcon('IconStar', () => (
  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
))

export const IconUser = createIcon('IconUser', () => (
  <>
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </>
))

export const IconX = createIcon('IconX', () => (
  <>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </>
))
