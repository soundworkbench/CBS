import React from 'react';
import { AlertCircle, Check, CheckCircle2, ChevronDown, ChevronRight, Clock } from 'lucide-react';
import type { WorkflowNode } from '../../shared/types';
import { buildNodeHierarchy } from './projectDetailModel';
import type { useProjectDetail } from './useProjectDetail';

export function ProjectDetailTimeline({ model }: { model: ReturnType<typeof useProjectDetail> }) {
  const { activeStageMeta, stageSteps, isStepExpanded, handleToggleStep, expandedParents,
    handleToggleParent, setSelectedNodeKey, setSheetOpen } = model;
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
                ancestorHasMore: boolean[],
                isLastSibling: boolean,
              ): React.ReactNode => {
                const ownerText = node.ow[0] || node.rl || '待分配';
                const statusText = renderNodeStatusText(node);
                const children = childrenByParent.get(node.k) ?? [];
                const hasChildren = children.length > 0;
                const isChildrenExpanded = Boolean(expandedParents[node.k]);
                const applicableChildren = children.filter((c) => c.s !== 'skipped');
                const doneChildren = applicableChildren.filter((c) => c.s === 'finished').length;
                const isSkipped = node.s === 'skipped';
                const guideLeft = (d: number) => 10 + d * 22 + 9.5;
                const contentPadLeft = depth > 0 ? 10 + depth * 22 + (hasChildren ? 0 : 12) : 0;

                return (
                  <React.Fragment key={node.k}>
                    <div
                      className="tree-cell rd-pd-task-item"
                      style={{
                        position: 'relative',
                        ...(contentPadLeft > 0 ? { paddingLeft: contentPadLeft } : {}),
                      }}
                    >
                      {(depth > 0 || (hasChildren && isChildrenExpanded)) && (
                        <div className="tree-guides" aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
                          {ancestorHasMore.map((hasMore, ancDepth) =>
                            hasMore ? (
                              <span
                                key={`pass:${ancDepth}`}
                                className="tree-guide-pass"
                                data-guide-depth={ancDepth}
                                style={{
                                  position: 'absolute',
                                  width: 1,
                                  top: -1,
                                  bottom: -1,
                                  left: `${guideLeft(ancDepth)}px`,
                                  background: 'var(--border)',
                                }}
                              />
                            ) : null,
                          )}
                          {depth > 0 && (
                            <span
                              className="tree-guide-elbow"
                              data-guide-elbow-depth={depth - 1}
                              style={{
                                position: 'absolute',
                                top: -1,
                                height: 'calc(50% + 1px)',
                                left: `${guideLeft(depth - 1)}px`,
                                width: `${Math.max(10, contentPadLeft - guideLeft(depth - 1) - 2)}px`,
                                borderLeft: '1px solid var(--border)',
                                borderBottom: '1px solid var(--border)',
                                borderBottomLeftRadius: 4,
                                boxSizing: 'border-box',
                              }}
                            />
                          )}
                          {depth > 0 && !isLastSibling && (
                            <span
                              className="tree-guide-pass"
                              data-guide-depth={depth - 1}
                              style={{
                                position: 'absolute',
                                width: 1,
                                top: '50%',
                                bottom: -1,
                                left: `${guideLeft(depth - 1)}px`,
                                background: 'var(--border)',
                              }}
                            />
                          )}
                          {hasChildren && isChildrenExpanded && (
                            <span
                              className="tree-guide-stem"
                              data-guide-stem-depth={depth}
                              style={{
                                position: 'absolute',
                                width: 1,
                                top: 'calc(50% + 10px)',
                                bottom: -1,
                                left: `${guideLeft(depth)}px`,
                                background: 'var(--border)',
                              }}
                            />
                          )}
                        </div>
                      )}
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
                        {renderNodeStatusIcon(node)}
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
                        <span className="rd-pd-owner">{ownerText}</span>
                        <span className="rd-pd-due">{node.ef || '待排期'}</span>
                        <span className="rd-pd-status-text" data-tone={statusText.tone}>
                          {statusText.label}
                        </span>
                      </button>
                    </div>
                    {hasChildren && isChildrenExpanded && (
                      <div data-children-group={node.k}>
                        {children.map((child, childIdx) =>
                          renderNodeItem(
                            child,
                            depth + 1,
                            depth === 0 ? [] : [...ancestorHasMore, !isLastSibling],
                            childIdx === children.length - 1,
                          ),
                        )}
                      </div>
                    )}
                  </React.Fragment>
                );
              };

              return (
                <div className={`rd-pd-task-list${unwrapped ? ' rd-pd-task-list--unwrapped' : ''}`}>
                  {topLevelNodes.map((node, nodeIdx) =>
                    renderNodeItem(node, 0, [], nodeIdx === topLevelNodes.length - 1),
                  )}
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
