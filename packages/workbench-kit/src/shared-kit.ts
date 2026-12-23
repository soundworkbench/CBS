import type { ReactNode } from 'react'
import type { RelatedRecordsSectionProps } from './related-records-section'

export * from './utils'
export * from './ui/sidebar'
export * from './ui/dropdown-menu'
export * from './ui/sheet'
export * from './ui/dialog'
export * from './ui/alert-dialog'
export * from './ui/command'
export * from './navigation'
export * from './patterns'
export * from './cards'
export * from './viewer'
export * from './grid'
export * from './charts'
export * from './collaboration-primitives'
export {
  HierarchyTreeTable,
  type HierarchyTreeTableProps,
  type HierarchyTreeNode,
  type HierarchyTreeColumn,
  type HierarchyTreeAttachedRow,
  type HierarchyTreeBadgeTone,
  type HierarchyTreeViewMode,
  type HierarchyTreeColumnPreset,
  type HierarchyTreeQuickFilter,
  type HierarchyTreeQuickFilterTone,
} from './hierarchy-tree-table'
export { HeatmapMatrix } from './heatmap-matrix'
export { FormField, FormSection } from './record-forms'
export { StageStepper, FilterBar, BulkActionBar } from './record-controls'
export * from './collection-view'
export {
  CategoryTreeSidebar, type CategoryTreeNode, type CategoryTreeShortcut, type CategoryTreeSidebarProps,
} from './category-tree-sidebar'
export * from './search-terms'
export * from './saved-views-bar'
export { InlineStatusSelect, type InlineStatusSelectProps } from './inline-quick-edit'
export {
  RecordCollectionView, StageKanbanBoard,
  type RecordCollectionViewProps, type StageKanbanBoardProps,
  type RecordCardProps, type RecordStatusSpec, type RecordStatusValue,
  type RecordField, type RecordMetaStrip, type RecordNextActivity,
  type RecordDrawerConfig, type StageKanbanColumn,
} from './collection-primitives'
export {
  RecordDetailLayout,
  type RecordDetailLayoutProps,
  type RecordDetailTab,
} from './record-detail-layout'
export {
  RelatedRecordsSection,
  type RelatedRecordsSectionProps,
  type RelatedRecordItem,
} from './related-records-section'
export { TimelineList, type TimelineItem, type TimelineListProps } from './timeline-list'

export interface RecordDetailQuickAction {
  id?: string
  label: ReactNode
  icon?: ReactNode
  onClick?: () => void
  disabled?: boolean
}

export type RelatedRecordGroup = Omit<RelatedRecordsSectionProps, 'className'> & {
  id?: string
}
