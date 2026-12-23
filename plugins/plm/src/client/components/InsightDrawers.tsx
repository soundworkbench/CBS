import { errorText } from '../api/feedback';
import { injectPlmUiStyles } from '../plm/plm-ui.theme';

injectPlmUiStyles();
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useState, type FormEvent } from 'react';
import type {
  InsightCategory,
  InsightCreateInput,
  InsightIssue,
  InsightSeverity,
  InsightStatus,
  InsightUpdateInput,
} from '../../shared/types';

export const INSIGHT_CATEGORY_LABELS: Record<InsightCategory, string> = {
  product_tree_gap: '产品树缺口',
  sap_bom_gap: 'SAP 工程缺口',
  marketing_sap_code: '营销料号治理',
  cross_line_mismatch: '跨产线归属差异',
  cbb_opportunity: 'CBB 平台复用机会',
  ipd_schedule: 'IPD 进度预警',
  cert_expiry: '合规认证预警',
};

export const INSIGHT_SEVERITY_LABELS: Record<InsightSeverity, string> = {
  P0: 'P0 必改',
  P1: 'P1 重要',
  P2: 'P2 建议',
  info: '信息提示',
};

export const INSIGHT_STATUS_LABELS: Record<InsightStatus, string> = {
  open: '待分派',
  in_progress: '整改中',
  verifying: '待复核',
  closed: '已关闭',
  ignored: '已忽略',
};

const ROLE_ASSIGNEE_SUGGESTIONS = [
  '规划负责人',
  '研发负责人',
  '营销接口人',
  '硬件架构师',
  '声学平台负责人',
  '测试负责人',
] as const;

export function insightSeverityDotClass(sev: InsightSeverity): string {
  if (sev === 'P0') return 'rd-dot rd-dot--danger';
  if (sev === 'P1') return 'rd-dot rd-dot--warning';
  if (sev === 'P2') return 'rd-dot rd-dot--info';
  return 'rd-dot rd-dot--neutral';
}

export function insightStatusDotClass(st: InsightStatus): string {
  if (st === 'closed') return 'rd-dot rd-dot--success';
  if (st === 'verifying') return 'rd-dot rd-dot--info';
  if (st === 'in_progress') return 'rd-dot rd-dot--brand';
  if (st === 'open') return 'rd-dot rd-dot--warning';
  return 'rd-dot rd-dot--neutral';
}

export interface InsightRemediationDrawerProps {
  issue: InsightIssue;
  onSave?: (input: InsightUpdateInput) => Promise<void>;
  onJumpToPlm?: (sapCode: string) => void;
}

export function InsightRemediationDrawer({
  issue,
  onSave,
  onJumpToPlm,
}: InsightRemediationDrawerProps) {
  const [assigneeName, setAssigneeName] = useState(issue.assigneeName);
  const [status, setStatus] = useState<InsightStatus>(issue.status);
  const [dueDate, setDueDate] = useState(issue.dueDate);
  const [resolutionNote, setResolutionNote] = useState(issue.resolutionNote);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    setAssigneeName(issue.assigneeName);
    setStatus(issue.status);
    setDueDate(issue.dueDate);
    setResolutionNote(issue.resolutionNote);
    setErrMsg(null);
  }, [issue]);

  const allowedStatuses: InsightStatus[] =
    issue.status === 'closed'
      ? ['closed', 'in_progress']
      : issue.status === 'verifying'
        ? ['verifying', 'in_progress', 'closed', 'ignored']
        : issue.status === 'ignored'
          ? ['ignored', 'open', 'in_progress']
          : ['open', 'in_progress', 'verifying', 'closed', 'ignored'];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!onSave) return;
    if (
      (status === 'closed' || status === 'ignored') &&
      status !== issue.status &&
      resolutionNote.trim().length < 2
    ) {
      setErrMsg('关闭或忽略问题前请填写整改与复核记录（至少 2 个字）');
      return;
    }
    setSaving(true);
    setErrMsg(null);
    try {
      await onSave({
        issueCode: issue.issueCode,
        assigneeName: assigneeName.trim(),
        status,
        dueDate: dueDate.trim(),
        resolutionNote: resolutionNote.trim(),
      });
    } catch (err) {
      setErrMsg(errorText(err, '保存整改记录失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="plm-form" onSubmit={handleSubmit} data-insight-remediation-form={issue.issueCode}>
      {errMsg && <div className="cs-alert cs-alert--danger">{errMsg}</div>}

      <div className="cs-node-row">
        <div className="cs-node-head">
          <span className="cs-node-name">问题详情</span>
          <span className="rd-status-pill">
            <i className={insightSeverityDotClass(issue.severity)} aria-hidden="true" />
            {INSIGHT_SEVERITY_LABELS[issue.severity]}
          </span>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">问题分类</span>
          <span>{INSIGHT_CATEGORY_LABELS[issue.category] ?? issue.category}</span>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">来源系统</span>
          <span>{({
            meegle: '飞书项目',
            feishu: '飞书',
            sap: 'SAP ERP',
            crm: 'CRM 系统',
            plm: 'PLM 工程',
            workbench: '产品工作台',
            manual: '人工登记',
            local: '本地登记',
            bitable: '多维表格',
            insight: '经营洞察',
          } as Record<string, string>)[issue.sourceSystem?.toLowerCase() ?? ''] ?? issue.sourceSystem}</span>
        </div>
        {issue.productLine && (
          <div className="cs-deliv-row">
            <span className="plm-muted">所属产线 / 型号</span>
            <span>
              {issue.productLine}
              {issue.modelCode ? ` · ${issue.modelCode}` : ''}
            </span>
          </div>
        )}
        {issue.sapCode && (
          <div className="cs-deliv-row">
            <span className="plm-muted">关联 SAP 料号</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <strong className="plm-code">{issue.sapCode}</strong>
              {onJumpToPlm && (
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-xs"
                  onClick={() => onJumpToPlm(issue.sapCode)}
                >
                  查看 EBOM ↗
                </button>
              )}
            </span>
          </div>
        )}
        {issue.description && (
          <div className="cs-node-meta" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>
            {issue.description}
          </div>
        )}
        {issue.suggestedAction && (
          <div className="rd-suggestion-box">
            <strong>建议整改动作：</strong>
            <span>{issue.suggestedAction}</span>
          </div>
        )}
      </div>

      <div className="cs-node-row">
        <div className="cs-node-name" style={{ marginBottom: 8 }}>
          分派与状态闭环
        </div>

        <fieldset disabled={!onSave} style={{ border: 0, margin: 0, padding: 0 }}>
        <div className="plm-field">
          <label htmlFor="insightAssigneeInput">整改责任人</label>
          <input
            id="insightAssigneeInput"
            className="plm-input"
            type="text"
            placeholder="输入责任角色或负责人"
            value={assigneeName}
            onChange={(e) => setAssigneeName(e.target.value)}
          />
          <div className="cs-rel-chips" style={{ marginTop: 6 }}>
            {ROLE_ASSIGNEE_SUGGESTIONS.map((role) => (
              <button
                key={role}
                type="button"
                className="cs-rel-chip"
                onClick={() => setAssigneeName(role)}
              >
                {role}
              </button>
            ))}
          </div>
        </div>

        <div className="plm-grid-2" style={{ marginTop: 8 }}>
          <div className="plm-field">
            <label htmlFor="insightStatusSelect">整改状态</label>
            <RdSelect
              id="insightStatusSelect"
              className="cs-select"
              style={{ width: '100%' }}
              value={status}
              onValueChange={(nextValue) => setStatus(nextValue as InsightStatus)}
              options={allowedStatuses.map((k) => ({ value: k, label: INSIGHT_STATUS_LABELS[k] }))}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="insightDueDateInput">计划完成日期</label>
            <input
              id="insightDueDateInput"
              className="plm-input"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
        </div>

        <div className="plm-field" style={{ marginTop: 8 }}>
          <label htmlFor="insightResolutionNote">整改与复核记录</label>
          <Textarea
            id="insightResolutionNote"
            className="plm-textarea"
            rows={3}
            placeholder="记录整改动作、关联 ECN/规划变更号或复核销项结论"
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
          />
        </div>

        </fieldset>

        <div className="cs-node-meta" style={{ marginTop: 6 }}>
          最近更新：{issue.updatedBy || '系统'} · {issue.updatedAt.replace('T', ' ').slice(0, 16)}
        </div>

        {onSave && <div className="plm-detail-actions" style={{ marginTop: 12 }}>
          <button
            type="submit"
            className="cs-btn cs-btn--primary"
            data-insight-save-btn="true"
            disabled={saving}
          >
            {saving ? '保存中…' : '保存整改记录'}
          </button>
        </div>}
      </div>
    </form>
  );
}

export interface InsightCreateDrawerProps {
  onCreate: (input: InsightCreateInput) => Promise<void>;
  onCancel: () => void;
}

export function InsightCreateDrawer({ onCreate, onCancel }: InsightCreateDrawerProps) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<InsightCategory>('product_tree_gap');
  const [severity, setSeverity] = useState<InsightSeverity>('P1');
  const [productLine, setProductLine] = useState('');
  const [modelCode, setModelCode] = useState('');
  const [sapCode, setSapCode] = useState('');
  const [assigneeName, setAssigneeName] = useState('研发负责人');
  const [dueDate, setDueDate] = useState('');
  const [description, setDescription] = useState('');
  const [suggestedAction, setSuggestedAction] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 2) {
      setErrMsg('请填写问题标题（至少 2 个字）');
      return;
    }
    setSubmitting(true);
    setErrMsg(null);
    try {
      await onCreate({
        title: title.trim(),
        category,
        severity,
        productLine: productLine.trim() || undefined,
        modelCode: modelCode.trim() || undefined,
        sapCode: sapCode.trim() || undefined,
        assigneeName: assigneeName.trim() || undefined,
        dueDate: dueDate.trim() || undefined,
        description: description.trim() || undefined,
        suggestedAction: suggestedAction.trim() || undefined,
      });
    } catch (err) {
      setErrMsg(errorText(err, '登记问题失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="plm-form" onSubmit={handleSubmit} data-insight-create-form="true">
      {errMsg && <div className="cs-alert cs-alert--danger">{errMsg}</div>}

      <div className="plm-field">
        <label htmlFor="newInsightTitle">问题标题</label>
        <input
          id="newInsightTitle"
          className="plm-input"
          type="text"
          required
          placeholder="例如：CRYxxxx 产品树缺失或 SAP BOM 未建档"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="newInsightCategory">问题分类</label>
          <RdSelect
            id="newInsightCategory"
            className="cs-select"
            style={{ width: '100%' }}
            value={category}
            onValueChange={(nextValue) => setCategory(nextValue as InsightCategory)}
            options={(Object.keys(INSIGHT_CATEGORY_LABELS) as InsightCategory[]).map((k) => ({ value: k, label: INSIGHT_CATEGORY_LABELS[k] }))}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="newInsightSeverity">严重等级</label>
          <RdSelect
            id="newInsightSeverity"
            className="cs-select"
            style={{ width: '100%' }}
            value={severity}
            onValueChange={(nextValue) => setSeverity(nextValue as InsightSeverity)}
            options={(Object.keys(INSIGHT_SEVERITY_LABELS) as InsightSeverity[]).map((k) => ({ value: k, label: INSIGHT_SEVERITY_LABELS[k] }))}
          />
        </div>
      </div>

      <div className="plm-grid-3">
        <div className="plm-field">
          <label htmlFor="newInsightLine">所属产线</label>
          <input
            id="newInsightLine"
            className="plm-input"
            type="text"
            placeholder="如 光测产品线"
            value={productLine}
            onChange={(e) => setProductLine(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="newInsightModel">产品型号</label>
          <input
            id="newInsightModel"
            className="plm-input"
            type="text"
            placeholder="如 UNIT8641"
            value={modelCode}
            onChange={(e) => setModelCode(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="newInsightSap">SAP 料号</label>
          <input
            id="newInsightSap"
            className="plm-input"
            type="text"
            placeholder="如 5011002397"
            value={sapCode}
            onChange={(e) => setSapCode(e.target.value)}
          />
        </div>
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="newInsightAssignee">整改责任人</label>
          <input
            id="newInsightAssignee"
            className="plm-input"
            type="text"
            value={assigneeName}
            onChange={(e) => setAssigneeName(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="newInsightDue">计划完成日期</label>
          <input
            id="newInsightDue"
            className="plm-input"
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </div>
      </div>

      <div className="plm-field">
        <label htmlFor="newInsightDesc">问题描述</label>
        <Textarea
          id="newInsightDesc"
          className="plm-textarea"
          rows={3}
          placeholder="说明跨系统对账发现或业务断点背景"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="newInsightAction">建议整改动作</label>
        <Textarea
          id="newInsightAction"
          className="plm-textarea"
          rows={2}
          placeholder="说明闭环条件与验收标准"
          value={suggestedAction}
          onChange={(e) => setSuggestedAction(e.target.value)}
        />
      </div>

      <div className="plm-detail-actions">
        <button
          type="submit"
          className="cs-btn cs-btn--primary"
          data-insight-submit-create="true"
          disabled={submitting}
        >
          {submitting ? '登记中…' : '确认登记问题'}
        </button>
        <button
          type="button"
          className="cs-btn cs-btn--secondary"
          disabled={submitting}
          onClick={onCancel}
        >
          取消
        </button>
      </div>
    </form>
  );
}
