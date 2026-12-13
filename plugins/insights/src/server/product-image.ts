import { Readable } from 'node:stream';
import { ALLOWED_HOSTS, approvedDataUrl, DATA_API_PATH, mediaImagePath, mediaSection, productImagePath, type MediaKind } from './product-image-path';
import { InsightsData, storedMirrorPayload, text, WorkbenchError } from './workbench-data';

const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/avif']);
export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;
type Env = Readonly<Record<string, string | undefined>>;
const configuredHosts = new Set(ALLOWED_HOSTS);

function matchesImageType(bytes: Buffer, type: string) {
  const ascii = (start: number, end: number) => bytes.toString('ascii', start, end);
  switch (type) {
    case 'image/png': return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case 'image/jpeg': return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    case 'image/webp': return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    case 'image/avif': return ascii(4, 8) === 'ftyp' && /avi[fs]/.test(ascii(8, bytes.length));
    default: return false;
  }
}

export async function fetchProductImage(data: InsightsData, id: string, env: Env, fetcher = fetch, kind?: MediaKind) {
  if (id === '.' || id === '..') throw new WorkbenchError(400, 'invalid_source_id');
  const row = await data.findEntity(kind ? mediaSection(kind) : 'products', id);
  const payload = storedMirrorPayload(row);
  const approvedPath = kind ? mediaImagePath(kind, payload, id, true)
    : productImagePath(text(row.image_proxy_url) || text(payload.imageUrl), id, true);
  const base = approvedDataUrl(env.INSIGHTS_WORKBENCH_DATA_API_URL?.trim() ?? '', configuredHosts);
  const token = env.INSIGHTS_WORKBENCH_DATA_API_TOKEN?.trim();
  if (!base || base.pathname.replace(/\/$/, '') !== DATA_API_PATH || !token || /[\s\p{Cc}]/u.test(token)) {
    throw new WorkbenchError(503, 'image_proxy_unavailable');
  }
  if (!approvedPath) throw new WorkbenchError(404, 'image_not_found');
  const target = new URL(approvedPath, base.origin);
  const controller = new AbortController();
  try {
    const response = await fetcher(target, {
      redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
      headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg', Authorization: `Bearer ${token}` },
    });
    if (!response.ok || !response.body) {
      controller.abort();
      throw new WorkbenchError(response.status === 404 ? 404 : 502, 'image_unavailable');
    }
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    if (!imageTypes.has(type)) {
      controller.abort();
      throw new WorkbenchError(415, 'image_type_unsupported');
    }
    if (Number(response.headers.get('content-length')) > MAX_PRODUCT_IMAGE_BYTES) {
      controller.abort();
      throw new WorkbenchError(413, 'image_too_large');
    }
    // Validate the bounded body before sending headers so an overrun can still return 413.
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > MAX_PRODUCT_IMAGE_BYTES) {
          controller.abort();
          void reader.cancel().catch(() => {});
          throw new WorkbenchError(413, 'image_too_large');
        }
        chunks.push(chunk.value);
      }
    } finally {
      reader.releaseLock();
    }
    const header = Buffer.concat(chunks, Math.min(size, 64));
    if (!matchesImageType(header, type)) throw new WorkbenchError(415, 'image_type_unsupported');
    return { type, stream: Readable.from(chunks, { objectMode: false }) };
  } catch (error) {
    controller.abort();
    if (error instanceof WorkbenchError) throw error;
    throw new WorkbenchError(502, 'image_unavailable');
  }
}
