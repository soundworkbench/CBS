import { errorText } from '../api/feedback';
import { useDraft } from '../hooks/useDraft';
import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  PlmPartRequest,
  PlmPartRequestProductType,
  PlmReuseLevel,
  PlmSimilarPartHit,
} from '../../shared/plm/index.js';
import {
  createPlmPartRequest,
  fetchPlmPartRequests,
  fetchPlmPartSimilar,
  PlmApiError,
  reviewPlmPartRequest,
} from './plmApi.js';
import { getSapTypeMeta } from './plmClientTypes.js';

export interface PlmPartRequestDrawerProps {
  onSelectExistingSap?: (sap: string) => void;
  onPartCreated?: () => void;
  onToast?: (msg: string) => void;
}

const PRODUCT_TYPE_OPTIONS: Array<{ value: PlmPartRequestProductType; label: string }> = [
  { value: 'FERT', label: 'FERT 整机成品' },
  { value: 'HALB', label: 'HALB 自制半成品' },
  { value: 'HAWA', label: 'HAWA 外购组件' },
  { value: 'ROH', label: 'ROH 原料器件' },
];

const REUSE_OPTIONS: PlmReuseLevel[] = ['CBB 复用', '优选标准件', '专用件'];

function renderStatusBadge(status: PlmPartRequest['status']) {
  if (status === 'approved') {
    return (
      <span className="cs-badge cs-badge--success">
        <i className="cs-dot" />
        已批准
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="cs-badge cs-badge--danger">
        <i className="cs-dot" />
        已驳回
      </span>
    );
  }
  return (
    <span className="cs-badge cs-badge--warning">
      <i className="cs-dot" />
      待审批
    </span>
  );
}

export function PlmPartRequestDrawer({
  onSelectExistingSap,
  onPartCreated,
  onToast,
}: PlmPartRequestDrawerProps) {
  const [subTab, setSubTab] = useState<'create' | 'list'>('create');

  // Form state
  const draft = useDraft('plm:part-request', {
    productType: 'ROH' as PlmPartRequestProductType,
    proposedName: '',
    spec: '',
    productGroup: '',
    baseUnit: 'EA',
    reuseGrade: '专用件' as PlmReuseLevel,
  });
  const { productType, proposedName, spec, productGroup, baseUnit, reuseGrade } = draft.value;
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Similarity check state
  const [similarHits, setSimilarHits] = useState<PlmSimilarPartHit[]>([]);
  const [checkingSimilar, setCheckingSimilar] = useState(false);
  const simSeqRef = useRef(0);

  // Pending requests state
  const [requests, setRequests] = useState<PlmPartRequest[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [busyReqNo, setBusyReqNo] = useState<string | null>(null);
  const [sodTarget, setSodTarget] = useState<{
    requestNo: string;
    decision: 'approve' | 'reject';
    message: string;
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState('');

  const loadRequests = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await fetchPlmPartRequests();
      setRequests(res.items ?? []);
    } catch (err) {
      onToast?.(errorText(err, '加载申请列表失败'));
    } finally {
      setLoadingList(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  // Debounced similarity lookup across the SAP materials
  useEffect(() => {
    const q = `${proposedName} ${spec}`.trim();
    if (q.length < 2) {
      setSimilarHits([]);
      setCheckingSimilar(false);
      return;
    }
    const timer = window.setTimeout(() => {
      const seq = ++simSeqRef.current;
      setCheckingSimilar(true);
      fetchPlmPartSimilar({ q, productType, limit: 8 })
        .then((res) => {
          if (seq === simSeqRef.current) {
            setSimilarHits(res.hits ?? []);
          }
        })
        .catch(() => {
          if (seq === simSeqRef.current) setSimilarHits([]);
        })
        .finally(() => {
          if (seq === simSeqRef.current) setCheckingSimilar(false);
        });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [proposedName, spec, productType]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!proposedName.trim()) {
      setFormError('请填写拟建物料名称');
      return;
    }
    if (!spec.trim()) {
      setFormError('请填写关键规格参数（用于查重）');
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await createPlmPartRequest({
        proposedName: proposedName.trim(),
        spec: spec.trim(),
        productType,
        productGroup: productGroup.trim() || undefined,
        baseUnit: baseUnit.trim() || 'EA',
        reuseGrade,
      });
      setRequests((prev) => [res.request, ...prev]);
      draft.clear({ ...draft.value, proposedName: '', spec: '', productGroup: '' });
      setSimilarHits([]);
      setSubTab('list');
      onToast?.(`已提交新料申请 ${res.request.requestNo}（预编 ${res.request.generatedSapCode}）`);
    } catch (err) {
      setFormError(errorText(err, '提交申请失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (
    requestNo: string,
    decision: 'approve' | 'reject',
    override?: string,
  ) => {
    setBusyReqNo(requestNo);
    try {
      const res = await reviewPlmPartRequest({
        requestNo,
        decision,
        comment: decision === 'approve' ? '查重通过，批准入库' : '存在可复用料号，退回申请',
        overrideReason: override?.trim() || undefined,
      });
      setRequests((prev) => prev.map((r) => (r.requestNo === requestNo ? res.request : r)));
      setSodTarget(null);
      setOverrideReason('');
      if (decision === 'approve') {
        onPartCreated?.();
        onToast?.(`已批准 ${requestNo}，生成料号 ${res.request.generatedSapCode}`);
      } else {
        onToast?.(`已驳回申请 ${requestNo}`);
      }
    } catch (err) {
      if (err instanceof PlmApiError && err.status === 403 && err.code === 'SOD_VIOLATION') {
        setSodTarget({ requestNo, decision, message: err.message });
      } else {
        onToast?.(errorText(err, '审批操作失败'));
      }
    } finally {
      setBusyReqNo(null);
    }
  };

  const pendingCount = requests.filter((r) => r.status === 'review' || r.status === 'draft').length;
  const highSimCount = similarHits.filter((h) => h.score >= 0.6).length;

  return (
    <div className="plm-drawer-stack" data-plm-part-request-drawer="true">
      <div className="plm-seg-row">
        <button
          type="button"
          className={`plm-seg-btn ${subTab === 'create' ? 'is-active' : ''}`}
          onClick={() => setSubTab('create')}
        >
          查重并申请
        </button>
        <button
          type="button"
          className={`plm-seg-btn ${subTab === 'list' ? 'is-active' : ''}`}
          onClick={() => setSubTab('list')}
        >
          申请单审批{pendingCount > 0 ? ` (${pendingCount})` : ''}
        </button>
      </div>

      {subTab === 'create' ? (
        <form className="plm-form" onSubmit={handleCreate}>
          {formError && <div className="cs-alert cs-alert--danger">{formError}</div>}

          <div className="plm-grid-2">
            <div className="plm-field">
              <label htmlFor="plmReqType">SAP 物料类型</label>
              <RdSelect
                id="plmReqType"
                className="cs-select"
                style={{ width: '100%' }}
                value={productType}
                onValueChange={(nextValue) => draft.update({ productType: nextValue as PlmPartRequestProductType })}
                options={PRODUCT_TYPE_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
              />
            </div>
            <div className="plm-field">
              <label htmlFor="plmReqReuse">复用等级</label>
              <RdSelect
                id="plmReqReuse"
                className="cs-select"
                style={{ width: '100%' }}
                value={reuseGrade}
                onValueChange={(nextValue) => draft.update({ reuseGrade: nextValue as PlmReuseLevel })}
                options={REUSE_OPTIONS.map((opt) => ({ value: opt, label: opt }))}
              />
            </div>
          </div>

          <div className="plm-field">
            <label htmlFor="plmReqName">拟建物料名称</label>
            <input
              id="plmReqName"
              className="plm-input"
              type="text"
              required
              placeholder="例如：MEMS 数字麦克风模组 / 铝合金防爆外壳"
              value={proposedName}
              onChange={(e) => draft.update({ proposedName: e.target.value })}
            />
          </div>

          <div className="plm-field">
            <label htmlFor="plmReqSpec">关键规格参数（自动检索 SAP 主数据查重）</label>
            <input
              id="plmReqSpec"
              className="plm-input"
              type="text"
              required
              placeholder="例如：SNR 65dB, -40~85℃, LGA-6 / 6061-T6 阳极氧化"
              value={spec}
              onChange={(e) => draft.update({ spec: e.target.value })}
            />
          </div>

          <div className="plm-grid-2">
            <div className="plm-field">
              <label htmlFor="plmReqGroup">物料组（可选）</label>
              <input
                id="plmReqGroup"
                className="plm-input"
                type="text"
                placeholder="如 ELEC-MIC / MECH"
                value={productGroup}
                onChange={(e) => draft.update({ productGroup: e.target.value })}
              />
            </div>
            <div className="plm-field">
              <label htmlFor="plmReqUnit">基本单位</label>
              <input
                id="plmReqUnit"
                className="plm-input"
                type="text"
                value={baseUnit}
                onChange={(e) => draft.update({ baseUnit: e.target.value })}
              />
            </div>
          </div>

          {/* Live Similar Materials Panel */}
          {(checkingSimilar || similarHits.length > 0) && (
            <div className="cs-node-row" data-plm-similar-panel="true">
              <div className="cs-node-head">
                <span className="cs-node-name">
                  SAP 相似物料查重（{similarHits.length} 条）
                </span>
                {checkingSimilar ? (
                  <span className="plm-muted">比对中…</span>
                ) : highSimCount > 0 ? (
                  <span className="cs-badge cs-badge--warning">
                    <i className="cs-dot" />
                    {highSimCount} 条高相似，建议复用
                  </span>
                ) : (
                  <span className="cs-badge cs-badge--success">
                    <i className="cs-dot" />
                    无高重风险
                  </span>
                )}
              </div>

              {similarHits.length > 0 && (
                <div className="plm-compact-list">
                  {similarHits.map((hit) => {
                    const pct = Math.round(hit.score * 100);
                    const typeMeta = getSapTypeMeta(hit.productType);
                    return (
                      <button
                        key={hit.sap}
                        type="button"
                        className="plm-compact-row is-click"
                        onClick={() => onSelectExistingSap?.(hit.sap)}
                      >
                        <div className="plm-compact-main">
                          <div className="plm-compact-title">
                            <span className="plm-code">{hit.sap}</span>
                            <span>{hit.name}</span>
                          </div>
                          {hit.spec && hit.spec !== hit.name && (
                            <div className="plm-compact-sub">{hit.spec}</div>
                          )}
                        </div>
                        <div className="plm-compact-right">
                          {typeMeta && <span className={typeMeta.className}>{typeMeta.label}</span>}
                          <span
                            className={`cs-badge ${
                              pct >= 60 ? 'cs-badge--warning' : 'cs-badge--info'
                            }`}
                          >
                            {pct}%
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="plm-detail-actions">
            <button
              type="submit"
              className="cs-btn cs-btn--primary"
              disabled={submitting}
              data-plm-submit-part-req="true"
            >
              {submitting ? '提交中…' : '提交预编码申请'}
            </button>
          </div>
        </form>
      ) : (
        <div className="plm-drawer-stack">
          {sodTarget && (
            <div className="plm-sod-box" role="alert">
              <div className="plm-sod-title">职责分离（SoD）提示</div>
              <div className="cs-node-meta">{sodTarget.message}</div>
              <input
                className="plm-input"
                type="text"
                placeholder="试运行特批审计原因（至少 4 个字符）"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
              />
              <div className="plm-detail-actions">
                <button
                  type="button"
                  className="cs-btn cs-btn--primary plm-btn-sm"
                  disabled={overrideReason.trim().length < 4 || busyReqNo === sodTarget.requestNo}
                  onClick={() =>
                    void handleReview(sodTarget.requestNo, sodTarget.decision, overrideReason)
                  }
                >
                  记录审计并确认
                </button>
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-sm"
                  onClick={() => {
                    setSodTarget(null);
                    setOverrideReason('');
                  }}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {loadingList && requests.length === 0 ? (
            <div className="plm-empty">正在加载申请单…</div>
          ) : requests.length === 0 ? (
            <div className="plm-empty">暂无新料申请记录</div>
          ) : (
            requests.map((req) => {
              const typeMeta = getSapTypeMeta(req.productType);
              const canReview = req.status === 'review' || req.status === 'draft';
              const isBusy = busyReqNo === req.requestNo;
              return (
                <div className="cs-node-row" key={req.requestNo} data-plm-part-req={req.requestNo}>
                  <div className="cs-node-head">
                    <div className="plm-compact-title">
                      <span className="plm-code">{req.requestNo}</span>
                      {typeMeta && <span className={typeMeta.className}>{typeMeta.label}</span>}
                    </div>
                    {renderStatusBadge(req.status)}
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 2 }}>
                    {req.proposedName}
                  </div>
                  <div className="cs-node-meta">{req.spec}</div>
                  <div className="cs-deliv-row">
                    <span className="plm-muted">预编料号</span>
                    <strong className="plm-code">{req.generatedSapCode}</strong>
                  </div>
                  <div className="cs-deliv-row">
                    <span className="plm-muted">申请人 / 相似命中</span>
                    <span>
                      {req.applicant} · {req.similarHits.length} 条
                    </span>
                  </div>
                  {req.reviewComment && (
                    <div className="cs-node-meta">审批意见：{req.reviewComment}</div>
                  )}
                  {canReview && (
                    <div className="plm-detail-actions" style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        className="cs-btn cs-btn--primary plm-btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleReview(req.requestNo, 'approve')}
                      >
                        {isBusy ? '处理中…' : '批准生成料号'}
                      </button>
                      <button
                        type="button"
                        className="cs-btn cs-btn--secondary plm-btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleReview(req.requestNo, 'reject')}
                      >
                        驳回
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
