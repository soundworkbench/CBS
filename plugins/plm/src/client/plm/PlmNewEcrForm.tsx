import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { ApplicantField } from './EcrApplicantField';
import { useDictionary } from '../admin-config/runtime';
import { ECR_DEFAULT_NOTIFY_DEPARTMENTS } from '../../shared/plm/ecr-departments.js';
import { errorText } from '../api/feedback';
import { Checkbox, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useState, type FormEvent } from 'react';
import { fetchPlmParts, fetchPlmWhereUsed, searchPlmEmployeeDirectory } from './plmApi.js';
import type {
  PlmDirectoryMember,
  PlmEcr,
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

// ==================== New ECR Form Drawer (JL-QA-005 V1.5) ====================

export interface PlmNewEcrFormProps {
  parts: PlmPart[];
  initialEcr?: PlmEcr;
  submitting?: boolean;
  onSubmit: (input: PlmEcrCreateInput) => Promise<void>;
  onCancel: () => void;
}

const DEFAULT_NOTIFY_DEPTS = ['研发部', '质量部 (DQE/SQE)', '生产制造部'];
const DEFAULT_DISPOSITION = '现有库存自然消耗，新批次按变更后方案切换';

interface DraftReviewNode extends PlmEcrReviewNodeInput {
  localId: string;
  selection?: PlmDirectoryMember;
}

function buildInitialReviewNodes(ecr?: PlmEcr): DraftReviewNode[] {
  const existing = ecr?.reviewNodes ?? [];
  const mapped: DraftReviewNode[] = existing.map((n, idx) => {
    const name = n.assigneeName ?? '';
    const memberKey = n.assigneeMemberKey ?? null;
    const userId = n.assigneeUserId ?? null;
    return {
      localId: n.nodeId || `node_${n.role}_${idx + 1}`,
      nodeId: n.nodeId,
      role: n.role,
      roleLabel: n.roleLabel,
      assigneeName: name,
      assigneeMemberKey: memberKey,
      assigneeUserId: userId,
      required: n.required,
      selection: name && (memberKey || userId)
        ? { name, memberKey, userId, departmentName: '' }
        : undefined,
    };
  });
  if (!mapped.some((n) => n.role === 'dqe')) {
    mapped.unshift({
      localId: 'dqe_locked',
      role: 'dqe',
      roleLabel: '质量人员 (DQE)',
      assigneeName: '',
      assigneeUserId: null,
      required: true,
    });
  }
  return mapped;
}

function optionKey(member: PlmDirectoryMember) {
  return member.memberKey ? 'member:' + member.memberKey : member.userId ?? '';
}

function useDirectorySearch(query: string | null) {
  const [result, setResult] = useState<{ query: string; items: PlmDirectoryMember[]; error?: boolean }>();
  useEffect(() => {
    if (query === null) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchPlmEmployeeDirectory(query, 50)
        .then(({ items }) => {
          if (!cancelled) setResult({ query, items: items.filter(optionKey) });
        })
        .catch(() => {
          if (!cancelled) setResult({ query, items: [], error: true });
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);
  return result?.query === query ? result : undefined;
}

function ReviewerPicker({ label, initial, selected, onChange }: {
  label: string;
  initial: ReturnType<typeof useDirectorySearch>;
  selected?: PlmDirectoryMember;
  onChange: (member?: PlmDirectoryMember) => void;
}) {
  const [query, setQuery] = useState('');
  const search = useDirectorySearch(query.trim() || null);
  const result = query.trim() ? search : initial;
  const value = selected ? optionKey(selected) : '';
  const items = [...(result?.items ?? [])];
  if (selected && !items.some(m => optionKey(m) === value)) items.unshift(selected);
  const placeholder = !result ? '正在查询…' : result.error ? '目录查询失败，请重试'
    : !result.items.length ? '未找到匹配的成员' : '请选择确认人';
  return (
    <div style={{ minWidth: 0, flex: '1 1 180px', display: 'grid', gap: 4 }}>
      <input className="plm-input" aria-label={`搜索${label}`} placeholder="按姓名或部门搜索"
        maxLength={80} value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
      <RdSelect aria-label={`选择${label}`} className="cs-select" style={{ minWidth: 0, width: '100%' }}
        value={value} onValueChange={key => onChange(items.find(m => optionKey(m) === key))}
        options={[
          { value: '', label: placeholder },
          ...items.map(m => {
            const duplicate = items.some(other => other !== m && other.name === m.name &&
              other.departmentName === m.departmentName);
            const suffix = duplicate ? `（${m.memberKey?.slice(-6) ?? m.userId}）` : '';
            return { value: optionKey(m), label: `${m.name} · ${m.departmentName || '站内账号'}${suffix}` };
          }),
        ]} />
    </div>
  );
}

function reviewerFields(member?: PlmDirectoryMember) {
  return {
    assigneeName: member?.name ?? '',
    assigneeMemberKey: member?.memberKey ?? null,
    assigneeUserId: member?.userId ?? null,
  };
}

function hasReviewer(node?: DraftReviewNode) {
  return !!(node?.assigneeName && (node.assigneeMemberKey || node.assigneeUserId));
}

export function PlmNewEcrFormContent({
  parts,
  initialEcr,
  submitting = false,
  onSubmit,
  onCancel,
}: PlmNewEcrFormProps) {
  const today = new Date().toISOString().slice(0, 10);
  const { displayName } = useWorkbenchCapabilities();
  const [applicantInput, setApplicantInput] = useState<string>();
  const applicantName = applicantInput ?? initialEcr?.applicant ?? displayName ?? '';
  const [applyDate, setApplyDate] = useState(
    () => initialEcr?.applyDate || initialEcr?.createdAt?.slice(0, 10) || today,
  );
  const [projectName, setProjectName] = useState(() => initialEcr?.projectName ?? '');
  const [productModel, setProductModel] = useState(() => initialEcr?.productModel ?? '');
  const [title, setTitle] = useState(() => initialEcr?.title ?? '');
  const scopes = useDictionary('change_scope');
  const [changeScope, setChangeScope] = useState(() => initialEcr?.changeScope ?? '');
  const [reasonType, setReasonType] = useState<PlmEcrReasonType>(
    () => initialEcr?.reasonType ?? '品质整改',
  );
  const [beforeChangeDesc, setBeforeChangeDesc] = useState(
    () => initialEcr?.beforeChangeDesc ?? '',
  );
  const [afterChangePlan, setAfterChangePlan] = useState(() => initialEcr?.afterChangePlan ?? '');
  const [selectedMaterials, setSelectedMaterials] = useState<string[]>(() =>
    initialEcr ? [...(initialEcr.targetMaterials ?? [])] : parts[0]?.sap ? [parts[0].sap] : [],
  );
  const [sapQuery, setSapQuery] = useState('');
  const [sapSuggestions, setSapSuggestions] = useState<PlmPart[]>([]);
  const [whereUsedMap, setWhereUsedMap] = useState<Record<string, PlmWhereUsedResult>>({});
  const [rohsCompliant, setRohsCompliant] = useState(() => Boolean(initialEcr?.rohsCompliant));
  const [rdTestResult, setRdTestResult] = useState(() => initialEcr?.rdTestResult ?? '');
  const [qaTestResult, setQaTestResult] = useState(() => initialEcr?.qaTestResult ?? '');
  const [pilotRunQty, setPilotRunQty] = useState(() => String(initialEcr?.pilotRunQty ?? 0));
  const [currentStock, setCurrentStock] = useState(() =>
    String(initialEcr?.inventoryPlan?.currentStock ?? 0),
  );
  const [inTransitPo, setInTransitPo] = useState(() =>
    String(initialEcr?.inventoryPlan?.inTransitPo ?? 0),
  );
  const [supplierWip, setSupplierWip] = useState(() =>
    String(initialEcr?.inventoryPlan?.supplierWip ?? 0),
  );
  const [disposition, setDisposition] = useState(() =>
    initialEcr ? (initialEcr.inventoryPlan?.disposition ?? '') : DEFAULT_DISPOSITION,
  );
  const [involvesCertification, setInvolvesCertification] = useState(() =>
    Boolean(initialEcr?.involvesCertification),
  );

  // Countersignature nodes: DQE always locked!
  const [reviewNodes, setReviewNodes] = useState<DraftReviewNode[]>(() =>
    buildInitialReviewNodes(initialEcr),
  );
  const initialDirectory = useDirectorySearch('');
  const [newReviewer, setNewReviewer] = useState<PlmDirectoryMember>();
  const [newNodeRole, setNewNodeRole] = useState<PlmEcrReviewRole>('rd_lead');

  const [notifyDepartments, setNotifyDepartments] = useState<string[]>(() =>
    initialEcr ? [...(initialEcr.notifyDepartments ?? [])] : [...DEFAULT_NOTIFY_DEPTS],
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!initialEcr) return;
    setApplicantInput(undefined);
    setApplyDate(initialEcr.applyDate || initialEcr.createdAt?.slice(0, 10) || today);
    setProjectName(initialEcr.projectName ?? '');
    setProductModel(initialEcr.productModel ?? '');
    setTitle(initialEcr.title ?? '');
    setChangeScope(initialEcr.changeScope ?? '');
    setReasonType(initialEcr.reasonType ?? '品质整改');
    setBeforeChangeDesc(initialEcr.beforeChangeDesc ?? '');
    setAfterChangePlan(initialEcr.afterChangePlan ?? '');
    setSelectedMaterials([...(initialEcr.targetMaterials ?? [])]);
    setRohsCompliant(Boolean(initialEcr.rohsCompliant));
    setRdTestResult(initialEcr.rdTestResult ?? '');
    setQaTestResult(initialEcr.qaTestResult ?? '');
    setPilotRunQty(String(initialEcr.pilotRunQty ?? 0));
    setCurrentStock(String(initialEcr.inventoryPlan?.currentStock ?? 0));
    setInTransitPo(String(initialEcr.inventoryPlan?.inTransitPo ?? 0));
    setSupplierWip(String(initialEcr.inventoryPlan?.supplierWip ?? 0));
    setDisposition(initialEcr.inventoryPlan?.disposition ?? '');
    setInvolvesCertification(Boolean(initialEcr.involvesCertification));
    setReviewNodes(buildInitialReviewNodes(initialEcr));
    setNotifyDepartments([...(initialEcr.notifyDepartments ?? [])]);
    setErrorMsg(null);
  }, [initialEcr?.ecrNo, initialEcr?.updatedAt]);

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

  const removeNode = (localId: string, role: PlmEcrReviewRole) => {
    if (isNodeLocked(role)) return;
    setReviewNodes((prev) => prev.filter((n) => n.localId !== localId));
  };

  const addCustomNode = () => {
    if (!newReviewer) return;
    const roleLabel =
      REVIEW_ROLE_OPTIONS.find((r) => r.value === newNodeRole)?.label ?? '确认人员';
    setReviewNodes((prev) => [
      ...prev,
      {
        localId: `node_${Date.now()}_${prev.length}`,
        role: newNodeRole,
        roleLabel,
        selection: newReviewer,
        ...reviewerFields(newReviewer),
        required: true,
      },
    ]);
    setNewReviewer(undefined);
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
    if (submitImmediately && !hasReviewer(dqeNode)) {
      setErrorMsg('质量人员 (DQE) 为强制必复核节点，请从员工目录选择确认人后再提交发起会签');
      return;
    }
    if (submitImmediately && involvesCertification) {
      const pmNode = reviewNodes.find((n) => n.role === 'product_manager');
      const pjmNode = reviewNodes.find((n) => n.role === 'project_manager');
      if (!hasReviewer(pmNode) || !hasReviewer(pjmNode)) {
        setErrorMsg('涉及认证变更时必须从员工目录选择产品经理与项目经理确认人后再提交发起会签');
        return;
      }
    }
    if (submitImmediately && reviewNodes.some((n) => !hasReviewer(n))) {
      setErrorMsg('请从员工目录选择所有会签确认人');
      return;
    }
    setErrorMsg(null);
    try {
      await onSubmit({
        formMode: 'jl_qa_005',
        title: title.trim(),
        ...(changeScope && { changeScope }),
        reasonType,
        applicantName: applicantName.trim(),
        applyDate: applyDate.trim() || today,
        projectName: projectName.trim(),
        productModel: productModel.trim(),
        beforeChangeDesc: beforeChangeDesc.trim(),
        afterChangePlan: afterChangePlan.trim(),
        targetMaterials: selectedMaterials,
        rohsCompliant,
        rdTestResult: rdTestResult.trim(),
        qaTestResult: qaTestResult.trim(),
        pilotRunQty: Number(pilotRunQty) || 0,
        inventoryPlan: {
          currentStock: Number(currentStock) || 0,
          inTransitPo: Number(inTransitPo) || 0,
          supplierWip: Number(supplierWip) || 0,
          disposition: disposition.trim() || null,
        },
        involvesCertification,
        notifyDepartments,
        reviewNodes: reviewNodes.map(({ localId: _id, selection: _selection, ...rest }) => rest),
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
      data-plm-ecr-draft-editor={initialEcr?.ecrNo}
      className="w-full max-w-[640px] overflow-x-hidden"
      style={{
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
    >
      {initialEcr && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="cs-badge">草稿</span>
            <strong className="plm-code" style={{ fontSize: 13 }}>
              {initialEcr.originalEcrNo ?? initialEcr.ecrNo}
            </strong>
          </div>
          <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
            可继续编辑全部字段，点击「保存草稿」更新或「提交并发起会签」进入会签流程
          </span>
        </div>
      )}
      {errorMsg && <div className="cs-alert cs-alert--danger">{errorMsg}</div>}

      {/* Segment 1: Basic Info */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 'var(--sw-fs-body, 13px)', marginBottom: 10 }}>1. 基础信息</div>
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
          <ApplicantField value={applicantName} onChange={setApplicantInput} disabled={submitting} />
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
        <div style={{ fontWeight: 600, fontSize: 'var(--sw-fs-body, 13px)', marginBottom: 10 }}>2. 变更内容与关联料号</div>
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
        <div style={{ fontWeight: 600, fontSize: 'var(--sw-fs-body, 13px)', marginBottom: 10 }}>3. 测试内容及结果</div>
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
        <div style={{ fontWeight: 600, fontSize: 'var(--sw-fs-body, 13px)', marginBottom: 10 }}>4. 库存与在途处理及认证变更</div>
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
        <div style={{ fontWeight: 600, fontSize: 'var(--sw-fs-body, 13px)', marginBottom: 6 }}>5. 会签确认人员</div>
        <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginBottom: 10 }}>
          质量人员 (DQE) 强制必复核且不可移除；勾选涉及认证变更时自动锁定产品经理与项目经理。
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
                  gridTemplateColumns: 'minmax(80px, 26%) minmax(0, 1fr) auto',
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
                <ReviewerPicker label={`${node.roleLabel}确认人`} initial={initialDirectory}
                  selected={node.selection}
                  onChange={selection => setReviewNodes(prev => prev.map(n => n.localId === node.localId
                    ? { ...n, selection, ...reviewerFields(selection) } : n))} />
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
          <ReviewerPicker label="新增确认人" initial={initialDirectory}
            selected={newReviewer} onChange={setNewReviewer} />
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
            disabled={!newReviewer}
            onClick={addCustomNode}
          >
            + 添加确认人
          </button>
        </div>
      </div>

      {/* Segment 6: Notify Departments Multi-select */}
      <div style={CARD_BOX_STYLE}>
        <div style={{ fontWeight: 600, fontSize: 'var(--sw-fs-body, 13px)', marginBottom: 10 }}>6. 通告部门多选</div>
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
          {submitting ? '保存中…' : '保存草稿'}
        </button>
        <button
          type="submit"
          className="cs-btn cs-btn--primary"
          disabled={submitting}
          data-plm-submit-ecr="true"
        >
          {submitting ? '提交中…' : initialEcr ? '提交并发起会签' : '提交发起会签'}
        </button>
      </div>
    </form>
  );
}
