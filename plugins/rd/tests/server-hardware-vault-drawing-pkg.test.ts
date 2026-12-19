import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  attachDrawingFile,
  createDrawingPackage,
  DRAWING_PKG_ADDITIVE_MIGRATION_SQL,
  inferDrawingFileClassification,
  MAX_DRAWING_UPLOAD_BYTES,
  RD_PLM_FILES_DRAWING_EXT_FIELDS,
} from '../src/server/drawing-pkg/index.js';
import { createDrawingPkgActions } from '../src/server/plugin-drawing-pkg-actions.js';
import {
  ALLOWED_VAULT_EXTENSIONS,
  FORCE_ATTACHMENT_EXTENSIONS,
  mustForceAttachment,
  SAFE_EXTENSION_MIME,
  VaultUploadInputSchema,
} from '../src/server/plm/vault-common.js';
import { uploadVaultFile, initVaultChunkedUpload, uploadVaultChunk, completeVaultChunkedUpload } from '../src/server/plm/vault-upload-service.js';
import { downloadVaultFile } from '../src/server/plm/vault-version-service.js';
import { LocalVaultStorageAdapter } from '../src/server/vault-storage-adapter.js';
import {
  AttachDrawingFileInputSchema,
  HARDWARE_CRAFT_FOLDERS,
  RdPlmFileDrawingExtSchema,
} from '../src/shared/drawing-pkg/index.js';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (row[k] !== v) return false;
  }
  return true;
}

function createInMemoryDb() {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  let autoId = 1;

  function registerCollection(name: string) {
    if (!tables.has(name)) tables.set(name, []);
    const getRows = () => tables.get(name)!;
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    const model = {
      async findAll(options: Record<string, any> = {}) {
        const rows = getRows().filter((r) => matchesWhere(r, options.where));
        return rows.map(wrap);
      },
      async findOne(options: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, options.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date();
        const row = { id: autoId++, createdAt: now, updatedAt: now, ...structuredClone(values) };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, options: Record<string, any> = {}) {
        let affected = 0;
        for (const row of getRows()) {
          if (matchesWhere(row, options.where)) {
            Object.assign(row, structuredClone(values), { updatedAt: new Date() });
            affected += 1;
          }
        }
        return [affected];
      },
    };
    collections.set(name, { name, model });
  }

  registerCollection('rd_plm_drawing_packages');
  registerCollection('rd_plm_package_signoffs');
  registerCollection('rd_plm_files');

  return {
    getCollection(name: string) {
      return collections.get(name) ?? null;
    },
    sequelize: {
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        const snapshot = structuredClone(tables);
        try {
          return await fn({ LOCK: { UPDATE: 'UPDATE' } });
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) tables.set(k, v);
          throw err;
        }
      },
    },
  } as any;
}

describe('Hardware Vault & Drawing Package Capabilities', () => {
  let tmpVaultDir: string;
  let storage: LocalVaultStorageAdapter;
  const ownerActor = { userId: 'uid-hw-01', name: '硬件工程师', roles: ['rd_engineer'] };

  beforeEach(() => {
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swb-hw-vault-'));
    storage = new LocalVaultStorageAdapter({ RD_PLM_VAULT_DIR: tmpVaultDir });
  });

  afterEach(() => {
    // Make locked 0444 files removable before cleanup
    const walkUnlock = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkUnlock(full);
        } else {
          try {
            fs.chmodSync(full, 0o600);
          } catch {
            // ignore
          }
        }
      }
    };
    walkUnlock(tmpVaultDir);
    fs.rmSync(tmpVaultDir, { recursive: true, force: true });
  });

  it('allows all required hardware & engineering extensions and forces attachment disposition on archives/proprietary formats', async () => {
    const requiredExtensions = [
      '.rar',
      '.7z',
      '.dsn',
      '.brd',
      '.pcb',
      '.pho',
      '.rep',
      '.drl',
      '.lst',
      '.gtl',
      '.gbl',
      '.cry',
      '.dwg',
      '.docx',
      '.pptx',
      '.xls',
      '.txt',
      '.log',
    ];
    for (const ext of requiredExtensions) {
      expect(ALLOWED_VAULT_EXTENSIONS.has(ext)).toBe(true);
      expect(SAFE_EXTENSION_MIME[ext]).toBeTruthy();
    }

    const forcedAttachmentExts = [
      '.txt',
      '.log',
      '.rar',
      '.7z',
      '.dsn',
      '.brd',
      '.pcb',
      '.pho',
      '.rep',
      '.drl',
      '.lst',
      '.gtl',
      '.gbl',
      '.cry',
      '.dwg',
      '.docx',
      '.pptx',
      '.xls',
    ];
    for (const ext of forcedAttachmentExts) {
      expect(FORCE_ATTACHMENT_EXTENSIONS.has(ext)).toBe(true);
      expect(mustForceAttachment(`BOARD_REV1${ext}`)).toBe(true);
    }
    expect(mustForceAttachment('DRAWING.pdf')).toBe(false);

    // Upload .dsn / .rar / .brd / .pho / .cry into vault & verify forced attachment even with inline=true
    const db = createInMemoryDb();
    const env = { RD_PLM_VAULT_DIR: tmpVaultDir };
    const samples: Array<{ name: string; category: any }> = [
      { name: 'REPORT.TXT', category: 'doc_other' },
      { name: 'build.log', category: 'doc_other' },
      { name: 'MAIN_BOARD.dsn', category: 'ecad_sch' },
      { name: 'GERBER_PKG.rar', category: 'ecad_archive' },
      { name: 'MAIN_BOARD.brd', category: 'ecad_pcb' },
      { name: 'TOP_LAYER.pho', category: 'ecad_gerber' },
      { name: 'ENCRYPTED_HW.cry', category: 'ecad_archive' },
    ];
    for (const sample of samples) {
      const payload = Buffer.from(`synthetic-binary-${sample.name}`, 'utf8');
      const uploaded = await uploadVaultFile(
        db,
        {
          sapCode: 'HW-DEMO-01',
          fileName: sample.name,
          fileCategory: sample.category,
          contentBase64: payload.toString('base64'),
        },
        ownerActor,
        Date.now(),
        env,
      );
      expect(uploaded.fileName).toBe(sample.name);
      expect(uploaded.fileCategory).toBe(sample.category);

      await expect(downloadVaultFile(db, uploaded.fileId, true, env, ownerActor))
        .rejects.toMatchObject({ status: 403 });
      const dl = await downloadVaultFile(db, uploaded.fileId, true, env, { ...ownerActor, roles: ['doc_control'] });
      expect(dl.contentDisposition.startsWith('attachment;')).toBe(true);
      expect(dl.headers['Content-Disposition'].startsWith('attachment;')).toBe(true);
    }

    // Disallowed executable extension is still rejected
    await expect(
      uploadVaultFile(
        db,
        {
          sapCode: 'HW-DEMO-01',
          fileName: 'malicious.exe',
          fileCategory: 'doc_other',
          contentBase64: Buffer.from('nope').toString('base64'),
        },
        ownerActor,
        Date.now(),
        env,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_FILE_EXTENSION', status: 400 });
  });

  it('infers consistent hardware file_category/cad_format/mime_type and preserves 100% compatibility with legacy structural enums', () => {
    expect(inferDrawingFileClassification('MAIN_SCH_V1.dsn', { craftSubfolder: '原理图' })).toMatchObject({
      file_category: 'ecad_sch',
      cad_format: 'dsn',
      mime_type: 'application/octet-stream',
      discipline: 'hardware',
    });
    expect(inferDrawingFileClassification('MAIN_PCB_V1.brd', { craftSubfolder: 'PCB' })).toMatchObject({
      file_category: 'ecad_pcb',
      cad_format: 'brd',
      mime_type: 'application/octet-stream',
      discipline: 'hardware',
    });
    expect(inferDrawingFileClassification('TOP_COPPER.pho', { craftSubfolder: 'Gerber' })).toMatchObject({
      file_category: 'ecad_gerber',
      cad_format: 'pho',
      mime_type: 'application/octet-stream',
      discipline: 'hardware',
    });
    expect(inferDrawingFileClassification('DRILL.drl', { craftSubfolder: 'Gerber' })).toMatchObject({
      file_category: 'ecad_gerber',
      cad_format: 'drl',
      discipline: 'hardware',
    });
    expect(inferDrawingFileClassification('SMT_CPL_坐标.csv', { craftSubfolder: '装配与坐标' })).toMatchObject({
      file_category: 'ecad_assembly',
      cad_format: 'csv',
      mime_type: 'text/csv; charset=utf-8',
      discipline: 'hardware',
    });
    expect(inferDrawingFileClassification('制板要求_阻抗说明.docx', { craftSubfolder: '制板要求' })).toMatchObject({
      file_category: 'ecad_fab_spec',
      cad_format: 'docx',
      mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      discipline: 'hardware',
    });
    expect(inferDrawingFileClassification('BOARD_BACKUP.rar')).toMatchObject({
      file_category: 'ecad_archive',
      cad_format: 'rar',
      mime_type: 'application/vnd.rar',
      discipline: 'hardware',
    });
    expect(inferDrawingFileClassification('LOCKED_PKG.cry')).toMatchObject({
      file_category: 'ecad_archive',
      cad_format: 'cry',
      mime_type: 'application/octet-stream',
      discipline: 'hardware',
    });

    // Legacy structural drawings remain 100% compatible
    expect(inferDrawingFileClassification('HOUSING_A1.step', { craftSubfolder: '零件' })).toMatchObject({
      file_category: 'step_3d',
      cad_format: 'step',
      discipline: 'structural',
    });
    expect(inferDrawingFileClassification('FRONT_SHELL.pdf', { craftSubfolder: '零件' })).toMatchObject({
      file_category: 'pdf_2d',
      cad_format: 'pdf',
      mime_type: 'application/pdf',
      discipline: 'structural',
    });
    expect(inferDrawingFileClassification('UNIT_BOM_清单.xlsx', { craftSubfolder: '装配图' })).toMatchObject({
      file_category: 'bom_sheet',
      cad_format: 'xlsx',
      discipline: 'structural',
    });

    // All historical enums are accepted by VaultUploadInputSchema
    for (const legacyCat of ['cad_3d_native', 'cad_2d', 'bom_sheet', 'doc_other', 'step_3d', 'pdf_2d'] as const) {
      const parsed = VaultUploadInputSchema.safeParse({
        sapCode: 'UNIT-9001',
        fileName: 'LEGACY_ITEM.pdf',
        fileCategory: legacyCat,
        contentBase64: Buffer.from('%PDF-1.4').toString('base64'),
      });
      expect(parsed.success).toBe(true);
    }
  });

  it('enforces 50 MiB upload limit boundary and 255-char legacy_source_id with allowNull: true', async () => {
    expect(MAX_DRAWING_UPLOAD_BYTES).toBe(50 * 1024 * 1024);

    // legacy_source_id allows 255 chars, rejects 256 chars, and allows null
    const id255 = 'L'.repeat(255);
    const id256 = 'L'.repeat(256);
    expect(RdPlmFileDrawingExtSchema.safeParse({ legacy_source_id: id255 }).success).toBe(true);
    expect(RdPlmFileDrawingExtSchema.safeParse({ legacy_source_id: null }).success).toBe(true);
    expect(RdPlmFileDrawingExtSchema.safeParse({ legacy_source_id: id256 }).success).toBe(false);
    expect(
      AttachDrawingFileInputSchema.safeParse({
        file_name: 'SCH.dsn',
        craft_subfolder: '原理图',
        legacy_source_id: id255,
      }).success,
    ).toBe(true);
    expect(
      AttachDrawingFileInputSchema.safeParse({
        file_name: 'SCH.dsn',
        craft_subfolder: '原理图',
        legacy_source_id: id256,
      }).success,
    ).toBe(false);

    const legacyField = RD_PLM_FILES_DRAWING_EXT_FIELDS.find((f) => f.name === 'legacy_source_id');
    expect(legacyField?.allowNull).toBe(true);
    expect(
      DRAWING_PKG_ADDITIVE_MIGRATION_SQL.some((sql) => sql.includes('legacy_source_id VARCHAR(255)')),
    ).toBe(true);

    // 50 MiB + 1 byte rejected with 413 FILE_TOO_LARGE
    const db = createInMemoryDb();
    await createDrawingPackage(
      db,
      {
        package_code: 'DP-HW-LIMIT-V0.1',
        product_code: 'HW-DEMO-01',
        product_name: '硬件测试单板',
        package_name: '硬件受控图档包',
        version: 'V0.1',
        craft_folders: [...HARDWARE_CRAFT_FOLDERS],
      },
      ownerActor,
    );

    // >25 MiB (e.g., 26 MiB) is accepted under the new 50 MiB limit
    const payload26MiB = Buffer.alloc(26 * 1024 * 1024, 0x41);
    const attached26 = await attachDrawingFile(
      db,
      'DP-HW-LIMIT-V0.1',
      {
        file_name: 'LARGE_BOARD.brd',
        craft_subfolder: 'PCB',
        content_base64: payload26MiB.toString('base64'),
        legacy_source_id: id255,
      },
      ownerActor,
      storage,
    );
    expect(attached26.size_bytes).toBe(26 * 1024 * 1024);
    expect(attached26.legacy_source_id).toBe(id255);

    // >50 MiB (50 MiB + 16 bytes) rejected with 413 FILE_TOO_LARGE
    const over50MiB = Buffer.alloc(50 * 1024 * 1024 + 16, 0x42);
    await expect(
      attachDrawingFile(
        db,
        'DP-HW-LIMIT-V0.1',
        {
          file_name: 'TOO_LARGE.rar',
          craft_subfolder: 'Gerber',
          content_base64: over50MiB.toString('base64'),
        },
        ownerActor,
        storage,
      ),
    ).rejects.toMatchObject({ code: 'FILE_TOO_LARGE', status: 413 });
  });

  it.each([26, 50])('streams %i MiB into a single controlled package file', async (mib) => {
    const db = createInMemoryDb();
    const env = { RD_PLM_VAULT_DIR: tmpVaultDir };
    const pkg = await createDrawingPackage(db, {
      package_code: 'DP-STREAM', product_code: 'HW-01', product_name: '样机', package_name: '主板',
    }, ownerActor);
    const input = {
      sapCode: pkg.product_code, fileName: 'design.brd', fileCategory: 'native_cad',
      totalSize: mib * 1024 * 1024, totalChunks: mib / 2,
      drawing: { drawing_package_id: pkg.package_code, expected_lock_version: 1,
        craft_subfolder: 'PCB', drawing_no: 'D-01' },
    };
    const init = (totalSize: number) => initVaultChunkedUpload(db, { ...input, totalSize }, ownerActor, Date.now(), env);
    await expect(init(MAX_DRAWING_UPLOAD_BYTES + 1)).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
    const { uploadId, chunkSize } = await init(input.totalSize);
    const digest = createHash('sha256');
    for (let chunkIndex = 0; chunkIndex < input.totalChunks; chunkIndex++) {
      const bytes = Buffer.alloc(chunkSize, chunkIndex);
      digest.update(bytes);
      await uploadVaultChunk({ uploadId, chunkIndex, chunkBase64: bytes.toString('base64') }, ownerActor, env);
    }
    const file = await completeVaultChunkedUpload(db, { uploadId }, ownerActor, Date.now(), env);
    const rows = await db.getCollection('rd_plm_files').model.findAll();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      file_id: file.fileId, file_category: 'ecad_pcb', drawing_package_id: pkg.package_code,
      craft_subfolder: 'PCB', drawing_no: 'D-01', size_bytes: input.totalSize,
      sha256: digest.digest('hex'), signoff_locked: true,
    });
    const stat = fs.statSync(storage.resolveLocalPath(rows[0].storage_key));
    expect(stat.size).toBe(input.totalSize);
    expect(stat.mode & 0o222).toBe(0);
    expect(await db.getCollection('rd_plm_drawing_packages').model.findOne({})).toMatchObject({
      file_count: 1, lock_version: 2,
    });
  });

  it('rechecks the package version at completion and rejects invalid PDF bytes', async () => {
    const db = createInMemoryDb();
    const env = { RD_PLM_VAULT_DIR: tmpVaultDir };
    const pkg = await createDrawingPackage(db, {
      package_code: 'DP-RACE', product_code: 'HW-01', product_name: '样机', package_name: '主板',
    }, ownerActor);
    const complete = async (fileName: string) => {
      const { uploadId } = await initVaultChunkedUpload(db, {
        sapCode: pkg.product_code, fileName, fileCategory: 'native_cad', totalSize: 5, totalChunks: 1,
        drawing: { drawing_package_id: pkg.package_code, expected_lock_version: 1, craft_subfolder: 'PCB' },
      }, ownerActor, Date.now(), env);
      await uploadVaultChunk({ uploadId, chunkIndex: 0, chunkBase64: Buffer.from('hello').toString('base64') }, ownerActor, env);
      if (fileName.endsWith('.brd')) {
        await db.getCollection('rd_plm_drawing_packages').model.update({ lock_version: 2 });
      }
      return completeVaultChunkedUpload(db, { uploadId }, ownerActor, Date.now(), env);
    };
    await expect(complete('invalid.pdf')).rejects.toMatchObject({ code: 'INVALID_PDF_CONTENT' });
    await expect(complete('board.brd')).rejects.toMatchObject({ code: 'LOCK_VERSION_CONFLICT' });
    expect(await db.getCollection('rd_plm_files').model.findAll()).toHaveLength(0);
    expect(fs.readdirSync(path.join(tmpVaultDir, 'drawing-packages', pkg.package_code))).toEqual([]);
  });

  it('locks non-PDF drawing package sources to 0444 on disk, enforces attachment download header, and blocks SHA-256 tampering', async () => {
    const db = createInMemoryDb();
    const pkg = await createDrawingPackage(
      db,
      {
        package_code: 'DP-HW-LOCK-V0.1',
        product_code: 'HW-DEMO-02',
        product_name: '硬件主控板',
        package_name: '硬件原理图与光绘包',
        version: 'V0.1',
        craft_folders: [...HARDWARE_CRAFT_FOLDERS],
      },
      ownerActor,
    );

    const dsnBytes = Buffer.from('ORCAD-SCHEMATIC-BINARY-V1', 'utf8');
    const attached = await attachDrawingFile(
      db,
      pkg.package_code,
      {
        file_id: 'DRW-HW-DSN-01',
        file_name: 'CTRL_BOARD.dsn',
        craft_subfolder: '原理图',
        content_base64: dsnBytes.toString('base64'),
      },
      ownerActor,
      storage,
    );

    expect(attached.file_category).toBe('ecad_sch');
    expect(attached.cad_format).toBe('dsn');
    expect(attached.sha256).toBe(createHash('sha256').update(dsnBytes).digest('hex'));

    // Non-PDF source file MUST be locked to 0444 on disk immediately after write
    const diskPath = storage.resolveLocalPath(attached.storage_key);
    expect(fs.existsSync(diskPath)).toBe(true);
    if (process.platform !== 'win32') {
      expect(fs.statSync(diskPath).mode & 0o777).toBe(0o444);
    }

    // Download via drawingPkgDownload with inline=true MUST still force attachment & verify SHA-256
    const actions = createDrawingPkgActions(db, { storageAdapter: storage });
    const makeCtx = (query: Record<string, string>) => {
      const headers: Record<string, string> = {};
      return {
        state: {
          currentUser: { id: ownerActor.userId, nickname: ownerActor.name },
          currentRole: 'rd_engineer',
        },
        action: { params: query },
        request: { query, headers: {} },
        set(k: string, v: string) {
          headers[k] = v;
        },
        responseHeaders: headers,
        status: 0,
        body: null as any,
      } as any;
    };

    for (const file_name of ['report.txt', 'board.LOG']) {
      const textFile = await attachDrawingFile(db, pkg.package_code, {
        file_name, craft_subfolder: '原理图', content_base64: Buffer.from('demo').toString('base64'),
      }, ownerActor, storage);
      const ctx = makeCtx({ package_code: pkg.package_code, file_id: textFile.file_id, inline: 'true' });
      await actions.drawingPkgDownload(ctx, async () => {});
      expect(ctx.status).toBe(200);
      expect(ctx.responseHeaders['Content-Disposition']).toMatch(/^attachment;/);
    }
    const okCtx = makeCtx({
      package_code: pkg.package_code,
      file_id: attached.file_id,
      inline: 'true',
    });
    await actions.drawingPkgDownload(okCtx, async () => {});
    expect(okCtx.status).toBe(200);
    expect(okCtx.responseHeaders['Content-Disposition']).toMatch(/^attachment;/);
    expect(okCtx.responseHeaders['X-PLM-File-SHA256']).toBe(attached.sha256);
    expect(Buffer.isBuffer(okCtx.body)).toBe(true);
    expect((okCtx.body as Buffer).equals(dsnBytes)).toBe(true);

    // Tamper with disk bytes -> drawingPkgDownload MUST reject with 500 VAULT_INTEGRITY_MISMATCH
    fs.chmodSync(diskPath, 0o644);
    fs.writeFileSync(diskPath, Buffer.from('TAMPERED-CONTENT', 'utf8'));
    fs.chmodSync(diskPath, 0o444);

    const tamperCtx = makeCtx({
      package_code: pkg.package_code,
      file_id: attached.file_id,
    });
    await actions.drawingPkgDownload(tamperCtx, async () => {});
    expect(tamperCtx.status).toBe(500);
    expect(tamperCtx.body?.code).toBe('VAULT_INTEGRITY_MISMATCH');
  });
});
