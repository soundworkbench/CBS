import { TabList } from '../ui/TabList';
import React from 'react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PlmEcn, PlmEcnStatus, PlmEcr } from '../../shared/plm/index.js';
import { deferPanel } from '../deferPanel';

const EcnImpactPanel = deferPanel(() => import('../ecn-impact/index.js').then(m => m.EcnImpactPanel));
const PlmEcrBoard = deferPanel(() => import('./PlmEcrBoard.js').then(m => m.PlmEcrBoard));

export type PlmChangeSubTab = 'ecn' | 'ecr' | 'impact';

const ECN_STATUS_FILTERS: Array<{ value: 'ALL' | PlmEcnStatus; label: string }> = [
  { value: 'ALL', label: '全部' },
  { value: '评审中', label: '评审中' },
  { value: '待推 SAP', label: '待推 SAP' },
  { value: '已生效', label: '已生效' },
];

export interface PlmEcnBoardProps {
  ecns: PlmEcn[];
  ecrs: PlmEcr[];
  subTab: PlmChangeSubTab;
  searchQuery: string;
  onSearchChange?: (q: string) => void;
  selectedEcnId: string | null;
  selectedEcrNo: string | null;
  loading?: boolean;
  onChangeSubTab: (next: PlmChangeSubTab) => void;
  onSelectEcn: (ecn: PlmEcn) => void;
  onOpenNewEcn: () => void;
  onSelectEcr: (ecr: PlmEcr) => void;
  onOpenNewEcr: () => void;
}

export function PlmEcnBoard({
  ecns,
  ecrs,
  subTab,
  searchQuery,
  onSearchChange,
  selectedEcnId,
  selectedEcrNo,
  loading = false,
  onChangeSubTab,
  onSelectEcn,
  onOpenNewEcn,
  onSelectEcr,
  onOpenNewEcr,
}: PlmEcnBoardProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | PlmEcnStatus>('ALL');
  const subPillRef = useRef<HTMLDivElement | null>(null);
  const [subThumb, setSubThumb] = useState({ left: 0, width: 0, ready: false });
  const pillRef = useRef<HTMLDivElement | null>(null);
  const [thumb, setThumb] = useState({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const sync = () => {
      const box = subPillRef.current;
      if (!box) return;
      const active = box.querySelector<HTMLElement>('.cs-tab-pill[data-state="active"]');
      if (!active) return;
      setSubThumb({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
    };
    sync();
    const raf = requestAnimationFrame(sync);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', sync);
    };
  }, [subTab, ecns.length, ecrs.length]);

  useLayoutEffect(() => {
    if (subTab !== 'ecn') return;
    const sync = () => {
      const box = pillRef.current;
      if (!box) return;
      const active = box.querySelector<HTMLElement>('.cs-tab-pill[data-state="active"]');
      if (!active) return;
      setThumb({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
    };
    sync();
    const raf = requestAnimationFrame(sync);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', sync);
    };
  }, [subTab, statusFilter, ecns.length]);

  const query = searchQuery.trim().toLowerCase();

  const filteredEcns = useMemo(() => {
    return ecns.filter((e) => {
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (query) {
        const hay =
          `${e.id} ${e.title} ${e.tool} ${e.feishuLink} ${e.sourceEcrNo ?? ''} ${e.changes.map((c) => c.sap).join(' ')}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [ecns, statusFilter, query]);

  const openEcrCount = ecrs.filter(
    (e) => e.status === 'evaluating' || e.status === 'approved' || e.status === 'draft',
  ).length;

  return (
    <section className="cs-sheet-panel cs-enter" data-plm-panel="ecn">
      {/* Sub-toggle: ECN Execution | ECR Pre-Evaluation */}
      <div className="plm-bar plm-bar--subhead">
        <div className="plm-bar-left">
          <TabList className="cs-tabs-pill" ref={subPillRef} data-plm-change-subtab="true">
            {subThumb.ready && (
              <i
                className="cs-tab-pill-thumb"
                aria-hidden="true"
                style={{
                  transform: `translate3d(${subThumb.left}px, 0, 0) scaleX(${subThumb.width / 100})`,
                }}
              />
            )}
            <button
              type="button"
              className="cs-tab-pill"
              role="tab"
              aria-selected={subTab === 'ecn'}
              data-plm-subtab="ecn"
              data-state={subTab === 'ecn' ? 'active' : 'inactive'}
              onClick={() => onChangeSubTab('ecn')}
            >
              变更执行
              {ecns.length > 0 && <span className="plm-facet-cnt">{ecns.length}</span>}
            </button>
            <button
              type="button"
              className="cs-tab-pill"
              role="tab"
              aria-selected={subTab === 'ecr'}
              data-plm-subtab="ecr"
              data-state={subTab === 'ecr' ? 'active' : 'inactive'}
              onClick={() => onChangeSubTab('ecr')}
            >
              变更申请
              {openEcrCount > 0 && <span className="plm-facet-cnt">{openEcrCount}</span>}
            </button>
            <button
              type="button"
              className="cs-tab-pill"
              role="tab"
              aria-selected={subTab === 'impact'}
              data-plm-subtab="impact"
              data-state={subTab === 'impact' ? 'active' : 'inactive'}
              onClick={() => onChangeSubTab('impact')}
            >
              影响与替料
            </button>
          </TabList>
        </div>
        <div className="plm-bar-right">
          {subTab !== 'impact' && onSearchChange && (
            <input
              id="plmChangeSearch"
              type="search"
              className="plm-inline-search"
              placeholder="搜索变更单号、ECR、主题或料号…"
              aria-label="搜索变更单与 ECR"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          )}
        </div>
      </div>

      {subTab === 'impact' ? (
        <div style={{ padding: '12px 16px 20px' }} data-plm-ecn-impact-mount="true">
          <EcnImpactPanel />
        </div>
      ) : subTab === 'ecr' ? (
        <PlmEcrBoard
          ecrs={ecrs}
          searchQuery={searchQuery}
          selectedEcrNo={selectedEcrNo}
          loading={loading}
          onSelectEcr={onSelectEcr}
          onOpenNewEcr={onOpenNewEcr}
        />
      ) : (
        <>
          <div className="plm-bar">
            <div className="plm-bar-left">
              <div className="cs-tabs-pill" ref={pillRef} data-plm-ecn-filter="true">
                {thumb.ready && (
                  <i
                    className="cs-tab-pill-thumb"
                    aria-hidden="true"
                    style={{
                      transform: `translate3d(${thumb.left}px, 0, 0) scaleX(${thumb.width / 100})`,
                    }}
                  />
                )}
                {ECN_STATUS_FILTERS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className="cs-tab-pill"
                    data-plm-ecn-status={opt.value}
                    data-state={statusFilter === opt.value ? 'active' : 'inactive'}
                    onClick={() => setStatusFilter(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="plm-bar-right">
              <span className="plm-meta-line">
                共 <strong>{filteredEcns.length}</strong> 条 ECN
              </span>
            </div>
          </div>

          {loading && ecns.length === 0 ? (
            <div className="plm-empty">正在加载工程变更单…</div>
          ) : filteredEcns.length === 0 ? (
            <div className="plm-empty">
              {ecns.length === 0
                ? '暂无工程变更单（ECN），点击右上角「+ 发起工程变更」或由 ECR 审批转化创建'
                : '当前筛选条件下暂无工程变更单'}
            </div>
          ) : (
            <div className="plm-ecn-list" data-plm-ecn-list="true">
              {filteredEcns.map((ecn) => {
                const isSelected = selectedEcnId === ecn.id;
                const badgeClass =
                  ecn.status === '已生效'
                    ? 'cs-badge cs-badge--success'
                    : ecn.status === '待推 SAP'
                      ? 'cs-badge cs-badge--info'
                      : ecn.status === '已驳回'
                        ? 'cs-badge cs-badge--danger'
                        : 'cs-badge cs-badge--warning';
                const ccbApproved = (ecn.ccbSignoffs ?? []).filter(
                  (s) => s.decision === 'approved',
                ).length;

                return (
                  <button
                    key={ecn.id}
                    type="button"
                    className={`plm-ecn-card ${isSelected ? 'is-selected' : ''}`}
                    data-plm-ecn-card={ecn.id}
                    onClick={() => onSelectEcn(ecn)}
                  >
                    <div className="plm-ecn-top">
                      <div className="plm-ecn-title-wrap">
                        <div className="plm-ecn-head-row">
                          <span className="plm-code">{ecn.id}</span>
                          <span className="plm-ecn-title">{ecn.title}</span>
                          {ecn.sourceEcrNo && (
                            <span className="plm-tool">来源 {ecn.sourceEcrNo}</span>
                          )}
                          {ecn.closedVerifiedAt && (
                            <span className="cs-badge cs-badge--success">批次闭环</span>
                          )}
                        </div>
                        <div className="plm-ecn-meta">
                          <span>{ecn.feishuLink}</span>
                          <span>·</span>
                          <span>变更 {ecn.changes.length} 项</span>
                          <span>·</span>
                          <span>影响 {ecn.impact.length} 条</span>
                          {ecn.ccbSignoffs && ecn.ccbSignoffs.length > 0 && (
                            <>
                              <span>·</span>
                              <span>
                                CCB 会签 {ccbApproved}/{ecn.ccbSignoffs.length}
                              </span>
                            </>
                          )}
                          <span>·</span>
                          <span>{ecn.sapSync}</span>
                        </div>
                      </div>
                      <div className="plm-ecn-right">
                        <span className="plm-tool">{ecn.tool}</span>
                        <span className={badgeClass}>
                          <i className="cs-dot" />
                          {ecn.status}
                        </span>
                      </div>
                    </div>

                    <div className="plm-steps" aria-label="CCB 审批进度">
                      {ecn.steps.map((step) => (
                        <div
                          key={step.name}
                          className={`plm-step ${
                            step.state === 'done'
                              ? 'is-done'
                              : step.state === 'doing'
                                ? 'is-doing'
                                : step.state === 'rejected'
                                  ? 'is-rejected'
                                  : ''
                          }`}
                        >
                          {step.name}
                        </div>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
