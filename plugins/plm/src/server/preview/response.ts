import { open as fsOpen } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import type { ActionContext } from '@nocobase/server';
import { getQueryString } from '../auth-helpers';
import { PlmServiceError } from '../plm/common';
import { sendJson } from '../plugin-action-helpers';
import { isTerminalEncryptedHeader, MiB, type PreviewMode } from '../../shared/drawingPreview';
import type { PreviewInput, processPreview } from './process';

export function sendTerminalEncryptedPreview(ctx: ActionContext, sizeBytes: number): void {
  const header = (key: string, value: string) => {
    if (ctx.set) ctx.set(key, value);
    else (ctx.responseHeaders ??= {})[key] = value;
  };
  header('Cache-Control', 'private, no-store');
  header('X-Content-Type-Options', 'nosniff');
  header('Content-Security-Policy', "default-src 'none'; sandbox");
  header('X-RD-Preview-Encrypted', 'terminal-lock');
  header('Content-Type', 'application/json; charset=utf-8');
  ctx.withoutDataWrapping = true;
  ctx.status = 200;
  ctx.body = Buffer.from(
    JSON.stringify({ encrypted: true, format: 'terminal-lock', sizeBytes }),
    'utf8',
  );
}

export async function probeLocalEncryptedPreview(
  localPath: string,
): Promise<{ encrypted: boolean; sizeBytes: number }> {
  const fh = await fsOpen(localPath, 'r');
  try {
    const buf = Buffer.alloc(64);
    const [{ bytesRead }, st] = await Promise.all([fh.read(buf, 0, 64, 0), fh.stat()]);
    return {
      encrypted: isTerminalEncryptedHeader(buf.subarray(0, bytesRead)),
      sizeBytes: st.size,
    };
  } finally {
    await fh.close();
  }
}

// The build embeds the static parser bundle. File bytes only travel as worker data.
const parser = '__RD_PREVIEW_WORKER__';
let active = 0;

export function checkPreviewRequest(ctx: ActionContext, roles: readonly string[], mode: string) {
  const user = ctx.state?.currentUser;
  if (!user?.id || user.isGuest || !roles.some(role => !['guest', 'anonymous'].includes(role))) {
    throw new PlmServiceError('PREVIEW_DENIED', 403, '当前角色无权预览图档');
  }
  if (ctx.request.method?.toUpperCase() !== 'GET' || !['file','list','structure','board'].includes(mode)) {
    throw new PlmServiceError('INVALID_PREVIEW', 400, '预览参数无效');
  }
}

async function parse(input: PreviewInput) {
  if (active >= 3) throw new PlmServiceError('PREVIEW_BUSY', 503, '预览繁忙，请稍后再试');
  const worker = new Worker(parser, { eval: true, workerData: input, resourceLimits: { maxOldGenerationSizeMb: 256 } });
  active++;
  try {
    return await new Promise<Awaited<ReturnType<typeof processPreview>>>((resolve, reject) => {
      const timer = setTimeout(reject, 15000);
      worker.once('message', result => {
        clearTimeout(timer);
        if (result === 'ECAD_PREVIEW_INVALID_ENTRY') reject(result);
        else if (result) resolve(result);
        else reject();
      });
      worker.once('error', err => {
        clearTimeout(timer);
        reject(err);
      });
      worker.once('exit', () => {
        clearTimeout(timer);
        reject();
      });
    });
  } catch (error) {
    if (error === 'ECAD_PREVIEW_INVALID_ENTRY') {
      throw new PlmServiceError(error, 400, '压缩包条目名称无效');
    }
    throw new PlmServiceError('INVALID_PREVIEW', 422, '文件损坏、格式不支持或超过预览限制');
  } finally {
    await worker.terminate();
    active--;
  }
}

export async function servePreview(ctx: ActionContext, mode: string, name: string, bytes: Buffer) {
  const member = getQueryString(ctx, 'member');
  if (mode === 'file' && !member && isTerminalEncryptedHeader(bytes)) {
    sendTerminalEncryptedPreview(ctx, bytes.length);
    return;
  }
  if (bytes.length > 80 * MiB) throw new PlmServiceError('PREVIEW_SIZE', 413, '文件过大');
  const result = await parse({ mode: mode as PreviewMode, member, name, bytes });
  const header = (key: string, value: string) => {
    if (ctx.set) ctx.set(key, value);
    else (ctx.responseHeaders ??= {})[key] = value;
  };
  header('Cache-Control', 'private, no-store');
  header('X-Content-Type-Options', 'nosniff');
  header('Content-Security-Policy', "default-src 'none'; sandbox");
  if (result.bytes) {
    const out = Buffer.from(result.bytes);
    if (isTerminalEncryptedHeader(out)) {
      sendTerminalEncryptedPreview(ctx, out.length);
      return;
    }
    header('Content-Type', result.mime);
    header('Content-Disposition', result.mime === 'application/octet-stream' ? 'attachment' : 'inline');
    ctx.withoutDataWrapping = true;
    ctx.status = 200;
    ctx.body = out;
  } else sendJson(ctx, result.data, 200);
}
