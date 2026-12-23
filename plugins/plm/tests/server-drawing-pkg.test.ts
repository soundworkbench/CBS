import { inferStageStampFromVersion, inferPackageDiscipline, matchesPackagePurpose } from '../src/shared/drawing-pkg';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  assertDownloadAllowed,
  attachDrawingFile,
  authorizePackageFileDownload,
  createDrawingPackage,
  createSampleDrawingPdf,
  decidePackageSignoff,
  DRAWING_PKG_COLLECTIONS,
  getDrawingPackageDetail,
  hasExactStampMarker,
  listDrawingPackages,
  organizeCraftFolders,
  RD_PLM_FILES_DRAWING_EXT_FIELDS,
  releaseDrawingPackage,
  STAMP_METADATA_MARKER,
  stampDrawingPdf,
  submitPackageForSignoff,
} from '../src/server/drawing-pkg/index.js';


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
  let txCount = 0;

  function registerCollection(name: string) {
    if (!tables.has(name)) tables.set(name, []);
    const getRows = () => tables.get(name)!;
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    const model = {
      async findAll(options: Record<string, any> = {}) {
        let rows = getRows().filter((r) => matchesWhere(r, options.where));
        if (Array.isArray(options.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of options.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        const offset = options.offset ?? 0;
        return rows.slice(offset, offset + (options.limit ?? rows.length)).map(wrap);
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
    getTransactionCount() {
      return txCount;
    },
    sequelize: {
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        txCount += 1;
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

describe('PLM Drawing Packages — Schema, Vector Red-Stamp & DoS/Spoof Hardening (P1-5, P1-6, P2-7)', () => {
  it('defines rd_plm_drawing_packages, rd_plm_package_signoffs, and exact 8 additive rd_plm_files fields', () => {
    expect(DRAWING_PKG_COLLECTIONS.map((c: any) => c.name)).toEqual([
      'rd_plm_drawing_packages',
      'rd_plm_package_signoffs',
    ]);
    expect(RD_PLM_FILES_DRAWING_EXT_FIELDS.map((f) => f.name)).toEqual([
      'drawing_package_id',
      'craft_subfolder',
      'drawing_no',
      'cad_format',
      'stamp_level',
      'stamped_storage_path',
      'signoff_locked',
      'legacy_source_id',
    ]);
    expect(inferStageStampFromVersion('V0.1')).toBe('trial');
    expect(inferStageStampFromVersion('V1.0')).toBe('formal');
    expect(inferStageStampFromVersion('V1.01')).toBe('sample');
  });

  it('respects explicit discipline and excludes structural folder hints from PCB inference', () => {
    for (const hint of ['板框', '机加', '注塑', '钣金']) {
      const legacy = { package_name: '结构包', craft_folders: ['PCB' + hint], discipline: null };
      expect(inferPackageDiscipline(legacy)).toBe('structural');
      expect(matchesPackagePurpose(legacy, 'ecad_pcb')).toBe(false);
      expect(inferPackageDiscipline({ ...legacy, discipline: 'hardware' })).toBe('hardware');
    }
    const mixed = { package_name: 'PCB板框', craft_folders: ['PCB板框', 'Gerber'] };
    expect(inferPackageDiscipline(mixed)).toBe('hardware');
    expect(inferPackageDiscipline({ ...mixed, discipline: 'structural' })).toBe('structural');
    expect(inferPackageDiscipline({ ...mixed, craft_folders: ['零件'] })).toBe('structural');
  });

  it('counts models across pages and filters before applying the requested offset', async () => {
    const db = createInMemoryDb();
    const model = db.getCollection('rd_plm_drawing_packages').model;
    const actor = { userId: 'demo-owner', name: '工程师' };
    const pkg = await createDrawingPackage(db, {
      package_code: 'OLD', product_code: 'A', product_name: '第一型号',
      package_name: '主板', discipline: 'hardware', craft_folders: ['PCB', '检验'],
      stage_stamp: 'formal',
    }, actor);
    expect(pkg.discipline).toBe('hardware');
    for (let i = 0; i < 501; i++) {
      await model.create({
        package_code: 'PKG-' + i, package_name: '结构包', product_code: 'B',
        product_name: '第二型号', craft_folders_json: ['PCB板框'], stage_stamp: 'sample',
      });
    }
    const first = await listDrawingPackages(db);
    expect(first.items).toHaveLength(50);
    expect(first.total).toBe(502);
    expect(first.productCounts.map(({ code, count }) => [code, count])).toEqual([['A', 1], ['B', 501]]);
    const last = await listDrawingPackages(db, { offset: 500, limit: 50 });
    expect(last.items.map((p) => p.package_code)).toEqual(['PKG-0', 'OLD']);
    expect(last.productCounts).toEqual(first.productCounts);
    const filtered = await listDrawingPackages(db, {
      discipline: 'hardware', purpose: 'ecad_pcb', stage_stamp: 'formal',
      product_code: 'a', craft_folder: '检验', q: 'old',
    });
    expect(filtered.total).toBe(1);
    expect(filtered.items[0].package_code).toBe('OLD');
    expect(filtered.productCounts).toEqual([{ code: 'A', count: 1, name: '第一型号' }]);
    expect((await listDrawingPackages(db, { purpose: 'ecad_pcb' })).total).toBe(1);
    expect((await listDrawingPackages(db, { discipline: 'structural' })).total).toBe(501);
    expect((await listDrawingPackages(db, { craft_folder: '检验' })).total).toBe(1);
    const modelA = await listDrawingPackages(db, { product_code: 'A' });
    expect(modelA.total).toBe(1);
    expect(modelA.productCounts).toEqual(first.productCounts);
  });

  it('draws valid vector red stamps, ignores spoofed PDF keyword markers (P1-5), and enforces DoS/validation bounds (P1-6, P2-7)', async () => {
    const basePdf = await createSampleDrawingPdf({
      packageCode: 'DP-LAB4380-V0.2',
      drawingNo: 'LAB4380-ME-001',
      version: 'V0.2',
    });

    // P1-5: Spoof a PDF with pre-injected soundworkbench-STAMP keywords & check prefix collision
    const spoofDoc = await PDFDocument.load(basePdf);
    spoofDoc.setKeywords([`${STAMP_METADATA_MARKER}:formal:PKG-Z`]);
    const spoofBytes = await spoofDoc.save();
    expect(hasExactStampMarker(`${STAMP_METADATA_MARKER}:formal:PKG-Z`, 'formal', 'PKG')).toBe(false);
    expect(hasExactStampMarker(`${STAMP_METADATA_MARKER}:formal:PKG-Z`, 'formal', 'PKG-Z')).toBe(true);

    const stampedSpoof = await stampDrawingPdf(spoofBytes, {
      stageStamp: 'formal',
      packageCode: 'PKG',
      version: 'V1.0',
      stampedDate: '2026-12-10',
    });
    // Must NEVER trust client metadata to skip stamping
    expect(stampedSpoof.alreadyStamped).toBe(false);
    expect(stampedSpoof.bytes.byteLength).toBeGreaterThan(spoofBytes.byteLength);
    expect(stampedSpoof.sha256).toBe(createHash('sha256').update(stampedSpoof.bytes).digest('hex'));

    // Reload stamped PDF and verify valid structure
    const reloaded = await PDFDocument.load(stampedSpoof.bytes);
    expect(reloaded.getPageCount()).toBe(1);
    expect(hasExactStampMarker(reloaded.getKeywords() ?? '', 'formal', 'PKG')).toBe(true);

    // P1-6: Byte size DoS limit -> 413 PDF_TOO_LARGE
    await expect(
      stampDrawingPdf(basePdf, {
        stageStamp: 'trial',
        packageCode: 'DP-CAP',
        version: 'V0.1',
        maxBytes: 64,
      }),
    ).rejects.toMatchObject({ code: 'PDF_TOO_LARGE', status: 413 });

    // P1-6: Page count DoS limit -> 413 PDF_TOO_MANY_PAGES
    const multiDoc = await PDFDocument.create();
    multiDoc.addPage([400, 400]);
    multiDoc.addPage([400, 400]);
    multiDoc.addPage([400, 400]);
    const multiBytes = await multiDoc.save();
    await expect(
      stampDrawingPdf(multiBytes, {
        stageStamp: 'trial',
        packageCode: 'DP-PAGES',
        version: 'V0.1',
        maxPages: 2,
      }),
    ).rejects.toMatchObject({ code: 'PDF_TOO_MANY_PAGES', status: 413 });

    // P2-7: Invalid stageStamp -> 400 INVALID_STAGE_STAMP; invalid binary -> 422 INVALID_PDF_BINARY
    await expect(
      stampDrawingPdf(basePdf, {
        stageStamp: 'bogus' as any,
        packageCode: 'DP-BAD',
        version: 'V0.1',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STAGE_STAMP', status: 400 });

    await expect(
      stampDrawingPdf(Buffer.from('corrupt-pdf', 'utf8'), {
        stageStamp: 'trial',
        packageCode: 'DP-BAD',
        version: 'V0.1',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_PDF_BINARY', status: 422 });
  });
});

describe('PLM Drawing Packages — Adversarial Security Regression (P0-2, P1-1..4, P1-9, P2-1..6)', () => {
  const ownerActor = { userId: 'uid-me-owner-01', name: '结构工程师' };
  const docControlActor = { userId: 'uid-doc-ctrl-00', name: '文控管理员', roles: ['doc_control'] };
  const reviewerOne = { userId: 'uid-me-lead-02', name: '结构主管' };
  const reviewerTwo = { userId: 'uid-qa-lead-03', name: '品质工程师' };
  const outsiderActor = { userId: 'uid-outsider-99', name: '外部成员' };

  it('blocks P0-2 Mallory SoD bypass, P1-1 post-draft mutations, P1-2 path traversal, P1-3 fake PDF fabrication, and preserves P1-9 signoff rounds', async () => {
    const db = createInMemoryDb();
    const realPdf = await createSampleDrawingPdf({
      packageCode: 'DP-LAB4380-V0.3',
      drawingNo: 'LAB4380-DWG-001',
      version: 'V0.3',
    });
    const realPdfOriginalSha = createHash('sha256').update(realPdf).digest('hex');

    // P1-2: Reject path traversal in package_code
    await expect(
      createDrawingPackage(
        db,
        {
          package_code: '../../etc',
          product_code: 'LAB4380',
          product_name: 'LAB4380',
          package_name: 'Bad',
        },
        ownerActor,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

    const pkg = await createDrawingPackage(
      db,
      {
        package_code: 'DP-LAB4380-V0.3',
        product_code: 'LAB4380',
        product_name: 'LAB4380 测试设备',
        package_name: 'LAB4380 结构试产图纸包',
        version: 'V0.3',
        stage_stamp: 'trial',
        sign_before_download: true,
      },
      ownerActor,
    );

    // P1-2: Reject traversal in file_name, file_id, and client-supplied storage_key
    await expect(
      attachDrawingFile(
        db,
        pkg.package_code,
        { file_name: '../../passwd.pdf', craft_subfolder: '压铸件' },
        ownerActor,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

    await expect(
      attachDrawingFile(
        db,
        pkg.package_code,
        { file_id: '../evil', file_name: 'ok.pdf', craft_subfolder: '压铸件' },
        ownerActor,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

    await expect(
      attachDrawingFile(
        db,
        pkg.package_code,
        {
          file_name: 'ok.pdf',
          craft_subfolder: '压铸件',
          storage_key: '../../etc/shadow',
        } as any,
        ownerActor,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

    // Non-owner Mallory cannot attach files or organize folders even in draft
    await expect(
      attachDrawingFile(
        db,
        pkg.package_code,
        { file_name: 'injected.pdf', craft_subfolder: '压铸件' },
        outsiderActor,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_NOT_PACKAGE_OWNER', status: 403 });

    const attached = await attachDrawingFile(
      db,
      pkg.package_code,
      {
        file_id: 'DRW-PDF-001',
        file_name: 'LAB4380-HSG.pdf',
        craft_subfolder: '压铸件',
        drawing_no: 'LAB4380-DWG-001',
        cad_format: 'pdf',
        version: 'R0.3',
        size_bytes: realPdf.byteLength,
        sha256: realPdfOriginalSha,
      },
      ownerActor,
    );
    expect(attached.storage_key).toBe('drawing-packages/DP-LAB4380-V0.3/DRW-PDF-001-LAB4380-HSG.pdf');

    // P0-2 PoC: Non-creator Mallory tries to submit package listing herself as signer -> 403
    await expect(
      submitPackageForSignoff(
        db,
        {
          package_code: pkg.package_code,
          signers: [
            { signer_role: '结构主管', signer_user_id: outsiderActor.userId, signer_name: outsiderActor.name },
          ],
        },
        outsiderActor,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_NOT_PACKAGE_OWNER', status: 403 });

    // P0-2: Owner cannot list self or duplicate signers
    await expect(
      submitPackageForSignoff(
        db,
        {
          package_code: pkg.package_code,
          signers: [
            { signer_role: '结构工程师', signer_user_id: ownerActor.userId, signer_name: ownerActor.name },
          ],
        },
        ownerActor,
      ),
    ).rejects.toMatchObject({ code: 'SOD_SIGNER_CONFLICT', status: 400 });

    await expect(
      submitPackageForSignoff(
        db,
        {
          package_code: pkg.package_code,
          signers: [
            { signer_role: '结构主管', signer_user_id: reviewerOne.userId, signer_name: reviewerOne.name },
            { signer_role: '品质部', signer_user_id: reviewerOne.userId, signer_name: reviewerOne.name },
          ],
        },
        ownerActor,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

    // P0-2: Doc-control submitter cannot list themselves as a signer either
    await expect(
      submitPackageForSignoff(
        db,
        {
          package_code: pkg.package_code,
          signers: [
            { signer_role: '文控', signer_user_id: docControlActor.userId, signer_name: docControlActor.name },
          ],
        },
        docControlActor,
      ),
    ).rejects.toMatchObject({ code: 'SOD_SIGNER_CONFLICT', status: 400 });

    // Round 1 submit by doc-control admin -> rejected by reviewerOne
    const r1 = await submitPackageForSignoff(
      db,
      {
        package_code: pkg.package_code,
        signers: [
          { signer_role: '结构主管', signer_user_id: reviewerOne.userId, signer_name: reviewerOne.name },
          { signer_role: '品质部', signer_user_id: reviewerTwo.userId, signer_name: reviewerTwo.name },
        ],
      },
      docControlActor,
    );
    expect(r1.package.signoff_round).toBe(1);

    // P0-2: Submitter (docControlActor) blocked from self-approving too -> 403 SOD_SELF_APPROVAL_FORBIDDEN
    await expect(
      decidePackageSignoff(db, { package_code: pkg.package_code, decision: 'approved' }, docControlActor),
    ).rejects.toMatchObject({ code: 'SOD_SELF_APPROVAL_FORBIDDEN', status: 403 });

    // P1-1: Cannot attach files or organize folders while in_signoff
    await expect(
      attachDrawingFile(
        db,
        pkg.package_code,
        { file_name: 'late-file.pdf', craft_subfolder: '压铸件' },
        ownerActor,
      ),
    ).rejects.toMatchObject({ code: 'PACKAGE_NOT_DRAFT', status: 409 });

    await expect(
      organizeCraftFolders(
        db,
        { package_code: pkg.package_code, craft_folders: ['压铸件'], expected_lock_version: r1.package.lock_version },
        ownerActor,
      ),
    ).rejects.toMatchObject({ code: 'PACKAGE_NOT_DRAFT', status: 409 });

    // P2-6: Locked external user sees redacted paths in getDrawingPackageDetail
    const lockedDetail = await getDrawingPackageDetail(db, pkg.package_code, outsiderActor);
    expect(lockedDetail.download_allowed).toBe(false);
    expect(lockedDetail.files[0].storage_key).toBe('');
    expect(lockedDetail.files[0].stamped_storage_path).toBeNull();

    // Round 1 rejected -> back to draft
    const rejected = await decidePackageSignoff(
      db,
      { package_code: pkg.package_code, decision: 'rejected', comment: '需修正公差' },
      reviewerOne,
    );
    expect(rejected.package.status).toBe('draft');

    // Round 2 resubmit -> P1-9 preserves Round 1 history!
    const r2 = await submitPackageForSignoff(
      db,
      {
        package_code: pkg.package_code,
        signers: [
          { signer_role: '结构主管', signer_user_id: reviewerOne.userId, signer_name: reviewerOne.name },
          { signer_role: '品质部', signer_user_id: reviewerTwo.userId, signer_name: reviewerTwo.name },
        ],
      },
      ownerActor,
    );
    expect(r2.package.signoff_round).toBe(2);

    const a1 = await decidePackageSignoff(
      db,
      { package_code: pkg.package_code, decision: 'approved', comment: 'R2 审核通过' },
      reviewerOne,
    );
    // P2-1: Cannot re-decide or flip an already decided signoff even via explicit signoff_id
    await expect(
      decidePackageSignoff(
        db,
        { package_code: pkg.package_code, decision: 'rejected', signoff_id: a1.signoff.id },
        reviewerOne,
      ),
    ).rejects.toMatchObject({ code: 'SIGNOFF_ALREADY_DECIDED', status: 409 });

    const a2 = await decidePackageSignoff(
      db,
      { package_code: pkg.package_code, decision: 'approved', comment: '品质核验通过' },
      reviewerTwo,
    );
    expect(a2.package.status).toBe('approved');

    // P1-1: Cannot attach files after approval!
    await expect(
      attachDrawingFile(
        db,
        pkg.package_code,
        { file_name: 'sneak-after-approval.pdf', craft_subfolder: '压铸件' },
        ownerActor,
      ),
    ).rejects.toMatchObject({ code: 'PACKAGE_NOT_DRAFT', status: 409 });

    // P0-2: Non-owner Mallory cannot release approved package -> 403
    await expect(
      releaseDrawingPackage(db, pkg.package_code, outsiderActor, {
        readSourcePdf: async () => realPdf,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_NOT_PACKAGE_OWNER', status: 403 });

    // P1-3: Fail closed when real source PDF is missing (NEVER fabricate fake PDF!)
    await expect(releaseDrawingPackage(db, pkg.package_code, ownerActor, {})).rejects.toMatchObject({
      code: 'SOURCE_PDF_MISSING',
      status: 422,
    });
    await expect(
      releaseDrawingPackage(db, pkg.package_code, ownerActor, { readSourcePdf: async () => null }),
    ).rejects.toMatchObject({ code: 'SOURCE_PDF_MISSING', status: 422 });

    // P1-4: Stale expectedLockVersion fails with 409 LOCK_VERSION_CONFLICT
    await expect(
      releaseDrawingPackage(
        db,
        pkg.package_code,
        ownerActor,
        { readSourcePdf: async () => realPdf },
        { expectedLockVersion: 1 },
      ),
    ).rejects.toMatchObject({ code: 'LOCK_VERSION_CONFLICT', status: 409 });

    // Real release succeeds inside transaction, stamps real PDF, preserves original sha256 (P2-5)
    const releaseRes = await releaseDrawingPackage(
      db,
      pkg.package_code,
      ownerActor,
      { readSourcePdf: async () => realPdf },
      { stampedDate: '2026-12-10', expectedLockVersion: a2.package.lock_version },
    );
    expect(releaseRes.package.status).toBe('released');
    expect(releaseRes.stamped_files).toHaveLength(1);
    expect(releaseRes.stamped_files[0].source_sha256).toBe(realPdfOriginalSha);
    expect(releaseRes.stamped_files[0].stamped_sha256).not.toBe(realPdfOriginalSha);
    expect(db.getTransactionCount()).toBeGreaterThanOrEqual(5);

    const finalDetail = await getDrawingPackageDetail(db, pkg.package_code, outsiderActor);
    expect(finalDetail.download_allowed).toBe(true);
    expect(finalDetail.files[0].sha256).toBe(realPdfOriginalSha);
    expect(finalDetail.files[0].stamped_sha256).toBe(releaseRes.stamped_files[0].stamped_sha256);
    // P1-9: Both round 1 & round 2 signoffs preserved in signoff_history!
    expect(finalDetail.signoff_history?.length).toBe(4);
    expect(finalDetail.signoffs.every((s) => s.round === 2)).toBe(true);

    // P2-17: Pagination on listDrawingPackages
    const paged = await listDrawingPackages(db, { limit: 1, offset: 0 });
    expect(paged.total).toBe(1);
    expect(paged.limit).toBe(1);

    const authzDl = await authorizePackageFileDownload(db, pkg.package_code, attached.file_id, outsiderActor);
    expect(authzDl.preferredStoragePath).toBe('stamped/DP-LAB4380-V0.3/DRW-PDF-001-trial.pdf');
  });

  it('enforces P2-3 non-empty signoffs on approved packages and P2-4 no "system" owner fallback', () => {
    expect(() =>
      assertDownloadAllowed(
        {
          package_code: 'DP-EMPTY',
          status: 'approved',
          sign_before_download: true,
          owner_user_id: '',
          created_by_user_id: '',
          signoff_round: 1,
        },
        [],
        { userId: 'system', name: '系统' },
      ),
    ).toThrow(/缺少有效全员批准会签记录/);

    expect(() =>
      assertDownloadAllowed(
        {
          package_code: 'DP-DRAFT',
          status: 'draft',
          sign_before_download: true,
          owner_user_id: '',
          created_by_user_id: '',
          signoff_round: 0,
        },
        [],
        { userId: 'system', name: '系统' },
      ),
    ).toThrow(/会签前锁定下载/);
  });
});
