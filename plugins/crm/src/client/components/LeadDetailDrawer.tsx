import React, { useEffect, useRef, useState } from 'react';
import { TimelineList } from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellCode,
  ConfirmDangerDialog,
  DetailDrawer,
  Input,
  StatusPill,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import type { LeadStatus } from '../../shared/lead-domain';
import {
  convertLeadToDeal,
  CrmApiError,
  fetchLeadDetail,
  leaderReassignLead,
  makeEventKey,
  marketConfirmLead,
  registryVerifyLead,
  scoreLeadAction,
  type LeadEventRecord,
  type LeadMetadata,
  type LeadRecord,
} from '../api';
import {
  canEditLead,
  canLeaderReassign,
  canMarketConfirm,
  formatDateTime,
  INTENT_LABELS,
  mapLeadEventsToTimeline,
  REGISTRY_LABELS,
  resolveScopeLabel,
  STAGE_LABELS,
  STAGE_TONES,
} from '../lead-helpers';

const REASSIGNABLE: readonly LeadStatus[] = ['pending_dispatch', 'assigned', 'following', 'qualified'];
const CONVERTIBLE: readonly LeadStatus[] = ['following', 'qualified'];

export interface LeadDetailDrawerProps {
  open: boolean;
  leadId: string | null;
  summaryLead: LeadRecord | null;
  metadata: LeadMetadata;
  readOnly: boolean;
  position?: { current: number; total: number };
  onPrev?: () => void;
  onNext?: () => void;
  onClose(): void;
  onMutated(updated: LeadRecord): void;
}

export function LeadDetailDrawer({
  open,
  leadId,
  summaryLead,
  metadata,
  readOnly,
  position,
  onPrev,
  onNext,
  onClose,
  onMutated,
}: LeadDetailDrawerProps) {
  const [detail, setDetail] = useState<LeadRecord | null>(null);
  const [events, setEvents] = useState<LeadEventRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Action draft fields (track dirty state)
  const [confirmSource, setConfirmSource] = useState('');
  const [confirmLeaderId, setConfirmLeaderId] = useState('');
  const [reassignOwnerId, setReassignOwnerId] = useState('');
  const [reassignReason, setReassignReason] = useState('');

  // Action feedback & double-click guard
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const confirmKeyRef = useRef<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Race-condition protection for detail fetch
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Dirty-form ConfirmDangerDialog state
  const [pendingLeave, setPendingLeave] = useState<{ kind: 'close' | 'switch'; run: () => void } | null>(null);

  const isDirty = Boolean(
    confirmSource.trim() ||
    confirmLeaderId.trim() ||
    reassignOwnerId.trim() ||
    reassignReason.trim(),
  );

  function resetDrafts() {
    setConfirmSource('');
    setConfirmLeaderId('');
    setReassignOwnerId('');
    setReassignReason('');
    setActionError(null);
    setActionNotice(null);
    confirmKeyRef.current = null;
  }

  useEffect(() => {
    abortRef.current?.abort();
    // Immediately clear previous row detail & timeline cache before fetching the next row.
    setDetail(null);
    setEvents([]);
    setLoadError(null);
    resetDrafts();

    if (!open || !leadId) {
      setLoading(false);
      return;
    }

    const seq = ++seqRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);

    fetchLeadDetail(leadId, controller.signal)
      .then(result => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setDetail(result.lead);
        setEvents(result.events);
        setLoading(false);
      })
      .catch(error => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setLoadError(error instanceof CrmApiError ? error.message : '加载线索详情失败');
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [open, leadId, reloadTick]);

  const activeLead = detail ?? summaryLead;
  const writeDisabled = readOnly || metadata.productLines.length === 0;
  const roles = metadata.roles;

  function requestLeave(kind: 'close' | 'switch', run: () => void) {
    if (busyRef.current) return;
    if (!isDirty) {
      run();
      return;
    }
    setPendingLeave({ kind, run });
  }

  function handleConfirmLeave() {
    const next = pendingLeave;
    setPendingLeave(null);
    resetDrafts();
    next?.run();
  }

  async function runAction(
    name: string,
    executor: () => Promise<{ lead: LeadRecord; notice: string }>,
  ) {
    if (busyRef.current || writeDisabled || !activeLead) return;
    busyRef.current = name;
    setBusyAction(name);
    setActionError(null);
    setActionNotice(null);
    try {
      const { lead, notice } = await executor();
      setDetail(lead);
      setActionNotice(notice);
      onMutated(lead);
      // Refresh timeline after mutation
      const seq = ++seqRef.current;
      const controller = new AbortController();
      abortRef.current?.abort();
      abortRef.current = controller;
      fetchLeadDetail(lead.id, controller.signal)
        .then(fresh => {
          if (seq !== seqRef.current || controller.signal.aborted) return;
          setDetail(fresh.lead);
          setEvents(fresh.events);
        })
        .catch(() => {
          // Keep mutated lead visible even if background timeline refresh fails.
        });
    } catch (error) {
      setActionError(error instanceof CrmApiError ? error.message : '操作执行失败，请稍后重试');
    } finally {
      busyRef.current = null;
      setBusyAction(null);
    }
  }

  function handleMarketConfirm() {
    if (!activeLead) return;
    if (!confirmKeyRef.current) {
      confirmKeyRef.current = makeEventKey('mconfirm');
    }
    const eventKey = confirmKeyRef.current;
    void runAction('marketConfirm', async () => {
      const result = await marketConfirmLead({
        leadId: activeLead.id,
        eventKey,
        version: activeLead.version,
        ...(confirmLeaderId.trim() ? { leaderId: confirmLeaderId.trim() } : {}),
        ...(confirmSource.trim() ? { source: confirmSource.trim() } : {}),
      });
      setConfirmSource('');
      setConfirmLeaderId('');
      confirmKeyRef.current = null;
      return { lead: result.lead, notice: '市场初审已确认，线索进入待分派阶段。' };
    });
  }

  function handleLeaderReassign() {
    if (!activeLead) return;
    if (!reassignOwnerId.trim() || !reassignReason.trim()) {
      setActionError('请填写目标跟进人编号和改派原因');
      return;
    }
    void runAction('leaderReassign', async () => {
      const result = await leaderReassignLead({
        leadId: activeLead.id,
        eventKey: makeEventKey('reassign'),
        version: activeLead.version,
        ownerId: reassignOwnerId.trim(),
        reason: reassignReason.trim(),
      });
      setReassignOwnerId('');
      setReassignReason('');
      return { lead: result.lead, notice: `已改派至成员 #${result.lead.ownerId}。` };
    });
  }

  function handleRegistryVerify() {
    if (!activeLead) return;
    void runAction('registryVerify', async () => {
      const result = await registryVerifyLead({
        leadId: activeLead.id,
        eventKey: makeEventKey('reg'),
      });
      if (result.skipped) {
        return { lead: result.lead, notice: '主体名称为待确认占位符，已跳过工商核验。' };
      }
      const label = REGISTRY_LABELS[result.lead.registryStatus]?.label ?? result.lead.registryStatus;
      return { lead: result.lead, notice: `主体核验完成：${label}。` };
    });
  }

  function handleRescore() {
    if (!activeLead) return;
    void runAction('scoreLead', async () => {
      const result = await scoreLeadAction({
        leadId: activeLead.id,
        eventKey: makeEventKey('score'),
      });
      return {
        lead: result.lead,
        notice: `已刷新评分：${result.lead.score} 分（${result.lead.grade} 级）。`,
      };
    });
  }

  function handleConvertToDeal() {
    if (!activeLead) return;
    void runAction('convertToDeal', async () => {
      const result = await convertLeadToDeal({
        leadId: activeLead.id,
        eventKey: makeEventKey('convert'),
        version: activeLead.version,
      });
      return { lead: result.lead, notice: `已转化为商机 ${result.dealId ?? ''}。` };
    });
  }

  const showMarketConfirm = Boolean(
    activeLead && activeLead.status === 'pending_triage' && canMarketConfirm(roles),
  );
  const showLeaderReassign = Boolean(
    activeLead && REASSIGNABLE.includes(activeLead.status) && canLeaderReassign(roles),
  );
  const canVerify = Boolean(activeLead && canEditLead(roles));
  const canConvertStatus = Boolean(activeLead && CONVERTIBLE.includes(activeLead.status));
  const dealReady = metadata.capabilities.convertToDeal;
  const timelineItems = mapLeadEventsToTimeline(events);

  return (
    <>
      <DetailDrawer
        open={open && Boolean(leadId)}
        onOpenChange={next => {
          if (!next) requestLeave('close', onClose);
        }}
        title={activeLead?.company ?? '线索详情'}
        code={activeLead ? <CellCode>{activeLead.leadCode}</CellCode> : undefined}
        status={
          activeLead ? (
            <StatusPill tone={STAGE_TONES[activeLead.status]}>
              {STAGE_LABELS[activeLead.status]}
            </StatusPill>
          ) : undefined
        }
        recordKey={leadId ?? undefined}
        position={position}
        onPrev={onPrev ? () => requestLeave('switch', onPrev) : undefined}
        onNext={onNext ? () => requestLeave('switch', onNext) : undefined}
        busy={Boolean(busyAction)}
        size="md"
      >
        {loading && <WorkbenchLoading message="正在加载线索详情与时间轴…" />}
        {!loading && loadError && (
          <WorkbenchError
            message={loadError}
            retryLabel="重新加载"
            onRetry={() => setReloadTick(n => n + 1)}
          />
        )}

        {!loading && !loadError && detail && (
          <div data-slot="lead-detail-content">
            {actionError && (
              <div className="sw-crm-drawer-section">
                <Alert variant="destructive" role="alert">
                  {actionError}
                </Alert>
              </div>
            )}

            {actionNotice && (
              <div className="sw-crm-drawer-section">
                <Alert role="status">{actionNotice}</Alert>
              </div>
            )}

            <section className="sw-crm-drawer-section" aria-label="基础信息">
              <h3 className="sw-crm-drawer-heading">基础信息</h3>
              <dl className="sw-crm-kv-grid">
                <div className="sw-crm-kv-item">
                  <dt>线索编号</dt>
                  <dd><CellCode>{detail.leadCode}</CellCode></dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>联系人与电话</dt>
                  <dd className="sw-crm-num">
                    {detail.contactName || '未填'} · {detail.phone || '未填手机号'}
                  </dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>产线 / 区域</dt>
                  <dd>{resolveScopeLabel(detail.productLine)} / {resolveScopeLabel(detail.region)}</dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>渠道来源</dt>
                  <dd>{detail.source}</dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>采购意向</dt>
                  <dd>{detail.intent ? INTENT_LABELS[detail.intent] : '未评估'}</dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>下次跟进</dt>
                  <dd className="sw-crm-num">
                    {detail.nextFollowAt ? formatDateTime(detail.nextFollowAt) : '未安排跟进'}
                  </dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>主体核验状态</dt>
                  <dd>
                    <StatusPill tone={REGISTRY_LABELS[detail.registryStatus]?.tone ?? 'neutral'}>
                      {REGISTRY_LABELS[detail.registryStatus]?.label ?? detail.registryStatus}
                    </StatusPill>
                  </dd>
                </div>
                <div className="sw-crm-kv-item">
                  <dt>跟进人 / 版本</dt>
                  <dd className="sw-crm-num">成员 #{detail.ownerId} · v{detail.version}</dd>
                </div>
              </dl>
            </section>

            <section className="sw-crm-drawer-section" aria-label="意向评分因子">
              <h3 className="sw-crm-drawer-heading">
                <span>
                  可解释意向评分：<span className="sw-crm-num">{detail.score} 分（{detail.grade} 级）</span>
                </span>
                {canVerify && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled || Boolean(busyAction)}
                    onClick={handleRescore}
                  >
                    {busyAction === 'scoreLead' ? '计算中…' : '重新评分'}
                  </Button>
                )}
              </h3>
              <ul className="sw-crm-factor-list" data-slot="score-factors">
                {detail.factors.map(factor => (
                  <li key={factor.key} className="sw-crm-factor-item">
                    <span>
                      <strong>{factor.label}</strong>：{factor.reason}
                    </span>
                    <span className="sw-crm-num">
                      {factor.points} / {factor.weight}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            {showMarketConfirm && (
              <section className="sw-crm-drawer-section" aria-label="市场初审">
                <h3 className="sw-crm-drawer-heading">市场初审确认</h3>
                <div className="sw-crm-action-row">
                  <label className="sw-crm-field">
                    <span className="sw-crm-field-label">确认来源（可选）</span>
                    <Input
                      aria-label="初审确认来源"
                      placeholder={detail.source}
                      value={confirmSource}
                      disabled={writeDisabled || Boolean(busyAction)}
                      onChange={e => setConfirmSource(e.target.value)}
                    />
                  </label>
                  <label className="sw-crm-field">
                    <span className="sw-crm-field-label">指定组长编号（可选）</span>
                    <Input
                      aria-label="指定组长编号"
                      placeholder="留空按默认规则"
                      value={confirmLeaderId}
                      disabled={writeDisabled || Boolean(busyAction)}
                      onChange={e => setConfirmLeaderId(e.target.value)}
                    />
                  </label>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled || Boolean(busyAction)}
                    onClick={handleMarketConfirm}
                  >
                    {busyAction === 'marketConfirm' ? '提交中…' : '初审确认'}
                  </Button>
                </div>
              </section>
            )}

            {showLeaderReassign && (
              <section className="sw-crm-drawer-section" aria-label="组长改派">
                <h3 className="sw-crm-drawer-heading">组长改派</h3>
                <div className="sw-crm-action-row">
                  <label className="sw-crm-field">
                    <span className="sw-crm-field-label">目标跟进人编号</span>
                    <Input
                      aria-label="目标跟进人编号"
                      placeholder="输入成员编号"
                      value={reassignOwnerId}
                      disabled={writeDisabled || Boolean(busyAction)}
                      onChange={e => setReassignOwnerId(e.target.value)}
                    />
                  </label>
                  <label className="sw-crm-field">
                    <span className="sw-crm-field-label">改派原因</span>
                    <Input
                      aria-label="改派原因"
                      placeholder="说明改派依据"
                      value={reassignReason}
                      disabled={writeDisabled || Boolean(busyAction)}
                      onChange={e => setReassignReason(e.target.value)}
                    />
                  </label>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled || Boolean(busyAction)}
                    onClick={handleLeaderReassign}
                  >
                    {busyAction === 'leaderReassign' ? '改派中…' : '确认改派'}
                  </Button>
                </div>
              </section>
            )}

            <section className="sw-crm-drawer-section" aria-label="主体核验与原地转化">
              <h3 className="sw-crm-drawer-heading">核验与转化</h3>
              <div className="sw-crm-action-row">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={writeDisabled || !canVerify || Boolean(busyAction)}
                  onClick={handleRegistryVerify}
                >
                  {busyAction === 'registryVerify' ? '核验中…' : '主体核验'}
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  disabled={writeDisabled || !dealReady || !canConvertStatus || Boolean(busyAction)}
                  onClick={handleConvertToDeal}
                >
                  {busyAction === 'convertToDeal' ? '转化中…' : '原地转化为商机'}
                </Button>
              </div>
              {!metadata.capabilities.registryVerify && (
                <p className="sw-crm-cell-sub">
                  提示：当前环境未配置工商核验上游，点击「主体核验」将诚实返回 503 服务未配置状态。
                </p>
              )}
              {!dealReady && (
                <p className="sw-crm-cell-sub" data-slot="convert-not-ready-hint">
                  下游商机模块尚未就绪，暂不可执行原地转化。
                </p>
              )}
            </section>

            <section className="sw-crm-drawer-section" aria-label="活动时间轴">
              <h3 className="sw-crm-drawer-heading">跟进与流转时间轴</h3>
              {timelineItems.length > 0 ? (
                <TimelineList items={timelineItems} label="线索时间轴" />
              ) : (
                <p className="sw-crm-cell-sub">暂无时间轴记录</p>
              )}
            </section>
          </div>
        )}
      </DetailDrawer>

      <ConfirmDangerDialog
        open={pendingLeave !== null}
        onOpenChange={next => {
          if (!next) setPendingLeave(null);
        }}
        title="放弃未保存的更改？"
        description={
          pendingLeave?.kind === 'switch'
            ? '当前线索抽屉中有未保存的表单草稿，切换到其他线索将丢失这些内容。'
            : '当前线索抽屉中有未保存的表单草稿，关闭抽屉将丢失这些内容。'
        }
        impactSummary="未提交的初审或改派草稿将被清空，无法恢复。"
        confirmLabel={pendingLeave?.kind === 'switch' ? '放弃并切换' : '放弃并关闭'}
        cancelLabel="继续编辑"
        onConfirm={handleConfirmLeave}
      />
    </>
  );
}
