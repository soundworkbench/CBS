import React from 'react';
import type { RdProject } from '../../shared/types';
import type { useProjectDetail } from './useProjectDetail';
import { PRODUCT_LINK_ROLE_LABELS, PRODUCT_VERSION_TRACK_LABELS, PROJECT_DETAIL_TABS, type StageChecklistItem } from './projectDetailModel';
import { AlertTriangle, ArrowRight, Check, Link2, Lock, Send, Sparkles } from 'lucide-react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { ProjectDetailTimeline } from './ProjectDetailTimeline';
import { ProjectDetailPlanView } from './ProjectDetailPlanPanel';
import { updateIpdNode } from '../ipd/ipdEngineApi';
import { deferPanel } from '../deferPanel';

const AiPrereviewPanel = deferPanel(() => import('../ai-prereview/index').then(m => m.AiPrereviewPanel));
const TrGatePanel = deferPanel(() => import('../ipd/index').then((m) => m.TrGatePanel));
const RequirementsView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then((m) => m.RequirementsView));
const TasksWbsView = deferPanel(() => import('../ipd-ops/index').then((m) => m.TasksWbsView));
const RisksView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then((m) => m.RisksView));
const UnifiedIssuesView = deferPanel(() => import('../ipd-ops/index').then((m) => m.UnifiedIssuesView));
const TimesheetView = deferPanel(() => import('../ipd-ops/index').then((m) => m.TimesheetView));
const PlmTrReadinessCard = deferPanel(() => import('../plm/PlmTrReadinessCard').then((m) => m.PlmTrReadinessCard));
const ProjectBomWorkspace = deferPanel(() =>
  import('../engineering-ext/engineeringExtBundle').then((m) => m.ProjectBomWorkspace),
);
const ProjectDocsWorkspace = deferPanel(() =>
  import('../ipd/index').then((m) => m.ProjectDocsWorkspace),
);
const DeliverablePreviewModal = deferPanel(() =>
  import('../ipd/index').then((m) => m.DeliverablePreviewModal),
);
const ProjectTeamConfigCard = deferPanel(() =>
  import('../ipd/index').then((m) => m.ProjectTeamConfigCard),
);

export async function preloadProjectDetailPanelTab(tab?: string): Promise<void> {
  if (tab === 'docs') await ProjectDocsWorkspace.preload();
  else if (tab === 'tasks') await TasksWbsView.preload();
  else if (tab === 'requirements') await RequirementsView.preload();
  else if (tab === 'risks') await RisksView.preload();
  else if (tab === 'issues') await UnifiedIssuesView.preload();
  else if (tab === 'timesheet') await TimesheetView.preload();
  else if (tab === 'bom') await ProjectBomWorkspace.preload();
  else if (tab === 'ai') await AiPrereviewPanel.preload();
  else if (tab === 'tr' || tab === 'review') await Promise.all([TrGatePanel.preload(), PlmTrReadinessCard.preload()]);
  else await PlmTrReadinessCard.preload();
}

const GAUGE_RADIUS = 22;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS;
const FEISHU_DELIVERY_MODE_LABELS: Record<string, string> = {
  dry_run: '仅预演',
  allowlist_sent: '白名单直发',
  live_sent: '已实发',
  blocked_non_allowlist: '非白名单拦截',
};

export function ProjectDetailPanel({ model, project, linkedPartCode }: {
  model: ReturnType<typeof useProjectDetail>;
  project: RdProject;
  linkedPartCode?: string;
}) {
  const {
    isNative, canEditProject, isReadOnly, activeTab, activeTabGroup, setActiveTab, setCreateRequest, showAiPrereview, setShowAiPrereview,
    linkedProducts, catalogProducts, linkedProductsLoading, trVerdict,
    setGateKey, createRequest, togglingId, sendingFeishu, feishuReceipt,
    setFeishuReceipt, feishuError, setFeishuError, loadLinkedProducts,
    loadProjectDetailData, activeStageMeta, checklist,
    docTarget, openInDocsTab, overviewPreview, closeOverviewPreview,
    handleToggleChecklistItem, handleLaunchFeishuReview, apiClient, currentUser, onNavigateToPlm, onDataChanged, onToast,
  } = model;
  const gate = model.ipdDetail?.project.workItemId === project.id
    ? model.ipdDetail.nodes.find(node => node.nodeKey === checklist.gateNodeKey) : undefined;
  const gateCode = gate?.code || model.workflowNodes.find(node => node.k === checklist.gateNodeKey)?.t;
  const reviewStage = gate?.preReviewStage || gate?.criteria?.find(c => c.nodeKey === gate.nodeKey)?.stage;
  const progressRatio =
    checklist.totalCount > 0 ? checklist.passedCount / checklist.totalCount : 0;
  const strokeOffset = GAUGE_CIRCUMFERENCE * (1 - progressRatio);
  const timeline = <ProjectDetailTimeline model={model} />;

  const singleProjectOption = [
    { projectId: project.id, projectName: project.n, ...(project.ln ? { productLine: project.ln } : {}) },
  ];
  const moveTargets = React.useMemo(() => model.snapshot.projects
    .filter(p => !p.tst || p.id === project.id)
    .map(p => ({ projectId: p.id, projectName: p.n, productLine: p.ln })), [model.snapshot.projects, project.id]);

  const renderChecklistGroup = (title: string, items: StageChecklistItem[], isVetoGroup: boolean) => {
    if (items.length === 0) return null;
    return (
      <div className="rd-pd-check-group" data-checklist-group={isVetoGroup ? 'veto' : 'regular'}>
        <div className="rd-pd-check-group-title">
          <span>{title}</span>
          <span>
            {items.filter((i) => i.checked).length}/{items.length}
          </span>
        </div>
        {items.map((item) => {
          const vetoBlocked = item.isVeto && !item.checked;
          return (
            <button
              key={item.id}
              type="button"
              role="checkbox"
              aria-checked={item.checked}
              disabled={!canEditProject || !item.backedByCriterion || !!togglingId || sendingFeishu}
              className="rd-pd-check-item"
              data-checklist-item={item.itemKey}
              data-checked={item.checked ? 'true' : 'false'}
              data-veto={item.isVeto ? 'true' : 'false'}
              data-veto-blocked={vetoBlocked ? 'true' : 'false'}
              onClick={() => void handleToggleChecklistItem(item)}
            >
              <span className="rd-pd-check-box" aria-hidden="true">
                {item.checked && <Check size={12} strokeWidth={2.5} />}
              </span>
              <span className="rd-pd-check-content">
                <span className="rd-pd-check-title">{item.title}</span>
                <span className="rd-pd-check-note">{item.note}</span>
              </span>
              {vetoBlocked && (
                <span className="rd-pd-veto-tag">阻断</span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div
      className="rd-pd-panel"
      role="tabpanel"
      aria-label={PROJECT_DETAIL_TABS.find((t) => t.key === activeTab)?.label}
      data-active-project-tab={activeTab}
      data-active-project-group={activeTabGroup.key}
    >
      {activeTabGroup.tabs.length > 1 && (
        <div className="rd-pd-subnav-bar">
          <nav
            className="rd-pd-subnav"
            aria-label={`${activeTabGroup.label}子视图`}
            data-project-subnav={activeTabGroup.key}
          >
            {activeTabGroup.tabs.map((tabKey) => {
              const meta = PROJECT_DETAIL_TABS.find((t) => t.key === tabKey);
              const selected = activeTab === tabKey;
              return (
                <button
                  key={tabKey}
                  type="button"
                  className="rd-pd-subnav-btn"
                  aria-current={selected ? 'page' : undefined}
                  data-active={selected ? 'true' : 'false'}
                  data-project-subtab={tabKey}
                  data-project-tab={tabKey}
                  onClick={() => {
                    setActiveTab(tabKey);
                    if (tabKey !== 'tasks') setCreateRequest(0);
                  }}
                >
                  {meta?.label ?? tabKey}
                </button>
              );
            })}
          </nav>
        </div>
      )}
      {activeTab === 'overview' && (
        <div data-project-subview="overview">
          {/* Explicit Linked Products & Target Versions Card */}
          <div className="rd-pd-subview-pad" style={{ paddingBottom: 0 }}>
            <div
              data-project-linked-products="true"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-lg, 10px)',
                padding: '14px 18px',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Link2 size={15} aria-hidden="true" />
                  <h2 className="rd-pd-section-title" style={{ margin: 0 }}>
                    关联产品与目标版本
                  </h2>
                  {!linkedProductsLoading && linkedProducts.length === 0 && (
                    <span data-unlinked-product-badge="true">
                      <StatusPill tone="warn">未显式关联产品</StatusPill>
                    </span>
                  )}
                  {!linkedProductsLoading && linkedProducts.length > 0 && (
                    <StatusPill tone="ok">已显式关联 {linkedProducts.length} 项</StatusPill>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  data-overview-goto-bom="true"
                  onClick={() => setActiveTab('bom')}
                >
                  <span>{linkedProducts.length > 0 ? '查看项目 BOM' : '前往 BOM 绑定'}</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Button>
              </div>

              {linkedProductsLoading ? (
                <div className="rd-pd-section-sub" role="status">
                  正在核对产品-项目显式绑定台账…
                </div>
              ) : linkedProducts.length === 0 ? (
                <div className="rd-pd-section-sub">
                  当前项目尚未在显式绑定台账中关联受控产品与目标版本（系统不按项目名称或编码自动猜测）。
                </div>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))',
                    gap: 10,
                  }}
                >
                  {linkedProducts.map((entry) => (
                    <div
                      key={entry.link.id}
                      data-linked-product-card={entry.product.product_code}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-md, 8px)',
                        border: '1px solid var(--border)',
                        background: 'var(--background)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <strong style={{ fontSize: 13.5, color: 'var(--foreground)' }}>
                          {entry.product.display_name}
                        </strong>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {entry.link.is_primary && <StatusPill tone="info">主交付</StatusPill>}
                          <StatusPill tone="quiet">
                            {PRODUCT_LINK_ROLE_LABELS[entry.link.link_role] ?? entry.link.link_role}
                          </StatusPill>
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', fontSize: 12, color: 'var(--muted-foreground)' }}>
                        <span className="font-mono">{entry.product.product_code}</span>
                        {entry.targetVersion ? (
                          <>
                            <span data-linked-version={entry.targetVersion.version_code}>
                              目标版本：{entry.targetVersion.version_code}（
                              {PRODUCT_VERSION_TRACK_LABELS[entry.targetVersion.version_track] ??
                                entry.targetVersion.version_track}
                              ）
                            </span>
                            {entry.targetVersion.bom_key && (
                              <span className="font-mono">
                                BOM：{entry.targetVersion.bom_key}
                                {entry.targetVersion.bom_plant ? ` / ${entry.targetVersion.bom_plant}` : ''}
                              </span>
                            )}
                          </>
                        ) : (
                          <span>目标版本：待绑定</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Project Team Members (Roles & Personnel) Config Card */}
          <div className="rd-pd-subview-pad" style={{ paddingBottom: 0 }}>
            <ProjectTeamConfigCard
              projectId={project.id}
              canEdit={canEditProject}
              onToast={onToast}
            />
          </div>

          {/* Stage Progress Steps + Readiness Overview (KPIs stay in left summary sidebar as single source) */}
          <div className="rd-pd-cockpit rd-pd-cockpit--overview" data-overview-cockpit="true">
            {timeline}

            <aside
              className="rd-pd-checklist-col rd-pd-checklist-col--overview"
              data-overview-readiness-aside="true"
              aria-label={`${activeStageMeta.shortLabel} 概览摘要`}
            >
              <div className="rd-pd-checklist-head">
                <h2 className="rd-pd-section-title">
                  {activeStageMeta.shortLabel} 阶段准备度
                </h2>
                <Button
                  size="sm"
                  variant="outline"
                  data-overview-goto-reviews="true"
                  onClick={() => setActiveTab('reviews')}
                >
                  <span>进入评审</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Button>
              </div>

              {checklist.totalCount === 0 ? (
                <div className="rd-pd-empty">当前阶段暂无评审清单项</div>
              ) : (
                <div className="rd-pd-gauge-card" data-overview-readiness-gauge="true">
                  <svg className="rd-pd-gauge-svg" viewBox="0 0 56 56" aria-hidden="true">
                    <circle className="rd-pd-gauge-track" cx="28" cy="28" r={GAUGE_RADIUS} />
                    <circle
                      className="rd-pd-gauge-fill"
                      cx="28"
                      cy="28"
                      r={GAUGE_RADIUS}
                      strokeDasharray={GAUGE_CIRCUMFERENCE}
                      strokeDashoffset={strokeOffset}
                      data-complete={checklist.allPassed ? 'true' : 'false'}
                      data-blocked={checklist.vetoBlockedCount > 0 ? 'true' : 'false'}
                    />
                  </svg>
                  <div className="rd-pd-gauge-text">
                    <span className="rd-pd-gauge-ratio">
                      {Math.round(progressRatio * 100)}% 准备度
                    </span>
                    <span
                      className="rd-pd-verdict"
                      data-state={
                        checklist.vetoBlockedCount > 0
                          ? 'blocked'
                          : checklist.allPassed
                            ? 'ready'
                            : 'pending'
                      }
                    >
                      {checklist.vetoBlockedCount > 0
                        ? `存在 ${checklist.vetoBlockedCount} 项一票否决未通过`
                        : checklist.allPassed
                          ? '全部准出项已通过'
                          : `还差 ${checklist.totalCount - checklist.passedCount} 项交付件待确认`}
                    </span>
                  </div>
                </div>
              )}
            </aside>
          </div>
        </div>
      )}

      {activeTab === 'docs' && (
        <div data-project-subview="docs">
          <ProjectDocsWorkspace
            projectId={project.id}
            initialStageKey={activeStageMeta.key}
            initialDocTarget={docTarget}
            canEdit={canEditProject}
            onCompleteNode={async (nodeKey) => {
              const target = model.ipdDetail?.nodes.find((n) => n.nodeKey === nodeKey);
              if (!target || target.status === 'done' || target.nodeType === 'gate') return false;
              try {
                await updateIpdNode({
                  projectId: project.id,
                  nodeKey,
                  expectedLockVersion: target.lockVersion,
                  status: 'done',
                });
                return true;
              } catch {
                return false;
              }
            }}
            onDataChanged={async () => {
              await loadProjectDetailData(undefined, true);
              await onDataChanged?.();
            }}
            onToast={onToast}
          />
        </div>
      )}

      {activeTab === 'plan' && (
        <div className="rd-pd-subview-pad" data-project-subview="plan">
          <ProjectDetailPlanView
            project={project}
            workflowNodes={model.workflowNodes}
            ipdDetail={model.ipdDetail}
            templateKey={model.templateKey}
            canEdit={canEditProject}
            onSelectNode={(nodeKey) => {
              model.setSelectedNodeKey(nodeKey);
              model.setSheetOpen(true);
            }}
            onDataChanged={async () => {
              await loadProjectDetailData(undefined, true);
              await onDataChanged?.();
            }}
            onToast={onToast}
          />
        </div>
      )}

      {activeTab === 'requirements' && (
        <div className="rd-pd-subview-pad" data-project-subview="requirements">
          <RequirementsView
            readOnly={isReadOnly}
            projectId={project.id}
            projectOptions={singleProjectOption}
          />
        </div>
      )}

      {activeTab === 'tasks' && (
        <div className="rd-pd-subview-pad" data-project-subview="tasks">
          <TasksWbsView
            readOnly={!canEditProject}
            createRequest={createRequest}
            projectId={project.id}
            currentUserId={currentUser?.id}
            projectOptions={moveTargets}
          />
        </div>
      )}

      {activeTab === 'risks' && (
        <div className="rd-pd-subview-pad" data-project-subview="risks">
          <RisksView
            readOnly={isReadOnly}
            allowSyncedMove={canEditProject}
            projectId={project.id}
            projectOptions={moveTargets}
          />
        </div>
      )}

      {activeTab === 'issues' && (
        <div className="rd-pd-subview-pad" data-project-subview="issues">
          <UnifiedIssuesView
            readOnly={isReadOnly}
            allowSyncedMove={canEditProject}
            projectId={project.id}
            projectOptions={moveTargets}
          />
        </div>
      )}

      {activeTab === 'reviews' && (
        <div data-project-subview="reviews">
          <div className="rd-pd-subview-pad" style={{ paddingBottom: 0, display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              size="sm"
              variant={showAiPrereview ? 'secondary' : 'outline'}
              data-toggle-ai-prereview="true"
              aria-pressed={showAiPrereview}
              onClick={() => setShowAiPrereview((prev) => !prev)}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>{showAiPrereview ? '收起 AI 预审' : '展开 AI 预审'}</span>
            </Button>
          </div>

          {showAiPrereview && (
            <div className="rd-pd-subview-pad" style={{ paddingBottom: 0 }}>
              <AiPrereviewPanel key={JSON.stringify([project.id, checklist.gateNodeKey])}
                lockedProjectId={project.id} nodeCode={gateCode} reviewStage={reviewStage}
                initialNodeKey={checklist.gateNodeKey} readOnly={!canEditProject} apiClient={apiClient} onToast={onToast} />
            </div>
          )}

          <div className="rd-pd-cockpit">
          {timeline}

          {/* Right Column: Stage Review Checklist */}
          <aside className="rd-pd-checklist-col" aria-label={`${activeStageMeta.shortLabel} 评审清单`}>
            <div className="rd-pd-checklist-head">
              <h2 className="rd-pd-section-title" data-checklist-heading="true">
                {activeStageMeta.shortLabel} 评审清单
              </h2>
              <span className="rd-pd-section-sub">
                {checklist.passedCount}/{checklist.totalCount} 通过
              </span>
            </div>

            {checklist.gates.length > 1 && (
              <div role="group" aria-label="评审关口" className="rd-pd-gates">
                {checklist.gates.map(gate => (
                  <Button key={gate.key} size="sm" variant={checklist.gateNodeKey === gate.key ? 'secondary' : 'outline'}
                    aria-pressed={checklist.gateNodeKey === gate.key} data-review-gate={gate.key}
                    disabled={sendingFeishu || !!togglingId}
                    onClick={() => {
                      setGateKey(gate.key);
                      setFeishuReceipt(null);
                      setFeishuError(null);
                    }}>
                    {gate.name}
                  </Button>
                ))}
              </div>
            )}
            {checklist.totalCount === 0 ? (
              <div className="rd-pd-empty">当前阶段暂无评审清单项</div>
            ) : (
              <div className="rd-pd-gauge-card">
                <svg className="rd-pd-gauge-svg" viewBox="0 0 56 56" aria-hidden="true">
                  <circle className="rd-pd-gauge-track" cx="28" cy="28" r={GAUGE_RADIUS} />
                  <circle
                    className="rd-pd-gauge-fill"
                    cx="28"
                    cy="28"
                    r={GAUGE_RADIUS}
                    strokeDasharray={GAUGE_CIRCUMFERENCE}
                    strokeDashoffset={strokeOffset}
                    data-complete={checklist.allPassed ? 'true' : 'false'}
                    data-blocked={checklist.vetoBlockedCount > 0 ? 'true' : 'false'}
                  />
                </svg>
                <div className="rd-pd-gauge-text">
                  <span className="rd-pd-gauge-ratio">
                    {Math.round(progressRatio * 100)}% 准备度
                  </span>
                  <span
                    className="rd-pd-verdict"
                    data-state={
                      checklist.vetoBlockedCount > 0
                        ? 'blocked'
                        : checklist.allPassed
                          ? 'ready'
                          : 'pending'
                    }
                  >
                    {checklist.vetoBlockedCount > 0
                      ? `存在 ${checklist.vetoBlockedCount} 项一票否决未通过，暂不可放行`
                      : checklist.allPassed
                        ? checklist.canLaunchFeishu && !isReadOnly ? '全部准出项已通过，可发起飞书评审' : '清单已通过'
                        : `还差 ${checklist.totalCount - checklist.passedCount} 项常规评审要素待确认`}
                  </span>
                </div>
              </div>
            )}

            {!canEditProject && (
              <div className="rd-pd-readonly-box" data-checklist-readonly="true">
                <Lock size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                <span>当前账号仅可查看评审清单。</span>
              </div>
            )}

            {renderChecklistGroup('一票否决', checklist.vetoItems, true)}
            {renderChecklistGroup('常规评审要素', checklist.regularItems, false)}

            {!isReadOnly && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button
                  type="button"
                  className="rd-pd-feishu-btn"
                  data-launch-feishu-review="true"
                  data-unlocked={checklist.canLaunchFeishu ? 'true' : 'false'}
                  disabled={!checklist.canLaunchFeishu || !!togglingId || sendingFeishu}
                  onClick={() => void handleLaunchFeishuReview()}
                >
                  <Send size={14} aria-hidden="true" />
                  <span>
                    {sendingFeishu
                      ? '正在发起飞书评审…'
                      : `发起 ${activeStageMeta.shortLabel} 飞书评审`}
                  </span>
                </button>

                {feishuError && (
                  <div
                    role="alert"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12,
                      color: 'var(--destructive)',
                    }}
                  >
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>{feishuError}</span>
                  </div>
                )}

                <div className="rd-pd-receipt-wrap" data-visible={Boolean(feishuReceipt)}>
                  <div>
                    {feishuReceipt && (
                      <div className="rd-pd-receipt" data-feishu-receipt="true" role="status">
                        <div style={{ fontWeight: 600, marginBottom: 4 }}>
                          飞书评审预演回执（{FEISHU_DELIVERY_MODE_LABELS[feishuReceipt.deliveryMode ?? 'dry_run'] ?? '仅预演'}）
                        </div>
                        <div>消息编号：{feishuReceipt.messageId}</div>
                        <div>审批角色：{checklist.gateOwnerRole}</div>
                        <div>发起时间：{feishuReceipt.sentAt}</div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </aside>
        </div>

        <div className="rd-pd-subview-pad" style={{ paddingTop: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PlmTrReadinessCard
            readOnly={isReadOnly}
            projectId={project.id}
            nodeKey={checklist.gateNodeKey}
            stage={checklist.stage.key}
            material={linkedPartCode}
            onJumpPlm={(target) =>
              onNavigateToPlm({
                tab: target.tab,
                subTab: target.subTab,
                productId: target.productId,
              })
            }
          />
          {checklist.gateNodeKey && (isNative || trVerdict) && (
            <div data-project-tr-gate-panel={checklist.gateNodeKey}>
              <TrGatePanel
                projectId={project.id}
                nodeKey={checklist.gateNodeKey}
                apiClient={apiClient}
                source={project.source}
                lockVersion={checklist.gateNodeLockVersion}
                verdict={trVerdict}
                onDecisionSubmitted={async () => {
                  await loadProjectDetailData(undefined, true);
                  await onDataChanged?.();
                }}
              />
            </div>
          )}
        </div>
      </div>
      )}

      {activeTab === 'timesheet' && (
        <div className="rd-pd-subview-pad" data-project-subview="timesheet">
          <TimesheetView
            readOnly={isReadOnly}
            fixedProjectId={project.id}
            apiClient={apiClient}
            projectOptions={singleProjectOption}
            currentUserId={currentUser?.id}
            isAdmin={currentUser?.isAdmin ?? false}
          />
        </div>
      )}

      {activeTab === 'bom' && (
        <div className="rd-pd-subview-pad" data-project-subview="bom">
          <ProjectBomWorkspace
            projectId={project.id}
            projectName={project.n}
            projectSource={project.source}
            readOnly={isReadOnly}
            apiClient={apiClient}
            linkedProducts={linkedProducts}
            linkedProductsLoading={linkedProductsLoading}
            catalogProducts={catalogProducts}
            fallbackPartCode={linkedPartCode}
            onLinkedProductsChanged={() => loadLinkedProducts()}
            onNavigateToPlm={onNavigateToPlm}
            onToast={onToast}
          />
        </div>
      )}
      {overviewPreview.open && overviewPreview.items.length > 0 && (
        <DeliverablePreviewModal
          open={overviewPreview.open}
          projectId={project.id}
          items={overviewPreview.items}
          initialIndex={overviewPreview.initialIndex}
          canEdit={canEditProject}
          onClose={closeOverviewPreview}
          onOpenInDocsTab={(item) =>
            openInDocsTab({
              deliverableId: item.deliverableId,
              nodeKey: item.nodeKey,
              deliverableName: item.deliverableName,
            })
          }
        />
      )}
    </div>
  );
}
