import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { BlueprintBenchmarkEvidence, BlueprintFeatureNode } from '@soundworkbench/workbench-kit/blueprint';
import { z } from 'zod';
import { workbenchIdPattern } from '../shared/registration';
import type { RegisteredBlueprint } from '../shared/server-registry';
import { matchesMime } from './attachment-storage';
import { McpError } from './mcp-keys';

const maxBytes = 8 * 1024 * 1024;
const assetFile = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,119}\.(png|jpe?g|webp)$/i)
  .refine(file => !file.includes('..'));
const assetQuery = z.object({ workbench: z.string().regex(workbenchIdPattern), file: assetFile }).strict();

// Both inputs are single validated path segments. Never follow a link in the private mount.
async function readPrivateFile(workbench: string, file: string) {
  const configured = process.env.WORKBENCH_BLUEPRINT_ASSETS_DIR;
  if (!configured?.trim()) return;
  const root = resolve(configured);
  const directory = join(root, workbench);
  const path = join(directory, file);
  try {
    if (!(await lstat(root)).isDirectory() || !(await lstat(directory)).isDirectory()) return;
    const before = await lstat(path);
    if (!before.isFile() || !before.size || before.size > maxBytes || await realpath(path) !== path) return;
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size) return;
      const buffer = Buffer.alloc(stat.size);
      const { bytesRead } = await handle.read(buffer);
      if (bytesRead === stat.size) return buffer;
    } finally {
      await handle.close();
    }
  } catch {
    // Missing, inaccessible and unsafe files have the same public response.
    return;
  }
}

export async function readBlueprintAsset(query: unknown, requireAccess: (workbench: string) => void) {
  const { workbench, file } = assetQuery.parse(query);
  requireAccess(workbench);
  const buffer = await readPrivateFile(workbench, file);
  const mime = /\.png$/i.test(file) ? 'image/png' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg';
  if (!buffer || !matchesMime(buffer, mime)) throw new McpError(404, 'Blueprint asset not found');
  return { mime, buffer };
}

const patch = z.object({
  matchId: z.string().min(1), matchIndex: z.number().int().nonnegative().safe(),
  product: z.string(), era: z.enum(['gen1', 'gen2', 'gen3']), summary: z.string(), caption: z.string(),
  assetFile, imageUrl: z.string(), sourceType: z.enum(['video_frame', 'live_capture', 'official_doc']),
  timestamp: z.string(), videoUrl: z.string(), referenceUrl: z.string(), capturedAt: z.string(),
}).partial().strict();
const overlay = z.object({ nodes: z.record(z.array(patch)).optional() }).strict();
type Patch = z.infer<typeof patch>;
type Benchmark = BlueprintBenchmarkEvidence & Pick<Patch, 'sourceType' | 'timestamp' | 'videoUrl' | 'capturedAt'>;

function isHttps(value: string | undefined): value is string {
  if (!value || !/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function mergeBenchmarks(workbench: string, original: BlueprintBenchmarkEvidence[], patches: Patch[]) {
  const result: Benchmark[] = [...original];
  patches.forEach(({ matchId, matchIndex, assetFile, imageUrl, videoUrl, referenceUrl, ...fields }, position) => {
    const index = matchId !== undefined ? original.findIndex(item => item.id === matchId) : matchIndex ?? position;
    const current = result[index];
    if (!current) return;
    const updated: Benchmark = { ...current, ...fields };
    if (assetFile) {
      updated.imageUrl = '/api/workbenchShell:blueprintAsset?workbench=' + encodeURIComponent(workbench)
        + '&file=' + encodeURIComponent(assetFile);
    } else if (isHttps(imageUrl)) {
      updated.imageUrl = imageUrl;
    }
    if (isHttps(videoUrl)) updated.videoUrl = videoUrl;
    if (isHttps(referenceUrl)) updated.referenceUrl = referenceUrl;
    result[index] = updated;
  });
  return result;
}

export async function withBenchmarkOverlay(spec: RegisteredBlueprint): Promise<RegisteredBlueprint> {
  const buffer = await readPrivateFile(spec.id, 'benchmarks-overlay.json');
  if (!buffer) return spec;
  try {
    const { nodes } = overlay.parse(JSON.parse(buffer.toString('utf8')));
    if (!nodes) return spec;
    const visit = (node: BlueprintFeatureNode): BlueprintFeatureNode => {
      const patches = Object.hasOwn(nodes, node.id) ? nodes[node.id] : undefined;
      return {
        ...node,
        ...(node.children && { children: node.children.map(visit) }),
        ...(node.benchmarks && patches && { benchmarks: mergeBenchmarks(spec.id, node.benchmarks, patches) }),
      };
    };
    return { ...spec, nodes: spec.nodes.map(visit) };
  } catch {
    return spec;
  }
}
