import { useDictionary } from '../admin-config/runtime';
import { ECR_DEFAULT_NOTIFY_DEPARTMENTS } from '../../shared/plm/ecr-departments.js';
import { errorText } from '../api/feedback';
import { Checkbox, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useState, type FormEvent } from 'react';
import { fetchPlmParts, fetchPlmWhereUsed, searchPlmEmployeeDirectory } from './plmApi.js';
import type {
  PlmEcrCreateInput,
  PlmEcrReasonType,
  PlmEcrReviewNodeInput,
  PlmEcrReviewRole,
  PlmPart,
  PlmWhereUsedResult,
} from '../../shared/plm/index.js';

import { CARD_BOX_STYLE } from './ecrPresentation';

const ECR_REASON_TYPES: PlmEcrReasonType[] = ['品质整改', '降本', '供应替代', '客户定制', '工艺优化'];

const REVIEW_ROLE_OPTIONS: Array<{ value: PlmEcrReviewRole; label: string }> = [
  { value: 'dqe', label: '质量人员 (DQE)' },
  { value: 'product_manager', label: '产品经理' },
  { value: 'project_manager', label: '项目经理' },
  { value: 'rd_lead', label: '研发负责人' },
  { value: 'sqe', label: 'SQE 环保合规' },
  { value: 'mfg_eng', label: '工程/工艺' },
  { value: 'qa_test', label: '测试组' },
  { value: 'custom', label: '其他确认人' },
];

// ==================== New ECR Form Drawer (JL-QA-005 V1.5, 24px padding) ====================

export interface PlmNewEcrFormProps {
  parts: PlmPart[];
  submitting?: boolean;
  onSubmit: (input: PlmEcrCreateInput) => Promise<void>;
  onCancel: () => void;
}

interface DraftReviewNode extends PlmEcrReviewNodeInput {
  localId: string;
}

interface DirectoryUserOption {
  userId: string;
  name: string;
}

export function PlmNewEcrFormContent({
  parts,
  submitting = false,
  onSubmit,
  onCancel,
}: PlmNewEcrFormProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [applyDate, setApplyDate] = useState(today);
  const [projectName, setProjectName] = useState('');
  const [productModel, setProductModel] = useState('');
  const [title, setTitle] = useState('');
  const scopes = useDictionary('change_scope');
  const [changeScope, setChangeScope] = useState('');
  const [reasonType, setReasonType] = useState<PlmEcrReasonType>('品质整改');
  const [beforeChangeDesc, setBeforeChangeDesc] = useState('');
  const [afterChangePlan, setAfterChangePlan] = useState('');
  const [selectedMaterials, setSelectedMaterials] = useState<string[]>(() =>
    parts[0]?.sap ? [parts[0].sap] : [],
  );
  const [sapQuery, setSapQuery] = useState('');
  const [sapSuggestions, setSapSuggestions] = useState<PlmPart[]>([]);
  const [whereUsedMap, setWhereUsedMap] = useState<Record<string, PlmWhereUsedResult>>({});
  const [rohsCompliant, setRohsCompliant] = useState(false);
  const [rdTestResult, setRdTestResult] = useState('');
  const [qaTestResult, setQaTestResult] = useState('');
  const [pilotRunQty, setPilotRunQty] = useState('0');
  const [currentStock, setCurrentStock] = useState('0');
  const [inTransitPo, setInTransitPo] = useState('0');
  const [supplierWip, setSupplierWip] = useState('0');
  const [disposition, setDisposition] = useState('现有库存自然消耗，新批次按变更后方案切换');
  const [involvesCertification, setInvolvesCertification] = useState(false);

  // Countersignature nodes: DQE always locked!
  const [reviewNodes, setReviewNodes] = useState<DraftReviewNode[]>([
    {
      localId: 'dqe_locked',
      role: 'dqe',
      roleLabel: '质量人员 (DQE)',
      assigneeName: '',
      assigneeUserId: null,
      required: true,
    },
  ]);
  const [empQuery, setEmpQuery] = useState('');
  const [empOptions, setEmpOptions] = useState<DirectoryUserOption[]>([]);
  const [knownUsers, setKnownUsers] = useState<Record<string, DirectoryUserOption>>({});
  const [newNodeRole, setNewNodeRole] = useState<PlmEcrReviewRole>('rd_lead');
  const [newNodeUserId, setNewNodeUserId] = useState('');

  const [notifyDepartments, setNotifyDepartments] = useState<string[]>([
    '研发部',
    '质量部 (DQE/SQE)',
    '生产制造部',
  ]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Auto-lock Product Manager & Project Manager when involvesCertification is toggled ON
  useEffect(() => {
    if (!involvesCertification) return;
    setReviewNodes((prev) => {
      const next = [...prev];
      if (!next.some((n) => n.role === 'product_manager')) {
        next.push({
          localId: 'pm_cert_locked',
          role: 'product_manager',
          roleLabel: '产品经理',
          assigneeName: '',
          assigneeUserId: null,
          required: true,
        });
      }
      if (!next.some((n) => n.role === 'project_manager')) {
        next.push({
          localId: 'pjm_cert_locked',
          role: 'project_manager',
          roleLabel: '项目经理',
          assigneeName: '',
          assigneeUserId: null,
          required: true,
        });
      }
      return next;
    });
  }, [involvesCertification]);

  // Sanitized Zero-PII employee directory search (must include bound userId)
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchPlmEmployeeDirectory(empQuery, 20)
        .then((res) => {
          if (cancelled) return;
          const bound: DirectoryUserOption[] = (res.items ?? [])
            .filter((x) => typeof x.userId === 'string' && x.userId.trim().length > 0 && x.name.trim().length > 0)
            .map((x) => ({ userId: String(x.userId).trim(), name: x.name.trim() }));
          setEmpOptions(bound);
          if (bound.length > 0) {
            setKnownUsers((prev) => {
              const next = { ...prev };
              for (const u of bound) next[u.userId] = u;
              return next;
            });
          }
        })
        .catch(() => {
          if (!cancelled) setEmpOptions([]);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [empQuery]);

  // SAP part lookup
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

  // Auto Where-Used preview
  useEffect(() => {
    let cancelled = false;
    for (const sap of selectedMaterials) {
      if (whereUsedMap[sap]) continue;
      fetchPlmWhereUsed(sap, { maxDepth: 4 })
        .then((res) => {
          if (!cancelled) setWhereUsedMap((prev) => ({ ...prev, [sap]: res }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [selectedMaterials, whereUsedMap]);

  const addMaterials = (raw: string) => {
    const pieces = raw
      .split(/[,，;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (pieces.length === 0) return;
    setSelectedMaterials((prev) => Array.from(new Set([...prev, ...pieces])));
    setSapQuery('');
    setSapSuggestions([]);
  };

  const isNodeLocked = (role: PlmEcrReviewRole) =>
    role === 'dqe' ||
    (involvesCertification && (role === 'product_manager' || role === 'project_manager'));

  const updateNodeAssigneeByUserId = (localId: string, userId: string) => {
    const cleanId = userId.trim();
    const user = cleanId ? knownUsers[cleanId] : undefined;
    setReviewNodes((prev) =>
      prev.map((n) =>
        n.localId === localId
          ? {
              ...n,
              assigneeUserId: user ? user.userId : null,
              assigneeName: user ? user.name : '',
            }
          : n,
      ),
    );
  };

  const removeNode = (localId: string, role: PlmEcrReviewRole) => {
    if (isNodeLocked(role)) return;
    setReviewNodes((prev) => prev.filter((n) => n.localId !== localId));
  };

  const addCustomNode = () => {
    const cleanId = newNodeUserId.trim();
    const user = cleanId ? knownUsers[cleanId] : undefined;
    if (!user) return;
    const roleLabel =
      REVIEW_ROLE_OPTIONS.find((r) => r.value === newNodeRole)?.label ?? '确认人员';
    setReviewNodes((prev) => [
      ...prev,
      {
        localId: `node_${Date.now()}_${prev.length}`,
        role: newNodeRole,
        roleLabel,
        assigneeName: user.name,
        assigneeUserId: user.userId,
        required: true,
      },
    ]);
    setNewNodeUserId('');
  };

  const formatUserLabel = (user: DirectoryUserOption, pool: DirectoryUserOption[]) => {
    const sameNameCount = pool.filter((u) => u.name === user.name).length;
    return sameNameCount > 1 ? `${user.name} (ID: ${user.userId})` : user.name;
  };

  const getUserSelectOptions = (selectedUserId: string | null | undefined, placeholder: string) => {
    const pool: DirectoryUserOption[] = [...empOptions];
    const cleanSelected = selectedUserId?.trim();
    if (cleanSelected && !pool.some((u) => u.userId === cleanSelected) && knownUsers[cleanSelected]) {
      pool.unshift(knownUsers[cleanSelected]!);
    }
    return [
      { value: '', label: pool.length > 0 ? placeholder : '暂无可选系统账号' },
      ...pool.map((u) => ({ value: u.userId, label: formatUserLabel(u, pool) })),
    ];
  };

  const toggleNotifyDept = (dept: string) => {
    setNotifyDepartments((prev) =>
      prev.includes(dept) ? prev.filter((d) => d !== dept) : [...prev, dept],
    );
  };

  const submitForm = async (submitImmediately: boolean) => {
    if (!title.trim()) {
      setErrorMsg('请填写变更概要标题');
      return;
    }
    if (selectedMaterials.length === 0) {
      setErrorMsg('请至少添加 1 个关联料号');
      return;
    }
    const dqeNode = reviewNodes.find((n) => n.role === 'dqe');
    if (submitImmediately && (!dqeNode || !dqeNode.assigneeName.trim() || !dqeNode.assigneeUserId?.trim())) {
      setErrorMsg('质量人员 (DQE) 为强制必复核节点，请从员工目录选择绑定账号后再提交发起会签');
      return;
    }
    if (submitImmediately && involvesCertification) {
      const pmNode = reviewNodes.find((n) => n.role === 'product_manager');
      const pjmNode = reviewNodes.find((n) => n.role === 'project_manager');
      if (
        !pmNode?.assigneeName.trim() ||
        !pmNode?.assigneeUserId?.trim() ||
        !pjmNode?.assigneeName.trim() ||
        !pjmNode?.assigneeUserId?.trim()
      ) {
        setErrorMsg('涉及认证变更时必须从员工目录选择产品经理与项目经理确认人后再提交发起会签');
        return;
      }
    }
    if (submitImmediately && reviewNodes.some((n) => !n.assigneeUserId?.trim())) {
      setErrorMsg('所有会签确认人必须从员工目录中选择以绑定系统账号，不支持仅手填姓名');
      return;
    }
    setErrorMsg(null);
    try {
      await onSubmit({
        formMode: 'jl_qa_005',
        title: title.trim(),
        ...(changeScope && { changeScope }),
        reasonType,
        applyDate: applyDate.trim() || today,
        projectName: projectName.trim() || undefined,
        productModel: productModel.trim() || undefined,
        beforeChangeDesc: beforeChangeDesc.trim() || undefined,
        afterChangePlan: afterChangePlan.trim() || undefined,
        targetMaterials: selectedMaterials,
        rohsCompliant,
        rdTestResult: rdTestResult.trim() || undefined,
        qaTestResult: qaTestResult.trim() || undefined,
        pilotRunQty: Number(pilotRunQty) || 0,
        inventoryPlan: {
          currentStock: Number(currentStock) || 0,
          inTransitPo: Number(inTransitPo) || 0,
          supplierWip: Number(supplierWip) || 0,
          disposition: disposition.trim() || null,
        },
        involvesCertification,
        notifyDepartments,
        reviewNodes: reviewNodes.map(({ localId: _id, ...rest }) => rest),
        submitImmediately,
      });
    } catch (err) {
      setErrorMsg(errorText(err, '提交设计变更评审单失败'));
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitForm(true);
  };

  return (
    <form
      onSubmit={handleFormSubmit}
      data-plm-new-ecr-form="true"
      className="w-full max-w-[640px] overflow-x-hidden"
      style={{
        padding: 24,
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
    >
      {errorMsg && <div className="cs-alert cs-alert--danger">{errorMsg}</div>}

      {/* Segment 1: Basic Info */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>1. 基础信息</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
          <div className="plm-field">
            <label htmlFor="plmEcrApplyDate">申请日期</label>
            <input
              id="plmEcrApplyDate"
              className="plm-input"
              type="date"
              value={applyDate}
              onChange={(e) => setApplyDate(e.target.value)}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="rdChangeScope">变更范围</label>
            <RdSelect id="rdChangeScope" value={changeScope} onValueChange={setChangeScope}
              options={[{ value: '', label: '未指定' }, ...scopes.choices([])]} />
          </div>
          <div className="plm-field">
            <label htmlFor="plmNewEcrReason">变更动因</label>
            <RdSelect
              id="plmNewEcrReason"
              className="cs-select"
              style={{ width: '100%' }}
              value={reasonType}
              onValueChange={(v) => setReasonType(v as PlmEcrReasonType)}
              options={ECR_REASON_TYPES.map((r) => ({ value: r, label: r }))}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmEcrProjectName">项目名称</label>
            <input
              id="plmEcrProjectName"
              className="plm-input"
              type="text"
              placeholder="例如：声学成像仪新一代平台"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmEcrProductModel">产品型号</label>
            <input
              id="plmEcrProductModel"
              className="plm-input"
              type="text"
              placeholder="例如：SW-PRO-200"
              value={productModel}
              onChange={(e) => setProductModel(e.target.value)}
            />
          </div>
        </div>
        <div className="plm-field" style={{ marginTop: 10 }}>
          <label htmlFor="plmNewEcrTitle">变更概要标题</label>
          <input
            id="plmNewEcrTitle"
            className="plm-input"
            type="text"
            required
            placeholder="简述设计变更核心内容"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
      </div>

      {/* Segment 2: Change Content & Target Materials + RoHS */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>2. 变更内容与关联料号</div>
        <div className="plm-field">
          <label htmlFor="plmEcrBeforeDesc">变更前描述</label>
          <Textarea
            id="plmEcrBeforeDesc"
            className="plm-textarea"
            rows={2}
            placeholder="描述现有设计状态、问题或瓶颈"
            value={beforeChangeDesc}
            onChange={(e) => setBeforeChangeDesc(e.target.value)}
          />
        </div>
        <div className="plm-field" style={{ marginTop: 8 }}>
          <label htmlFor="plmEcrAfterPlan">变更后方案</label>
          <Textarea
            id="plmEcrAfterPlan"
            className="plm-textarea"
            rows={2}
            placeholder="描述变更后的技术方案、替代规格及图纸版本要求"
            value={afterChangePlan}
            onChange={(e) => setAfterChangePlan(e.target.value)}
          />
        </div>
        <div className="plm-field" style={{ marginTop: 8 }}>
          <label htmlFor="plmNewEcrSapSearch">关联料号（支持检索添加或逗号分隔批量输入）</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              id="plmNewEcrSapSearch"
              className="plm-input"
              style={{ minWidth: 0, flex: '1 1 0%' }}
              type="text"
              placeholder="输入 SAP 料号（可逗号分隔多个）…"
              value={sapQuery}
              onChange={(e) => setSapQuery(e.target.value)}
            />
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
              disabled={!sapQuery.trim()}
              onClick={() => addMaterials(sapQuery)}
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
                  onClick={() => addMaterials(p.sap)}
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
        <label className="cs-switch-wrap" style={{ marginTop: 10 }}>
          <Checkbox
            checked={rohsCompliant}
            onCheckedChange={(next) => setRohsCompliant(next === true)}
          />
          <span>SQE RoHS 环保合规确认（已核验变更物料符合 RoHS 指令要求）</span>
        </label>
      </div>

      {/* Segment 3: Test Results & Pilot Run */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>3. 测试内容及结果</div>
        <div className="plm-field">
          <label htmlFor="plmEcrRdTest">研发测试内容及结果</label>
          <Textarea
            id="plmEcrRdTest"
            className="plm-textarea"
            rows={2}
            placeholder="填写研发样机验证项目、数据与结论"
            value={rdTestResult}
            onChange={(e) => setRdTestResult(e.target.value)}
          />
        </div>
        <div className="plm-field" style={{ marginTop: 8 }}>
          <label htmlFor="plmEcrQaTest">测试组测试内容及结果</label>
          <Textarea
            id="plmEcrQaTest"
            className="plm-textarea"
            rows={2}
            placeholder="填写可靠性、环境、声学或整机测试结论"
            value={qaTestResult}
            onChange={(e) => setQaTestResult(e.target.value)}
          />
        </div>
        <div className="plm-field" style={{ marginTop: 8, maxWidth: 220 }}>
          <label htmlFor="plmEcrPilotQty">工程试跑台数</label>
          <input
            id="plmEcrPilotQty"
            className="plm-input"
            type="number"
            min="0"
            value={pilotRunQty}
            onChange={(e) => setPilotRunQty(e.target.value)}
          />
        </div>
      </div>

      {/* Segment 4: Inventory & Certification Switch */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>4. 库存与在途处理及认证变更</div>
        <div className="plm-grid-3">
          <div className="plm-field">
            <label htmlFor="plmEcrStockCur">现有库存</label>
            <input
              id="plmEcrStockCur"
              className="plm-input"
              type="number"
              min="0"
              value={currentStock}
              onChange={(e) => setCurrentStock(e.target.value)}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmEcrStockPo">在途 PO</label>
            <input
              id="plmEcrStockPo"
              className="plm-input"
              type="number"
              min="0"
              value={inTransitPo}
              onChange={(e) => setInTransitPo(e.target.value)}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmEcrStockWip">供应商投产数</label>
            <input
              id="plmEcrStockWip"
              className="plm-input"
              type="number"
              min="0"
              value={supplierWip}
              onChange={(e) => setSupplierWip(e.target.value)}
            />
          </div>
        </div>
        <div className="plm-field" style={{ marginTop: 8 }}>
          <label htmlFor="plmEcrDisposition">处理方式</label>
          <input
            id="plmEcrDisposition"
            className="plm-input"
            type="text"
            value={disposition}
            onChange={(e) => setDisposition(e.target.value)}
          />
        </div>
        <label className="cs-switch-wrap" style={{ marginTop: 10 }} data-plm-cert-switch="true">
          <Checkbox
            checked={involvesCertification}
            onCheckedChange={(next) => setInvolvesCertification(next === true)}
          />
          <span>涉及认证变更（勾选后自动强制锁定加签：质量人员 DQE + 产品经理 + 项目经理）</span>
        </label>
      </div>

      {/* Segment 5: Countersignature Reviewers */}
      <div style={CARD_BOX_STYLE} data-plm-review-nodes-editor="true">
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>5. 会签确认人员</div>
        <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginBottom: 10 }}>
          质量人员 (DQE) 强制必复核且不可移除；勾选涉及认证变更时自动锁定产品经理与项目经理。
        </div>

        {/* Employee directory sanitized search helper */}
        <div className="plm-field" style={{ marginBottom: 10 }}>
          <label htmlFor="plmEmpSearch">员工目录脱敏搜索（零 PII）</label>
          <input
            id="plmEmpSearch"
            className="plm-input"
            type="text"
            placeholder="输入姓名关键词筛选员工目录…"
            value={empQuery}
            onChange={(e) => setEmpQuery(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {reviewNodes.map((node) => {
            const locked = isNodeLocked(node.role);
            return (
              <div
                key={node.localId}
                data-plm-draft-node-role={node.role}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(120px, 148px) minmax(180px, 1fr) auto',
                  gap: 10,
                  alignItems: 'center',
                  padding: '8px 10px',
                  border: '1px solid var(--sw-border)',
                  borderRadius: 8,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 500, minWidth: 0 }}>
                  {node.roleLabel}
                  {locked && (
                    <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                      {node.role === 'dqe' ? '强制必复核' : '认证强制加签'}
                    </div>
                  )}
                </div>
                <RdSelect
                  aria-label={`选择${node.roleLabel}确认人`}
                  className="cs-select"
                  style={{ minWidth: 0, width: '100%' }}
                  value={node.assigneeUserId ?? ''}
                  onValueChange={(uid) => updateNodeAssigneeByUserId(node.localId, uid)}
                  options={getUserSelectOptions(
                    node.assigneeUserId,
                    `请选择${node.roleLabel}（绑定账号）`,
                  )}
                />
                {locked ? (
                  <span className="cs-badge shrink-0 whitespace-nowrap" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                    锁定
                  </span>
                ) : (
                  <button
                    type="button"
                    className="cs-btn cs-btn--secondary plm-btn-xs"
                    style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                    onClick={() => removeNode(node.localId, node.role)}
                  >
                    移除
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <RdSelect
            aria-label="新增会签角色"
            className="cs-select"
            style={{ width: 156, flex: '0 0 auto' }}
            value={newNodeRole}
            onValueChange={(v) => setNewNodeRole(v as PlmEcrReviewRole)}
            options={REVIEW_ROLE_OPTIONS}
          />
          <RdSelect
            aria-label="选择新增确认人"
            className="cs-select"
            style={{ flex: '1 1 160px', minWidth: 160 }}
            value={newNodeUserId}
            onValueChange={setNewNodeUserId}
            options={getUserSelectOptions(newNodeUserId, '选择确认人（绑定账号）')}
          />
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
            disabled={!newNodeUserId.trim()}
            onClick={addCustomNode}
          >
            + 添加确认人
          </button>
        </div>
      </div>

      {/* Segment 6: Notify Departments Multi-select */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>6. 通告部门多选</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {ECR_DEFAULT_NOTIFY_DEPARTMENTS.map((dept) => {
            const active = notifyDepartments.includes(dept);
            return (
              <button
                key={dept}
                type="button"
                onClick={() => toggleNotifyDept(dept)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 999,
                  fontSize: 12,
                  border: active ? '1px solid var(--sw-accent)' : '1px solid var(--sw-border)',
                  background: active ? 'var(--sw-muted-surface)' : 'var(--sw-surface)',
                  color: 'var(--sw-text)',
                  cursor: 'pointer',
                }}
              >
                {active ? '✓ ' : ''}
                {dept}
              </button>
            );
          })}
        </div>
      </div>

      {/* Footer Actions */}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', paddingTop: 4 }}>
        <button
          type="button"
          className="cs-btn cs-btn--secondary"
          disabled={submitting}
          onClick={onCancel}
        >
          取消
        </button>
        <button
          type="button"
          className="cs-btn cs-btn--secondary"
          disabled={submitting}
          data-plm-save-ecr-draft="true"
          onClick={() => void submitForm(false)}
        >
          保存草稿
        </button>
        <button
          type="submit"
          className="cs-btn cs-btn--primary"
          disabled={submitting}
          data-plm-submit-ecr="true"
        >
          {submitting ? '提交中…' : '提交发起会签'}
        </button>
      </div>
    </form>
  );
}
