import React from 'react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { WorkflowData } from '../../shared/types.js';
import {
  attachDragPan,
  buildPackages,
  FLOW_CELL_COLLAPSE_LIMIT,
  getCurrentStage,
  PDT_LANES,
  selectFlowCellPackages,
  type ActivityPackage,
} from '../lib/ipd.js';

interface FlowViewProps {
  workflow: WorkflowData;
  flowMode: 'l2' | 'l3';
  roleFilter: string;
  selectedPkgId: string | null;
  onSelectPkg: (pkg: ActivityPackage, pkgById: Record<string, ActivityPackage>, focusKey: string | null) => void;
}

export function FlowView({
  workflow,
  flowMode,
  roleFilter,
  selectedPkgId,
  onSelectPkg,
}: FlowViewProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [expandedCells, setExpandedCells] = useState<Record<string, boolean>>({});

  // Auto-reset cell expansion state whenever switching projects / workflows
  useEffect(() => {
    setExpandedCells({});
  }, [workflow]);

  const toggleCellExpanded = useCallback((cellKey: string) => {
    setExpandedCells((prev) => ({
      ...prev,
      [cellKey]: !prev[cellKey],
    }));
  }, []);

  const stages = workflow.stages;
  const curStage = useMemo(() => getCurrentStage(workflow), [workflow]);
  const curIdx = stages.indexOf(curStage);
  const { pkgList, pkgById } = useMemo(() => buildPackages(workflow), [workflow]);

  const isL3 = flowMode === 'l3';
  const isPdp = stages.length === 6 && stages[0] === '立项';
  const activeLanes = useMemo(
    () => PDT_LANES.filter((tr) => workflow.nodes.some((n) => n.bd === tr.id)),
    [workflow],
  );

  // Bidirectional selection highlight sets when a package is selected
  const relatedPkgSet = useMemo(() => {
    if (!selectedPkgId) return null;
    const target = pkgById[selectedPkgId];
    if (!target) return null;
    return new Set([...target.pre, ...target.nxt]);
  }, [selectedPkgId, pkgById]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || !isL3) return;
    return attachDragPan(el);
  }, [isL3, workflow]);

  const matrixCls = ['ipd-matrix'];
  if (isL3) {
    matrixCls.push('is-l3', isPdp ? 'is-pdp' : 'is-dyn');
  }

  return (
    <section className="cs-sheet-panel">
      <div
        className={`ipd-board-wrap ${isL3 ? 'is-l3' : ''} cs-enter`}
        id="boardWrap"
        ref={wrapRef}
      >
        <div
          className={matrixCls.join(' ')}
          style={{ '--st-cnt': stages.length } as CSSProperties}
        >
          {/* Row 1: Blank top-left corner + Denoised single-line L1 stage stepper */}
          <div className="ipd-m-corner" aria-hidden="true" />
          {stages.map((st, idx) => {
            const stState =
              idx < curIdx ? 'complete' : idx === curIdx ? 'current' : 'pending';
            const isLastCol = idx === stages.length - 1;
            return (
              <div
                key={`st-${st}`}
                className={`ipd-m-sthead ${isLastCol ? 'is-last-col' : ''}`}
                data-state={stState}
              >
                <div className="ipd-stage-top">
                  <span className="ipd-marker">
                    {stState === 'complete' ? (
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        width="12"
                        height="12"
                      >
                        <path d="M5 12l5 5 9-9" />
                      </svg>
                    ) : (
                      idx + 1
                    )}
                  </span>
                  <span className="ipd-stage-name">{st}</span>
                  {!isLastCol && <i className="ipd-stage-line" aria-hidden="true" />}
                </div>
              </div>
            );
          })}

          {/* Row 2: Unified TR / DCP Review Band with Plan A >6 Collapsing */}
          <div className="ipd-m-lane is-review">
            <span className="ipd-m-lane-name">阶段评审</span>
          </div>
          {stages.map((st, idx) => {
            const isLastCol = idx === stages.length - 1;
            const cellKey = `gate:${st}`;
            const isExpanded = Boolean(expandedCells[cellKey]);
            const gates = pkgList.filter((pk) => pk.stage === st && pk.isGate);
            const gateSlice = selectFlowCellPackages(gates, {
              maxVisible: FLOW_CELL_COLLAPSE_LIMIT,
              expanded: isExpanded,
              roleFilter,
              selectedPkgId,
            });

            return (
              <div
                key={`rev-${st}`}
                className={`ipd-m-cell is-review ${isLastCol ? 'is-last-col' : ''}`}
                data-ipd-cell={cellKey}
              >
                {gateSlice.visible.length === 0 && !gateSlice.isCollapsible ? (
                  <span style={{ color: 'var(--muted-foreground)', fontSize: 'var(--t-sm)' }}>—</span>
                ) : (
                  <>
                    {gateSlice.visible.map((pk) => {
                      const g = pk.nodes[0];
                      if (!g) return null;
                      const matchRole =
                        roleFilter === 'ALL' || pk.nodes.some((n) => n.rl === roleFilter);
                      const gCls = ['ipd-gate-btn'];
                      let meta = g.t && !pk.title.includes(g.t) ? g.t : '';
                      if (idx === curIdx && g.dl > 0 && g.s !== 'finished') {
                        gCls.push('is-danger');
                        meta = `延 ${g.dl} 天`;
                      } else if (g.s === 'doing') {
                        gCls.push('is-doing');
                        meta = '进行中';
                      } else if (g.s !== 'finished') {
                        gCls.push('is-future');
                        if (g.dl > 0) meta = `超 ${g.dl} 天`;
                      }
                      if (selectedPkgId === pk.id) gCls.push('is-selected');
                      else if (!matchRole) gCls.push('is-dim');

                      return (
                        <button
                          key={pk.id}
                          type="button"
                          className={gCls.join(' ')}
                          data-pkg={pk.id}
                          title={`${g.n}${meta ? ` · ${meta}` : ''}`}
                          onClick={() => onSelectPkg(pk, pkgById, null)}
                        >
                          <span className="ipd-gate-name">{pk.title}</span>
                          {meta && <span className="ipd-gate-meta">{meta}</span>}
                        </button>
                      );
                    })}
                    {gateSlice.isCollapsible && (
                      <button
                        type="button"
                        className="ipd-cell-toggle-btn"
                        data-ipd-cell-toggle={cellKey}
                        aria-expanded={isExpanded}
                        onClick={() => toggleCellExpanded(cellKey)}
                      >
                        {isExpanded
                          ? `收起其余 ${gateSlice.hiddenCount} 项`
                          : `+ 展开其余 ${gateSlice.hiddenCount} 项`}
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}

          {/* Rows 3..N: PDT Cross-Functional Activity Swimlanes */}
          {activeLanes.map((tr, rIdx) => {
            const isLastRow = rIdx === activeLanes.length - 1;
            return (
              <Fragment key={tr.id}>
                <div className={`ipd-m-lane ${isLastRow ? 'is-last' : ''}`}>
                  <span className="ipd-m-lane-name">{tr.name}</span>
                </div>
                {stages.map((st, cIdx) => {
                  const isLastCol = cIdx === stages.length - 1;
                  const isFutureCol = cIdx > curIdx;
                  const cellKey = `${tr.id}:${st}`;
                  const isExpanded = Boolean(expandedCells[cellKey]);
                  const cellPkgs = pkgList.filter((pk) => pk.stage === st && pk.track === tr.id);
                  const cellSlice = selectFlowCellPackages(cellPkgs, {
                    maxVisible: FLOW_CELL_COLLAPSE_LIMIT,
                    expanded: isExpanded,
                    roleFilter,
                    selectedPkgId,
                  });

                  const cellCls = ['ipd-m-cell'];
                  if (isLastCol) cellCls.push('is-last-col');
                  if (isLastRow) cellCls.push('is-last-row');

                  return (
                    <div
                      key={`${tr.id}-${st}`}
                      className={cellCls.join(' ')}
                      data-ipd-cell={cellKey}
                    >
                      {cellSlice.visible.map((pk) => {
                        const ns = pk.nodes;
                        const done = ns.filter((n) => n.s === 'finished').length;
                        const doing = ns.filter((n) => n.s === 'doing');
                        const overdueCount = ns.filter((n) => n.s !== 'finished' && n.dl > 0).length;
                        const suspect = ns.filter((n) => n.sp === 1).length;
                        const matchRole =
                          roleFilter === 'ALL' || ns.some((n) => n.rl === roleFilter);

                        const cls = ['ipd-l2-card'];
                        if (doing.length > 0) cls.push('is-active');
                        else if (done === ns.length && ns.length > 0) cls.push('is-done');
                        else if (isFutureCol || done === 0) cls.push('is-future');
                        else cls.push('is-active');

                        if (selectedPkgId === pk.id) {
                          cls.push('is-selected');
                        } else if (relatedPkgSet) {
                          if (relatedPkgSet.has(pk.id)) cls.push('is-rel');
                          else cls.push('is-dim');
                        } else if (!matchRole) {
                          cls.push('is-dim');
                        }

                        const pct = ns.length ? Math.round((done / ns.length) * 100) : 0;

                        let hTagCls = 'ipd-l2-tag';
                        let hTagContent: React.ReactNode = '未开始';
                        let tooltipSummary = '未开始';
                        if (doing.length > 0) {
                          hTagCls += ' is-live';
                          hTagContent = (
                            <>
                              <i className="cs-dot" />
                              {done}/{ns.length}
                            </>
                          );
                          tooltipSummary =
                            doing.length === 1
                              ? `正在 ${doing[0]?.n ?? ''} (${done}/${ns.length})`
                              : `${doing.length} 项进行中 (${done}/${ns.length})`;
                        } else if (done === ns.length && ns.length > 0) {
                          if (suspect > 0) {
                            hTagCls += ' is-warn';
                            hTagContent = `缺件 ${suspect}`;
                            tooltipSummary = `缺交付件 ${suspect}`;
                          } else {
                            hTagCls += ' is-ok';
                            hTagContent = '已完成';
                            tooltipSummary = '已完成';
                          }
                        } else if (overdueCount > 0) {
                          hTagCls += ' is-danger';
                          hTagContent = `延误 ${overdueCount}`;
                          tooltipSummary = `${overdueCount} 项超期`;
                        } else if (done > 0) {
                          hTagContent = `${done}/${ns.length}`;
                          tooltipSummary = `已推进 ${done}/${ns.length}`;
                        }

                        return (
                          <div
                            key={pk.id}
                            className={cls.join(' ')}
                            role="button"
                            tabIndex={0}
                            data-pkg={pk.id}
                            title={`${pk.title} · ${tooltipSummary}`}
                            onClick={() => onSelectPkg(pk, pkgById, null)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onSelectPkg(pk, pkgById, null);
                              }
                            }}
                          >
                            {/* Compact single-line L2 header (used in both L2 & L3 modes) */}
                            <div className="ipd-l2-head">
                              <span className="ipd-l2-name">{pk.title}</span>
                              <span className={hTagCls}>{hTagContent}</span>
                            </div>

                            {doing.length > 0 && (
                              <div className="ipd-l2-bar">
                                <i style={{ width: `${Math.max(12, pct)}%` }} />
                              </div>
                            )}

                            {isL3 && (
                              <div className="ipd-l3-list">
                                {ns.map((n) => {
                                  const rMatch = roleFilter === 'ALL' || n.rl === roleFilter;
                                  const rCls = ['ipd-l3-row'];
                                  if (n.s === 'doing') rCls.push('is-doing');
                                  else if (n.s === 'finished') rCls.push('is-done');
                                  if (!rMatch) rCls.push('is-dim-row');

                                  let tagCls = 'ipd-l3-tag';
                                  let tagContent: React.ReactNode = '未开始';
                                  if (n.s === 'doing') {
                                    if (n.dl > 0) {
                                      tagCls += ' is-danger';
                                      tagContent = `延 ${n.dl} 天`;
                                    } else {
                                      tagCls += ' is-doing';
                                      tagContent = (
                                        <>
                                          <i className="cs-dot" />
                                          进行中
                                        </>
                                      );
                                    }
                                  } else if (n.s === 'finished') {
                                    if (n.sp) {
                                      tagCls += ' is-warn';
                                      tagContent = '疑似秒结';
                                    } else {
                                      tagCls += ' is-ok';
                                      tagContent = '已完成';
                                    }
                                  } else if (cIdx === curIdx && n.dl > 0) {
                                    tagCls += ' is-danger';
                                    tagContent = `超 ${n.dl} 天`;
                                  }

                                  const subParts: string[] = [];
                                  if (n.rl) subParts.push(n.rl);
                                  if (n.rc > 0) subParts.push(`${n.rf}/${n.rc} 件`);
                                  if (n.ef) subParts.push(n.ef.slice(5));

                                  return (
                                    <div
                                      key={n.k}
                                      className={rCls.join(' ')}
                                      data-pkg={pk.id}
                                      data-node-k={n.k}
                                      title={`${n.n}${subParts.length ? ` · ${subParts.join(' · ')}` : ''}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onSelectPkg(pk, pkgById, n.k);
                                      }}
                                    >
                                      <div className="ipd-l3-top">
                                        <span className="ipd-l3-name">{n.n}</span>
                                        <span className={tagCls}>{tagContent}</span>
                                      </div>
                                      {subParts.length > 0 && (
                                        <div className="ipd-l3-sub">
                                          <span className="ipd-l3-meta">{subParts.join(' · ')}</span>
                                          {n.sp === 1 && n.s === 'finished' && (
                                            <span className="ipd-l3-chip is-warn">缺交付件</span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {cellSlice.isCollapsible && (
                        <button
                          type="button"
                          className="ipd-cell-toggle-btn"
                          data-ipd-cell-toggle={cellKey}
                          aria-expanded={isExpanded}
                          onClick={() => toggleCellExpanded(cellKey)}
                        >
                          {isExpanded
                            ? `收起其余 ${cellSlice.hiddenCount} 项`
                            : `+ 展开其余 ${cellSlice.hiddenCount} 项`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </Fragment>
            );
          })}
        </div>
      </div>
    </section>
  );
}
