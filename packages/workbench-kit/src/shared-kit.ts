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
export {
  GanttTimeline,
  computeCriticalPath,
  type GanttDependency,
  type GanttDependencyType,
  type GanttScale,
  type GanttGroup,
  type GanttItem,
  type GanttTimelineProps,
} from './gantt-timeline'
export { FormField, FormSection } from './record-forms'
export { StageStepper, FilterBar, BulkActionBar } from './record-controls'
export * from './collection-view'
export {
  CollectionFilterRail,
  AllFiltersPanel,
  type CollectionFilterRailProps,
  type AllFiltersPanelProps,
  type CollectionFilterRailControl,
} from './collection-filter-rail'
export {
  CategoryTreeSidebar, type CategoryTreeNode, type CategoryTreeShortcut, type CategoryTreeSidebarProps,
} from './category-tree-sidebar'
export * from './search-terms'
export * from './saved-views-bar'
export { InlineStatusSelect, type InlineStatusSelectProps } from './inline-quick-edit'
export {
  RecordCard, RecordCollectionView, StageKanbanBoard,
  type RecordCollectionViewProps, type StageKanbanBoardProps,
  type RecordCardProps, type RecordStatusSpec, type RecordStatusValue,
  type RecordField, type RecordMetaStrip, type RecordNextActivity,
  type RecordDrawerConfig, type StageKanbanColumn,
} from './collection-primitives'
export {
  CollapsibleModuleCard,
  type CollapsibleModuleCardProps,
  type RecordDetailColumn,
  type RecordDetailModule,
} from './record-detail-modules'
export {
  RecordDetailLayout,
  RecordDetailStepper,
  RecordQuickActions,
  RecordMiniMetrics,
  RecordPropertyGroup,
  RecordFocusBanner,
  RecordRelatedGroup,
  RecordWorkflowAccordion,
  type RecordDetailPreset,
  type RecordDetailLayoutProps,
  type RecordDetailTab,
  type RecordDetailStepStatus,
  type RecordDetailStep,
  type RecordDetailStepperProps,
  type RecordQuickActionItem,
  type RecordQuickActionsProps,
  type RecordMiniMetricItem,
  type RecordMiniMetricsProps,
  type RecordPropertyEditableConfig,
  type RecordPropertyItem,
  type RecordPropertyGroupProps,
  type RecordFocusBannerTone,
  type RecordFocusBannerProps,
  type RecordRelatedItem,
  type RecordRelatedGroupProps,
  type RecordWorkflowStepStatus,
  type RecordWorkflowGateItem,
  type RecordWorkflowStep,
  type RecordWorkflowAccordionProps,
} from './record-detail-layout'
export {
  RelatedRecordsSection,
  type RelatedRecordsSectionProps,
  type RelatedRecordItem,
} from './related-records-section'
export { TimelineList, type TimelineItem, type TimelineItemKind, type TimelineListProps } from './timeline-list'
export {
  InlineEditableTable,
  type InlineEditableColumn,
  type InlineEditableRow,
  type InlineEditableTableProps,
} from './inline-editable-table'
export {
  QuickFilterStrip,
  settleQuickFilters,
  type QuickChoice,
  type QuickFilterGroup,
  type QuickFilterStripProps,
} from './quick-filter-strip'
export {
  PropertyGrid,
  type PropertyGridItem,
  type PropertyGridProps,
} from './property-grid'
export {
  FieldDiffList,
  type FieldDiffEntry,
  type FieldDiffListProps,
} from './field-diff'
export {
  SignoffChecklist,
  type SignoffStatus,
  type SignoffChecklistItem,
  type SignoffChecklistProps,
} from './signoff-checklist'
export {
  ActivityComposer,
  type ActivityEntry,
  type ActivityComposerProps,
} from './activity-composer'
export {
  AttachmentList,
  type AttachmentItem,
  type AttachmentListProps,
} from './attachments'
export {
  ComparisonMatrix,
  type ComparisonMatrixColumn,
  type ComparisonMatrixValue,
  type ComparisonMatrixCell,
  type ComparisonMatrixRow,
  type ComparisonMatrixProps,
} from './comparison-matrix'
export {
  RelationGraph,
  type RelationGraphNode,
  type RelationGraphEdge,
  type RelationGraphProps,
} from './relation-graph'
export {
  ParametricFilterBar,
  countActiveParametricFilters,
  summarizeParametricFilters,
  type ParametricFilterBarProps,
  type ParametricFilterField,
  type ParametricFilterFieldBase,
  type ParametricFilterChipsField,
  type ParametricFilterChipOption,
  type ParametricFilterRangeField,
  type ParametricFilterUnitOption,
  type ParametricFilterTextField,
  type ParametricFilterRangeValue,
  type ParametricFilterFieldValue,
  type ParametricFilterValues,
  type ParametricFilterSummaryItem,
} from './parametric-filter-bar'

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
