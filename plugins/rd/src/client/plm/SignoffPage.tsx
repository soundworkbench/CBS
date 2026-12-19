import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Button, StatusPill, Textarea, WorkbenchPage, WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import { requestAction, PlmApiError } from '../api/workbenchApi';
import { injectWorkbenchStyles } from '../styles/injectStyles';
import type { summary } from '../../server/plm/signoff-access';

type Summary = ReturnType<typeof summary>;
type Node = Summary['reviewNodes'][number];
const box: React.CSSProperties = {
  background: 'var(--sw-surface)', borderRadius: 12, padding: 18, border: '1px solid var(--sw-border)',
  display: 'grid', gap: 14, minWidth: 0, alignContent: 'start',
};

function Fields({ title, rows }: { title: string; rows: [string, React.ReactNode][] }) {
  return <section style={{ display: 'grid', gap: 10 }}>
    <h3 className="font-semibold">{title}</h3>
    <dl style={{ display: 'grid', gridTemplateColumns: '6em minmax(0, 1fr)', gap: '8px 16px', margin: 0 }}>
      {rows.map(([label, value]) => <React.Fragment key={label}>
        <dt style={{ color: 'var(--sw-muted-text)' }}>{label}</dt>
        <dd style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{value === '' || value == null ? '—' : value}</dd>
      </React.Fragment>)}
    </dl>
  </section>;
}

function ReviewForm({ ecr }: { ecr: Summary }) {
  const plan = ecr.inventoryPlan;
  return <article style={box}>
    <h2 className="text-lg font-semibold">{ecr.title}</h2>
    <Fields title="申请信息" rows={[
      ['申请单号', ecr.ecrNo], ['申请日期', ecr.applyDate], ['申请人', ecr.applicant],
      ['项目名称', ecr.projectName], ['产品型号', ecr.productModel], ['变更原因', ecr.reasonType],
      ['变更范围', ecr.changeScope], ['目标物料', ecr.targetMaterials.join('、')],
      ['影响产品', ecr.affectedProducts.map(p => [p.material, p.name, p.sourceSap, p.productType,
        p.safetyCertNos?.join('、')].filter(Boolean).join(' · ')).join('\n')],
    ]} />
    <Fields title="变更内容与验证" rows={[
      ['变更前', ecr.beforeChangeDesc], ['变更后方案', ecr.afterChangePlan],
      ['安规影响', ecr.safetyImpactFlag ? '有' : '无'], ['涉及认证', ecr.involvesCertification ? '是' : '否'],
      ['RoHS 合规', ecr.rohsCompliant ? '是' : '否'], ['研发测试', ecr.rdTestResult],
      ['品质测试', ecr.qaTestResult], ['试产数量', ecr.pilotRunQty],
    ]} />
    <Fields title="库存处置与影响评估" rows={[
      ['库存数量', plan?.currentStock], ['在途采购', plan?.inTransitPo], ['供应商在制', plan?.supplierWip],
      ['处置方案', plan?.disposition], ['模具费用', ecr.moldCostEst], ['呆滞估值', ecr.obsoleteStockEst],
      ['预计周期', ecr.cycleDaysEst == null ? null : ecr.cycleDaysEst + ' 天'], ['评估人', ecr.evaluator], ['评估意见', ecr.evalNote],
      ['通知部门', ecr.notifyDepartments?.join('、')], ['通告状态', ecr.notifyStatus === 'notified' ? '已通告' : '未通告'],
      ['关联 ECN', ecr.convertedEcnNo],
    ]} />
  </article>;
}

type Decision = 'approved' | 'rejected';
function MyDecision({ node, submit, busy }: {
  node: Node; submit: (nodeId: string, decision: Decision, comment: string) => void; busy: boolean;
}) {
  const [comment, setComment] = useState('');
  return <section style={{ ...box, background: 'var(--sw-accent-soft)', borderColor: 'var(--sw-accent)' }}>
    <strong>本人待签节点 · {node.roleLabel}</strong>
    <label>会签意见
      <Textarea value={comment} maxLength={1000} rows={4} disabled={busy} placeholder="请填写评审结论或修改建议"
        onChange={event => setComment(event.target.value)} />
    </label>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
      <Button disabled={busy} onClick={() => submit(node.nodeId, 'approved', comment)}>同意变更</Button>
      <Button disabled={busy} variant="outline" onClick={() => submit(node.nodeId, 'rejected', comment)}>不予变更</Button>
    </div>
  </section>;
}

function Progress({ nodes }: { nodes: Node[] }) {
  return <section style={box}>
    <h3 className="font-semibold">全部会签人</h3>
    {nodes.map(n => <div key={n.nodeId} style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 }}>
        <strong>{n.assigneeName || '待指派'}{n.mine && '（本人）'}</strong>
        <StatusPill tone={n.status === 'approved' ? 'ok' : n.status === 'pending' ? 'warn' : 'danger'}>
          {{ approved: '同意变更', rejected: '不予变更', pending: '待签' }[n.status]}
        </StatusPill>
      </div>
      <span style={{ color: 'var(--sw-muted-text)' }}>{n.roleLabel} · {n.required ? '必签' : '选签'}
        {n.signedAt && ' · ' + new Date(n.signedAt).toLocaleString('zh-CN')}</span>
      {n.comment && <span style={{ whiteSpace: 'pre-wrap' }}>{n.comment}</span>}
    </div>)}
  </section>;
}

export function SignoffPage({ client, ecrId }: { client: APIClientLike | null; ecrId: string }) {
  const [ecr, setEcr] = useState<Summary>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef<AbortController>();
  const saving = useRef(false);
  useLayoutEffect(() => { injectWorkbenchStyles(); }, []);
  const refresh = useCallback(async () => {
    if (saving.current || !ecrId) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const result = await requestAction<Summary>({ action: 'plmEcrSignoffSummary', client,
        params: { ecrId }, signal: controller.signal });
      if (controller.signal.aborted) return;
      setEcr(result.data);
      setError('');
    } catch (err) {
      if (controller.signal.aborted) return;
      setEcr(undefined);
      setError(err instanceof PlmApiError && err.status === 401 ? '请先登录' : '无法读取评审单，请核对当前身份与签批链接。');
    }
  }, [client, ecrId]);

  useEffect(() => {
    void refresh();
    const tick = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      pending.current?.abort();
    };
  }, [refresh]);

  async function submit(nodeId: string, decision: Decision, comment: string) {
    if (saving.current || !ecr) return;
    saving.current = true;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setMessage('');
    try {
      await requestAction({ client, action: 'plmEcrSignoffDecision', method: 'POST', signal: controller.signal,
        data: { ecrNo: ecr.ecrNo, nodeId, decision, comment: comment.trim() } });
      setMessage('签批已提交');
      setEcr(undefined);
    } catch (err) {
      setMessage(err instanceof PlmApiError ? err.message : '签批失败，请刷新后重试');
    } finally {
      saving.current = false;
      if (!controller.signal.aborted) {
        await refresh();
        setBusy(false);
      }
    }
  }

  const nodes = ecr?.reviewNodes ?? [];
  const done = nodes.filter(n => n.status !== 'pending').length;
  const mine = nodes.filter(n => n.mine && n.status === 'pending');
  return <div className="sw-workbench-root sw-rd-root cry-rd-root" style={{ overflow: 'auto', height: '100%' }}>
    <WorkbenchPage as="main" style={{ maxWidth: 1240, margin: 'auto', padding: 'clamp(12px, 3vw, 32px)', overflowWrap: 'anywhere' }}>
      <WorkbenchPageHeader title="设计变更评审单 JL-QA-005 V1.5" description={ecr?.ecrNo} />
      {message && <p role="status">{message}</p>}
      {!ecrId ? <p role="alert">签批链接无效</p> : error ? <div role="alert">{error}
        {error === '请先登录' ? <a href={'/signin?redirect=' + encodeURIComponent(location.pathname + location.search)}>飞书登录</a>
          : <Button variant="outline" onClick={refresh}>刷新</Button>}</div>
        : !ecr ? <p role="status">正在核验签批身份…</p> :
          <div style={{ display: 'grid', gap: 18, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 400px), 1fr))', alignItems: 'start' }}>
            <ReviewForm ecr={ecr} />
            <section style={{ display: 'grid', gap: 14, minWidth: 0 }}>
              <div style={box}>
                <strong>{ecr.status === 'in_review' ? '会签进行中' : ecr.status === 'rejected' ? '不予变更' : '会签通过'}
                  {' · 已签 '}{done} / {nodes.length}</strong>
                <progress aria-label="会签进度" style={{ width: '100%', accentColor: 'var(--sw-accent)' }} value={done} max={nodes.length} />
              </div>
              {ecr.status === 'in_review' && mine.map(n => <MyDecision key={n.nodeId} node={n} busy={busy} submit={submit} />)}
              {!mine.length && <p>本人已签批</p>}
              <Progress nodes={nodes} />
            </section>
          </div>}
    </WorkbenchPage>
  </div>;
}
