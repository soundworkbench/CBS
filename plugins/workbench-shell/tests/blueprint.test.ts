import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellFixture } from './shell-fixture';
import type { BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';
import { resolveDomainBlueprintMeta, workbenchDomainSchema, workbenchRegistrationSchema,
  type WorkbenchRegistration } from '../src/shared/registration';
import { createWorkbenchRegistry } from '../src/shared/registry';
import { serverBlueprintRegistry } from '../src/shared/server-registry';

const sample: BlueprintWorkbenchSpec = {
  id: 'sample', title: 'Sample', updatedAt: '2026-01-01', nodes: [],
};

describe('blueprint mounting', () => {
  const domain: WorkbenchRegistration = {
    id: 'sample', shortName: 'Sample', basePath: '/sample', menus: [], group: 'strategy',
  };

  it('preserves legacy registrations and defers synchronous and asynchronous loaders', async () => {
    expect(resolveDomainBlueprintMeta(workbenchRegistrationSchema.parse(domain))).toBeUndefined();
    for (const loadSpec of [vi.fn(() => sample), vi.fn(async () => sample)]) {
      const registry = createWorkbenchRegistry();
      registry.register({ ...domain, systemBlueprint: { loadSpec } });
      const registered = registry.getSnapshot()[0]!;
      const meta = resolveDomainBlueprintMeta(registered);
      expect(meta).toEqual({ route: '/blueprint/sample', label: '系统蓝图' });
      expect(workbenchDomainSchema.parse({ ...domain, systemBlueprint: meta }).systemBlueprint).toEqual(meta);
      expect(workbenchDomainSchema.safeParse(registered).success).toBe(false);
      expect(loadSpec).not.toHaveBeenCalled();
      expect(await registered.systemBlueprint!.loadSpec!()).toBe(sample);
    }
  });

  it('keeps custom routes local to their owner and rejects invalid metadata', () => {
    const systemBlueprint = { route: '/sample/map', label: 'Map' };
    expect(resolveDomainBlueprintMeta(workbenchRegistrationSchema.parse({ ...domain, systemBlueprint })))
      .toEqual(systemBlueprint);
    for (const invalid of [{ route: '//outside' }, { route: '/sample2/map' }, { route: '/sample/../map' },
      { label: ' ' }, { loadSpec: 'loader' }, { extra: true }]) {
      expect(workbenchRegistrationSchema.safeParse({ ...domain, systemBlueprint: invalid }).success).toBe(false);
    }
  });
});

describe('server blueprints', () => {
  it('isolates hosts and snapshots, replaces by ID and ignores stale unloads even for the same input', () => {
    const app = { resourceManager: {} };
    const registry = serverBlueprintRegistry(app);
    const remove = registry.register(sample);
    expect(serverBlueprintRegistry(new Proxy(app, {})).get(sample.id)).toEqual(sample);
    expect(serverBlueprintRegistry({ resourceManager: {} }).get(sample.id)).toBeNull();
    expect(registry.listSummaries()[0]?.version).toBe(sample.updatedAt);
    const replacement = { ...sample, version: '2', title: 'Next' };
    const stale = registry.register(replacement);
    const current = registry.register(replacement);
    remove();
    stale();
    replacement.title = 'Changed';
    registry.get(sample.id)!.title = 'Edited';
    registry.listSummaries()[0]!.name = 'Edited';
    expect(registry.listSummaries()).toMatchObject([{ name: 'Next', version: '2', architectureBlocksCount: 0 }]);
    expect(registry.get(sample.id)?.title).toBe('Next');
    expect(() => registry.register({ ...sample, id: '../bad' })).toThrow();
    current();
    expect(registry.get(sample.id)).toBeNull();
    expect(registry.listSummaries()).toEqual([]);
  });

  it('counts only closed leaves with a complete four-part contract and evidence, and six distinct blocks', () => {
    const registry = serverBlueprintRegistry({ resourceManager: {} });
    const contract = {
      observableBehaviors: ['Saved'], userEntrypoints: ['Form'],
      preconditionsAndSteps: ['Submit'], knownPitfallsAndRedlines: ['Duplicate'],
    };
    const evidences = [{ id: 'test', title: 'Unit test' }];
    const spec: BlueprintWorkbenchSpec = {
      ...sample,
      nodes: [{ id: 'module', title: 'Module', status: 'done', children: [
        { id: 'a', title: 'A', status: 'verified', contract, evidences, viewForm: 'form' },
        { id: 'b', title: 'B', status: 'done', contract, viewForm: 'list', tabs: ['1', '2', '3', '4', '5'] },
        { id: 'c', title: 'C', status: 'verified', contract: { ...contract, userEntrypoints: [' '] }, evidences },
        { id: 'd', title: 'D', status: 'planned' },
      ] }],
      architecture: {
        layers: [{ id: 'l', name: 'Shell', responsibility: 'Navigation', components: [] }],
        stateMachines: [{ id: 's', objectName: 'Item', states: ['Open'], transitions: [], invariants: [] }],
        dataBoundaries: [{ id: 'b', objectName: 'Item', singleSourceOfTruth: 'Items', readonlyConsumers: [], contract: 'Read' }],
        permissionMatrix: { rows: [], securityGuards: ['Membership'] },
        qualityBaselines: [{ id: 'q', dimension: 'Latency', targetOrRule: 'Fast', fallbackOrRollback: 'Retry' }],
        adrs: [{ id: 'a', topic: 'Storage', decision: 'Host', rejectedAlternatives: 'Local' }], trimmed: ['Copy'],
      },
    };
    registry.register(spec);
    expect(registry.get(spec.id)).toEqual(spec);
    expect(registry.listSummaries()).toEqual([{
      id: 'sample', name: 'Sample', version: sample.updatedAt, moduleCount: 1, leafCount: 4,
      verifiedCount: 1, needsEvidenceCount: 2, contractsCount: 2, tabCompliantModules: 1, architectureBlocksCount: 6,
    }]);
    registry.register({ ...sample, architecture: {
      layers: [], permissionMatrix: { rows: [], securityGuards: [] }, adrs: [], trimmed: ['Copy'],
    } });
    expect(registry.listSummaries()[0]?.architectureBlocksCount).toBe(1);
  });
});

describe('private blueprint assets', () => {
  const env = 'WORKBENCH_BLUEPRINT_ASSETS_DIR';
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const query = { workbench: sample.id, file: 'frame.png' };
  const next = async () => undefined;
  const spec: BlueprintWorkbenchSpec = {
    ...sample,
    nodes: [{ id: 'parent', title: 'Parent', children: [{
      id: 'leaf', title: 'Leaf', benchmarks: [
        { id: 'first', era: 'gen1', product: 'A', summary: 'One' },
        { id: 'second', era: 'gen2', product: 'B', summary: 'Two' },
      ],
    }] }],
  };
  let root: string;
  let directory: string;
  let mapping: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'blueprint-'));
    directory = join(root, sample.id);
    mapping = join(directory, 'benchmarks-overlay.json');
    await mkdir(directory);
    vi.stubEnv(env, root);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it('requires a current member and GET even when the requested image exists', async () => {
    const { actions, context, users } = await shellFixture();
    const asset = actions.blueprintAsset!;
    await writeFile(join(directory, query.file), png);
    const ctx = { ...context('blueprintAsset', 'GET'), query };
    await expect(asset({ ...ctx, state: undefined }, next)).rejects.toThrow('401');
    await expect(asset({ ...ctx, request: { method: 'POST' } }, next)).rejects.toThrow('405');
    await expect(asset({ ...ctx, state: { ...ctx.state, currentRole: 'admin' } }, next)).rejects.toThrow('403');
    users.delete('1');
    await expect(asset(ctx, next)).rejects.toThrow('401');
  });

  it('rejects invalid path segments, duplicate parameters and unrecognized fields', async () => {
    const { actions, context } = await shellFixture();
    for (const invalid of [
      ...['../frame.png', 'a/b.png', 'a\\b.png', '.hidden.png', 'a..b.png', 'a.png\n', 'a.svg',
        'a'.repeat(121) + '.png', ['a.png']].map(file => ({ ...query, file })),
      { ...query, workbench: '../sample' }, { ...query, workbench: 'a/b' }, { ...query, extra: true },
    ]) {
      await expect(actions.blueprintAsset!({ ...context('blueprintAsset', 'GET'), query: invalid }, next))
        .rejects.toThrow('400');
    }
  });

  it('hides missing mounts, symlinks, oversized files and mismatched signatures', async () => {
    const { actions, context } = await shellFixture();
    const read = (file: string, workbench = sample.id) =>
      actions.blueprintAsset!({ ...context('blueprintAsset', 'GET'), query: { workbench, file } }, next);
    await writeFile(join(directory, query.file), png);
    await symlink(join(directory, query.file), join(directory, 'link.png'));
    await symlink(directory, join(root, 'alias'), 'dir');
    await writeFile(join(directory, 'fake.webp'), png);
    await writeFile(join(directory, 'large.png'), png);
    await truncate(join(directory, 'large.png'), 8 * 1024 * 1024 + 1);
    for (const file of ['absent.png', 'link.png', 'fake.webp', 'large.png']) {
      await expect(read(file)).rejects.toThrow('404');
    }
    await expect(read(query.file, 'alias')).rejects.toThrow('404');
    vi.stubEnv(env, join(root, 'absent'));
    await expect(read(query.file)).rejects.toThrow('404');
    vi.stubEnv(env, undefined);
    await expect(read(query.file)).rejects.toThrow('404');
  });

  it.each([
    { file: 'frame.png', mime: 'image/png', bytes: png },
    { file: 'frame-2.WEBP', mime: 'image/webp', bytes: Buffer.from('RIFF0000WEBP') },
    { file: 'frame_3.jpeg', mime: 'image/jpeg', bytes: Buffer.from('ffd8ff', 'hex') },
  ])('serves $file directly with private cache and nosniff', async ({ file, mime, bytes }) => {
    const { actions, context } = await shellFixture();
    await writeFile(join(directory, file), bytes);
    const headers = new Map<string, string>();
    const ctx = {
      ...context('blueprintAsset', 'GET'), query: { ...query, file },
      set(name: string, value: string) { headers.set(name, value); },
      set type(value: string) { headers.set('Content-Type', value); },
      get type() { return headers.get('Content-Type') ?? ''; },
    };
    await actions.blueprintAsset!(ctx, next);
    expect(ctx).toMatchObject({ status: 200, type: mime, withoutDataWrapping: true });
    expect(ctx.body).toEqual(bytes);
    expect(headers.get('Content-Type')).toBe(mime);
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Cache-Control')).toBe('private, max-age=3600');
  });

  it('overlays nested benchmarks by ID and index without modifying the registry or exposing selectors', async () => {
    const { app, session } = await shellFixture();
    const registry = serverBlueprintRegistry(app);
    registry.register(spec);
    const videoUrl = 'https://example.com/demo?t=222';
    const referenceUrl = 'https://example.com/reference';
    const unsafe = 'javascript:alert(1)';
    await writeFile(mapping, JSON.stringify({ nodes: { leaf: [
      { matchId: 'second', assetFile: query.file, imageUrl: 'https://example.com/unused.png',
        sourceType: 'video_frame', timestamp: '03:42', videoUrl, referenceUrl: unsafe, capturedAt: '2026-01-01' },
      { matchIndex: 0, era: 'gen3', product: 'C', summary: 'Three', caption: 'Detail',
        sourceType: 'live_capture', referenceUrl, videoUrl: unsafe, imageUrl: unsafe },
      { matchId: 'absent', caption: 'Ignored' },
    ] } }));
    const data = await session<BlueprintWorkbenchSpec>('blueprintGet', { id: spec.id });
    expect(data.nodes[0]?.children?.[0]?.benchmarks).toEqual([
      { id: 'first', era: 'gen3', product: 'C', summary: 'Three', caption: 'Detail',
        sourceType: 'live_capture', referenceUrl },
      { id: 'second', era: 'gen2', product: 'B', summary: 'Two',
        imageUrl: '/api/workbenchShell:blueprintAsset?workbench=sample&file=frame.png',
        sourceType: 'video_frame', timestamp: '03:42', videoUrl, capturedAt: '2026-01-01' },
    ]);
    expect(registry.get(spec.id)).toEqual(spec);
    await writeFile(mapping, JSON.stringify({ nodes: { leaf: [
      { imageUrl: 'https://example.com/frame.png', sourceType: 'official_doc' },
    ] } }));
    const refreshed = await session<BlueprintWorkbenchSpec>('blueprintGet', { id: spec.id });
    expect(refreshed.nodes[0]?.children?.[0]?.benchmarks).toEqual([
      { id: 'first', era: 'gen1', product: 'A', summary: 'One',
        imageUrl: 'https://example.com/frame.png', sourceType: 'official_doc' },
      { id: 'second', era: 'gen2', product: 'B', summary: 'Two' },
    ]);
  });

  it('returns the original spec for missing, malformed, invalid or symlinked overlays', async () => {
    const { app, session } = await shellFixture();
    const registry = serverBlueprintRegistry(app);
    registry.register(spec);
    const get = () => session('blueprintGet', { id: spec.id });
    await expect(get()).resolves.toEqual(spec);
    const other = join(root, 'other.json');
    await writeFile(other, JSON.stringify({ nodes: { leaf: [{ caption: 'Ignored' }] } }));
    await symlink(other, mapping);
    await expect(get()).resolves.toEqual(spec);
    await rm(mapping);
    for (const content of ['{', '{"nodes":[]}', ...[
      { matchIndex: -1 }, { assetFile: '../frame.png' }, { sourceType: 'unknown' }, { extra: true },
    ].map(invalid => JSON.stringify({ nodes: { leaf: [{ caption: 'Ignored' }, invalid] } }))]) {
      await writeFile(mapping, content);
      await expect(get()).resolves.toEqual(spec);
    }
    expect(registry.get(spec.id)).toEqual(spec);
  });
});
