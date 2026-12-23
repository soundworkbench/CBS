import { describe, expect, it, vi } from 'vitest';
import { computeWorkbenchCapabilities, VAULT_PRIVILEGED_ROLES } from '../src/shared/access-control';
import { parseVaultFileNote } from '../src/shared/plm/vault';
import { createPlmVaultAndP3Actions } from '../src/server/plugin-vault-p3-actions';
import { createPlmCoreActions } from '../src/server/plugin-plm-actions';
import { getBomLinkedDocsBatch } from '../src/server/plm/bom-linked-docs-service';
import { sanitizeMcpRead } from '../src/server/mcp/tools';
import { forProjectViewer } from '../src/server/project-scope';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

function setup() {
  const audit: any[] = [];
  const rows = ['公开', '内部', '待核', '机密'].map((confidentiality, index) => ({
    id: index + 1, sap_code: 'S1', file_id: 'F' + index, file_name: 'drawing' + index + '.pdf',
    doc_master_id: 'MASTER', version: 'A.' + (index + 1), lifecycle: '已发布', storage_key: 'seed/demo',
    note: JSON.stringify({ confidentiality, archivePath: 'A/B', versionDigest: 'hidden', nodeHash: 'hidden' }),
  }));
  const db: any = {
    getCollection(name: string) {
      if (name === 'rd_access_audit_logs') return { model: { create: async (entry: any) => audit.push(entry) } };
      if (name === 'rd_plm_files') return { model: {
        findAll: async () => rows,
        findOne: async ({ where }: any) => rows.find(row => row.file_id === where.file_id),
      } };
    },
  };
  const actions = { ...createPlmVaultAndP3Actions(db), ...createPlmCoreActions(db) };
  async function call(name: string, role: string, query = {}) {
    const ctx: any = { request: { method: 'GET', query, headers: {} }, action: { params: {} },
      state: { currentUser: { id: 7, nickname: '测试操作者', roles: [role] }, currentRole: role }, status: 200 };
    await actions[name]!(ctx, async () => {});
    return ctx;
  }
  return { db, rows, call, audit };
}

describe('controlled vault authorization', () => {
  it.each(['绝密', '机密', '秘密', 'SECRET', 'Confidential'])('projects only safe fields for %s', level => {
    const note = JSON.stringify({ confidentiality: level, archivePath: 'A/B', purpose: '评审', source: 'PLM',
      objectHash: 'private', versionDigest: 'private', nodeHash: 'private' });
    expect(parseVaultFileNote(note + ' · 已发布', 'a.pdf')).toEqual({
      confidentiality: 'secret', archivePath: 'A/B', purpose: '评审', source: 'PLM',
    });
    expect(parseVaultFileNote('', level + '.pdf').confidentiality).toBe('secret');
  });

  it.each(['rd_viewer', 'rd_member'])('denies writes, original downloads and packages for %s', async role => {
    const { call, audit } = setup();
    for (const action of ['plmVaultUpload', 'plmVaultUploadInit', 'plmVaultUploadChunk', 'plmVaultUploadComplete',
      'plmVaultRelease', 'plmReleasePkgs', 'plmReleasePkgCreate', 'plmReleasePkgDownload',
      'plmReleasePkgFileDownload', 'plmReleasePkgRevoke', 'plmVaultDownload']) {
      expect((await call(action, role, { fileId: 'F0', inline: '1' })).status, action).toBe(403);
    }
    expect(audit).toHaveLength(6);
    expect(audit.every(row => row.event_type === 'sensitive_action' && row.after_json.allowed === false)).toBe(true);
    expect(JSON.stringify(audit)).not.toMatch(/测试操作者|nickname|fileName|clientIp/);
  });

  it('preserves download and release denials if audit persistence fails', async () => {
    const { db, call } = setup();
    const getCollection = db.getCollection;
    const create = vi.fn().mockRejectedValue(new Error('audit unavailable'));
    db.getCollection = (name: string) => name === 'rd_access_audit_logs' ? { model: { create } } : getCollection(name);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const action of ['plmVaultDownload', 'plmVaultRelease']) {
        const response = await call(action, 'rd_viewer', { fileId: 'F0' });
        expect(response.status).toBe(403);
        expect(JSON.stringify(response.body)).not.toContain('audit unavailable');
      }
      expect(create).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it.each([['rd_member', 3], ['rd_viewer', 2], ['doc_control', 4]] as const)('scopes both file aliases and history for %s', async (role, total) => {
    const { call } = setup();
    const list = (await call('plmVaultFiles', role, { pageSize: '2' })).body.data;
    expect(list).toMatchObject({ total, totalAll: total, totalPages: Math.ceil(total / 2) });
    expect(list.files).toEqual(list.items);
    expect(list.files).toHaveLength(2);
    const history = (await call('plmVaultHistory', role, { docMasterId: 'MASTER' })).body.data;
    expect(history).toMatchObject({ total, latestFileId: 'F' + (total - 1), latestReleasedFileId: 'F' + (total - 1) });
    expect(history.items[0].metadata.archivePath).toBe('A/B');
    expect(JSON.stringify({ history, list })).not.toMatch(/versionDigest|nodeHash|hidden/);
  });

  it('checks classification before reading preview bytes and preserves the signoff lock', async () => {
    const { call, audit, rows } = setup();
    const preview = (role: string, fileId: string) => call('plmVaultDownload', role, { fileId, preview: 'file' });
    for (const role of ['rd_member', 'rd_viewer']) expect((await preview(role, 'F3')).status).toBe(403);
    expect((await preview('rd_viewer', 'F2')).status).toBe(403);
    // Visible seed files still lack verified originals.
    expect((await preview('rd_member', 'F2')).body.code).toBe('PREVIEW_UNVERIFIED');
    expect((await preview('plm_admin', 'F3')).body.code).toBe('PREVIEW_UNVERIFIED');
    expect(audit).toHaveLength(5);
    expect(audit.every(row => row.after_json.action === 'plmVaultPreview')).toBe(true);
    for (const role of VAULT_PRIVILEGED_ROLES) {
      expect((await call('plmVaultDownload', role, { fileId: 'F3' })).status).toBe(200);
      expect(audit.at(-1).after_json.allowed).toBe(true);
    }
    Object.assign(rows[3]!, { signoff_locked: true });
    expect((await call('plmVaultDownload', 'admin', { fileId: 'F3' })).body.code).toBe('SIGNOFF_REQUIRED_BEFORE_DOWNLOAD');
    expect(audit.at(-1).after_json.allowed).toBe(false);
  });

  it('protects all BOM queries and filters both linked document indexes', async () => {
    const { db, call } = setup();
    for (const action of ['plmBom', 'plmBomSearch', 'plmBomDiff', 'plmBomLinkedDocs', 'plmWhereUsed', 'plmBaselines', 'plmBaselineDiff']) {
      expect((await call(action, 'rd_viewer')).status, action).toBe(403);
    }
    const docs = await getBomLinkedDocsBatch(db, ['S1'], ['rd_member']);
    expect(docs.items[0]?.files).toHaveLength(3);
    expect(docs.bySapCode.S1?.files).toEqual(docs.items[0]?.files);
    expect(JSON.stringify(docs)).not.toContain('drawing3');
    expect(computeWorkbenchCapabilities(['rd_viewer', 'rd_member']).capabilities.canViewBom).toBe(true);
  });

  it('exposes unrelated complaints only to authorized roles without widening project access', async () => {
    const complaint = { source_type: 'customer_complaint', project_id: 'OTHER', owner_user_id: '2' };
    const db: any = { getCollection: (table: string) => ({ model: {
      findAll: async () => table === 'rd_ipd_issues' ? [complaint] : [],
    } }) };
    for (const role of ['rd_member', 'rd_viewer', 'qa_lead', 'rd_admin', 'quality_admin']) {
      const scoped = forProjectViewer(db, { userId: '1', roles: [role] });
      const results = await scoped.getCollection('rd_ipd_issues')!.model.findAll();
      expect(results).toHaveLength(['rd_member', 'rd_viewer'].includes(role) ? 0 : 1);
    }
  });

  it('limits MCP classification filtering to files while retaining global field redaction', () => {
    const project = { note: '机密', metadata: { securityLevel: 'secret' }, confidentiality: '绝密' };
    expect(sanitizeMcpRead({
      ...project, storageKey: 'private', files: [{ note: '机密' }],
      items: [{ fileId: 'F1', metadata: { securityLevel: 'secret' } }, { fileName: '绝密.pdf' },
        { doc_master_id: 'D1', confidentiality: '机密' }, { fileName: 'public.pdf', downloadUrl: '/file' }],
    })).toEqual({ ...project, files: [], items: [{ fileName: 'public.pdf' }] });
  });

  it('strips nested MCP download links, secret records and raw digests', () => {
    const { rows } = setup();
    const result: any = sanitizeMcpRead({ nested: { files: rows, downloadUrl: '/file', nodeHash: 'private' },
      url: '/api/plmWorkbench:plmVaultDownload?fileId=F0' });
    expect(result.nested.files).toHaveLength(3);
    expect(JSON.stringify(result)).not.toMatch(/download|nodeHash|hidden|drawing3|机密/i);
  });
});
