import { errorText } from '../api/feedback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import type { PlmAvlSupplier } from '../../shared/plm/parts.js';
import {
  PART_ENG_CATEGORIES,
  type ListPartAuditLogsResponse,
  type PartAuditLogEntry,
  type PartEngCategory,
  type PartMasterEnrichedRecord,
  type PartPreferredGrade,
  type UpdatePartEngineeringInput,
  type UpdatePartEngineeringResult,
} from '../../shared/part-master/index.js';
import {
  fetchPartAuditLogsApi,
  fetchPartMasterDetailApi,
  PartMasterApiError,
  updatePartEngineeringApi,
  useNocoBasePartMasterAuth,
} from './partMasterApi.js';
import { PartAuditHistorySection } from './PartAuditHistorySection.js';
import { PartEngineeringAvlAndTags } from './PartEngineeringAvlAndTags.js';
import { PartSapReadonlyCard } from './PartSapReadonlyCard.js';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  StatusDot,
  SURFACE_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './partMasterShared.js';

export interface PartEngineeringEditorProps {
  part: PartMasterEnrichedRecord;
  readOnly?: boolean;
  apiClient?: APIClientLike | null;
  initialAuditLogs?: PartAuditLogEntry[];
  onSaved?: (result: UpdatePartEngineeringResult) => void;
  onUpdatePart?: (
    sapCode: string,
    input: UpdatePartEngineeringInput,
  ) => Promise<UpdatePartEngineeringResult>;
  onReloadPart?: (sapCode: string) => Promise<PartMasterEnrichedRecord>;
  onLoadAuditLogs?: (sapCode: string) => Promise<ListPartAuditLogsResponse>;
  onToast?: (msg: string) => void;
}

interface EditorFormState {
  spec: string;
  eng_category: PartEngCategory | '';
  mfr_brand: string;
  mpn: string;
  package_spec: string;
  preferred_grade: PartPreferredGrade | '';
  compliance_tags_json: string[];
  datasheet_file_id: string;
  owner_name: string;
  avl_json: PlmAvlSupplier[];
  reason: string;
}

function buildFormFromPart(p: PartMasterEnrichedRecord): EditorFormState {
  return {
    spec: p.spec ?? '',
    eng_category: p.eng_category ?? '',
    mfr_brand: p.mfr_brand ?? '',
    mpn: p.mpn ?? '',
    package_spec: p.package_spec ?? '',
    preferred_grade: p.preferred_grade ?? '',
    compliance_tags_json: [...(p.compliance_tags_json ?? [])],
    datasheet_file_id: p.datasheet_file_id ?? '',
    owner_name: p.owner_name ?? '',
    avl_json: (p.avl_json ?? []).map((s) => ({ ...s })),
    reason: '',
  };
}

export function PartEngineeringEditor({
  part,
  readOnly = false,
  apiClient,
  initialAuditLogs,
  onSaved,
  onUpdatePart,
  onReloadPart,
  onLoadAuditLogs,
  onToast,
}: PartEngineeringEditorProps) {
  useNocoBasePartMasterAuth(apiClient);

  const [currentPart, setCurrentPart] = useState<PartMasterEnrichedRecord>(part);
  const [form, setForm] = useState<EditorFormState>(() => buildFormFromPart(part));
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflictInfo, setConflictInfo] = useState<{
    message: string;
    latestPart?: PartMasterEnrichedRecord;
  } | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(Boolean(initialAuditLogs));
  const [auditLogs, setAuditLogs] = useState<PartAuditLogEntry[]>(initialAuditLogs ?? []);

  useEffect(() => {
    setCurrentPart(part);
    setForm(buildFormFromPart(part));
    setErrorMessage(null);
    setConflictInfo(null);
    setSavedNotice(null);
    setAuditLogs(initialAuditLogs ?? []);
    setAuditLoaded(Boolean(initialAuditLogs));
  }, [part.sap_code, part.eng_lock_version, initialAuditLogs]);

  const handleToggleAudit = async () => {
    const nextOpen = !auditOpen;
    setAuditOpen(nextOpen);
    if (nextOpen && !auditLoaded) {
      setAuditLoading(true);
      try {
        const res = onLoadAuditLogs
          ? await onLoadAuditLogs(currentPart.sap_code)
          : await fetchPartAuditLogsApi(currentPart.sap_code);
        setAuditLogs(res.items ?? []);
        setAuditLoaded(true);
      } catch (err) {
        setErrorMessage(errorText(err, '加载审计历史失败'));
      } finally {
        setAuditLoading(false);
      }
    }
  };

  const handleReloadLatest = async () => {
    setReloading(true);
    setErrorMessage(null);
    try {
      let fresh: PartMasterEnrichedRecord;
      try {
        fresh = onReloadPart
          ? await onReloadPart(currentPart.sap_code)
          : await fetchPartMasterDetailApi(currentPart.sap_code);
      } catch (liveErr) {
        if (conflictInfo?.latestPart) {
          fresh = conflictInfo.latestPart;
        } else {
          throw liveErr;
        }
      }
      setCurrentPart(fresh);
      setForm(buildFormFromPart(fresh));
      setConflictInfo(null);
      if (auditOpen) {
        try {
          const logsRes = onLoadAuditLogs
            ? await onLoadAuditLogs(fresh.sap_code)
            : await fetchPartAuditLogsApi(fresh.sap_code);
          setAuditLogs(logsRes.items ?? []);
          setAuditLoaded(true);
        } catch {
          setAuditLoaded(false);
        }
      } else {
        setAuditLoaded(false);
      }
      setSavedNotice('已加载最新工程主数据版本');
    } catch (err) {
      setErrorMessage(errorText(err, '刷新最新数据失败'));
    } finally {
      setReloading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || saving) return;
    setSaving(true);
    setErrorMessage(null);
    setConflictInfo(null);
    setSavedNotice(null);

    const cleanAvl = form.avl_json
      .filter((row) => row.vendor.trim().length > 0)
      .map((row) => ({
        vendor: row.vendor.trim(),
        role: row.role,
        ...(row.mpn?.trim() ? { mpn: row.mpn.trim() } : {}),
        status: row.status,
        ...(row.note?.trim() ? { note: row.note.trim() } : {}),
      }));

    const payload: UpdatePartEngineeringInput = {
      expectedLockVersion: currentPart.eng_lock_version,
      source:
        form.preferred_grade === 'CBB' && currentPart.preferred_grade !== 'CBB'
          ? 'cbb_tag'
          : 'manual',
      spec: form.spec.trim(),
      eng_category: form.eng_category || null,
      mfr_brand: form.mfr_brand.trim() || null,
      mpn: form.mpn.trim() || null,
      package_spec: form.package_spec.trim() || null,
      preferred_grade: form.preferred_grade || null,
      compliance_tags_json: form.compliance_tags_json,
      datasheet_file_id: form.datasheet_file_id.trim() || null,
      owner_name: form.owner_name.trim() || null,
      avl_json: cleanAvl,
      ...(form.reason.trim() ? { reason: form.reason.trim() } : {}),
    };

    try {
      const res = onUpdatePart
        ? await onUpdatePart(currentPart.sap_code, payload)
        : await updatePartEngineeringApi(currentPart.sap_code, payload);

      setCurrentPart(res.part);
      setForm(buildFormFromPart(res.part));
      if (res.auditLog) {
        setAuditLogs((prev) => [res.auditLog!, ...prev]);
        setAuditLoaded(true);
      }
      const msg =
        res.changedFields.length > 0
          ? `已保存 ${res.changedFields.length} 项工程属性（v${res.part.eng_lock_version}）`
          : '工程属性未发生变化';
      setSavedNotice(msg);
      onToast?.(msg);
      onSaved?.(res);
    } catch (err: unknown) {
      const status =
        err instanceof PartMasterApiError
          ? err.status
          : typeof (err as any)?.status === 'number'
            ? (err as any).status
            : 500;
      const details =
        err instanceof PartMasterApiError
          ? err.details
          : ((err as any)?.details as Record<string, unknown> | undefined);
      const message = errorText(err, '保存工程属性失败');

      if (status === 409) {
        setConflictInfo({
          message,
          latestPart: details?.latestPart as PartMasterEnrichedRecord | undefined,
        });
      } else {
        setErrorMessage(message);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-part-engineering-editor={currentPart.sap_code}
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <PartSapReadonlyCard part={currentPart} complianceTags={form.compliance_tags_json} />

      <form
        aria-label="PLM 工程主数据编辑表单"
        data-part-eng-form="true"
        onSubmit={handleSubmit}
        style={CARD_STYLE}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: TEXT_PRIMARY }}>
            PLM 工程主数据（正本）
          </div>
          <span
            data-part-lock-version={currentPart.eng_lock_version}
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              border: BORDER_SUBTLE,
              backgroundColor: SURFACE_MUTED,
              color: TEXT_SECONDARY,
              fontSize: 11,
              fontFamily: 'ui-monospace, SFMono-Regular, monospace',
            }}
          >
            版本锁 v{currentPart.eng_lock_version}
          </span>
        </div>

        {conflictInfo && (
          <div
            role="alert"
            data-part-conflict-banner="true"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid var(--cs-border)',
              backgroundColor: 'var(--cs-warning-bg)',
              color: 'var(--cs-warning-fg)',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <StatusDot color="var(--cs-warning-fg)" />
              <span>{conflictInfo.message}</span>
            </div>
            <button
              type="button"
              data-part-conflict-reload="true"
              disabled={reloading}
              onClick={() => void handleReloadLatest()}
              style={BTN_SECONDARY_STYLE}
            >
              <RefreshCw size={12} />
              {reloading ? '刷新中…' : '加载最新数据'}
            </button>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            data-part-eng-error="true"
            style={{
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid var(--cs-border)',
              backgroundColor: 'var(--cs-danger-bg)',
              color: 'var(--cs-danger-fg)',
              fontSize: 12,
            }}
          >
            {errorMessage}
          </div>
        )}

        {savedNotice && !errorMessage && !conflictInfo && (
          <div
            role="status"
            data-part-eng-status="true"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 10px',
              borderRadius: 8,
              border: BORDER_SUBTLE,
              backgroundColor: 'var(--cs-success-bg)',
              color: 'var(--cs-success-fg)',
              fontSize: 12,
            }}
          >
            <StatusDot color="var(--cs-success-fg)" />
            <span>{savedNotice}</span>
          </div>
        )}

        <div>
          <label htmlFor="pm-eng-spec" style={LABEL_STYLE}>规格说明</label>
          <Textarea
            id="pm-eng-spec"
            data-pm-field="spec"
            rows={2}
            disabled={readOnly}
            style={{ ...INPUT_STYLE, resize: 'vertical' }}
            value={form.spec}
            onChange={(e) => setForm((p) => ({ ...p, spec: e.target.value }))}
            placeholder="补充工程关键参数、公差、工艺要求"
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div>
            <label htmlFor="pm-eng-category" style={LABEL_STYLE}>工程分类</label>
            <RdSelect
              id="pm-eng-category"
              data-pm-field="eng_category"
              disabled={readOnly}
              style={INPUT_STYLE}
              value={form.eng_category}
              onValueChange={(nextValue) => setForm((p) => ({ ...p, eng_category: nextValue as PartEngCategory | '' }))}
              options={[
                { value: '', label: '未分类' },
                ...PART_ENG_CATEGORIES.map((cat) => ({ value: cat, label: cat })),
              ]}
            />
          </div>
          <div>
            <label htmlFor="pm-eng-owner" style={LABEL_STYLE}>责任角色</label>
            <input
              id="pm-eng-owner"
              data-pm-field="owner_name"
              disabled={readOnly}
              style={INPUT_STYLE}
              value={form.owner_name}
              onChange={(e) => setForm((p) => ({ ...p, owner_name: e.target.value }))}
              placeholder="如 硬件工程师 / 结构工程师"
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div>
            <label htmlFor="pm-eng-mfr" style={LABEL_STYLE}>原厂品牌 (MFR)</label>
            <input
              id="pm-eng-mfr"
              data-pm-field="mfr_brand"
              disabled={readOnly}
              style={INPUT_STYLE}
              value={form.mfr_brand}
              onChange={(e) => setForm((p) => ({ ...p, mfr_brand: e.target.value }))}
              placeholder="如 Knowles / TI / ST"
            />
          </div>
          <div>
            <label htmlFor="pm-eng-mpn" style={LABEL_STYLE}>原厂型号 (MPN)</label>
            <input
              id="pm-eng-mpn"
              data-pm-field="mpn"
              disabled={readOnly}
              style={INPUT_STYLE}
              value={form.mpn}
              onChange={(e) => setForm((p) => ({ ...p, mpn: e.target.value }))}
              placeholder="如 SPH0645LM4H-B"
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div>
            <label htmlFor="pm-eng-package" style={LABEL_STYLE}>封装 / 表面工艺</label>
            <input
              id="pm-eng-package"
              data-pm-field="package_spec"
              disabled={readOnly}
              style={INPUT_STYLE}
              value={form.package_spec}
              onChange={(e) => setForm((p) => ({ ...p, package_spec: e.target.value }))}
              placeholder="如 QFN-32 / 阳极氧化黑"
            />
          </div>
          <div>
            <label htmlFor="pm-eng-datasheet" style={LABEL_STYLE}>受控规格书文件 ID</label>
            <input
              id="pm-eng-datasheet"
              data-pm-field="datasheet_file_id"
              disabled={readOnly}
              style={INPUT_STYLE}
              value={form.datasheet_file_id}
              onChange={(e) => setForm((p) => ({ ...p, datasheet_file_id: e.target.value }))}
              placeholder="电子仓 file_id"
            />
          </div>
        </div>

        <PartEngineeringAvlAndTags
          readOnly={readOnly}
          preferredGrade={form.preferred_grade}
          complianceTags={form.compliance_tags_json}
          avlList={form.avl_json}
          onChangeGrade={(preferred_grade) => setForm((p) => ({ ...p, preferred_grade }))}
          onChangeTags={(compliance_tags_json) => setForm((p) => ({ ...p, compliance_tags_json }))}
          onChangeAvl={(avl_json) => setForm((p) => ({ ...p, avl_json }))}
        />

        {!readOnly && (
          <>
            <div>
              <label htmlFor="pm-eng-reason" style={LABEL_STYLE}>修改备注（记入审计日志）</label>
              <input
                id="pm-eng-reason"
                data-pm-field="reason"
                style={INPUT_STYLE}
                value={form.reason}
                onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))}
                placeholder="可选：说明选型依据或替代料补充背景"
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                onClick={() => {
                  setForm(buildFormFromPart(currentPart));
                  setErrorMessage(null);
                  setSavedNotice(null);
                }}
                style={BTN_SECONDARY_STYLE}
              >
                重置
              </button>
              <button
                type="submit"
                data-part-eng-save="true"
                disabled={saving}
                style={{
                  ...BTN_PRIMARY_STYLE,
                  cursor: saving ? 'not-allowed' : 'pointer',
                  opacity: saving ? 0.7 : 1,
                }}
              >
                <Save size={13} />
                {saving ? '保存中…' : '保存工程属性'}
              </button>
            </div>
          </>
        )}
      </form>

      <PartAuditHistorySection
        open={auditOpen}
        loading={auditLoading}
        loaded={auditLoaded}
        logs={auditLogs}
        onToggle={() => void handleToggleAudit()}
      />
    </div>
  );
}
