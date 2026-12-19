import { EX_GUARD_TYPE_LABELS, type ExGuardType } from '../../shared/bom-substitute/index';
import { Table } from '@soundworkbench/workbench-kit/patterns';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import { Eye, Play, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  MASS_REPLACE_STATUS_LABELS,
  type MassReplaceExecuteResponse,
  type MassReplaceJobRecord,
  type MassReplacePreviewResponse,
} from '../../shared/ecn-impact/index';
import {
  CARD_STYLE,
  ECN_IMPACT_TOKENS,
  INPUT_STYLE,
  makePillStyle,
  MONO_CODE_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
  SUB_CARD_STYLE,
  TD_STYLE,
  TH_STYLE,
} from './styles';

export interface MassReplaceFormState {
  old_sap_code: string;
  new_sap_code: string;
  ecn_no: string;
  target_parents_text: string;
  apply_to_draft_eboms: boolean;
  apply_to_local_substitutes: boolean;
}

export interface MassReplaceSectionProps {
  form: MassReplaceFormState;
  preview: MassReplacePreviewResponse | null;
  lastExecution: MassReplaceExecuteResponse | null;
  jobs: MassReplaceJobRecord[];
  previewLoading: boolean;
  executeLoading: boolean;
  onFormChange: (next: MassReplaceFormState) => void;
  onRunPreview: () => Promise<void>;
  onRunExecute: () => Promise<void>;
}

function displayRoles(text: string) {
  return text.replace(/\brd_builder\b/g, '系统管理员').replace(/\badmin\b/g, '平台管理员')
    .replace(/\bplm_admin\b/g, 'PLM 管理员').replace(/\bdoc_control\b/g, '文控管理员');
}

function guardLabel(type: string) {
  if (type === 'draft_binding_unverified') return '整机归属待核实';
  return EX_GUARD_TYPE_LABELS[type as ExGuardType] ?? '禁替保护';
}

function blockReason(item: MassReplacePreviewResponse['ex_blocked_parents'][number]) {
  if (item.guard_source === 'path_truncated') return '物料清单不完整，无法排除防爆风险，已停止替换。';
  return item.reason.replace(' planning_model_code', '').replace(' rd_plm_parts', '').replace('FERT 整机成品', '整机成品');
}

function getJobStatusTone(status: MassReplaceJobRecord['status']) {
  if (status === 'executed') return 'success' as const;
  if (status === 'partial_blocked') return 'amber' as const;
  return 'neutral' as const;
}

export const MassReplaceSection: React.FC<MassReplaceSectionProps> = ({
  form,
  preview,
  lastExecution,
  jobs,
  previewLoading,
  executeLoading,
  onFormChange,
  onRunPreview,
  onRunExecute,
}) => {
  const canRun = Boolean(form.old_sap_code.trim() && form.new_sap_code.trim());

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="ecn-mass-replace-section">
      {/* Safety Guardrail Banner */}
      <div
        style={{
          ...CARD_STYLE,
          padding: '10px 14px',
          background: ECN_IMPACT_TOKENS.surfaceMuted,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: 12,
          color: ECN_IMPACT_TOKENS.textSecondary,
        }}
      >
        <ShieldCheck size={15} color={ECN_IMPACT_TOKENS.brand} />
        <span>
          批量替料只更新可编辑的工程物料清单草稿和局部替代记录，
          <strong style={{ color: ECN_IMPACT_TOKENS.textPrimary }}>不会修改 SAP 正式物料清单</strong>
          。涉及防爆禁替或防爆证书的整机，如无覆盖本次替料的已批准变更单，将禁止替换。
        </span>
      </div>

      {/* Form Card */}
      <div style={{ ...CARD_STYLE, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            被替换旧料号 *
            <input
              data-testid="mass-old-sap-input"
              value={form.old_sap_code}
              onChange={(e) => onFormChange({ ...form, old_sap_code: e.target.value })}
              placeholder="7004001235"
              style={INPUT_STYLE}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            替换目标新料号 *
            <input
              data-testid="mass-new-sap-input"
              value={form.new_sap_code}
              onChange={(e) => onFormChange({ ...form, new_sap_code: e.target.value })}
              placeholder="7004001237"
              style={INPUT_STYLE}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            已批准的变更单编号（选填，用于核对防爆机型）
            <input
              data-testid="mass-ecn-input"
              value={form.ecn_no}
              onChange={(e) => onFormChange({ ...form, ecn_no: e.target.value })}
              placeholder="ECN-2026-0102"
              style={INPUT_STYLE}
            />
          </label>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
          目标整机料号清单（用逗号或换行分隔，留空自动查找使用旧料的整机）
          <input
            data-testid="mass-parents-input"
            value={form.target_parents_text}
            onChange={(e) => onFormChange({ ...form, target_parents_text: e.target.value })}
            placeholder="7001002758-STD, 7001002758-EX"
            style={INPUT_STYLE}
          />
        </label>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <Checkbox
                checked={form.apply_to_draft_eboms}
                onCheckedChange={(next) => onFormChange({ ...form, apply_to_draft_eboms: next === true })}
              />
              同步更新草稿 EBOM 明细行
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <Checkbox
                checked={form.apply_to_local_substitutes}
                onCheckedChange={(next) =>
                  onFormChange({ ...form, apply_to_local_substitutes: next === true })
                }
              />
              登记整机行级局部替代
            </label>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              data-testid="mass-preview-btn"
              disabled={!canRun || previewLoading}
              onClick={() => void onRunPreview()}
              style={{ ...SECONDARY_BTN_STYLE, opacity: !canRun || previewLoading ? 0.6 : 1 }}
            >
              <Eye size={14} />
              {previewLoading ? '预演计算中...' : '预演替料范围'}
            </button>
            <button
              type="button"
              data-testid="mass-execute-btn"
              disabled={!canRun || executeLoading}
              onClick={() => void onRunExecute()}
              style={{ ...PRIMARY_BTN_STYLE, opacity: !canRun || executeLoading ? 0.6 : 1 }}
            >
              <Play size={14} />
              {executeLoading ? '正在替料...' : '执行跨整机批量替料'}
            </button>
          </div>
        </div>
      </div>

      {/* Preview Breakdown */}
      {preview && (
        <div
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}
          data-testid="mass-preview-result"
        >
          <div style={{ ...CARD_STYLE, padding: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                可替料整机（{preview.eligible_parents.length}）
              </span>
              <span style={makePillStyle('success')}>SAP 正式物料清单只读</span>
            </div>
            {preview.eligible_parents.length === 0 ? (
              <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>
                暂无可替料的整机。
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {preview.eligible_parents.map((p) => (
                  <div key={p.parent_sap_code} style={SUB_CARD_STYLE} data-testid={`mass-eligible-${p.parent_sap_code}`}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{p.parent_sap_code}</span>
                      <span style={makePillStyle('info')}>
                        草稿行 {p.draft_rows_matched} · 局部替代 {p.existing_local_sub_count}
                      </span>
                    </div>
                    {p.parent_name && (
                      <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary, marginTop: 3 }}>
                        {p.parent_name}
                        {p.override_ecn_no ? ` · 已凭 ${p.override_ecn_no} 核验放行` : ''}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ ...CARD_STYLE, padding: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ShieldAlert size={14} color={ECN_IMPACT_TOKENS.dangerRed} />
                禁止替料的整机（{preview.ex_blocked_parents.length}）
              </span>
              {preview.ex_blocked_parents.length > 0 && (
                <span style={makePillStyle('danger')}>绝不误改</span>
              )}
            </div>
            {preview.ex_blocked_parents.length === 0 ? (
              <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>
                本次目标整机均未触发防爆禁替拦截。
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {preview.ex_blocked_parents.map((b) => (
                  <div key={b.parent_sap_code} style={SUB_CARD_STYLE} data-testid={`mass-blocked-${b.parent_sap_code}`}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{b.parent_sap_code}</span>
                      <span style={makePillStyle('danger')}>
                        {b.cert_no ? `防爆证书 ${b.cert_no}` : guardLabel(b.guard_type)}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.dangerRed, marginTop: 4 }}>
                      {blockReason(b)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Latest Execution Result */}
      {lastExecution && (
        <div
          data-testid="mass-execute-result"
          style={{
            ...CARD_STYLE,
            padding: 12,
            background:
              lastExecution.status === 'partial_blocked'
                ? ECN_IMPACT_TOKENS.amberBg
                : ECN_IMPACT_TOKENS.successBg,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            fontSize: 13,
          }}
        >
          <span>
            作业单 <strong style={MONO_CODE_STYLE}>{lastExecution.job.job_code}</strong> 执行完成：
            已处理 {lastExecution.applied_parents.length} 款整机（更新草稿 EBOM 行{' '}
            {lastExecution.total_draft_rows_updated} 条，登记局部替代{' '}
            {lastExecution.total_local_substitutes_written} 条），防爆强制拦截{' '}
            {lastExecution.ex_blocked_parents.length} 款整机，SAP 正式物料清单未改动。
          </span>
          <span style={makePillStyle(getJobStatusTone(lastExecution.status))}>
            {MASS_REPLACE_STATUS_LABELS[lastExecution.status]}
          </span>
        </div>
      )}

      {/* Audit Job History */}
      <div style={{ ...CARD_STYLE, overflow: 'hidden' }}>
        <div style={{ padding: '10px 14px', borderBottom: NEUTRAL_BORDER, fontSize: 13, fontWeight: 600 }}>
          批量替料记录（{jobs.length}）
        </div>
        <Table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={TH_STYLE}>作业号 / ECN</th>
              <th style={TH_STYLE}>替料路径</th>
              <th style={TH_STYLE}>目标整机</th>
              <th style={TH_STYLE}>已执行 / 防爆拦截</th>
              <th style={TH_STYLE}>状态</th>
              <th style={TH_STYLE}>操作角色</th>
            </tr>
          </thead>
          <tbody>
            {jobs.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ ...TD_STYLE, textAlign: 'center', color: ECN_IMPACT_TOKENS.textSecondary }}>
                  暂无批量替料作业记录。
                </td>
              </tr>
            ) : (
              jobs.map((job) => (
                <tr key={job.id} data-testid={`mass-job-row-${job.job_code}`}>
                  <td style={TD_STYLE}>
                    <div style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{job.job_code}</div>
                    {job.ecn_no && (
                      <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary }}>
                        {job.ecn_no}
                      </div>
                    )}
                  </td>
                  <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE }}>
                    {job.old_sap_code} → {job.new_sap_code}
                  </td>
                  <td style={TD_STYLE}>{job.target_parents_json.length} 款</td>
                  <td style={TD_STYLE}>
                    放行 {job.applied_parents_json.length} / 拦截 {job.ex_blocked_parents_json.length}
                  </td>
                  <td style={TD_STYLE}>
                    <span style={makePillStyle(getJobStatusTone(job.status))}>
                      {MASS_REPLACE_STATUS_LABELS[job.status]}
                    </span>
                  </td>
                  <td style={TD_STYLE}>{displayRoles(job.actor_name)}</td>
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </div>
    </div>
  );
};
