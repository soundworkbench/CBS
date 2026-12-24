import { reviewNodeCommentId } from '../../shared/collab-ops/reviewNode';
import type { DetailTab } from './projectModel';
import { DetailSheet } from './DetailSheet';
import React from 'react';
import type {
  PlanningBundleResponse,
  PlanningLine,
  PlanningProduct,
  RdProject,
  RdSnapshotResponse,
} from '../../shared/types';
import {
  buildPackages,
  feishuProjectUrl,
  type ActivityPackage,
  type TechSelKind,
  type WaistKind,
} from '../lib/ipd';
import { isOverlayTop, requestOverlayDismiss } from '../ui/overlayStack';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import {
  buildProductSheetProps,
  buildTechSheetProps,
  buildWaistSheetProps,
  type PlanningDrawerCallbacks,
} from './PlanningDrawers';
import { PlmCrossLinkCard } from '../plm/PlmCrossLinkCard';
import { FlowNodeAiPrereviewBox } from './FlowNodeAiPrereviewBox';
import { deferPanel } from '../deferPanel';

const PlmTrReadinessCard = deferPanel(() => import('../plm/PlmTrReadinessCard').then(m => m.PlmTrReadinessCard));
const EntityCommentThread = deferPanel(() => import('../collab-ops/index').then(m => m.EntityCommentThread));

export type SheetState =
  | { type: 'none' }
  | { type: 'roadmap'; projectId: string; tab: DetailTab; nodeKey?: string }
  | {
      type: 'pkg';
      projectId: string;
      pkgId: string;
      focusKey: string | null;
    }
  | { type: 'waist'; kind: WaistKind; id: string }
  | { type: 'product'; product: PlanningProduct; line: PlanningLine }
  | { type: 'tech'; kind: TechSelKind; id: string }
  | { type: 'plm'; payload: PlmDrawerPayload };

export interface WorkbenchSheetProps {
  open: boolean;
  swapKey: string;
  title: string;
  subtitle: string;
  headerAction?: React.ReactNode;
  body: React.ReactNode;
  footer: React.ReactNode;
  width?: number;
  focusNodeKey: string | null;
}

export interface BuildWorkbenchSheetArgs extends PlanningDrawerCallbacks {
  onScheduled?: () => void;
  sheet: SheetState;
  snapshot: RdSnapshotResponse | null;
  planning: PlanningBundleResponse | null;
  currentProject: RdProject | undefined;
  currentWorkflow?: RdSnapshotResponse['workflows'][string];
  currentFlowPackages?: {
    pkgList: ActivityPackage[];
    pkgById: Record<string, ActivityPackage>;
  };
  setProjectId: (id: string) => void;
  setRoleFilter: (role: string) => void;
}

export function buildWorkbenchSheetProps(args: BuildWorkbenchSheetArgs): WorkbenchSheetProps {
  const {
    sheet,
    snapshot,
    planning,
    currentProject,
    currentFlowPackages,
    setProjectId,
    setRoleFilter,
    setNav,
    setSheet,
    closeSheet,
    handleNavigateToPlm,
  } = args;

  const empty: WorkbenchSheetProps = {
    open: false,
    swapKey: 'none',
    title: '',
    subtitle: '',
    body: null,
    footer: null,
    focusNodeKey: null,
  };

  if (sheet.type === 'none') return empty;

  if (sheet.type === 'plm') {
    return {
      open: true,
      swapKey: sheet.payload.swapKey,
      title: sheet.payload.title,
      subtitle: sheet.payload.subtitle,
      headerAction: sheet.payload.headerAction,
      body: sheet.payload.body,
      footer: sheet.payload.footer ?? null,
      width: sheet.payload.width,
      focusNodeKey: null,
    };
  }

  if (sheet.type === 'pkg') {
    if (currentProject?.id !== sheet.projectId) return empty;
    const resolvedFlowPackages = currentFlowPackages ?? (args.currentWorkflow ? buildPackages(args.currentWorkflow) : { pkgList: [], pkgById: {} as Record<string, ActivityPackage> });
    const pkg = resolvedFlowPackages.pkgById[sheet.pkgId];
    if (!pkg) return empty;
    const focusedGate = pkg.isGate && pkg.nodes.find(n => n.k === sheet.focusKey);
    const ns = focusedGate ? [focusedGate] : pkg.nodes;
    const done = ns.filter((n) => n.s === 'finished').length;
    const suspectCnt = ns.filter((n) => n.sp === 1).length;
    const maxDelay = Math.max(0, ...ns.map((n) => n.dl));
    const preIds = pkg.pre.filter((id) => Boolean(resolvedFlowPackages.pkgById[id])).slice(0, 4);
    const nxtIds = pkg.nxt.filter((id) => Boolean(resolvedFlowPackages.pkgById[id])).slice(0, 4);

    return {
      open: true,
      swapKey: `pkg-${sheet.projectId}-${sheet.pkgId}`,
      title: pkg.title,
      subtitle: pkg.isGate
        ? `${pkg.stage}阶段 · 技术 / 决策评审`
        : `${pkg.stage}阶段 · 含 ${ns.length} 项三级活动（已完成 ${done}/${ns.length}）`,
      focusNodeKey: sheet.focusKey,
      body: (
        <>
          {maxDelay > 0 ? (
            <div className="cs-alert cs-alert--danger">
              本活动存在进度延期（最长 <strong>{maxDelay} 天</strong>
              ），建议核对飞书原任务排期与前置阻塞。
            </div>
          ) : suspectCnt > 0 ? (
            <div className="cs-alert">
              其中 <strong>{suspectCnt}/{ns.length}</strong>{' '}
              项三级任务为同秒完成且未传关键交付件（疑似导入秒结）。
            </div>
          ) : null}

          <div>
            {ns.map((n) => {
              const owners = n.ow.length > 0 ? n.ow.join('、') : '未指派';
              const sched =
                n.es || n.ef ? `计划 ${n.es || '—'} 至 ${n.ef || '—'}` : '未填计划时间';
              return (
                <div
                  key={n.k}
                  className={`cs-node-row ${sheet.focusKey === n.k ? 'is-focus' : ''}`}
                  data-sheet-node={n.k}
                >
                  <div className="cs-node-head">
                    <span className="cs-node-name">{n.n}</span>
                    {n.s === 'doing' ? (
                      n.dl > 0 ? (
                        <span className="cs-badge cs-badge--danger">
                          <i className="cs-dot" />
                          进行中，延 {n.dl} 天
                        </span>
                      ) : (
                        <span className="cs-badge cs-badge--info">
                          <i className="cs-dot" />
                          进行中
                        </span>
                      )
                    ) : n.s === 'finished' ? (
                      n.sp ? (
                        <span className="cs-badge cs-badge--warning">
                          <i className="cs-dot" />
                          疑似秒结
                        </span>
                      ) : (
                        <span className="cs-badge cs-badge--success">
                          <i className="cs-dot" />
                          已完成
                        </span>
                      )
                    ) : n.dl > 0 ? (
                      <span className="cs-badge cs-badge--danger">
                        <i className="cs-dot" />
                        超期 {n.dl} 天
                      </span>
                    ) : (
                      <span style={{ color: 'var(--muted-foreground)', fontSize: 'var(--t-sm)' }}>
                        未开始
                      </span>
                    )}
                  </div>
                  <div className="cs-node-meta">
                    {n.rl} · {owners} · {sched}
                  </div>
                  {n.dv.map((d, di) => {
                    const firstFile = d.f[0];
                    return (
                      <div className="cs-deliv-row" key={`${n.k}-dv-${di}`}>
                        <span>{d.n}</span>
                        {firstFile ? (
                          <a
                            className="cs-link"
                            href={firstFile.url || feishuProjectUrl(sheet.projectId)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {firstFile.name} ↗
                          </a>
                        ) : (
                          <span
                            style={{
                              color: d.r ? 'var(--cs-danger-fg)' : 'var(--muted-foreground)',
                            }}
                          >
                            {d.r ? '未上传（必需）' : '选填'}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {(preIds.length > 0 || nxtIds.length > 0) && (
              <div className="cs-node-row">
                <div className="cs-node-name">上下游关联活动</div>
                <div className="cs-rel-chips">
                  {preIds.map((id) => (
                    <button
                      key={`pre-${id}`}
                      type="button"
                      className="cs-rel-chip"
                      data-jump-pkg={id}
                      onClick={() =>
                        setSheet({
                          type: 'pkg',
                          projectId: sheet.projectId,
                          pkgId: id,
                          focusKey: null,
                        })
                      }
                    >
                      前置 · {resolvedFlowPackages.pkgById[id]?.title}
                    </button>
                  ))}
                  {nxtIds.map((id) => (
                    <button
                      key={`nxt-${id}`}
                      type="button"
                      className="cs-rel-chip"
                      data-jump-pkg={id}
                      onClick={() =>
                        setSheet({
                          type: 'pkg',
                          projectId: sheet.projectId,
                          pkgId: id,
                          focusKey: null,
                        })
                      }
                    >
                      后续 · {resolvedFlowPackages.pkgById[id]?.title}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(pkg.isGate || /TR|DCP|评审|试产|发布/i.test(pkg.title)) && (() => {
              const targetNode =
                (sheet.focusKey ? ns.find((n) => n.k === sheet.focusKey) : undefined) ?? ns[0];
              return (
                <>
                  <FlowNodeAiPrereviewBox
                    projectCode={sheet.projectId}
                    projectName={currentProject?.n}
                    nodeKey={targetNode?.k}
                    nodeCode={targetNode?.t}
                    rawNodeName={targetNode?.n}
                    nodeTitle={pkg.title}
                    nodeStage={pkg.stage}
                  />
                  <PlmTrReadinessCard
                    nodeKey={targetNode?.k}
                    stage={pkg.stage}
                    projectId={sheet.projectId}
                    onJumpPlm={(target) =>
                      handleNavigateToPlm({
                        tab: target.tab,
                        subTab: target.subTab,
                        productId: target.productId,
                      })
                    }
                  />
                </>
              );
            })()}

            <PlmCrossLinkCard
              feishuProjId={sheet.projectId}
              onNavigateToPlm={handleNavigateToPlm}
            />
            <div style={{ marginTop: 12 }} data-drawer-comments="review_node">
              <EntityCommentThread
                readOnly={currentProject.source !== 'native'}
                entityType="review_node"
                key={reviewNodeCommentId(sheet.projectId, pkg.id)}
                entityId={reviewNodeCommentId(sheet.projectId, pkg.id)}
                entityTitle={pkg.title}
                projectId={sheet.projectId}
              />
            </div>
          </div>
        </>
      ),
      footer: (
        <a
          className="cs-btn cs-btn--primary"
          href={feishuProjectUrl(sheet.projectId)}
          target="_blank"
          rel="noopener noreferrer"
        >
          前往飞书项目处理 ↗
        </a>
      ),
    };
  }

  if (sheet.type === 'waist' && planning) {
    return buildWaistSheetProps(planning, sheet.kind, sheet.id, args);
  }

  if (sheet.type === 'product' && planning) {
    return buildProductSheetProps(planning, sheet.product, sheet.line, args);
  }

  if (sheet.type === 'tech' && planning) {
    return buildTechSheetProps(planning, sheet.kind, sheet.id, args);
  }

  return empty;
}

const SHEET_CLICK_KEEP_SELECTOR =
  '#detailSheet, [data-ipd-drawer], [data-ipd-create-project], [data-cmdk-trigger], [data-command-palette], [role="dialog"], .rm-item, .rm-unsched-btn, .rm-m-card, .ipd-matrix td, [data-open-proj], .waist-node, .ptree-prod, .ttree-card, .ttree-plat, [data-plm-bom-row], [data-plm-part-row], [data-plm-ecn-card], [data-plm-ecr-card], [data-plm-new-ecn], [data-plm-drawer-trigger], #btnTopNewEcn, [data-plm-cad-row], [data-plm-vault-row], [data-plm-pkg-row], [data-plm-quality-row], [data-plm-cert-row], [data-plm-req-row], [data-cbb-row], [data-insight-row], [data-insight-new-btn]';

export function WorkbenchSheet({ args, immediateClose, onRequestClose }: {
  args: BuildWorkbenchSheetArgs;
  immediateClose: boolean;
  onRequestClose: () => void;
}) {
  const props = React.useMemo(() => buildWorkbenchSheetProps(args), [args]);
  const sheetOpen = args.sheet.type !== 'none';
  React.useEffect(() => {
    if (!sheetOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const sheet = document.getElementById('detailSheet');
      if (!sheet || !isOverlayTop(sheet)) return;
      if ((e.target as HTMLElement | null)?.closest(SHEET_CLICK_KEEP_SELECTOR)) return;
      requestOverlayDismiss(sheet);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, [sheetOpen]);
  return <DetailSheet {...props} immediateClose={immediateClose} onRequestClose={onRequestClose} />;
}
