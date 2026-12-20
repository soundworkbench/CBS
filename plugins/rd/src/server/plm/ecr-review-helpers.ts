import type {
  PlmEcr,
  PlmEcrFeishuCard,
  PlmEcrNotifyDeptMapping,
  PlmEcrNotifyPreviewResponse,
  PlmEcrReviewNode,
  PlmEcrReviewNodeInput,
  PlmEcrReviewRole,
} from '../../shared/plm/index';
import { PlmServiceError } from './common';

export const ECR_REVIEW_ROLE_LABELS: Readonly<Record<PlmEcrReviewRole, string>> = Object.freeze({
  dqe: '质量人员 (DQE)',
  product_manager: '产品经理',
  project_manager: '项目经理',
  rd_lead: '研发负责人',
  sqe: 'SQE 环保合规',
  mfg_eng: '工程/工艺',
  qa_test: '测试组',
  custom: '确认人员',
});

export { ECR_DEFAULT_NOTIFY_DEPARTMENTS } from '../../shared/plm/ecr-departments';

const DEPT_GROUP_MAP: Readonly<Record<string, { groupName: string; channelTag: string }>> = Object.freeze({
  研发部: { groupName: '研发工程变更通告群', channelTag: 'ecn-notify-rd' },
  '质量部 (DQE/SQE)': { groupName: '质量与环保合规通告群', channelTag: 'ecn-notify-qa' },
  测试部: { groupName: '测试验证与认证通告群', channelTag: 'ecn-notify-test' },
  生产制造部: { groupName: '产线工艺与制造切换群', channelTag: 'ecn-notify-mfg' },
  '供应链/采购部': { groupName: '供应链与在途 PO 协同群', channelTag: 'ecn-notify-scm' },
  '计划物控部 (PMC)': { groupName: '库存处置与物控切换群', channelTag: 'ecn-notify-pmc' },
  产品管理部: { groupName: '产品线变更评审通告群', channelTag: 'ecn-notify-pm' },
  '项目管理部 (PMO)': { groupName: 'PMO 项目变更跟踪群', channelTag: 'ecn-notify-pmo' },
  售后与客户服务部: { groupName: '售后备件与客户通告群', channelTag: 'ecn-notify-cs' },
});

export function isEcnAutoNotifyEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return String(env.RD_ECN_AUTO_NOTIFY_ENABLED ?? '').trim().toLowerCase() === 'true';
}

const PLACEHOLDER_ASSIGNEE_PREFIX = '待指派';

export function isValidAssigneeName(name: string | null | undefined): boolean {
  const trimmed = (name ?? '').trim();
  return trimmed.length > 0 && !trimmed.startsWith(PLACEHOLDER_ASSIGNEE_PREFIX);
}

export function isValidAssigneeUserId(userId: string | null | undefined): boolean {
  return typeof userId === 'string' && userId.trim().length > 0;
}

export function normalizeTargetMaterials(raw: string[] | string | undefined | null): string[] {
  if (!raw) return [];
  const pieces = Array.isArray(raw)
    ? raw.flatMap((entry) => String(entry).split(/[,，;\n]+/))
    : String(raw).split(/[,，;\n]+/);
  const cleaned = pieces.map((s) => s.trim()).filter(Boolean);
  return Array.from(new Set(cleaned));
}

export function normalizeAndValidateReviewNodes(
  inputNodes: PlmEcrReviewNodeInput[] | undefined,
  options: {
    involvesCertification: boolean;
    requireDqeAssignee: boolean;
    applicantUserId?: string | null;
    submittedByUserId?: string | null;
    existingNodes?: PlmEcrReviewNode[];
  },
): PlmEcrReviewNode[] {
  const { involvesCertification, requireDqeAssignee, applicantUserId, submittedByUserId } = options;
  const rawList = Array.isArray(inputNodes) ? inputNodes : [];

  const normalized: PlmEcrReviewNode[] = [];
  const usedIds = new Set<string>();

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i]!;
    const role = item.role;
    const baseId = item.nodeId?.trim() || `node_${role}_${i + 1}`;
    let nodeId = baseId;
    let suffix = 2;
    while (usedIds.has(nodeId)) {
      nodeId = `${baseId}_${suffix++}`;
    }
    usedIds.add(nodeId);

    const isDqe = role === 'dqe';
    const isCertMandatory =
      involvesCertification && (role === 'dqe' || role === 'product_manager' || role === 'project_manager');

    let lockedReason: string | null = null;
    if (isDqe && involvesCertification) {
      lockedReason = '质量人员 (DQE) 强制必复核 · 涉及认证变更';
    } else if (isDqe) {
      lockedReason = '质量人员 (DQE) 强制必复核';
    } else if (isCertMandatory) {
      lockedReason = '涉及认证变更强制加签';
    }

    normalized.push({
      nodeId,
      role,
      roleLabel: item.roleLabel?.trim() || ECR_REVIEW_ROLE_LABELS[role] || '确认人员',
      assigneeName: item.assigneeName.trim(),
      assigneeMemberKey: item.assigneeMemberKey ?? null,
      assigneeUserId: item.assigneeUserId?.trim() || null,
      required: isDqe || isCertMandatory ? true : item.required !== false,
      lockedReason,
      status: 'pending',
      comment: null,
      signedAt: null,
      signedBy: null,
      signedByUserId: null,
    });
  }

  // Hard rule 1: DQE mandatory review cannot be removed
  const dqeNodes = normalized.filter((n) => n.role === 'dqe');
  const hasValidDqe = dqeNodes.some((n) => isValidAssigneeName(n.assigneeName));
  if (requireDqeAssignee && !hasValidDqe) {
    throw new PlmServiceError(
      'DQE_REVIEWER_REQUIRED',
      422,
      '质量人员 (DQE) 为强制必复核节点，不可移除且必须指定真实确认人',
      { requiredRole: 'dqe' },
    );
  }

  // Hard rule 2: involvesCertification enforces DQE + Product Manager + Project Manager
  if (involvesCertification) {
    const mandatoryCertRoles: PlmEcrReviewRole[] = ['dqe', 'product_manager', 'project_manager'];

    if (requireDqeAssignee) {
      const missingRoles = mandatoryCertRoles.filter(
        (role) => !normalized.some((n) => n.role === role && isValidAssigneeName(n.assigneeName)),
      );
      if (missingRoles.length > 0) {
        const missingLabels = missingRoles.map((r) => ECR_REVIEW_ROLE_LABELS[r]);
        throw new PlmServiceError(
          'CERT_REVIEWER_REQUIRED',
          422,
          `涉及认证变更必须同时指定质量人员 (DQE)、产品经理和项目经理真实确认人，缺失：${missingLabels.join('、')}`,
          { missingRoles },
        );
      }
    }

    for (const role of mandatoryCertRoles) {
      const existing = normalized.find((n) => n.role === role);
      const lockedReason =
        role === 'dqe'
          ? '质量人员 (DQE) 强制必复核 · 涉及认证变更'
          : '涉及认证变更强制加签';
      if (!existing) {
        let nodeId = `node_${role}_cert`;
        let suffix = 2;
        while (usedIds.has(nodeId)) {
          nodeId = `node_${role}_cert_${suffix++}`;
        }
        usedIds.add(nodeId);
        normalized.push({
          nodeId,
          role,
          roleLabel: ECR_REVIEW_ROLE_LABELS[role],
          assigneeName: '',
          assigneeUserId: null,
          required: true,
          lockedReason,
          status: 'pending',
          comment: null,
          signedAt: null,
          signedBy: null,
          signedByUserId: null,
        });
      } else {
        existing.required = true;
        existing.lockedReason = lockedReason;
      }
    }
  }

  if (requireDqeAssignee) {
    // Hard rule 3: The service resolves directory keys and host accounts before normalization.
    const unboundNodes = normalized.filter(
      (n) => !isValidAssigneeName(n.assigneeName) || (!n.assigneeMemberKey && !isValidAssigneeUserId(n.assigneeUserId)),
    );
    if (unboundNodes.length > 0) {
      const missingLabels = unboundNodes.map((n) => n.roleLabel).join('、');
      throw new PlmServiceError(
        'REVIEW_NODE_USER_ID_REQUIRED',
        422,
        `请从员工目录选择有效会签确认人，以下节点尚未指派：${missingLabels}`,
        { nodeIds: unboundNodes.map((n) => n.nodeId) },
      );
    }

    // Hard rule 4: Separation of Duties (SoD) - neither applicant nor submitter can be assigned as reviewer
    const cleanApplicantId = applicantUserId?.trim() || null;
    const cleanSubmitterId = submittedByUserId?.trim() || null;
    const blockedUserIds = Array.from(
      new Set([cleanApplicantId, cleanSubmitterId].filter((id): id is string => Boolean(id))),
    );
    if (blockedUserIds.length > 0) {
      const selfAssigned = normalized.find(
        (n) => Boolean(n.assigneeUserId?.trim() && blockedUserIds.includes(n.assigneeUserId.trim())),
      );
      if (selfAssigned) {
        const isSubmitter =
          Boolean(cleanSubmitterId) &&
          selfAssigned.assigneeUserId?.trim() === cleanSubmitterId &&
          selfAssigned.assigneeUserId?.trim() !== cleanApplicantId;
        throw new PlmServiceError(
          'SOD_VIOLATION',
          403,
          isSubmitter
            ? `职责分离（SoD）约束：实际提交人不可将自己指定为会签节点「${selfAssigned.roleLabel}」的确认人`
            : `职责分离（SoD）约束：申请人不可将自己指定为会签节点「${selfAssigned.roleLabel}」的确认人`,
          {
            nodeId: selfAssigned.nodeId,
            role: selfAssigned.role,
            applicantUserId: cleanApplicantId,
            submittedByUserId: cleanSubmitterId,
          },
        );
      }
    }
  }

  return normalized;
}

export function buildEcrNotifyPreview(
  ecr: PlmEcr,
  options: {
    departments?: string[];
    env?: Record<string, string | undefined>;
  } = {},
): PlmEcrNotifyPreviewResponse {
  const autoNotifyEnabled = isEcnAutoNotifyEnabled(options.env);
  const isHistoricalImport = Boolean(ecr.isHistoricalImport);
  const departments = Array.from(
    new Set(
      (options.departments && options.departments.length > 0
        ? options.departments
        : ecr.notifyDepartments ?? []
      )
        .map((d) => d.trim())
        .filter(Boolean),
    ),
  );
  const effectiveDepts = departments.length > 0 ? departments : ['研发部', '质量部 (DQE/SQE)'];
  const deepLink = `/plm/plm/ecn?subTab=ecr&ecrNo=${encodeURIComponent(ecr.ecrNo)}`;

  const deliveryMode: PlmEcrNotifyDeptMapping['deliveryMode'] = isHistoricalImport
    ? 'live_disabled'
    : autoNotifyEnabled
      ? 'live_enabled'
      : 'dry_run';

  const departmentMappings: PlmEcrNotifyDeptMapping[] = effectiveDepts.map((dept) => {
    const mapped = DEPT_GROUP_MAP[dept] ?? {
      groupName: `${dept}变更通告接收组`,
      channelTag: `ecn-notify-dept`,
    };
    return {
      department: dept,
      groupName: mapped.groupName,
      channelTag: mapped.channelTag,
      deliveryMode,
    };
  });

  const nodes = ecr.reviewNodes ?? [];
  const approvedCount = nodes.filter((n) => n.status === 'approved').length;
  const signoffSummary =
    nodes.length > 0
      ? `${approvedCount}/${nodes.length} 已同意（${nodes.map((n) => `${n.roleLabel}:${n.assigneeName}`).join(' / ')}）`
      : `评估结论：${ecr.evaluator ?? '待评估'}`;

  const inv = ecr.inventoryPlan;
  const invSummary = inv
    ? `现有库存 ${inv.currentStock ?? 0} / 在途 PO ${inv.inTransitPo ?? 0} / 供应商投产 ${inv.supplierWip ?? 0} · ${inv.disposition || '按评审方案处理'}`
    : '未填写库存与在途处理方案';

  const displayNo = ecr.originalEcrNo ?? ecr.ecrNo;
  const feishuCard: PlmEcrFeishuCard = {
    template: ecr.involvesCertification ? 'orange' : 'purple',
    title: `[设计变更通告] ${displayNo} · ${ecr.title}`,
    subtitle: `《设计变更评审单 (JL-QA-005 V1.5)》${ecr.involvesCertification ? ' · 涉及认证变更' : ''}`,
    fields: [
      { label: '变更编号', value: displayNo },
      { label: '申请人 / 日期', value: `${ecr.applicant || '未填写'} · ${ecr.applyDate || ecr.createdAt.slice(0, 10)}` },
      { label: '项目 / 产品型号', value: `${ecr.projectName || '—'} / ${ecr.productModel || '—'}` },
      { label: '关联料号', value: ecr.targetMaterials.join(', ') || '—' },
      { label: 'RoHS 环保合规', value: ecr.rohsCompliant ? 'SQE 已确认符合 RoHS' : '待确认 / 不涉及' },
      { label: '涉及认证变更', value: ecr.involvesCertification ? '是（已加签 DQE/产品/项目经理）' : '否' },
      { label: '会签结果', value: signoffSummary },
      { label: '库存与在途处置', value: invSummary },
      { label: '通告部门', value: effectiveDepts.join('、') },
    ],
    deepLink,
    buttonText: '查看单条变更评审详情',
  };

  const safetyNotice = isHistoricalImport
    ? '该记录为历史导入归档数据（is_historical_import=true），系统永久阻断外部飞书通告发信。'
    : autoNotifyEnabled
      ? '自动发信开关（RD_ECN_AUTO_NOTIFY_ENABLED）已开启，可执行受控通告分发。'
      : '自动发信开关默认关闭（RD_ECN_AUTO_NOTIFY_ENABLED=false），当前仅允许预演卡片组装与「标记已通知」归档，绝不触发外部飞书发信。';

  return {
    ok: true,
    ecrNo: ecr.ecrNo,
    status: ecr.status,
    notifyStatus: ecr.notifyStatus ?? 'unnotified',
    autoNotifyEnabled,
    isHistoricalImport,
    safetyNotice,
    deepLink,
    departmentMappings,
    feishuCard,
  };
}
