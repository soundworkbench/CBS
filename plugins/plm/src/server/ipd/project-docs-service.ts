import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { attachmentId as attachmentIdSchema, upload as uploadSchema } from '../../../../workbench-shell/src/shared/attachments';
import { projectScope } from '../project-scope';
import {
  attachmentDownloadPath, fileDetailsByDeliverable,
  precheckMeta,
  type DeliverablePrecheckMeta,
  type DeliverableAttachmentDetail,
} from './deliverable-attachments';
import {
  IpdServiceError,
  requireCollection,
  toIsoString,
  toPlainRow,
} from './ipd-error';
import {
  DRAFT_REF_PREFIX,
  mapDeliverableRow,
  mapWorkflowNodeRow,
} from './ipd-mappers';
import { loadIpdTemplate } from './pmo-prereview-seed';
import { applyReviewReferences, isLocalOrdinaryNode, projectTemplateKey, resolveNodeDeliverables } from './node-deliverables';
import { hasUploadedContent } from './non-gate-deliverables';

export {
  batchSubmitStageDeliverables,
  previewProjectDeliverable,
  type BatchSubmitSkippedItemDto,
  type BatchSubmitStageResultDto,
  type DeliverablePreviewResponseDto,
} from './project-docs-actions-service';

const SAFE_HTTP_URL_RE = /^https?:\/\/\S+$/i;
const MAX_SINGLE_DOC_CONTENT_CHARS = 50_000;
const MAX_TOTAL_DOC_CONTENT_CHARS = 300_000;

const STAGE_INDEX_ALIASES: Record<string, string[]> = {
  '1': ['charter', '立项', '立项阶段'],
  '2': ['concept', '概念', '概念阶段'],
  '3': ['plan', '计划', '计划阶段'],
  '4': ['develop', '开发', '开发阶段'],
  '5': ['verify', '验证', '验证阶段'],
  '6': ['launch', '发布', '发布阶段'],
};

const ProjectDocsQuerySchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    stage: z.string().trim().min(1).max(80).optional(),
    onlyUploaded: z.boolean().optional(),
    q: z.string().trim().max(200).optional(),
    includeContent: z.boolean().optional(),
  })
  .strict();

export interface ProjectDocAttachmentDto {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
  previewUrl: string;
}

export interface ProjectDocOwnerDto {
  userId: string | null;
  role: string;
}

export interface ProjectDocItemDto extends DeliverablePrecheckMeta {
  referenceTemplate?: import('../../shared/ipd/templateTypes').ReviewReferenceTemplate;
  id: number | string | null;
  projectId: string;
  nodeKey: string;
  nodeCode: string;
  nodeName: string;
  stageKey: string;
  stageLabel: string;
  nodeType: string;
  deliverableName: string;
  artifactKind: string;
  artifactRefId: string;
  isRequired: boolean;
  status: string;
  lastVerifiedStatus: string;
  lockVersion: number;
  hasContent: boolean;
  hasMarkdown: boolean;
  contentLength: number;
  artifactUrl: string | null;
  previewUrl: string | null;
  attachments: ProjectDocAttachmentDto[];
  updatedAt: string | null;
  owner: ProjectDocOwnerDto;
  contentMarkdown?: string | null;
  contentTruncated?: boolean;
}

export interface ProjectDocNodeSummaryDto {
  nodeKey: string;
  nodeCode: string;
  nodeName: string;
  stageKey: string;
  stageLabel: string;
  uploadedCount: number;
  totalCount: number;
  primaryDoc: {
    id: number | string | null;
    deliverableName: string;
    status: string;
    hasContent: boolean;
    updatedAt: string | null;
    previewUrl: string | null;
    attachmentCount: number;
  } | null;
}

export interface ProjectDocsListResultDto {
  project: {
    projectId: string;
    name: string;
    stage: string;
    status: string;
    source: string;
  };
  stages: Array<{
    stageKey: string;
    stageLabel: string;
    nodeCount: number;
    uploadedCount: number;
    totalCount: number;
  }>;
  nodes: Array<{
    nodeKey: string;
    code: string;
    name: string;
    stageKey: string;
    stageLabel: string;
    nodeType: string;
    status: string;
    ownerRole: string;
  }>;
  items: ProjectDocItemDto[];
  total: number;
  byNodeSummary: Record<string, ProjectDocNodeSummaryDto>;
}

export function matchesNodeStage(
  node: { nodeKey: string; stageKey: string; stageLabel: string; preReviewStage?: string | null },
  rawStage: string,
): boolean {
  const q = rawStage.trim().toLowerCase();
  if (!q) return true;
  if (node.stageKey.toLowerCase() === q) return true;
  if (node.stageLabel.trim().toLowerCase() === q) return true;
  if (node.preReviewStage && node.preReviewStage.trim().toLowerCase() === q) return true;
  const stageNumMatch = /^(?:stage[_-]?)?([1-6])$/.exec(q);
  if (stageNumMatch) {
    const idx = stageNumMatch[1];
    if (new RegExp(`^node_${idx}_`, 'i').test(node.nodeKey)) return true;
    const aliases = STAGE_INDEX_ALIASES[idx] ?? [];
    if (aliases.some((a) => a === node.stageKey.toLowerCase() || a === node.stageLabel.trim().toLowerCase())) {
      return true;
    }
  }
  return false;
}

function buildAttachmentDtos(
  projectId: string,
  deliverableId: number | string,
  files: DeliverableAttachmentDetail[],
): ProjectDocAttachmentDto[] {
  const out: ProjectDocAttachmentDto[] = [];
  for (const file of files) {
    if (!attachmentIdSchema.safeParse({ id: file.id }).success) continue;
    if (!uploadSchema.shape.filename.safeParse(file.filename).success) continue;
    out.push({
      id: file.id,
      filename: file.filename,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      downloadUrl: attachmentDownloadPath(file.id, projectId, deliverableId, file.large),
      previewUrl:
        `/api/plmWorkbench:ipdDeliverablePreview?projectId=${encodeURIComponent(projectId)}` +
        `&deliverableId=${encodeURIComponent(String(deliverableId))}` +
        `&attachmentId=${encodeURIComponent(file.id)}`,
    });
  }
  return out;
}

function safeArtifactUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed && SAFE_HTTP_URL_RE.test(trimmed) ? trimmed : null;
}

function cleanRefId(raw: unknown): string {
  const ref = String(raw ?? '').trim();
  return ref.startsWith(DRAFT_REF_PREFIX) ? '' : ref;
}

export const hasDeliverablePayload = hasUploadedContent;

export function listProjectDocs(db: Database, rawInput: unknown) {
  return readProjectDocs(db, rawInput, false);
}

async function readProjectDocs(
  db: Database,
  rawInput: unknown,
  ordinaryOnly: boolean,
): Promise<ProjectDocsListResultDto> {
  const parsed = ProjectDocsQuerySchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `项目文档查询参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
    );
  }
  const { projectId, stage, onlyUploaded = false, q, includeContent = false } = parsed.data;
  await projectScope(db)?.requireProject(projectId);

  const projCol = requireCollection(db, 'rd_projects');
  const nodeCol = requireCollection(db, 'rd_workflow_nodes');
  const delivCol = requireCollection(db, 'rd_node_deliverables');

  const projRow = await projCol.model.findOne({ where: { work_item_id: projectId } });
  const project = toPlainRow(projRow);
  if (!project.work_item_id || project.deleted_at) {
    throw new IpdServiceError('PROJECT_NOT_FOUND', 404, '项目不存在');
  }

  // Bulk-load nodes and deliverables in parallel (zero N+1)
  const [rawNodes, rawDelivs] = await Promise.all([
    nodeCol.model.findAll({ where: { project_work_item_id: projectId }, order: [['id', 'ASC']] }),
    delivCol.model.findAll({ where: { project_work_item_id: projectId }, order: [['id', 'ASC']] }),
  ]);

  const activeNodeRows = rawNodes
    .map(toPlainRow)
    .filter((row) => !row.archived && !row.deleted_at && !row.is_tailored_out);
  const delivRows = rawDelivs.map(toPlainRow);

  // Single bulk query for all active attachments across the project (zero N+1)
  const templateKey = projectTemplateKey(project);
  const [filesMap, template] = await Promise.all([
    fileDetailsByDeliverable(db, delivRows),
    ordinaryOnly ? null : loadIpdTemplate(db, templateKey),
  ]);

  const delivsByNode = new Map<string, Record<string, unknown>[]>();
  for (const row of delivRows) {
    const key = String(row.node_key ?? '');
    const list = delivsByNode.get(key) ?? [];
    list.push(row);
    delivsByNode.set(key, list);
  }

  const keyword = q ? q.trim().toLowerCase() : '';
  let remainingContentBudget = MAX_TOTAL_DOC_CONTENT_CHARS;

  const nodesOut: ProjectDocsListResultDto['nodes'] = [];
  const itemsOut: ProjectDocItemDto[] = [];
  const byNodeSummary: Record<string, ProjectDocNodeSummaryDto> = {};
  const stageOrder: string[] = [];
  const stageMap = new Map<string, { stageKey: string; stageLabel: string; nodeCount: number; uploadedCount: number; totalCount: number }>();

  for (const nodeRow of activeNodeRows) {
    if (ordinaryOnly && !isLocalOrdinaryNode(project, nodeRow)) continue;
    const mappedNode = mapWorkflowNodeRow(nodeRow);
    if (stage && !matchesNodeStage(mappedNode, stage)) continue;

    nodesOut.push({
      nodeKey: mappedNode.nodeKey,
      code: mappedNode.code,
      name: mappedNode.name,
      stageKey: mappedNode.stageKey,
      stageLabel: mappedNode.stageLabel,
      nodeType: mappedNode.nodeType,
      status: mappedNode.status,
      ownerRole: mappedNode.ownerRole,
    });

    const savedForNode = delivsByNode.get(mappedNode.nodeKey) ?? [];
    const { deliverables: resolved } = resolveNodeDeliverables(
      templateKey,
      nodeRow,
      savedForNode.map(mapDeliverableRow), template,
    );

    const nodeDocs: ProjectDocItemDto[] = [];
    const existingNames = new Set<string>();

    for (const row of savedForNode) {
      const id = (row.id as number | string | null | undefined) ?? null;
      const deliverableName = String(row.deliverable_name ?? '');
      existingNames.add(deliverableName.trim());
      const rawFiles = id != null ? (filesMap.get(String(id)) ?? []) : [];
      const attachments = id != null ? buildAttachmentDtos(projectId, id, rawFiles) : [];
      const rawMarkdown = typeof row.content_markdown === 'string' ? row.content_markdown : null;
      const hasMarkdown = Boolean(rawMarkdown?.trim());
      const hasContent = hasDeliverablePayload(row, attachments.length);
      const previewUrl =
        id != null
          ? `/api/plmWorkbench:ipdDeliverablePreview?projectId=${encodeURIComponent(projectId)}&deliverableId=${encodeURIComponent(String(id))}`
          : null;

      const doc: ProjectDocItemDto = {
        ...precheckMeta(row),
        id,
        projectId,
        nodeKey: mappedNode.nodeKey,
        nodeCode: mappedNode.code,
        nodeName: mappedNode.name,
        stageKey: mappedNode.stageKey,
        stageLabel: mappedNode.stageLabel,
        nodeType: mappedNode.nodeType,
        deliverableName,
        artifactKind: String(row.artifact_kind ?? 'document'),
        artifactRefId: cleanRefId(row.artifact_ref_id),
        isRequired: row.is_required !== false,
        status: String(row.status ?? 'pending'),
        lastVerifiedStatus: String(row.last_verified_status ?? 'pending'),
        lockVersion: typeof row.lock_version === 'number' && Number.isFinite(row.lock_version) ? row.lock_version : 1,
        hasContent,
        hasMarkdown,
        contentLength: rawMarkdown ? rawMarkdown.length : 0,
        artifactUrl: safeArtifactUrl(row.artifact_url),
        previewUrl,
        attachments,
        updatedAt: toIsoString(row.updatedAt ?? row.updated_at) || null,
        owner: {
          userId: typeof row.bound_by_user_id === 'string' && row.bound_by_user_id.trim() ? row.bound_by_user_id.trim() : null,
          role: String(row.bound_by_role ?? mappedNode.ownerRole ?? ''),
        },
      };

      if (includeContent) {
        if (rawMarkdown) {
          const allowed = Math.min(MAX_SINGLE_DOC_CONTENT_CHARS, remainingContentBudget);
          if (allowed <= 0) {
            doc.contentMarkdown = null;
            doc.contentTruncated = true;
          } else if (rawMarkdown.length > allowed) {
            doc.contentMarkdown = rawMarkdown.slice(0, allowed);
            doc.contentTruncated = true;
            remainingContentBudget = Math.max(0, remainingContentBudget - allowed);
          } else {
            doc.contentMarkdown = rawMarkdown;
            doc.contentTruncated = false;
            remainingContentBudget = Math.max(0, remainingContentBudget - rawMarkdown.length);
          }
        } else {
          doc.contentMarkdown = null;
          doc.contentTruncated = false;
        }
      }

      nodeDocs.push(doc);
    }

    for (const item of resolved) {
      if (item.id != null || existingNames.has(item.deliverableName.trim())) continue;
      nodeDocs.push({
        id: null,
        projectId,
        nodeKey: mappedNode.nodeKey,
        nodeCode: mappedNode.code,
        nodeName: mappedNode.name,
        stageKey: mappedNode.stageKey,
        stageLabel: mappedNode.stageLabel,
        nodeType: mappedNode.nodeType,
        deliverableName: item.deliverableName,
        artifactKind: item.artifactKind,
        artifactRefId: item.artifactRefId,
        isRequired: item.isRequired,
        status: 'pending',
        lastVerifiedStatus: item.lastVerifiedStatus,
        lockVersion: 0,
        hasContent: Boolean(item.artifactRefId),
        hasMarkdown: false,
        contentLength: 0,
        artifactUrl: null,
        previewUrl: null,
        attachments: [],
        updatedAt: null,
        owner: { userId: null, role: mappedNode.ownerRole },
        ...(includeContent ? { contentMarkdown: null, contentTruncated: false } : {}),
      });
    }

    applyReviewReferences(template, nodeRow, nodeDocs);
    const uploadedOnNode = nodeDocs.filter((d) => d.hasContent);
    const primary = uploadedOnNode[0] ?? nodeDocs[0] ?? null;

    byNodeSummary[mappedNode.nodeKey] = {
      nodeKey: mappedNode.nodeKey,
      nodeCode: mappedNode.code,
      nodeName: mappedNode.name,
      stageKey: mappedNode.stageKey,
      stageLabel: mappedNode.stageLabel,
      uploadedCount: uploadedOnNode.length,
      totalCount: nodeDocs.length,
      primaryDoc: primary
        ? {
            id: primary.id,
            deliverableName: primary.deliverableName,
            status: primary.status,
            hasContent: primary.hasContent,
            updatedAt: primary.updatedAt,
            previewUrl: primary.previewUrl,
            attachmentCount: primary.attachments.length,
          }
        : null,
    };

    const stKey = mappedNode.stageKey || mappedNode.stageLabel || 'other';
    if (!stageMap.has(stKey)) {
      stageOrder.push(stKey);
      stageMap.set(stKey, {
        stageKey: mappedNode.stageKey,
        stageLabel: mappedNode.stageLabel || mappedNode.stageKey,
        nodeCount: 0,
        uploadedCount: 0,
        totalCount: 0,
      });
    }
    const stEntry = stageMap.get(stKey)!;
    stEntry.nodeCount += 1;
    stEntry.uploadedCount += uploadedOnNode.length;
    stEntry.totalCount += nodeDocs.length;

    for (const doc of nodeDocs) {
      if (onlyUploaded && !doc.hasContent) continue;
      if (keyword) {
        const haystack = [
          doc.deliverableName,
          doc.nodeName,
          doc.nodeKey,
          doc.stageLabel,
          doc.artifactRefId,
          ...doc.attachments.map((a) => a.filename),
          doc.contentMarkdown ?? '',
        ]
          .join('\n')
          .toLowerCase();
        if (!haystack.includes(keyword)) continue;
      }
      itemsOut.push(doc);
    }
  }

  return {
    project: {
      projectId,
      name: String(project.name ?? ''),
      stage: String(project.stage ?? ''),
      status: String(project.status ?? 'open'),
      source: String(project.source ?? 'meegle'),
    },
    stages: stageOrder.map((k) => stageMap.get(k)!),
    nodes: nodesOut,
    items: itemsOut,
    total: itemsOut.length,
    byNodeSummary,
  };
}

const SpotCheckQuery = z.object({
  projectId: ProjectDocsQuerySchema.shape.projectId,
  stageKey: ProjectDocsQuerySchema.shape.stage,
  filter: z.enum(['all', 'pending_review', 'auto_verified', 'rejected']).default('all'),
}).strict();

export async function listStageDeliverableReviews(db: Database, input: unknown) {
  const query = SpotCheckQuery.safeParse(input);
  if (!query.success) throw new IpdServiceError('INVALID_INPUT', 400, '请检查项目、阶段和抽查筛选条件');
  const { projectId, stageKey, filter } = query.data;
  const docs = await readProjectDocs(db, { projectId, stage: stageKey, onlyUploaded: true }, true);
  const statuses = new Map(docs.nodes.map(node => [node.nodeKey, node.status]));
  const items = docs.items.flatMap(doc => {
    if (doc.id == null) return [];
    const verificationStatus = doc.status === 'blocked' || doc.lastVerifiedStatus === 'fail' ? 'rejected'
      : doc.status !== 'verified' || doc.lastVerifiedStatus !== 'pass' ? 'pending_review'
      : doc.verificationSource === 'auto_precheck' ? 'auto_verified' : 'manual_verified';
    if (filter !== 'all' && filter !== verificationStatus) return [];
    return [{
      ...doc, nodeStatus: statuses.get(doc.nodeKey), verificationStatus,
      quickPrecheck: doc.quickPrecheck ?? null,
      uploadedBy: doc.uploadedBy ?? doc.owner.userId, uploadedAt: doc.uploadedAt ?? doc.updatedAt,
    }];
  });
  return { projectId, items, total: items.length };
}
