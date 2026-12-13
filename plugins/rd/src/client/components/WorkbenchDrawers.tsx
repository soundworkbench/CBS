import { DetailSheet } from './DetailSheet';
import React from 'react';
import { Button, Input } from '@soundworkbench/workbench-kit/patterns';
import { scheduleProject } from '../api/workbenchApi';
import { errorText } from '../api/feedback';
import type {
  PlanningBundleResponse,
  PlanningLine,
  PlanningProduct,
  RdProject,
  RdSnapshotResponse,
  RoadmapItem,
} from '../../shared/types';
import {
  feishuProjectUrl,
  type ActivityPackage,
  type TechSelKind,
  type WaistKind,
} from '../lib/ipd';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import {
  buildProductSheetProps,
  buildTechSheetProps,
  buildWaistSheetProps,
  type PlanningDrawerCallbacks,
} from './PlanningDrawers';
import { deferPanel } from '../deferPanel';

const PlmCrossLinkCard = deferPanel(() => import('../plm/PlmCrossLinkCard').then(m => m.PlmCrossLinkCard));
const PlmTrReadinessCard = deferPanel(() => import('../plm/PlmTrReadinessCard').then(m => m.PlmTrReadinessCard));
const EntityCommentThread = deferPanel(() => import('../collab-ops/index').then(m => m.EntityCommentThread));
const FlowNodeAiPrereviewBox = deferPanel(() => import('./FlowNodeAiPrereviewBox').then(m => m.FlowNodeAiPrereviewBox));

export type SheetState =
  | { type: 'none' }
  | { type: 'roadmap'; item: RoadmapItem }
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
  focusNodeKey: string | null;
}

export interface BuildWorkbenchSheetArgs extends PlanningDrawerCallbacks {
  onScheduled?: () => void;
  sheet: SheetState;
  snapshot: RdSnapshotResponse | null;
  planning: PlanningBundleResponse | null;
  currentProject: RdProject | undefined;
  currentFlowPackages: {
    pkgList: ActivityPackage[];
    pkgById: Record<string, ActivityPackage>;
  };
  setProjectId: (id: string) => void;
  setRoleFilter: (role: string) => void;
}

export function ReleaseSchedule({ item, onSaved }: { item: RoadmapItem; onSaved: () => void }) {
  const [date, setDate] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  return <form onSubmit={async event => {
    event.preventDefault();
    if (!item.lockVersion || saving) return;
    setSaving(true);
    try {
      await scheduleProject(item.id, date, item.lockVersion);
      onSaved();
    } catch (err) {
      setError(errorText(err, '排期保存失败'));
      setSaving(false);
    }
  }}>
    <label>计划发布日期<Input type="date" required value={date} disabled={saving}
      onChange={event => setDate(event.target.value)} /></label>
    <Button type="submit" disabled={saving || !date}>{saving ? '保存中…' : '保存排期'}</Button>
    {error && <p role="alert">{error}</p>}
  </form>;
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
      focusNodeKey: null,
    };
  }

  if (sheet.type === 'roadmap') {
    const x = sheet.item;
    const milestones: Array<[string, string | null]> = [
      ['DVT 试产', x.dvt],
      ['研发交付评审', x.dlv],
      ['PVT 试产', x.pvt],
      ['发布评审（GA）', x.rel],
    ];
    const native = snapshot?.projects.find(project => project.id === x.id)?.source === 'native';
    const hasWf = Boolean(x.hasWf || snapshot?.workflows[x.id]);
    return {
      open: true,
      swapKey: `rm-${x.id}`,
      title: x.n,
      subtitle: `${x.ln} · ${x.lv} · ${x.st}阶段（计划完成率 ${x.rt}%）`,
      focusNodeKey: null,
      body: (
        <>
          {!x.rel ? (
            native && args.onScheduled && x.lockVersion
              ? <ReleaseSchedule key={x.id} item={x} onSaved={args.onScheduled} />
              : <p>{native ? '尚未排期，请联系项目基线管理员。' : '外部同步项目只读，请在飞书原单编辑发布评审日期。'}</p>
          ) : x.od > 0 ? (
            <div className="cs-alert cs-alert--danger">
              计划发布日为 <strong>{x.rel}</strong>，截至今日已超期 <strong>{x.od} 天</strong>
              ，目前停留在 {x.st}阶段。
            </div>
          ) : (
            <div className="cs-alert cs-alert--brand">
              距离计划发布评审（<strong>{x.rel}</strong>）还有{' '}
              <strong>{x.left ?? 0} 天</strong>，当前在 {x.st}阶段推进。
            </div>
          )}
          <div className="cs-node-row">
            <div className="cs-node-name">关键发布里程碑</div>
            {milestones.map(([k, v]) => (
              <div className="cs-deliv-row" key={k}>
                <span>{k}</span>
                <strong style={{ color: v ? 'var(--foreground)' : 'var(--muted-foreground)' }}>
                  {v || '未填计划'}
                </strong>
              </div>
            ))}
          </div>
          <div className="cs-node-row">
            <div className="cs-node-head">
              <span className="cs-node-name">当前进行中任务</span>
              {x.doing.length > 0 && (
                <span className="cs-badge cs-badge--info">
                  <i className="cs-dot" />
                  {x.doing.length} 项进行中
                </span>
              )}
            </div>
            <div className="cs-node-meta">
              {x.doing.length > 0 ? x.doing.join(' · ') : '暂无标记为进行中的任务'}
            </div>
          </div>
          <div style={{ marginTop: 12 }} data-drawer-comments="project">
            <EntityCommentThread
              entityType="project"
              entityId={x.id}
              entityTitle={x.n}
              projectId={x.id}
            />
          </div>
        </>
      ),
      footer: (
        <>
          {hasWf ? (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              id="btnJumpFlow"
              onClick={() => {
                setProjectId(x.id);
                setRoleFilter('ALL');
                setNav('flow');
                closeSheet(true);
              }}
            >
              查看本项目开发流程
            </button>
          ) : !native && (
            <a
              className="cs-btn cs-btn--primary"
              href={feishuProjectUrl(x.id)}
              target="_blank"
              rel="noopener noreferrer"
            >
              前往飞书项目查看任务
            </a>
          )}
          {!native && <a
            className="cs-btn cs-btn--secondary"
            href={feishuProjectUrl(x.id)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {x.rel ? '在飞书项目打开原单 ↗' : '在飞书编辑排期 ↗'}
          </a>}
        </>
      ),
    };
  }

  if (sheet.type === 'pkg') {
    if (currentProject?.id !== sheet.projectId) return empty;
    const pkg = currentFlowPackages.pkgById[sheet.pkgId];
    if (!pkg) return empty;
    const ns = pkg.nodes;
    const done = ns.filter((n) => n.s === 'finished').length;
    const suspectCnt = ns.filter((n) => n.sp === 1).length;
    const maxDelay = Math.max(0, ...ns.map((n) => n.dl));
    const preIds = pkg.pre.filter((id) => Boolean(currentFlowPackages.pkgById[id])).slice(0, 4);
    const nxtIds = pkg.nxt.filter((id) => Boolean(currentFlowPackages.pkgById[id])).slice(0, 4);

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
                      前置 · {currentFlowPackages.pkgById[id]?.title}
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
                      后续 · {currentFlowPackages.pkgById[id]?.title}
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
                    projectId={sheet.projectId}
                    material={currentProject?.n}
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
              productName={currentProject?.n}
              feishuProjId={sheet.projectId}
              onNavigateToPlm={handleNavigateToPlm}
            />
            <div style={{ marginTop: 12 }} data-drawer-comments="review_node">
              <EntityCommentThread
                entityType="review_node"
                entityId={pkg.id}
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

export function WorkbenchSheet({ args, immediateClose, onRequestClose }: {
  args: BuildWorkbenchSheetArgs;
  immediateClose: boolean;
  onRequestClose: () => void;
}) {
  const props = React.useMemo(() => buildWorkbenchSheetProps(args), [args]);
  return <DetailSheet {...props} immediateClose={immediateClose} onRequestClose={onRequestClose} />;
}
