import React from 'react';
import { AlertCircle, Check, CheckCircle2, ChevronDown, ChevronRight, Clock, FileText } from 'lucide-react';
import { StatusPill } from '@soundworkbench/workbench-kit/patterns';
import type { WorkflowNode } from '../../shared/types';
import type { ProjectDocNodeSummaryDto } from '../ipd/ipdClientTypes';
import { buildNodeHierarchy } from './projectDetailModel';
import type { useProjectDetail } from './useProjectDetail';

function nodeDocSummaryPill(summary: ProjectDocNodeSummaryDto): {
  label: string;
  tone: 'ok' | 'info' | 'warn' | 'danger' | 'quiet';
} {
  if (summary.uploadedCount === 0 || !summary.primaryDoc?.hasContent) {
    return { label: '未上传', tone: 'quiet' };
  }
  const st = summary.primaryDoc.status;
  if (st === 'verified') return { label: '已核验', tone: 'ok' };
  if (st === 'submitted') return { label: '已提审', tone: 'info' };
  if (st === 'blocked' || st === 'returned') return { label: '已退回', tone: 'danger' };
  return { label: '草稿', tone: 'warn' };
}

export function ProjectDetailTimeline({ model }: { model: ReturnType<typeof useProjectDetail> }) {
  const { activeStageMeta, stageSteps, isStepExpanded, handleToggleStep, expandedParents,
    handleToggleParent, setSelectedNodeKey, setSheetOpen, docsByNodeSummary, openOverviewNodeDocPreview } = model;
  const hasActiveStep = stageSteps.some((s) => s.state === 'active');
  const renderNodeStatusIcon = (node: WorkflowNode) => {
    if (node.s === 'finished') {
      return <CheckCircle2 size={15} aria-hidden="true" style={{ color: 'var(--rd-pd-emerald)' }} />;
    }
    if (node.dl > 0 || node.reviewStatus === 'blocked') {
      return <AlertCircle size={15} aria-hidden="true" style={{ color: 'var(--destructive)' }} />;
    }
    if (node.s === 'doing') {
      return <Clock size={15} aria-hidden="true" style={{ color: 'var(--primary)' }} />;
    }
    return <Clock size={15} aria-hidden="true" style={{ color: 'var(--muted-foreground)' }} />;
  };

  const renderNodeStatusText = (node: WorkflowNode) => {
    if (node.s === 'skipped') return { label: '不适用（跳过）', tone: 'quiet' as const };
    if (node.reviewStatus === 'blocked') return { label: '有卡点', tone: 'danger' as const };
    if (node.reviewStatus === 'pre_review') return { label: '待核验', tone: 'active' as const };
    if (node.s === 'finished') return { label: '已完成', tone: 'ok' as const };
    if (node.dl > 0) return { label: `延期 ${node.dl} 天`, tone: 'danger' as const };
    if (node.s === 'doing') return { label: '进行中', tone: 'active' as const };
    return { label: '未开始', tone: 'quiet' as const };
  };

  return (
    <div className="rd-pd-flow-col">
      {stageSteps.length === 0 ? (
        <div className="rd-pd-empty">
          当前「{activeStageMeta.label}」阶段暂无流程节点记录。
        </div>
      ) : (
        <div className="rd-pd-steps">
          {stageSteps.map((step, idx) => {
            const unwrapped = step.nodes.length === 1 || stageSteps.length === 1;
            const expanded = unwrapped || isStepExpanded(step.id, step.state, idx, hasActiveStep);
            const taskRows = (() => {
              const { topLevelNodes, childrenByParent } = buildNodeHierarchy(step.nodes);

              const renderNodeItem = (
                node: WorkflowNode,
                depth: number,
              ): React.ReactNode => {
                const ownerText = node.ow[0] || node.rl || '待分配';
                const statusText = renderNodeStatusText(node);
                const children = childrenByParent.get(node.k) ?? [];
                const hasChildren = children.length > 0;
                const isChildrenExpanded = Boolean(expandedParents[node.k]);
                const applicableChildren = children.filter((c) => c.s !== 'skipped');
                const doneChildren = applicableChildren.filter((c) => c.s === 'finished').length;
                const isSkipped = node.s === 'skipped';
                const contentPadLeft = depth > 0 ? 10 + depth * 22 + (hasChildren ? 0 : 12) : 0;
                const docSummary = docsByNodeSummary[node.k];
                const docPill = docSummary && docSummary.totalCount > 0 ? nodeDocSummaryPill(docSummary) : null;
                const primaryDoc = docSummary?.primaryDoc;

                return (
                  <React.Fragment key={node.k}>
                    <div
                      className="tree-cell rd-pd-task-item"
                      style={{
                        position: 'relative',
                        ...(contentPadLeft > 0 ? { paddingLeft: contentPadLeft } : {}),
                      }}
                    >
                      {hasChildren && (
                        <button
                          type="button"
                          className="rd-pd-task-expand"
                          aria-label={isChildrenExpanded ? `收起 ${node.n} 子任务` : `展开 ${node.n} 子任务`}
                          aria-expanded={isChildrenExpanded}
                          data-expand-children={node.k}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleParent(node.k);
                          }}
                          style={{
                            position: 'relative',
                            zIndex: 1,
                          }}
                        >
                          {isChildrenExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                      )}
                      <div className="rd-pd-task-content">
                        <button
                          type="button"
                          className="rd-pd-task-row"
                          data-task-node={node.k}
                          data-node-skipped={isSkipped ? 'true' : 'false'}
                          data-node-depth={depth}
                          tabIndex={expanded ? 0 : -1}
                          style={isSkipped ? { opacity: 0.58 } : undefined}
                          onClick={() => { setSelectedNodeKey(node.k); setSheetOpen(true); }}
                        >
                          <span className="rd-pd-task-headline">
                            <span className="rd-pd-task-icon">
                              {renderNodeStatusIcon(node)}
                            </span>
                            <span className="rd-pd-task-main">
                              <span
                                className="rd-pd-task-name"
                                style={isSkipped ? { textDecoration: 'line-through' } : undefined}
                              >
                                {node.t ? `${node.t} ` : ''}{node.n}
                              </span>
                              {hasChildren && (
                                <span
                                  className="rd-pd-task-subcount"
                                  data-summary-progress={node.k}
                                >
                                  子任务 {doneChildren}/{applicableChildren.length}
                                </span>
                              )}
                            </span>
                            <span className="rd-pd-status-text" data-tone={statusText.tone}>
                              {statusText.label}
                            </span>
                          </span>
                          <span className="rd-pd-task-meta">
                            <span className="rd-pd-owner">{ownerText}</span>
                            <span className="rd-pd-meta-sep" aria-hidden="true">·</span>
                            <span className="rd-pd-due">{node.ef || '待排期'}</span>
                          </span>
                        </button>
                        {docSummary && docPill && (
                          <div className="rd-pd-node-docs" data-node-docs-summary={node.k}>
                            <span className="rd-pd-doc-count" data-node-doc-count={node.k}>
                              {docSummary.uploadedCount}/{docSummary.totalCount}
                            </span>
                            <span data-node-doc-status={node.k}>
                              <StatusPill tone={docPill.tone}>
                                {docPill.label}
                              </StatusPill>
                            </span>
                            {primaryDoc?.hasContent && primaryDoc.id != null && (
                              <button
                                type="button"
                                className="rd-pd-doc-chip"
                                data-overview-doc-chip={node.k}
                                title={`预览 ${primaryDoc.deliverableName}`}
                                tabIndex={expanded ? 0 : -1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openOverviewNodeDocPreview(node.k);
                                }}
                              >
                                <FileText size={12} aria-hidden="true" />
                                <span className="rd-pd-doc-chip-name">{primaryDoc.deliverableName}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    {hasChildren && isChildrenExpanded && (
                      <div data-children-group={node.k}>
                        {children.map((child) => renderNodeItem(child, depth + 1))}
                      </div>
                    )}
                  </React.Fragment>
                );
              };

              return (
                <div className={`rd-pd-task-list${unwrapped ? ' rd-pd-task-list--unwrapped' : ''}`}>
                  {topLevelNodes.map((node) => renderNodeItem(node, 0))}
                </div>
              );
            })();
            return (
              <div
                key={step.id}
                className="rd-pd-step"
                data-step-id={step.id}
                data-step-state={step.state}
              >
                <div className="rd-pd-step-rail" aria-hidden="true">
                  <span className="rd-pd-step-badge">
                    {step.state === 'done' ? <Check size={12} strokeWidth={2.5} /> : step.order}
                  </span>
                  {idx < stageSteps.length - 1 && <span className="rd-pd-step-line" />}
                </div>

                <div className="rd-pd-step-card">
                  {unwrapped ? (
                    taskRows
                  ) : (
                    <>
                      <button
                        type="button"
                        className="rd-pd-step-header"
                        aria-expanded={expanded}
                        data-step-toggle={step.id}
                        onClick={() => handleToggleStep(step.id, expanded)}
                      >
                        <span className="rd-pd-step-header-left">
                          {expanded ? (
                            <ChevronDown size={15} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={15} aria-hidden="true" />
                          )}
                          <span className="rd-pd-step-title">{step.title}</span>
                        </span>
                        <span className="rd-pd-step-summary">
                          已完成 {step.doneCount}/{step.totalCount}
                        </span>
                      </button>

                      <div className="rd-pd-collapse" aria-hidden={!expanded} data-expanded={expanded ? 'true' : 'false'}>
                        <div className="rd-pd-collapse-inner">
                          {taskRows}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
