import { parseBeijingTime } from '../shared/beijing-time';
import { tenderDeadline, tenderStage } from '../shared/catalog';
import type { DigestEntry } from '../shared/digests';
import { stringValue } from '../shared/reader';
import type { JsonObject } from './sync/contracts';
import { safeProjectedId, sanitizeProjectedValue } from './sync/pii-sanitizer';

export function digestPublicationTime(payload: JsonObject) {
  return parseBeijingTime(stringValue(payload.publishedAt));
}

export function digestIndexFields(section: DigestEntry['section'], payload: JsonObject | null, id: unknown) {
  const projected = (sanitizeProjectedValue(payload) as JsonObject | null) ?? {};
  const time = digestPublicationTime(projected);
  const published_at = Number.isFinite(time) ? new Date(time) : null;
  const digest_eligible = Boolean(published_at && stringValue(projected.title).trim() && safeProjectedId(id));
  if (section === 'news') return { published_at, digest_eligible };

  const deadline = tenderDeadline(projected);
  return {
    published_at,
    // Publication eligibility is static. The query evaluates the deadline at read time.
    digest_eligible: digest_eligible && tenderStage(projected, -Infinity) === 'active',
    digest_deadline: Number.isFinite(deadline) ? new Date(deadline) : null,
  };
}
