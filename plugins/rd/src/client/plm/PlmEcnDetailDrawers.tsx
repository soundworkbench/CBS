import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { bumpMinorRev } from './revision';
export { bumpMinorRev };
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useState, type FormEvent } from 'react';
import type {
  PlmCcbDepartment,
  PlmCreateEcnInput,
  PlmEcn,
  PlmEcnAction,
  PlmEcnCcbSignoff,
  PlmEcnChangeOp,
  PlmPart,
} from '../../shared/plm/index.js';
import { PlmApiError } from './plmApi.js';

export interface PlmEcnDetailProps {
  ecn: PlmEcn;
  transitioning?: boolean;
  signingDept?: PlmCcbDepartment | null;
  verifyingClose?: boolean;
  onTransition: (
    ecn: PlmEcn,
    action: PlmEcnAction,
    comment?: string,
    overrideReason?: string,
  ) => Promise<void> | void;
  onSignoff?: (
    ecn: PlmEcn,
    dept: PlmCcbDepartment,
    decision: 'approved' | 'rejected',
    comment?: string,
  ) => Promise<void>;
  onVerifyClose?: (
    ecn: PlmEcn,
    effectiveBatchOrWo: string,
    note?: string,
  ) => Promise<void>;
  onSelectPartSap?: (sap: string) => void;
}

const DEFAULT_CCB_DEPTS: PlmCcbDepartment[] = ['研发', '结构', '硬件', '品质采购'];

export function PlmEcnDetailContent({
  ecn,
  transitioning = false,
  signingDept = null,
  verifyingClose = false,
  onTransition,
  onSignoff,
  onVerifyClose,
  onSelectPartSap,
}: PlmEcnDetailProps) {
  const [comment, setComment] = useState('');
  const [sodError, setSodError] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [batchOrWo, setBatchOrWo] = useState(ecn.effectiveBatchOrWo ?? '');
  const [verifyNote, setVerifyNote] = useState('');

  useEffect(() => {
    setComment('');
    setSodError(null);
    setOverrideReason('');
    setBatchOrWo(ecn.effectiveBatchOrWo ?? '');
    setVerifyNote('');
  }, [ecn.id, ecn.effectiveBatchOrWo]);

  const canSubmit = ecn.status === '草稿' || ecn.status === '已驳回';
  const canApprove = ecn.status === '评审中';
  const canPushSap = ecn.status === '待推 SAP';
  const canVerifyClose = ecn.status === '已生效' && !ecn.closedVerifiedAt;

  const signoffs: PlmEcnCcbSignoff[] = DEFAULT_CCB_DEPTS.map((dept) => {
    const existing = ecn.ccbSignoffs?.find((s) => s.dept === dept);
    return (
      existing ?? {
        dept,
        decision: 'pending',
        signer: null,
        signedAt: null,
        comment: null,
      }
    );
  });

  const handleTransitionClick = async (action: PlmEcnAction, override?: string) => {
    setSodError(null);
    try {
      await onTransition(ecn, action, comment.trim() || undefined, override?.trim() || undefined);
      setOverrideReason('');
    } catch (err) {
      if (err instanceof PlmApiError && err.status === 403 && err.code === 'SOD_VIOLATION') {
        setSodError(err.message);
      }
    }
  };

  return (
    <div data-plm-ecn-detail={ecn.id}>
      <div className="cs-node-row">
        <div className="cs-node-head">
          <div className="cs-node-name">CCB 变更流程</div>
          <span
            className={`cs-badge ${
              ecn.status === '已生效'
                ? 'cs-badge--success'
                : ecn.status === '待推 SAP'
                  ? 'cs-badge--info'
                  : ecn.status === '已驳回'
                    ? 'cs-badge--danger'
                    : 'cs-badge--warning'
            }`}
          >
            <i className="cs-dot" />
            {ecn.status}
          </span>
        </div>
        <div className="plm-steps">
          {ecn.steps.map((s) => (
            <div
              key={s.name}
              className={`plm-step ${
                s.state === 'done'
                  ? 'is-done'
                  : s.state === 'doing'
                    ? 'is-doing'
                    : s.state === 'rejected'
                      ? 'is-rejected'
                      : ''
              }`}
              title={s.comment || s.name}
            >
              {s.name}
            </div>
          ))}
        </div>
      </div>

      {/* 4-Department CCB Signoff Matrix */}
      <div className="cs-node-row" data-plm-ccb-signoffs="true">
        <div className="cs-node-head">
          <div className="cs-node-name">四部门 CCB 会签</div>
          <span className="plm-muted">
            {signoffs.filter((s) => s.decision === 'approved').length}/{signoffs.length} 已同意
          </span>
        </div>
        <div className="plm-ccb-grid">
          {signoffs.map((s) => {
            const isBusy = signingDept === s.dept;
            const badgeClass =
              s.decision === 'approved'
                ? 'cs-badge cs-badge--success'
                : s.decision === 'rejected'
                  ? 'cs-badge cs-badge--danger'
                  : 'cs-badge cs-badge--warning';
            const decisionLabel =
              s.decision === 'approved'
                ? '已同意'
                : s.decision === 'rejected'
                  ? '已驳回'
                  : '待会签';
            return (
              <div className="plm-ccb-card" key={s.dept} data-plm-ccb-dept={s.dept}>
                <div className="plm-ccb-head">
                  <strong>{s.dept}</strong>
                  <span className={badgeClass}>{decisionLabel}</span>
                </div>
                {s.signer && (
                  <div className="plm-compact-sub">
                    {s.signer}
                    {s.signedAt ? ` · ${s.signedAt.slice(5, 16).replace('T', ' ')}` : ''}
                  </div>
                )}
                {canApprove && onSignoff && (
                  <div className="plm-ccb-actions">
                    <button
                      type="button"
                      className="cs-btn cs-btn--primary plm-btn-xs"
                      disabled={isBusy}
                      onClick={() =>
                        void onSignoff(ecn, s.dept, 'approved', comment.trim() || undefined)
                      }
                    >
                      {isBusy ? '…' : '同意'}
                    </button>
                    <button
                      type="button"
                      className="cs-btn cs-btn--secondary plm-btn-xs"
                      disabled={isBusy}
                      onClick={() =>
                        void onSignoff(ecn, s.dept, 'rejected', comment.trim() || undefined)
                      }
                    >
                      驳回
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="cs-node-row">
        <div className="cs-node-name">BOM 与图档变更明细（{ecn.changes.length}）</div>
        {ecn.changes.map((c, idx) => (
          <div className="plm-detail-change" key={`${c.sap}-${idx}`}>
            <div className="plm-detail-change-head">
              <strong>{c.op}</strong>
              <button
                type="button"
                className="plm-crosslink-btn plm-code"
                onClick={() => onSelectPartSap?.(c.sap)}
              >
                {c.sap}
              </button>
              {c.fromRev && c.toRev && (
                <span className="plm-muted">
                  {c.fromRev} → {c.toRev}
                </span>
              )}
            </div>
            <div className="cs-node-meta">{c.desc}</div>
          </div>
        ))}
      </div>

      <div className="cs-node-row">
        <div className="cs-node-name">Where-Used 影响范围</div>
        <ul className="plm-impact-list">
          {ecn.impact.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      </div>

      <div className="cs-node-row">
        <div className="cs-node-name">下游生效与同步</div>
        {ecn.sourceEcrNo && (
          <div className="cs-deliv-row">
            <span className="plm-muted">来源 ECR</span>
            <strong className="plm-code">{ecn.sourceEcrNo}</strong>
          </div>
        )}
        <div className="cs-deliv-row">
          <span className="plm-muted">切换方式</span>
          <strong>{ecn.switchMode}</strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">关联项目</span>
          <span>{ecn.feishuLink}</span>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">SAP 同步</span>
          <strong>{ecn.sapSync}</strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">发起归属</span>
          <span>
            {ecn.owner} · {ecn.date}
          </span>
        </div>
        {ecn.closedVerifiedAt && (
          <div className="cs-deliv-row">
            <span className="plm-muted">生效批次 / 工单闭环</span>
            <span className="cs-badge cs-badge--success">
              {ecn.effectiveBatchOrWo || '已核验'} · {ecn.closedVerifiedAt.slice(0, 10)}
            </span>
          </div>
        )}
      </div>

      {canVerifyClose && onVerifyClose && (
        <div className="cs-node-row" data-plm-ecn-verify-close="true">
          <div className="cs-node-name">生效批次 / 工单核验闭环</div>
          <div className="plm-field" style={{ marginTop: 6 }}>
            <label htmlFor="plmEcnBatchWo">首件生效批次号 / 鼎捷 MES 工单号</label>
            <input
              id="plmEcnBatchWo"
              className="plm-input"
              type="text"
              placeholder="例如：WO-2026-0418 / LOT-DVT-03"
              value={batchOrWo}
              onChange={(e) => setBatchOrWo(e.target.value)}
            />
          </div>
          <div className="plm-field" style={{ marginTop: 6 }}>
            <label htmlFor="plmEcnVerifyNote">核验备注（可选）</label>
            <input
              id="plmEcnVerifyNote"
              className="plm-input"
              type="text"
              placeholder="首件全检通过，旧料已隔离"
              value={verifyNote}
              onChange={(e) => setVerifyNote(e.target.value)}
            />
          </div>
          <div className="plm-detail-actions" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              disabled={verifyingClose || !batchOrWo.trim()}
              onClick={() =>
                void onVerifyClose(ecn, batchOrWo.trim(), verifyNote.trim() || undefined)
              }
            >
              {verifyingClose ? '核验中…' : '确认切换生效闭环'}
            </button>
          </div>
        </div>
      )}

      {(canSubmit || canApprove || canPushSap) && (
        <div className="cs-node-row">
          <div className="plm-field">
            <label htmlFor="plmEcnComment">流转意见（可选）</label>
            <input
              id="plmEcnComment"
              className="plm-input"
              type="text"
              placeholder="填写评审意见或切换备注"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>

          {sodError && (
            <div className="plm-sod-box" role="alert" style={{ marginTop: 8 }}>
              <div className="plm-sod-title">职责分离（SoD）护栏拦截</div>
              <div className="cs-node-meta">{sodError}</div>
              <input
                className="plm-input"
                type="text"
                placeholder="试运行特批需填写审计原因（至少 4 个字符）"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
              />
              <div className="plm-detail-actions">
                <button
                  type="button"
                  className="cs-btn cs-btn--primary plm-btn-sm"
                  disabled={transitioning || overrideReason.trim().length < 4}
                  onClick={() => void handleTransitionClick('approve', overrideReason)}
                >
                  记录审计并审批通过
                </button>
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-sm"
                  onClick={() => {
                    setSodError(null);
                    setOverrideReason('');
                  }}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          <div className="plm-detail-actions" style={{ marginTop: 6 }}>
            {canSubmit && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                data-plm-ecn-action="submit"
                disabled={transitioning}
                onClick={() => void handleTransitionClick('submit')}
              >
                {transitioning ? '提交中…' : '提交会签'}
              </button>
            )}
            {canApprove && (
              <>
                <button
                  type="button"
                  className="cs-btn cs-btn--primary"
                  data-plm-ecn-action="approve"
                  disabled={transitioning}
                  onClick={() => void handleTransitionClick('approve')}
                >
                  {transitioning ? '审批中…' : '审批通过'}
                </button>
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary"
                  data-plm-ecn-action="reject"
                  disabled={transitioning}
                  onClick={() => void handleTransitionClick('reject')}
                >
                  退回
                </button>
              </>
            )}
            {canPushSap && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                data-plm-ecn-action="push_sap"
                disabled={transitioning}
                onClick={() => void handleTransitionClick('push_sap')}
              >
                {transitioning ? '推送中…' : '推送 SAP 队列'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export interface PlmNewEcnFormProps {
  parts: PlmPart[];
  defaultProjectId?: string;
  defaultProjectName?: string;
  submitting?: boolean;
  onSubmit: (input: PlmCreateEcnInput) => Promise<void>;
  onCancel: () => void;
}

const ECN_OPS: PlmEcnChangeOp[] = ['升版', '新增', '扩充 AVL', '替换', '删除'];
const ECN_TOOLS = ['SolidWorks', 'UG', 'Cadence', 'Altium', 'UG / SolidWorks'];
const SWITCH_MODES = [
  '按批次号切换（试产批次生效）',
  '自然切换（优先消耗现有库存）',
  '按工单号切换（下发鼎捷 MES）',
];

export function PlmNewEcnFormContent({
  parts,
  defaultProjectId = '',
  defaultProjectName = '',
  submitting = false,
  onSubmit,
  onCancel,
}: PlmNewEcnFormProps) {
  const firstPart = parts[0];
  const [title, setTitle] = useState('');
  const [tool, setTool] = useState<string>(firstPart?.tool ?? 'SolidWorks');
  const [targetSap, setTargetSap] = useState<string>(firstPart?.sap ?? '');
  const [op, setOp] = useState<PlmEcnChangeOp>('升版');
  const [desc, setDesc] = useState('');
  const [switchMode, setSwitchMode] = useState<string>(SWITCH_MODES[0] ?? '自然切换');
  const [feishuLink, setFeishuLink] = useState(
    defaultProjectName ? `${defaultProjectName} · 工程变更` : '',
  );
  const [submitImmediately, setSubmitImmediately] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMsg('请填写变更主题');
      return;
    }
    if (!targetSap.trim()) {
      setErrorMsg('请填写或选择受影响 SAP 料号');
      return;
    }
    if (!desc.trim()) {
      setErrorMsg('请填写变更明细说明');
      return;
    }
    setErrorMsg(null);
    const cleanSap = targetSap.trim();
    const matched = parts.find((p) => p.sap === cleanSap);
    try {
      await onSubmit({
        title: title.trim(),
        tool,
        switchMode,
        feishuProjId: defaultProjectId || undefined,
        feishuLink: feishuLink.trim() || defaultProjectName || 'PLM 工程变更协同',
        changes: [
          {
            op,
            sap: cleanSap,
            desc: desc.trim(),
            fromRev: matched?.rev,
            toRev: matched ? bumpMinorRev(matched.rev) : undefined,
          },
        ],
        submitImmediately,
      });
    } catch (err) {
      setErrorMsg(errorText(err, '创建 ECN 失败'));
    }
  };

  return (
    <form className="plm-form" id="plmNewEcnForm" onSubmit={handleSubmit}>
      {errorMsg && <div className="cs-alert cs-alert--danger">{errorMsg}</div>}

      <div className="plm-field">
        <label htmlFor="plmEcnTitle">变更主题</label>
        <input
          id="plmEcnTitle"
          className="plm-input"
          type="text"
          required
          placeholder="例如：FERT... 整机外壳密封槽公差优化与修模"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="plmEcnSap">受影响物料（自动带出 Where-Used）</label>
        {parts.length > 0 ? (
          <RdSelect
            id="plmEcnSap"
            className="cs-select"
            style={{ width: '100%' }}
            value={targetSap}
            onValueChange={(nextValue) => {
              const nextSap = nextValue;
              setTargetSap(nextSap);
              const found = parts.find((p) => p.sap === nextSap);
              if (found) setTool(found.tool);
            }}
            options={parts.map((p) => ({ value: p.sap, label: `${p.sap} · ${p.name} (${p.rev})` }))}
          />
        ) : (
          <input
            id="plmEcnSap"
            className="plm-input"
            type="text"
            required
            placeholder="例如：FERT... 整机或组件 SAP 料号"
            value={targetSap}
            onChange={(e) => setTargetSap(e.target.value)}
          />
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div className="plm-field">
          <label htmlFor="plmEcnOp">变更类型</label>
          <RdSelect
            id="plmEcnOp"
            className="cs-select"
            style={{ width: '100%' }}
            value={op}
            onValueChange={(nextValue) => setOp(nextValue as PlmEcnChangeOp)}
            options={ECN_OPS.map((item) => ({ value: item, label: item }))}
          />
        </div>

        <div className="plm-field">
          <label htmlFor="plmEcnTool">涉及工具</label>
          <RdSelect
            id="plmEcnTool"
            className="cs-select"
            style={{ width: '100%' }}
            value={tool}
            onValueChange={(nextValue) => setTool(nextValue)}
            options={ECN_TOOLS.map((item) => ({ value: item, label: item }))}
          />
        </div>
      </div>

      <div className="plm-field">
        <label htmlFor="plmEcnDesc">变更内容明细</label>
        <Textarea
          id="plmEcnDesc"
          className="plm-textarea"
          required
          placeholder="描述版本变更、尺寸/器件调整或 AVL 替代说明"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="plmEcnSwitch">生效切换方式</label>
        <RdSelect
          id="plmEcnSwitch"
          className="cs-select"
          style={{ width: '100%' }}
          value={switchMode}
          onValueChange={(nextValue) => setSwitchMode(nextValue)}
          options={SWITCH_MODES.map((m) => ({ value: m, label: m }))}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="plmEcnLink">关联飞书项目 / 阶段</label>
        <input
          id="plmEcnLink"
          className="plm-input"
          type="text"
          value={feishuLink}
          onChange={(e) => setFeishuLink(e.target.value)}
        />
      </div>

      <label className="cs-switch-wrap">
        <Checkbox
          checked={submitImmediately}
          onCheckedChange={(next) => setSubmitImmediately(next === true)}
        />
        <span>创建后直接提交 CCB 会签</span>
      </label>

      <div className="plm-detail-actions" style={{ marginTop: 4 }}>
        <button
          type="submit"
          className="cs-btn cs-btn--primary"
          disabled={submitting}
          data-plm-submit-ecn="true"
        >
          {submitting ? '提交中…' : '创建并提交变更单'}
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
