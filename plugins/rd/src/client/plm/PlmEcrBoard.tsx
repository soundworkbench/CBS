import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { fetchPlmParts, fetchPlmWhereUsed, PlmApiError } from './plmApi.js';
import type {
  PlmEcr,
  PlmEcrAction,
  PlmEcrCreateInput,
  PlmEcrReasonType,
  PlmEcrStatus,
  PlmPart,
  PlmWhereUsedResult,
} from '../../shared/plm/index.js';

const ECR_STATUS_FILTERS: Array<{ value: 'ALL' | PlmEcrStatus; label: string }> = [
  { value: 'ALL', label: '全部' },
  { value: 'evaluating', label: '评估中' },
  { value: 'approved', label: '已批准' },
  { value: 'converted', label: '已转 ECN' },
  { value: 'draft', label: '草稿' },
  { value: 'rejected', label: '已驳回' },
];

const ECR_REASON_TYPES: PlmEcrReasonType[] = [
  '品质整改',
  '降本',
  '供应替代',
  '客户定制',
  '工艺优化',
];

const ECR_STATUS_META: Record<PlmEcrStatus, { label: string; badgeClass: string }> = {
  draft: { label: '草稿', badgeClass: 'cs-badge' },
  evaluating: { label: '评估中', badgeClass: 'cs-badge cs-badge--warning' },
  approved: { label: '已批准', badgeClass: 'cs-badge cs-badge--info' },
  converted: { label: '已转 ECN', badgeClass: 'cs-badge cs-badge--success' },
  rejected: { label: '已驳回', badgeClass: 'cs-badge cs-badge--danger' },
};

function formatCurrency(val: number): string {
  if (!val) return '¥0';
  return `¥${val.toLocaleString('zh-CN')}`;
}

// ==================== ECR List Board ====================

export interface PlmEcrBoardProps {
  ecrs: PlmEcr[];
  searchQuery: string;
  selectedEcrNo: string | null;
  loading?: boolean;
  onSelectEcr: (ecr: PlmEcr) => void;
  onOpenNewEcr: () => void;
}

export function PlmEcrBoard({
  ecrs,
  searchQuery,
  selectedEcrNo,
  loading = false,
  onSelectEcr,
  onOpenNewEcr,
}: PlmEcrBoardProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | PlmEcrStatus>('ALL');
  const pillRef = useRef<HTMLDivElement | null>(null);
  const [thumb, setThumb] = useState({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const sync = () => {
      const box = pillRef.current;
      if (!box) return;
      const active = box.querySelector<HTMLElement>('.cs-tab-pill[data-state="active"]');
      if (!active) return;
      setThumb({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
    };
    sync();
    const raf = requestAnimationFrame(sync);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', sync);
    };
  }, [statusFilter, ecrs.length]);

  const query = searchQuery.trim().toLowerCase();

  const filtered = useMemo(() => {
    return ecrs.filter((e) => {
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (query) {
        const hay =
          `${e.ecrNo} ${e.title} ${e.reasonType} ${e.applicant} ${e.targetMaterials.join(' ')} ${e.convertedEcnNo ?? ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [ecrs, statusFilter, query]);

  return (
    <div data-plm-ecr-board="true">
      <div className="plm-bar">
        <div className="plm-bar-left">
          <div className="cs-tabs-pill" ref={pillRef} data-plm-ecr-filter="true">
            {thumb.ready && (
              <i
                className="cs-tab-pill-thumb"
                aria-hidden="true"
                style={{
                  transform: `translate3d(${thumb.left}px, 0, 0) scaleX(${thumb.width / 100})`,
                }}
              />
            )}
            {ECR_STATUS_FILTERS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className="cs-tab-pill"
                data-plm-ecr-status={opt.value}
                data-state={statusFilter === opt.value ? 'active' : 'inactive'}
                onClick={() => setStatusFilter(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="plm-bar-right">
          <span className="plm-meta-line">
            共 <strong>{filtered.length}</strong> 条 ECR
          </span>
        </div>
      </div>

      {loading && ecrs.length === 0 ? (
        <div className="plm-empty">正在加载变更申请（ECR）…</div>
      ) : filtered.length === 0 ? (
        <div className="plm-empty">
          {ecrs.length === 0
            ? '暂无工程变更申请（ECR），点击右上角「+ 发起 ECR」发起变更影响评估'
            : '当前筛选条件下暂无变更申请'}
        </div>
      ) : (
        <div className="plm-ecn-list" data-plm-ecr-list="true">
          {filtered.map((ecr) => {
            const isSelected = selectedEcrNo === ecr.ecrNo;
            const st = ECR_STATUS_META[ecr.status] ?? ECR_STATUS_META.draft;
            return (
              <button
                key={ecr.ecrNo}
                type="button"
                className={`plm-ecn-card ${isSelected ? 'is-selected' : ''}`}
                data-plm-ecr-card={ecr.ecrNo}
                onClick={() => onSelectEcr(ecr)}
              >
                <div className="plm-ecn-top">
                  <div className="plm-ecn-title-wrap">
                    <div className="plm-ecn-head-row">
                      <span className="plm-code">{ecr.ecrNo}</span>
                      <span className="plm-ecn-title">{ecr.title}</span>
                      {ecr.safetyImpactFlag && (
                        <span className="cs-badge cs-badge--danger">安规影响</span>
                      )}
                    </div>
                    <div className="plm-ecn-meta">
                      <span>{ecr.reasonType}</span>
                      <span>·</span>
                      <span>物料 {ecr.targetMaterials.length} 项</span>
                      <span>·</span>
                      <span>影响成品 {ecr.affectedProducts.length} 款</span>
                      <span>·</span>
                      <span>
                        预估修模 {formatCurrency(ecr.moldCostEst)} / 呆滞{' '}
                        {formatCurrency(ecr.obsoleteStockEst)}
                      </span>
                      {ecr.convertedEcnNo && (
                        <>
                          <span>·</span>
                          <span className="plm-code">{ecr.convertedEcnNo}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="plm-ecn-right">
                    <span className="plm-tool">{ecr.cycleDaysEst} 天</span>
                    <span className={st.badgeClass}>
                      <i className="cs-dot" />
                      {st.label}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ==================== ECR Detail Drawer ====================

export interface PlmEcrDetailProps {
  ecr: PlmEcr;
  transitioning?: boolean;
  onTransition: (
    ecr: PlmEcr,
    action: PlmEcrAction,
    opts?: { evalNote?: string; switchMode?: string; overrideReason?: string },
  ) => Promise<void>;
  onSelectPartSap?: (sap: string) => void;
  onJumpToEcn?: (ecnId: string) => void;
}

const ECR_SWITCH_MODES = [
  '按批次号切换（试产批次生效）',
  '自然切换（优先消耗现有库存）',
  '按工单号切换（下发鼎捷 MES）',
];

export function PlmEcrDetailContent({
  ecr,
  transitioning = false,
  onTransition,
  onSelectPartSap,
  onJumpToEcn,
}: PlmEcrDetailProps) {
  const [evalNote, setEvalNote] = useState(ecr.evalNote ?? '');
  const [switchMode, setSwitchMode] = useState(ECR_SWITCH_MODES[0]!);
  const [sodError, setSodError] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState('');

  useEffect(() => {
    setEvalNote(ecr.evalNote ?? '');
    setSodError(null);
    setOverrideReason('');
  }, [ecr.ecrNo, ecr.evalNote]);

  const st = ECR_STATUS_META[ecr.status] ?? ECR_STATUS_META.draft;
  const canSubmit = ecr.status === 'draft' || ecr.status === 'rejected';
  const canEvaluate = ecr.status === 'evaluating';
  const canConvert = ecr.status === 'approved';

  const handleAction = async (action: PlmEcrAction, override?: string) => {
    setSodError(null);
    try {
      await onTransition(ecr, action, {
        evalNote: evalNote.trim() || undefined,
        switchMode: action === 'convert_to_ecn' ? switchMode : undefined,
        overrideReason: override?.trim() || undefined,
      });
      setOverrideReason('');
    } catch (err) {
      if (err instanceof PlmApiError && err.status === 403 && err.code === 'SOD_VIOLATION') {
        setSodError(err.message);
      }
    }
  };

  return (
    <div className="plm-drawer-stack" data-plm-ecr-detail={ecr.ecrNo}>
      {ecr.safetyImpactFlag && (
        <div className="cs-alert cs-alert--danger">
          检测到受影响物料涉及<strong>安规 / 认证关键件</strong>，变更前需同步核查 Ex/CE/EMC 证书有效性。
        </div>
      )}

      <div className="cs-node-row">
        <div className="cs-node-head">
          <span className="cs-node-name">变更评估概览</span>
          <span className={st.badgeClass}>
            <i className="cs-dot" />
            {st.label}
          </span>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">变更动因</span>
          <strong>{ecr.reasonType}</strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">模具 / 工装预估</span>
          <strong>{formatCurrency(ecr.moldCostEst)}</strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">呆滞库存预估</span>
          <strong>{formatCurrency(ecr.obsoleteStockEst)}</strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">预计导入周期</span>
          <strong>{ecr.cycleDaysEst} 天</strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">申请人</span>
          <span>
            {ecr.applicant} · {ecr.createdAt.slice(0, 10)}
          </span>
        </div>
        {ecr.convertedEcnNo && (
          <div className="cs-deliv-row">
            <span className="plm-muted">已转正式 ECN</span>
            <button
              type="button"
              className="plm-crosslink-btn plm-code"
              onClick={() => onJumpToEcn?.(ecr.convertedEcnNo!)}
            >
              {ecr.convertedEcnNo} →
            </button>
          </div>
        )}
      </div>

      <div className="cs-node-row">
        <div className="cs-node-name">目标变更物料（{ecr.targetMaterials.length}）</div>
        <div className="cs-rel-chips">
          {ecr.targetMaterials.map((sap) => (
            <button
              key={sap}
              type="button"
              className="cs-rel-chip plm-code"
              onClick={() => onSelectPartSap?.(sap)}
            >
              {sap}
            </button>
          ))}
        </div>
      </div>

      <div className="cs-node-row">
        <div className="cs-node-name">
          Where-Used 自动反查受影响成品（{ecr.affectedProducts.length}）
        </div>
        {ecr.affectedProducts.length === 0 ? (
          <div className="cs-node-meta">未检索到上级在制成品引用</div>
        ) : (
          <div className="plm-compact-list">
            {ecr.affectedProducts.map((p, idx) => (
              <div className="plm-compact-row" key={`${p.material}-${idx}`}>
                <div className="plm-compact-main">
                  <div className="plm-compact-title">
                    <span className="plm-code">{p.material}</span>
                    <span>{p.name}</span>
                  </div>
                  <div className="plm-compact-sub">来源料号：{p.sourceSap}</div>
                </div>
                {p.safetyCertNos && p.safetyCertNos.length > 0 && (
                  <span className="cs-badge cs-badge--danger">
                    安规 {p.safetyCertNos.join(', ')}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {ecr.status !== 'converted' && (
        <div className="cs-node-row">
          <div className="plm-field">
            <label htmlFor="plmEcrEvalNote">评估结论 / 审批说明</label>
            <Textarea
              id="plmEcrEvalNote"
              className="plm-textarea"
              rows={2}
              placeholder="填写成本评估、库存消化或安规复测意见"
              value={evalNote}
              onChange={(e) => setEvalNote(e.target.value)}
            />
          </div>

          {canConvert && (
            <div className="plm-field" style={{ marginTop: 8 }}>
              <label htmlFor="plmEcrSwitchMode">转 ECN 切换策略</label>
              <RdSelect
                id="plmEcrSwitchMode"
                className="cs-select"
                style={{ width: '100%' }}
                value={switchMode}
                onValueChange={(nextValue) => setSwitchMode(nextValue)}
                options={ECR_SWITCH_MODES.map((m) => ({ value: m, label: m }))}
              />
            </div>
          )}

          {sodError && (
            <div className="cs-alert cs-alert--warning" style={{ marginTop: 8 }}>
              <div>{sodError}</div>
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <input
                  type="text"
                  className="plm-input"
                  placeholder="试点特批原因（至少 4 个字，将记入审计日志）"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                />
                <button
                  type="button"
                  className="cs-btn cs-btn--primary plm-btn-sm"
                  disabled={transitioning || overrideReason.trim().length < 4}
                  onClick={() => void handleAction('approve', overrideReason)}
                >
                  特批批准
                </button>
              </div>
            </div>
          )}

          <div className="plm-detail-actions" style={{ marginTop: 8 }}>
            {canSubmit && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                disabled={transitioning}
                onClick={() => void handleAction('submit')}
              >
                {transitioning ? '提交中…' : '提交评估'}
              </button>
            )}
            {canEvaluate && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                disabled={transitioning}
                onClick={() => void handleAction('approve')}
              >
                {transitioning ? '批准中…' : '批准 ECR'}
              </button>
            )}
            {canConvert && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                data-plm-ecr-convert="true"
                disabled={transitioning}
                onClick={() => void handleAction('convert_to_ecn')}
              >
                {transitioning ? '转换中…' : '转为正式 ECN'}
              </button>
            )}
            {canEvaluate && (
              <button
                type="button"
                className="cs-btn cs-btn--secondary"
                disabled={transitioning}
                onClick={() => void handleAction('reject')}
              >
                驳回
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== New ECR Form Drawer ====================

export interface PlmNewEcrFormProps {
  parts: PlmPart[];
  submitting?: boolean;
  onSubmit: (input: PlmEcrCreateInput) => Promise<void>;
  onCancel: () => void;
}

export function PlmNewEcrFormContent({
  parts,
  submitting = false,
  onSubmit,
  onCancel,
}: PlmNewEcrFormProps) {
  const [title, setTitle] = useState('');
  const [reasonType, setReasonType] = useState<PlmEcrReasonType>('品质整改');
  const [selectedMaterials, setSelectedMaterials] = useState<string[]>(() =>
    parts[0]?.sap ? [parts[0].sap] : [],
  );
  const [sapQuery, setSapQuery] = useState('');
  const [sapSuggestions, setSapSuggestions] = useState<PlmPart[]>([]);
  const [whereUsedMap, setWhereUsedMap] = useState<Record<string, PlmWhereUsedResult>>({});
  const [moldCostEst, setMoldCostEst] = useState('0');
  const [obsoleteStockEst, setObsoleteStockEst] = useState('0');
  const [cycleDaysEst, setCycleDaysEst] = useState('14');
  const [evalNote, setEvalNote] = useState('');
  const [submitImmediately, setSubmitImmediately] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Search SAP parts to add into ECR targets
  useEffect(() => {
    const q = sapQuery.trim();
    if (q.length < 2) {
      setSapSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetchPlmParts({ q, page: 1, pageSize: 6 })
        .then((res) => {
          if (!cancelled) setSapSuggestions(res.items ?? []);
        })
        .catch(() => {
          if (!cancelled) setSapSuggestions([]);
        });
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sapQuery]);

  // Auto Where-Used preview for selected materials
  useEffect(() => {
    let cancelled = false;
    for (const sap of selectedMaterials) {
      if (whereUsedMap[sap]) continue;
      fetchPlmWhereUsed(sap, { maxDepth: 4 })
        .then((res) => {
          if (!cancelled) {
            setWhereUsedMap((prev) => ({ ...prev, [sap]: res }));
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [selectedMaterials, whereUsedMap]);

  const impactedPreview = useMemo(() => {
    const names = new Set<string>();
    for (const sap of selectedMaterials) {
      const wu = whereUsedMap[sap];
      if (!wu) continue;
      for (const p of wu.topLevelProducts ?? []) names.add(`${p.material} ${p.name}`);
      for (const p of wu.usedInProducts ?? []) names.add(p);
    }
    return Array.from(names);
  }, [selectedMaterials, whereUsedMap]);

  const addMaterial = (sap: string) => {
    const clean = sap.trim();
    if (!clean || selectedMaterials.includes(clean)) return;
    setSelectedMaterials((prev) => [...prev, clean]);
    setSapQuery('');
    setSapSuggestions([]);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMsg('请填写变更申请主题');
      return;
    }
    if (selectedMaterials.length === 0) {
      setErrorMsg('请至少选择 1 个目标物料');
      return;
    }
    setErrorMsg(null);
    try {
      await onSubmit({
        title: title.trim(),
        reasonType,
        targetMaterials: selectedMaterials,
        moldCostEst: Number(moldCostEst) || 0,
        obsoleteStockEst: Number(obsoleteStockEst) || 0,
        cycleDaysEst: Number(cycleDaysEst) || 14,
        evalNote: evalNote.trim() || undefined,
        submitImmediately,
      });
    } catch (err) {
      setErrorMsg(errorText(err, '发起 ECR 失败'));
    }
  };

  return (
    <form className="plm-form" onSubmit={handleSubmit} data-plm-new-ecr-form="true">
      {errorMsg && <div className="cs-alert cs-alert--danger">{errorMsg}</div>}

      <div className="plm-field">
        <label htmlFor="plmNewEcrTitle">变更申请主题</label>
        <input
          id="plmNewEcrTitle"
          className="plm-input"
          type="text"
          required
          placeholder="例如：FERT... 整机二供器件导入与声学复测评估"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="plmNewEcrReason">变更动因</label>
        <RdSelect
          id="plmNewEcrReason"
          className="cs-select"
          style={{ width: '100%' }}
          value={reasonType}
          onValueChange={(nextValue) => setReasonType(nextValue as PlmEcrReasonType)}
          options={ECR_REASON_TYPES.map((r) => ({ value: r, label: r }))}
        />
      </div>

      <div className="plm-field">
        <label htmlFor="plmNewEcrSapSearch">目标物料（检索 27k SAP 料号或下拉选择）</label>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            id="plmNewEcrSapSearch"
            className="plm-input"
            type="text"
            placeholder="输入 SAP 料号或名称检索…"
            value={sapQuery}
            onChange={(e) => setSapQuery(e.target.value)}
          />
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            disabled={!sapQuery.trim()}
            onClick={() => addMaterial(sapQuery)}
          >
            添加
          </button>
        </div>
        {sapSuggestions.length > 0 && (
          <div className="plm-compact-list" style={{ marginTop: 4 }}>
            {sapSuggestions.map((p) => (
              <button
                key={p.sap}
                type="button"
                className="plm-compact-row is-click"
                onClick={() => addMaterial(p.sap)}
              >
                <span className="plm-code">{p.sap}</span>
                <span className="plm-wu-parent-name">{p.name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="cs-rel-chips" style={{ marginTop: 6 }}>
          {selectedMaterials.map((sap) => (
            <button
              key={sap}
              type="button"
              className="cs-rel-chip plm-code"
              title="点击移除"
              onClick={() => setSelectedMaterials((prev) => prev.filter((x) => x !== sap))}
            >
              {sap} ×
            </button>
          ))}
        </div>
      </div>

      {impactedPreview.length > 0 && (
        <div className="cs-node-row">
          <div className="cs-node-name">自动 Where-Used 受影响产品预览（{impactedPreview.length}）</div>
          <div className="cs-rel-chips">
            {impactedPreview.slice(0, 8).map((item) => (
              <span key={item} className="cs-rel-chip">
                {item}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="plm-grid-3">
        <div className="plm-field">
          <label htmlFor="plmEcrMold">修模成本 (¥)</label>
          <input
            id="plmEcrMold"
            className="plm-input"
            type="number"
            min="0"
            value={moldCostEst}
            onChange={(e) => setMoldCostEst(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmEcrStock">呆滞库存 (¥)</label>
          <input
            id="plmEcrStock"
            className="plm-input"
            type="number"
            min="0"
            value={obsoleteStockEst}
            onChange={(e) => setObsoleteStockEst(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmEcrDays">周期 (天)</label>
          <input
            id="plmEcrDays"
            className="plm-input"
            type="number"
            min="1"
            value={cycleDaysEst}
            onChange={(e) => setCycleDaysEst(e.target.value)}
          />
        </div>
      </div>

      <div className="plm-field">
        <label htmlFor="plmNewEcrNote">变更原因与技术方案简述</label>
        <Textarea
          id="plmNewEcrNote"
          className="plm-textarea"
          rows={3}
          placeholder="说明变更背景、替代验证范围及切换建议"
          value={evalNote}
          onChange={(e) => setEvalNote(e.target.value)}
        />
      </div>

      <label className="cs-switch-wrap">
        <Checkbox
          checked={submitImmediately}
          onCheckedChange={(next) => setSubmitImmediately(next === true)}
        />
        <span>创建后立即进入跨部门评估</span>
      </label>

      <div className="plm-detail-actions">
        <button
          type="submit"
          className="cs-btn cs-btn--primary"
          disabled={submitting}
          data-plm-submit-ecr="true"
        >
          {submitting ? '提交中…' : '发起 ECR 变更申请'}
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
