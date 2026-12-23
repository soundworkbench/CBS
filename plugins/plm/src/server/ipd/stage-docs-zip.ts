import { deflateRawSync } from 'node:zlib';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { AttachmentContext } from '../../../../workbench-shell/src/shared/server-registry';
import { projectScope } from '../project-scope';
import { fileDetailsByDeliverable, getDeliverableFile } from './deliverable-attachments';
import { IpdServiceError, requireCollection, toPlainRow } from './ipd-error';
import { mapWorkflowNodeRow } from './ipd-mappers';
import { matchesNodeStage } from './project-docs-service';

export const MAX_STAGE_ZIP_BYTES = 100 * 1024 * 1024; // 100 MiB hard cap

const StageZipQuerySchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    stage: z.string().trim().min(1).max(80),
  })
  .strict();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  path: string;
  data: Buffer;
}

/**
 * Minimal pure-Node standard ZIP archive writer (DEFLATE + UTF-8 flag 0x0800).
 * Produces standard PKZIP archives without adding external dependencies.
 */
export function buildZipArchive(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.path, 'utf8');
    const uncompressed = entry.data;
    const compressed = deflateRawSync(uncompressed, { level: 6 });
    const checksum = crc32(uncompressed);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed to extract (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // general purpose bit flag (UTF-8)
    localHeader.writeUInt16LE(8, 8); // compression method (8 = deflate)
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central directory signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed to extract
    centralHeader.writeUInt16LE(0x0800, 8); // general purpose bit flag (UTF-8)
    centralHeader.writeUInt16LE(8, 10); // compression method (deflate)
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0, 14); // mod date
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra field length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attributes
    centralHeader.writeUInt32LE(0, 38); // external file attributes
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  eocd.writeUInt16LE(0, 4); // number of this disk
  eocd.writeUInt16LE(0, 6); // disk where central directory starts
  eocd.writeUInt16LE(entries.length, 8); // entries on this disk
  eocd.writeUInt16LE(entries.length, 10); // total entries
  eocd.writeUInt32LE(centralDir.length, 12); // size of central directory
  eocd.writeUInt32LE(offset, 16); // offset of start of central directory
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDir, eocd]);
}

/**
 * Strictly sanitizes a single ZIP path segment (folder or stem) against path traversal,
 * control characters, Windows-illegal characters, and leading/trailing dots.
 */
export function sanitizeZipSegment(raw: string, fallback = 'untitled'): string {
  const normalized = raw
    .normalize('NFKC')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\/]+/g, '_')
    .replace(/\.\.+/g, '_')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[._\s]+|[._\s]+$/g, '');
  const truncated = normalized.slice(0, 80).trim();
  return truncated || fallback;
}

export function sanitizeZipFilename(raw: string, fallback = 'file'): string {
  // Strip any directory prefix first to prevent traversal
  const basename = raw.split(/[\\/]/).pop() ?? raw;
  const dot = basename.lastIndexOf('.');
  if (dot > 0 && dot < basename.length - 1) {
    const rawStem = basename.slice(0, dot);
    const rawExt = basename.slice(dot + 1).replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 12);
    const stem = sanitizeZipSegment(rawStem, fallback);
    return rawExt ? `${stem}.${rawExt}` : stem;
  }
  return sanitizeZipSegment(basename, fallback);
}

export function uniqueZipPath(dir: string, filename: string, usedLower: Set<string>): string {
  const dot = filename.lastIndexOf('.');
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : '';
  let candidate = `${dir}/${stem}${ext}`;
  let counter = 2;
  while (usedLower.has(candidate.toLowerCase())) {
    candidate = `${dir}/${stem}_${counter}${ext}`;
    counter += 1;
  }
  usedLower.add(candidate.toLowerCase());
  return candidate;
}

export interface StageDeliverablesZipResultDto {
  filename: string;
  buffer: Buffer;
  fileCount: number;
  totalBytes: number;
}

export async function buildStageDeliverablesZip(
  db: Database,
  rawInput: unknown,
  ctx?: AttachmentContext,
  maxBytes = MAX_STAGE_ZIP_BYTES,
): Promise<StageDeliverablesZipResultDto> {
  const parsed = StageZipQuerySchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      `打包下载参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
    );
  }
  const { projectId, stage } = parsed.data;
  await projectScope(db)?.requireProject(projectId);

  const projRow = await requireCollection(db, 'rd_projects').model.findOne({
    where: { work_item_id: projectId },
  });
  const project = toPlainRow(projRow);
  if (!project.work_item_id || project.deleted_at) {
    throw new IpdServiceError('PROJECT_NOT_FOUND', 404, '项目不存在');
  }

  const [rawNodes, rawDelivs] = await Promise.all([
    requireCollection(db, 'rd_workflow_nodes').model.findAll({
      where: { project_work_item_id: projectId },
      order: [['id', 'ASC']],
    }),
    requireCollection(db, 'rd_node_deliverables').model.findAll({
      where: { project_work_item_id: projectId },
      order: [['id', 'ASC']],
    }),
  ]);

  const stageNodes = rawNodes
    .map(toPlainRow)
    .filter((r) => !r.archived && !r.deleted_at && !r.is_tailored_out)
    .map(mapWorkflowNodeRow)
    .filter((n) => matchesNodeStage(n, stage));

  if (!stageNodes.length) {
    throw new IpdServiceError('STAGE_NOT_FOUND', 404, `项目中未找到阶段 ${stage} 的有效节点`);
  }

  const stageNodeMap = new Map(stageNodes.map((n) => [n.nodeKey, n]));
  const stageDelivs = rawDelivs
    .map(toPlainRow)
    .filter((r) => stageNodeMap.has(String(r.node_key ?? '')));

  const filesMap = await fileDetailsByDeliverable(db, stageDelivs);
  const entries: ZipEntryInput[] = [];
  const usedPaths = new Set<string>();
  let totalBytes = 0;

  const ensureWithinLimit = (addBytes: number) => {
    if (totalBytes + addBytes > maxBytes) {
      throw new IpdServiceError(
        'ZIP_SIZE_LIMIT_EXCEEDED',
        413,
        `本阶段交付件总大小超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限，请分批下载`,
      );
    }
  };

  for (const row of stageDelivs) {
    const node = stageNodeMap.get(String(row.node_key ?? ''))!;
    const nodeDir = sanitizeZipSegment(`${node.code || node.nodeKey}_${node.name}`, node.nodeKey);

    const md = typeof row.content_markdown === 'string' ? row.content_markdown : '';
    if (md.trim()) {
      const mdBuf = Buffer.from(md, 'utf8');
      ensureWithinLimit(mdBuf.byteLength);
      totalBytes += mdBuf.byteLength;
      const mdName = `${sanitizeZipSegment(String(row.deliverable_name ?? 'document'), 'document')}.md`;
      entries.push({ path: uniqueZipPath(nodeDir, mdName, usedPaths), data: mdBuf });
    }

    const activeFiles = filesMap.get(String(row.id)) ?? [];
    for (const file of activeFiles) {
      // Pre-check metadata size before loading attachment bytes into memory
      if (file.sizeBytes > 0) {
        ensureWithinLimit(file.sizeBytes);
      }
      const { record, content } = await getDeliverableFile(db, ctx, file.id);
      const buf = Buffer.from(content);
      ensureWithinLimit(buf.byteLength);
      totalBytes += buf.byteLength;
      const safeName = sanitizeZipFilename(record.filename || file.filename, 'attachment');
      entries.push({ path: uniqueZipPath(nodeDir, safeName, usedPaths), data: buf });
    }
  }

  if (!entries.length) {
    throw new IpdServiceError('STAGE_DOCS_EMPTY', 404, '该阶段暂无已上传的交付件可打包下载');
  }

  const stageLabel = stageNodes[0].stageLabel || stage;
  const archiveName = `${sanitizeZipSegment(String(project.name ?? projectId), 'project')}_${sanitizeZipSegment(stageLabel, 'stage')}_deliverables.zip`;

  return {
    filename: archiveName,
    buffer: buildZipArchive(entries),
    fileCount: entries.length,
    totalBytes,
  };
}
