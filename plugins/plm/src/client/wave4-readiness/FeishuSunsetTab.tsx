import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Alert, AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
  Button, CollectionView, Input, StatusPill, type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import type { FeishuSunsetReadinessReport } from '../../shared/wave4-readiness';
import { sunsetLabels, type SunsetKey, type SunsetState } from '../../shared/wave4-readiness/sunset';
import { errorText } from '../api/feedback';
import { requestAction } from '../api/workbenchApi';
import { pages } from '../api/routeCache';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { useViewer } from '../viewer';
import { CARD_STYLE, formatShortDateTime } from './wave4ReadinessStyles';

type ClientProps = { apiClient?: APIClientLike | null };
export function SunsetCommand({ apiClient }: ClientProps) {
  const viewer = useViewer();
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState(() => pages.sunset.get(viewer) ?? null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    pages.sunset.refresh(viewer, async signal => (await requestAction<FeishuSunsetReadinessReport>({
      action: 'feishuSunsetReadiness', client: apiClient, signal,
    })).data).then(data => {
      if (active) setReport(data);
    }).catch(err => {
      if (!active) return;
      setReport(null);
      setError(errorText(err, '退场指标加载失败'));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [apiClient, viewer, revision]);
  return <FeishuSunsetTab report={report} loading={loading} error={error}
    onRefresh={() => setRevision(n => n + 1)}>
    {report?.canManage && !loading && <SunsetControls apiClient={apiClient} />}
  </FeishuSunsetTab>;
}

const descriptions: Record<SunsetKey, string> = {
  allLogin: '登记全员放通策略。实际登录由宿主认证和角色授权决定。',
  liveCards: '审批、提及与提醒仍须通过各自的外发配置和接收人校验。',
  nativeOnly: '开启后只同步已有外部项目，新项目须在研发工作台创建。',
  legacySync: '关闭后暂停外部项目导入，现有数据保留。始终禁止回写上游。',
};

export function SunsetControls({ apiClient }: ClientProps) {
  const [state, setState] = useState<SunsetState>();
  const [pending, setPending] = useState<SunsetKey>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const viewer = useViewer();

  useEffect(() => {
    let current = true;
    setState(undefined);
    setError('');
    requestAction<SunsetState>({ action: 'feishuSunsetControls', client: apiClient, signal: viewer?.signal })
      .then(({ data }) => { if (current) setState(data); })
      .catch(err => { if (current) setError(errorText(err, '无法读取切换控制')); });
    return () => { current = false; };
  }, [apiClient, viewer, revision]);

  async function confirm() {
    if (!state || !pending || !reason.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await requestAction<SunsetState>({
        client: apiClient, action: 'feishuSunsetUpdate', method: 'POST', signal: viewer?.signal,
        data: { key: pending, enabled: !state.flags[pending], reason: reason.trim(), version: state.version },
      });
      setState(result.data);
    } catch (err) {
      setState(undefined);
      setError(errorText(err, '变更未完成，请刷新后重新确认'));
    } finally {
      setPending(undefined);
      setBusy(false);
    }
  }

  return <section style={CARD_STYLE} className="grid gap-4">
    <h3>切换控制</h3>
    {error && <Alert variant="destructive" onRetry={() => setRevision(n => n + 1)}>{error}</Alert>}
    {!error && !state && <p role="status">正在读取控制状态…</p>}
    {state && <>
      {(Object.keys(sunsetLabels) as SunsetKey[]).map(key =>
        <div className="flex items-center justify-between gap-3" key={key}>
          <div>{sunsetLabels[key]}<p className="text-muted-foreground text-[13px]">{descriptions[key]}</p></div>
          <Button variant="outline" role="switch" aria-label={sunsetLabels[key]} aria-checked={state.flags[key]}
            disabled={busy} onClick={() => { setReason(''); setPending(key); }}>
            {state.flags[key] ? '已开启' : '已关闭'}
          </Button>
        </div>)}
      {pending && <AlertDialog open onOpenChange={open => { if (!open && !busy) setPending(undefined); }}>
        <AlertDialogContent>
          <AlertDialogTitle>确认{state.flags[pending] ? '关闭' : '开启'}「{sunsetLabels[pending]}」？</AlertDialogTitle>
          <AlertDialogDescription>{descriptions[pending]} 本次变更将写入审计记录。</AlertDialogDescription>
          <label>变更原因<Input aria-label="变更原因" required maxLength={200} value={reason}
            onChange={e => setReason(e.target.value)} disabled={busy} /></label>
          <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
          <Button disabled={busy || !reason.trim()} onClick={() => void confirm()}>确认变更</Button>
        </AlertDialogContent>
      </AlertDialog>}
      <h4>最近审计记录</h4>
      {!state.audit.length && <p className="text-muted-foreground">暂无变更</p>}
      {state.audit.map(item => <div key={item.version} className="text-[13px]">
        {formatShortDateTime(item.time)} · 操作人 #{item.operator} · {sunsetLabels[item.key]}
        {' '}{item.before ? '开' : '关'} → {item.enabled ? '开' : '关'} · {item.reason}
      </div>)}
    </>}
  </section>;
}

export interface FeishuSunsetTabProps {
  report: FeishuSunsetReadinessReport | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  children?: React.ReactNode;
}

const status = {
  ready: ['已就绪', 'ok'], in_progress: ['进行中', 'warn'],
  not_started: ['未开始', 'quiet'], unverified: ['待核实', 'danger'],
} as const;

interface SunsetScenarioRow {
  key: string;
  label: string;
  target: string;
  statusText: string;
  tone: 'ok' | 'warn' | 'quiet' | 'danger';
  attainmentText: string;
  evidenceText: string;
}

export function FeishuSunsetTab({ report, loading, error, onRefresh, children }: FeishuSunsetTabProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const breakdown = report?.projectBreakdown;
  const review = report?.reviewProject ? '?project=' + encodeURIComponent(report.reviewProject) : '';
  const scenarioRows = useMemo<readonly SunsetScenarioRow[]>(() => {
    if (!report) return [];
    const scenarios = [
      ['native_project_creation', '研发项目', 'projects'],
      ['stage_gate_review', '阶段评审', 'projects' + review],
      ['wbs_tasks', '研发任务', 'tasks'],
      ['unified_issues', '问题与缺陷', 'issues'],
      ['daily_timesheets', '每日工时', 'timesheet'],
    ] as const;
    return scenarios.map(([key, label, target]) => {
      const item = report.checks.find(c => c.key === key);
      const [statusText, tone] = status[item?.status ?? 'unverified'];
      return {
        key,
        label,
        target,
        statusText,
        tone,
        attainmentText: item?.dataVerified ? item.attainmentRate + '%' : '—',
        evidenceText: item?.evidenceText ?? '暂无证据',
      };
    });
  }, [report, review]);

  const scenarioColumns = useMemo<readonly CollectionColumnOption<SunsetScenarioRow>[]>(() => [
    {
      key: 'label',
      label: '场景',
      primary: true,
      width: 140,
      minWidth: 120,
      filter: true,
      filterValueGetter: (row) => row.label,
      render: (row) => (
        <span data-testid={'sunset-check-' + row.key}>
          <a className="underline" href={'/plm/ipd/' + row.target}>{row.label}</a>
        </span>
      ),
    },
    {
      key: 'statusText',
      label: '状态',
      width: 110,
      minWidth: 96,
      filter: true,
      filterValueGetter: (row) => row.statusText,
      render: (row) => <StatusPill tone={row.tone}>{row.statusText}</StatusPill>,
    },
    {
      key: 'attainmentText',
      label: '达成率',
      align: 'right',
      width: 100,
      minWidth: 88,
      filter: true,
      filterValueGetter: (row) => row.attainmentText,
      render: (row) => <span className="tabular-nums">{row.attainmentText}</span>,
    },
    {
      key: 'evidenceText',
      label: '核验依据',
      minWidth: 240,
      filter: true,
      filterValueGetter: (row) => row.evidenceText,
      render: (row) => row.evidenceText,
    },
  ], []);

  const metrics = [
    ['综合就绪度', report ? report.overallScore + '%' : '—'],
    ['新项目原生占比', report?.nativeShare == null ? '—' : report.nativeShare + '%'],
    ['存量在途项目', report?.unverifiedTables?.includes('rd_projects') ? '—' : breakdown?.legacyFeishuOpenCount ?? '—'],
    ['全员登录放通数', report?.loginCount ?? '—'],
  ];
  const vault = report?.checks.find(c => c.key === 'vault_real_drawings');
  return <div className="grid gap-4 tabular-nums" aria-busy={loading}>
    <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
      {metrics.map(([label, value], i) => <div style={CARD_STYLE} key={label}>
        <div className="text-muted-foreground text-[13px]">{label}</div>
        <strong className="text-2xl" data-testid={i === 0 ? 'feishu-sunset-score' : undefined}>{value}</strong>
      </div>)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>{report?.readinessLabel}
        <p className="text-muted-foreground text-[13px]">新项目按本月入库统计，放通数按已获研发角色的账号去重。— 表示暂无样本或数据待核实。</p>
      </div>
      <Button variant="outline" disabled={loading} onClick={onRefresh}>{loading ? '核验中…' : '刷新指标'}</Button>
    </div>
    {error && <Alert variant="destructive">{error}</Alert>}
    {report && <>
      <section style={CARD_STYLE} className="grid gap-3">
        <h3>切换进度</h3>
        {report.phases?.map(({ label, progress }, index) =>
          <div key={label} className="flex items-center gap-3">
            <span>{index + 1} · {label}</span>
            <progress aria-label={label} value={progress ?? 0} max={100} className="flex-1" />
            <span>{progress == null ? '待核实' : progress + '%'}</span>
          </div>)}
        <small className="text-muted-foreground">依次核验成员与工时记录、在研项目原生占比、五个场景就绪占比和存量结项比例。</small>
      </section>
      <section className="grid gap-2">
        <h3>高频场景替代状态</h3>
        <CollectionView<SunsetScenarioRow>
          label="高频场景替代状态"
          items={scenarioRows}
          getItemId={(row) => row.key}
          columns={scenarioColumns}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          searchable={false}
          exportable
        />
      </section>
      <section className="grid gap-3" style={CARD_STYLE}>
        <h3>退场核验 · {formatShortDateTime(report.computedAt)}</h3>
        {vault && <div data-testid="sunset-check-vault_real_drawings">{vault.label} · {vault.evidenceText}</div>}
        <div data-testid="feishu-sunset-blockers">
          {report.blockingReasons.map(reason => <p key={reason}>{reason}</p>)}
        </div>
        <small className="text-muted-foreground">{report.dataIntegrityNote}</small>
      </section>
      {children}
    </>}
  </div>;
}
