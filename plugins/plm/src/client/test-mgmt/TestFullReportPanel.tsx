import React, { useEffect, useRef, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import {
  Alert,
  Button,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import {
  formatTestPlanTypeLabel,
  type TestMgmtApiClient,
  type TestPlanFullReportResponse,
  type TestPlanRecord,
} from './testMgmtApi';

export interface TestFullReportPanelProps {
  api: TestMgmtApiClient;
  plans: TestPlanRecord[];
  initialPlanId?: string;
  onToast?: (msg: string) => void;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildFullReportHtml(report: TestPlanFullReportResponse): string {
  const { plan, rounds, openIssues, releaseRecommendation, deviations, signOff } = report;
  const versions = [
    plan.hwVersion ? `HW ${plan.hwVersion}` : '',
    plan.fwVersion ? `FW ${plan.fwVersion}` : '',
    plan.swVersion ? `SW ${plan.swVersion}` : '',
  ].filter(Boolean).join(' · ') || '未填写';

  const roundRows = rounds
    .map(
      (r) =>
        `<div class="grid-row"><span>R${r.roundNo} ${escapeHtml(r.name)}</span><span>${r.summary.total}</span><span>${r.summary.pass}</span><span>${r.summary.fail}</span><span>${r.summary.block}</span><span>${r.summary.passRate}%</span></div>`,
    )
    .join('');

  const issueRows = openIssues.length
    ? openIssues
        .map(
          (i) =>
            `<div class="grid-row-4"><span>${escapeHtml(i.issueCode)}</span><span>${escapeHtml(i.title)}</span><span>${escapeHtml(i.severity)}</span><span>${escapeHtml(i.status)}</span></div>`,
        )
        .join('')
    : '<div class="empty">无未关闭缺陷</div>';

  const devRows = deviations.length
    ? deviations
        .map(
          (d) =>
            `<div class="grid-row-4"><span>R${d.roundNo} · ${escapeHtml(d.caseCode)}</span><span>步骤 ${d.stepIndex + 1}</span><span>实测 ${escapeHtml(d.measuredValue ?? '—')}${d.unit ? ` ${escapeHtml(d.unit)}` : ''}</span><span>偏差 ${escapeHtml(d.deviation ?? '—')}</span></div>`,
        )
        .join('')
    : '<div class="empty">无超标偏差记录</div>';

  const signCards = signOff
    .map(
      (s) =>
        `<div class="sign-box"><strong>${escapeHtml(s.role)}</strong><div>签字：${escapeHtml(s.signature ?? '______________')}</div><div>日期：${escapeHtml(s.signedAt ?? '____-__-__')}</div></div>`,
    )
    .join('');

  return [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />',
    `<title>完整测试报告 - ${escapeHtml(plan.planCode)} ${escapeHtml(plan.name)}</title>`,
    '<style>',
    'body{font-family:system-ui,-apple-system,sans-serif;color:rgb(24,24,27);background:white;margin:24px;line-height:1.5;}',
    'h1{font-size:20px;margin:0 0 8px;}h2{font-size:15px;margin:20px 0 8px;border-bottom:1px solid rgb(228,228,231);padding-bottom:4px;}',
    '.meta{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:12px;border:1px solid rgb(228,228,231);border-radius:8px;margin-bottom:12px;font-size:13px;}',
    '.verdict{padding:12px;border:1px solid rgb(228,228,231);border-radius:8px;margin-bottom:16px;font-size:13px;}',
    '.grid-head,.grid-row{display:grid;grid-template-columns:2fr 1fr 1fr 1fr 1fr 1fr;gap:8px;padding:8px 10px;border-bottom:1px solid rgb(228,228,231);font-size:13px;}',
    '.grid-head-4,.grid-row-4{display:grid;grid-template-columns:1.2fr 2.5fr 1fr 1fr;gap:8px;padding:8px 10px;border-bottom:1px solid rgb(228,228,231);font-size:13px;}',
    '.grid-head,.grid-head-4{background:rgb(244,244,245);font-weight:600;}',
    '.empty{padding:10px;color:rgb(113,113,122);font-size:13px;}',
    '.signs{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:12px;}',
    '.sign-box{border:1px solid rgb(228,228,231);border-radius:8px;padding:12px;font-size:13px;display:flex;flex-direction:column;gap:8px;}',
    '</style></head><body>',
    `<h1>完整测试报告 · ${escapeHtml(plan.name)}</h1>`,
    `<div class="meta"><div>计划编号：${escapeHtml(plan.planCode)}</div><div>所属项目：${escapeHtml(plan.projectName || plan.projectId || '—')}</div><div>测试阶段：${escapeHtml(plan.stage)}</div><div>测试类型：${escapeHtml(formatTestPlanTypeLabel(plan.testType))}</div><div>负责人：${escapeHtml(plan.ownerName)}</div><div>被测版本：${escapeHtml(versions)}</div></div>`,
    `<div class="verdict"><strong>发布准出判定：${escapeHtml(releaseRecommendation.advice)}</strong>（准出阈值 ${releaseRecommendation.threshold}% · 阻断缺陷 ${releaseRecommendation.blockingCount} 个 · 未解析缺陷 ${releaseRecommendation.unresolvedCount} 个）</div>`,
    '<h2>各轮通过率汇总</h2>',
    '<div class="grid-head"><span>轮次</span><span>总计</span><span>通过</span><span>失败</span><span>阻塞</span><span>通过率</span></div>',
    roundRows,
    '<h2>未关闭问题清单</h2>',
    '<div class="grid-head-4"><span>缺陷编号</span><span>标题</span><span>严重度</span><span>状态</span></div>',
    issueRows,
    '<h2>实测偏差摘要</h2>',
    '<div class="grid-head-4"><span>轮次与用例</span><span>步骤</span><span>实测值</span><span>偏差</span></div>',
    devRows,
    '<h2>签字确认栏</h2>',
    `<div class="signs">${signCards}</div>`,
    '</body></html>',
  ].join('');
}

export function TestFullReportPanel({
  api,
  plans,
  initialPlanId,
  onToast,
}: TestFullReportPanelProps) {
  const [selectedPlanId, setSelectedPlanId] = useState<string>(
    initialPlanId || (plans[0] ? String(plans[0].id) : ''),
  );
  const [report, setReport] = useState<TestPlanFullReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!selectedPlanId && plans[0]) {
      setSelectedPlanId(String(plans[0].id));
    }
  }, [plans, selectedPlanId]);

  useEffect(() => {
    const reqSeq = ++requestSeqRef.current;
    setReport(null);
    if (!selectedPlanId) {
      setLoading(false);
      setErrorMsg(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    void api
      .getTestPlanFullReport(selectedPlanId)
      .then((res) => {
        if (!cancelled && requestSeqRef.current === reqSeq) {
          setReport(res);
        }
      })
      .catch((err) => {
        if (!cancelled && requestSeqRef.current === reqSeq) {
          setReport(null);
          setErrorMsg(errorText(err, '加载完整测试报告失败'));
        }
      })
      .finally(() => {
        if (!cancelled && requestSeqRef.current === reqSeq) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, selectedPlanId]);

  const activeReport =
    report && selectedPlanId && String(report.plan.id) === String(selectedPlanId)
      ? report
      : null;

  const handlePrint = () => {
    if (!activeReport) return;
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const handleDownloadHtml = () => {
    if (!activeReport) return;
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return;
    }
    const html = buildFullReportHtml(activeReport);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `test-report-${activeReport.plan.planCode || activeReport.plan.id}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast?.(`已下载离线完整测试报告（${activeReport.plan.planCode}）`);
  };

  const planOptions = plans.map((p) => ({
    value: String(p.id),
    label: `${p.planCode} · ${p.name}`,
  }));

  return (
    <div className="rd-tm-form-stack" data-test-full-report-panel="true">
      <div className="rd-tm-report-banner rd-tm-no-print">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flex: 1, minWidth: 220 }}>
          <span className="rd-tm-field-label" style={{ whiteSpace: 'nowrap' }}>选择测试计划</span>
          <div style={{ width: 320, maxWidth: '100%' }}>
            <RdSelect
              id="tm-full-report-plan"
              aria-label="选择完整报告测试计划"
              value={selectedPlanId}
              disabled={plans.length === 0}
              onValueChange={setSelectedPlanId}
              options={planOptions.length ? planOptions : [{ value: '', label: '暂无可选测试计划' }]}
            />
          </div>
        </div>
        <div className="rd-tm-header-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!activeReport}
            data-print-full-report="true"
            onClick={handlePrint}
          >
            <Printer size={13} aria-hidden="true" />
            打印预览
          </Button>
          <Button
            type="button"
            className="cs-btn--primary"
            size="sm"
            disabled={!activeReport}
            data-download-full-report-html="true"
            onClick={handleDownloadHtml}
          >
            <Download size={13} aria-hidden="true" />
            下载离线 HTML 报告
          </Button>
        </div>
      </div>

      {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
      {loading && <div className="rd-tm-readonly-box">正在生成完整测试报告…</div>}

      {!loading && activeReport && (
        <>
          <div className="rd-tm-card" style={{ padding: 16, gap: 14 }}>
            <div className="rd-tm-section-head">
              <div>
                <div className="rd-tm-exec-title">{activeReport.plan.name}</div>
                <div className="rd-tm-cell-sub">
                  {activeReport.plan.planCode} · {formatProjectDisplayName(activeReport.plan.projectId, activeReport.plan.projectName)} · {activeReport.plan.stage} · {formatTestPlanTypeLabel(activeReport.plan.testType)}
                </div>
              </div>
              <StatusPill tone={activeReport.releaseRecommendation.eligible ? 'ok' : 'danger'}>
                {activeReport.releaseRecommendation.advice}
              </StatusPill>
            </div>

            <div className="rd-tm-meta-grid" data-report-plan-meta="true">
              <div>
                <div className="rd-tm-meta-label">负责人</div>
                <div className="rd-tm-meta-val">{activeReport.plan.ownerName || '—'}</div>
              </div>
              <div>
                <div className="rd-tm-meta-label">计划周期</div>
                <div className="rd-tm-meta-val">
                  {activeReport.plan.plannedStart || '—'} 至 {activeReport.plan.plannedEnd || '—'}
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">硬固软版本</div>
                <div className="rd-tm-version-row">
                  {activeReport.plan.hwVersion && <span className="rd-tm-version-tag">HW {activeReport.plan.hwVersion}</span>}
                  {activeReport.plan.fwVersion && <span className="rd-tm-version-tag">FW {activeReport.plan.fwVersion}</span>}
                  {activeReport.plan.swVersion && <span className="rd-tm-version-tag">SW {activeReport.plan.swVersion}</span>}
                  {!activeReport.plan.hwVersion && !activeReport.plan.fwVersion && !activeReport.plan.swVersion && (
                    <span className="rd-tm-cell-sub">未填写</span>
                  )}
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">发布准出判定</div>
                <div className="rd-tm-meta-val" data-report-release-verdict="true">
                  {activeReport.releaseRecommendation.advice}（阈值 {activeReport.releaseRecommendation.threshold}%，阻断缺陷 {activeReport.releaseRecommendation.blockingCount} 个）
                </div>
              </div>
            </div>
          </div>

          <div className="rd-tm-card" style={{ padding: 16, gap: 10 }}>
            <div className="rd-tm-section-title">各轮通过率汇总</div>
            <div className="rd-tm-step-table-wrap">
              <Table className="rd-tm-table" aria-label="各轮通过率汇总表">
                <TableHeader>
                  <TableRow>
                    <TableHead>轮次</TableHead>
                    <TableHead>版本信息</TableHead>
                    <TableHead>总计</TableHead>
                    <TableHead>通过</TableHead>
                    <TableHead>失败</TableHead>
                    <TableHead>阻塞</TableHead>
                    <TableHead>通过率</TableHead>
                    <TableHead>环比变化</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {activeReport.rounds.map((r) => (
                    <TableRow key={r.roundNo}>
                      <TableCell>R{r.roundNo} · {r.name}</TableCell>
                      <TableCell className="rd-tm-mono">
                        {[r.hwVersion, r.fwVersion, r.swVersion].filter(Boolean).join(' · ') || '—'}
                      </TableCell>
                      <TableCell className="rd-tm-mono">{r.summary.total}</TableCell>
                      <TableCell className="rd-tm-mono rd-tm-t-ok">{r.summary.pass}</TableCell>
                      <TableCell className="rd-tm-mono rd-tm-t-err">{r.summary.fail}</TableCell>
                      <TableCell className="rd-tm-mono rd-tm-t-warn">{r.summary.block}</TableCell>
                      <TableCell className="rd-tm-mono">{r.summary.passRate}%</TableCell>
                      <TableCell className="rd-tm-mono">
                        {r.passRateDelta === null ? '—' : `${r.passRateDelta >= 0 ? '+' : ''}${r.passRateDelta}%`}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          <div className="rd-tm-card" style={{ padding: 16, gap: 10 }}>
            <div className="rd-tm-section-title">未关闭问题清单（{activeReport.openIssues.length}）</div>
            <div className="rd-tm-step-table-wrap">
              <Table className="rd-tm-table" aria-label="未关闭问题清单表">
                <TableHeader>
                  <TableRow>
                    <TableHead>缺陷编号</TableHead>
                    <TableHead>问题标题</TableHead>
                    <TableHead>严重度</TableHead>
                    <TableHead>状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {activeReport.openIssues.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="rd-tm-empty-cell">当前计划无未关闭缺陷</TableCell>
                    </TableRow>
                  ) : (
                    activeReport.openIssues.map((issue) => (
                      <TableRow key={String(issue.id || issue.issueCode)}>
                        <TableCell className="rd-tm-mono">{issue.issueCode}</TableCell>
                        <TableCell>{issue.title}</TableCell>
                        <TableCell><StatusPill tone="danger">{issue.severity}</StatusPill></TableCell>
                        <TableCell>{issue.status}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          <div className="rd-tm-card" style={{ padding: 16, gap: 10 }}>
            <div className="rd-tm-section-title">实测偏差摘要（{activeReport.deviations.length}）</div>
            <div className="rd-tm-step-table-wrap">
              <Table className="rd-tm-table" aria-label="实测偏差摘要表">
                <TableHeader>
                  <TableRow>
                    <TableHead>轮次</TableHead>
                    <TableHead>用例编号</TableHead>
                    <TableHead>步骤</TableHead>
                    <TableHead>实测值</TableHead>
                    <TableHead>偏差值</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {activeReport.deviations.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="rd-tm-empty-cell">暂无超标实测偏差</TableCell>
                    </TableRow>
                  ) : (
                    activeReport.deviations.map((dev, idx) => (
                      <TableRow key={`${dev.runId}-${dev.stepIndex}-${idx}`}>
                        <TableCell className="rd-tm-mono">R{dev.roundNo}</TableCell>
                        <TableCell className="rd-tm-mono">{dev.caseCode}</TableCell>
                        <TableCell className="rd-tm-mono">步骤 {dev.stepIndex + 1}</TableCell>
                        <TableCell className="rd-tm-mono">
                          {dev.measuredValue ?? '—'}{dev.unit ? ` ${dev.unit}` : ''}
                        </TableCell>
                        <TableCell className="rd-tm-mono rd-tm-t-err">
                          {dev.deviation != null ? `${dev.deviation > 0 ? '+' : ''}${dev.deviation}${dev.unit ? ` ${dev.unit}` : ''}` : '—'}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          <div className="rd-tm-card" style={{ padding: 16, gap: 10 }}>
            <div className="rd-tm-section-title">签字确认栏</div>
            <div className="rd-tm-signoff-grid" data-report-signoff="true">
              {activeReport.signOff.map((slot) => (
                <div key={slot.role} className="rd-tm-signoff-card">
                  <div className="rd-tm-cell-title">{slot.role}</div>
                  <div className="rd-tm-cell-sub">签字：{slot.signature ?? '待签署'}</div>
                  <div className="rd-tm-cell-sub">日期：{slot.signedAt ?? '—'}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
