import React, { useCallback, useState } from 'react';
import { Button, DetailDrawer, Input, Select, StatusPill, Textarea } from '@soundworkbench/workbench-kit';
import type { QmsCapabilities } from '../../shared/capabilities';
import { DEFAULT_SCORECARD_RULES } from '../../shared/runtimeSettings';
import { QMS_FREEZE_TARGETS, type QmsSupplierFreeze, type QmsSupplierScorecard } from '../../shared/supplierQuality';
import {
  createSupplierFreeze, decideSupplierFreeze, fetchQmsDecisionProofDetail, listPlmSupplierRisks,
  verifyQmsDecisionProof, type SupplierFreezeRequest,
} from '../api';
import { DecisionProofBlock, formatIsoDateTime } from '../components/DecisionProofBlock';
import { gradeLabels, riskLabels, statusLabels, supplierError, syncLabels, useSupplierQuery } from './supplierQuality';

export type SupplierTarget = { card: QmsSupplierScorecard } | { freeze: QmsSupplierFreeze } | { create: true };

interface DrawerProps {
  target: SupplierTarget;
  capabilities: QmsCapabilities;
  close(): void;
  onCreated(item: QmsSupplierFreeze): void;
  onDecided(item: QmsSupplierFreeze): void;
}

function ActiveRisks({ supplierCode }: { supplierCode: string }) {
  const { data, loading, reload } = useSupplierQuery(useCallback((signal: AbortSignal) =>
    listPlmSupplierRisks({ supplierCode, activeOnly: true }, signal), [supplierCode]));
  if (loading) return <span role="status">正在读取产品工作台风险记录…</span>;
  if (!data || data.degraded) return <div role="alert">PLM 风险查询已降级，暂时无法确认当前预警状态。
    <Button size="sm" variant="link" onClick={reload}>重新查询</Button>
  </div>;
  const active = data.items.filter(row => row.supplierCode === supplierCode && row.active !== false);
  return active.length ? <ul>{active.map(row => <li key={row.id}>
    {row.partSapCode || '全部物料'} · {riskLabels[row.riskLevel]}
    {row.freezePreferred && row.riskLevel !== 'frozen' && ' · 冻结优选'}
    {row.reason && ' · ' + row.reason}
  </li>)}</ul> : <span>暂无生效中的预警</span>;
}

function ScoreDetail({ card, canWrite, apply }: { card: QmsSupplierScorecard; canWrite: boolean; apply(): void }) {
  const snapshot = card.snapshotJson;
  // Cards computed before the rules were recorded used the built-in ones.
  const rules = snapshot.rules ?? DEFAULT_SCORECARD_RULES;
  const percent = (weight: number) => Number((weight * 100).toFixed(2)) + '%';
  return <div className="qms-form-stack">
    <h3 className="qms-section-title">{card.periodKey} · {gradeLabels[card.grade]}</h3>
    <div>{`综合分 = 批合格率 × ${percent(rules.lotPassWeight)} + 缺陷得分 × ${percent(rules.dppmWeight)}` +
      ` + SCAR 及时率 × ${percent(rules.scarTimelyWeight)}`}</div>
    <div className="qms-muted-text">
      两项比率按百分制计分。缺陷得分为 100 减去 DPPM ÷ {rules.dppmScale}，最低为 0 分。无 SCAR 时及时率按 100% 计。
      不足 {rules.minSampleLots} 批仅作参考。其余供应商如有逾期未关闭的 SCAR，直接计为 D 级。
    </div>
    <div className="qms-detail-kv">
      <div>合格批次 {card.passedLotCount} / {card.lotCount}</div>
      <div>缺陷数 / 抽样数 {card.defectQty} / {card.sampleQty}</div>
      <div>按时关闭 {card.scarOnTimeCount} / {card.scarTotal}</div>
      <div>逾期未关闭 {snapshot.overdueOpen}</div>
    </div>
    <div className="qms-muted-text">
      统计自 {formatIsoDateTime(snapshot.start)} 至 {formatIsoDateTime(snapshot.end)}（不含），按 UTC 计算。
      {snapshot.supplierCodeConflict ? '供应商编码冲突，请先核对来源记录。' : '供应商编码无冲突。'}
    </div>
    <h3 className="qms-section-title">产品工作台供应风险</h3>
    {card.supplierCode && !snapshot.supplierCodeConflict
      ? <ActiveRisks supplierCode={card.supplierCode} />
      : <span>缺少唯一供应商编码，无法查询 PLM 风险。</span>}
    {canWrite && !snapshot.supplierCodeConflict && (card.grade === 'C' || card.grade === 'D') &&
      <Button size="sm" onClick={apply}>发起优选冻结</Button>}
  </div>;
}

function FreezeForm({ card, busy, submit }: {
  card?: QmsSupplierScorecard; busy: boolean; submit(body: SupplierFreezeRequest): void;
}) {
  const [name, setName] = useState(card?.supplierName ?? '');
  const [code, setCode] = useState(card?.supplierCode ?? '');
  const [part, setPart] = useState('');
  const [risk, setRisk] = useState<QmsSupplierFreeze['targetRiskLevel']>('frozen');
  const [reason, setReason] = useState('');
  const ready = !busy && !!name.trim() && !!code.trim() && !!reason.trim();
  return <form className="qms-form-stack" onSubmit={event => {
    event.preventDefault();
    if (ready) submit({
      scorecardId: card?.id, supplierName: name.trim(), supplierCode: code.trim(), partSapCode: part.trim() || undefined,
      targetRiskLevel: risk, freezePreferred: risk === 'frozen', reason: reason.trim(),
    });
  }}>
    <label className="qms-field">供应商名称
      <Input required maxLength={200} value={name} readOnly={!!card} onChange={e => setName(e.target.value)} />
    </label>
    <label className="qms-field">供应商编码
      <Input required maxLength={80} value={code} readOnly={!!card?.supplierCode} onChange={e => setCode(e.target.value)} />
    </label>
    <label className="qms-field">物料编码（选填）
      <Input maxLength={80} value={part} placeholder="留空表示全部物料" onChange={e => setPart(e.target.value)} />
    </label>
    <div className="qms-field">目标风险等级
      <Select<QmsSupplierFreeze['targetRiskLevel']> label="目标风险等级" value={risk} onValueChange={setRisk}
        options={QMS_FREEZE_TARGETS.map(value => ({ value, label: riskLabels[value] }))} />
    </div>
    <label className="qms-field">申请原因
      <Textarea required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} />
    </label>
    <Button type="submit" disabled={!ready}>提交申请</Button>
  </form>;
}

function FreezeProof({ freeze }: { freeze: QmsSupplierFreeze }) {
  const { data, error, loading } = useSupplierQuery(useCallback(async (signal: AbortSignal) => {
    if (!freeze.proofId || !freeze.proofCode) return null;
    const { item } = await fetchQmsDecisionProofDetail({ id: freeze.proofId }, signal);
    if (item.decisionType !== 'supplier_freeze' || item.subjectType !== 'qms_supplier_freezes'
      || item.subjectId !== freeze.id || item.subjectCode !== freeze.freezeCode
      || item.id !== freeze.proofId || item.proofCode !== freeze.proofCode) return null;
    return item;
  }, [freeze]));
  return <DecisionProofBlock proof={data ?? null} loading={loading}
    error={data === null ? '凭证缺失或与当前申请不匹配，无法验签或导出' : error}
    showSnapshots={false} allowOffline exportLabel="导出 JSON"
    onVerify={proof => verifyQmsDecisionProof({ id: proof.id })} />;
}

export function SupplierQualityDrawer({ target, capabilities, close, onCreated, onDecided }: DrawerProps) {
  const card = 'card' in target ? target.card : undefined;
  const freeze = 'freeze' in target ? target.freeze : undefined;
  const [applying, setApplying] = useState('create' in target);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(request: Promise<{ item: QmsSupplierFreeze }>, done: DrawerProps['onDecided']) {
    setBusy(true);
    setError('');
    try {
      done((await request).item);
    } catch (err) {
      setError(supplierError(err));
    } finally {
      setBusy(false);
    }
  }
  function decide(decision: 'approved' | 'rejected') {
    if (busy || !capabilities.canApproveFreeze || freeze?.status !== 'pending') return;
    void save(decideSupplierFreeze({ id: freeze.id, rowVersion: freeze.rowVersion, decision }), onDecided);
  }

  return <DetailDrawer open size="md" title={applying ? '优选冻结与风险预警申请' : card?.supplierName ?? freeze?.supplierName}
    code={card?.scorecardCode ?? freeze?.freezeCode} dirty={applying && !busy}
    status={freeze && <StatusPill>{statusLabels[freeze.status]}</StatusPill>}
    onOpenChange={open => { if (!open && !busy) close(); }}
    footer={error && <span role="alert">{error}</span>}>
    {applying && capabilities.canManageInspections &&
      <FreezeForm card={card} busy={busy} submit={body => save(createSupplierFreeze(body), onCreated)} />}
    {card && !applying && <ScoreDetail card={card} canWrite={capabilities.canManageInspections}
      apply={() => setApplying(true)} />}
    {freeze && <div className="qms-form-stack">
      <div className="qms-detail-kv">
        <div>供应商编码 · {freeze.supplierCode}</div>
        <div>物料范围 · {freeze.partSapCode || '全部物料'}</div>
        <div>目标风险等级 · {riskLabels[freeze.targetRiskLevel]}</div>
        <div>冻结优选 · {freeze.freezePreferred ? '是' : '否'}</div>
        <div>申请人 · {freeze.requestedBy}</div>
        <div>PLM 同步状态 · {syncLabels[freeze.plmSyncStatus]}</div>
      </div>
      <h3 className="qms-section-title">申请原因</h3>
      <div>{freeze.reason}</div>
      {freeze.status === 'pending' && capabilities.canApproveFreeze && <div className="qms-inline-row">
        <Button disabled={busy} onClick={() => decide('approved')}>{freeze.freezePreferred ? '批准冻结' : '批准预警'}</Button>
        <Button variant="outline" disabled={busy} onClick={() => decide('rejected')}>驳回</Button>
      </div>}
      {freeze.status === 'approved' && <FreezeProof freeze={freeze} />}
    </div>}
  </DetailDrawer>;
}
