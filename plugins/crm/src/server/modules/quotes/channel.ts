import type { NotificationInput } from '../../../../../workbench-shell/src/shared/server-registry';
import { toCents, centsText } from '../../../shared/deal-domain';
import type { ActorReader, CrmActor } from '../../access';
import { Binds, type Row, type Tx } from '../../lead-store';
import { allowed, expiry, fields, id, iso, locked, log, masked, permissions, scope, state, statusOf, text, valid, type Store } from './common';
import { cityKey, country, normalize, type Geocoder } from './geography';
import { canonical, catalog, productMap } from './pricing';

const keys = ['customerName', 'countryCode', 'province', 'city', 'productCode', 'amount', 'expiresAt'];
export type Notify = (input: NotificationInput) => Promise<unknown>;

async function registration(store: Store, actor: CrmActor, raw: unknown, tx: Tx, now: Date, geocode?: Geocoder) {
  const data = fields(raw, keys);
  const customer = text(data.customerName, 180), province = text(data.province), city = text(data.city);
  const original = text(data.productCode, 80), countryRaw = text(data.countryCode, 40);
  const amount = toCents(data.amount);
  valid(amount && amount > 0);
  const product = productMap(await catalog(store, actor, tx)).get(canonical(original));
  valid(product);
  const norm = normalize(customer);
  valid(/[\p{L}\p{N}]/u.test(norm) && norm.length <= 180);
  return { customer_name: customer, norm_customer: norm, country_raw: countryRaw, country_code: country(countryRaw),
    product_raw: original, product_code: product.productCode, product_line: product.line, province, city,
    city_norm: await cityKey(province, city, geocode), amount: centsText(amount), expires_at: expiry(data.expiresAt, now) };
}

function similar(left: string, right: string) {
  if (left === right) return true;
  const limit = Math.floor(Math.max(left.length, right.length) / 5);
  if (!limit || Math.abs(left.length - right.length) > limit) return false;
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i++) {
    const next = [i];
    for (let j = 1; j <= right.length; j++) {
      next[j] = Math.min(previous[j] + 1, next[j - 1] + 1, previous[j - 1] + Number(left[i - 1] !== right[j - 1]));
    }
    if (Math.min(...next) > limit) return false;
    previous = next;
  }
  return previous[right.length] <= limit;
}

const dimensions = (row: Row) => [row.norm_customer, row.country_code, row.city_norm, row.product_code];
const occupy = (store: Store, row: Row, tx: Tx) => store.lock('channel:' + JSON.stringify(dimensions(row)), tx);

// This is the sole cross-owner probe. It returns no matching records or counts.
async function conflict(store: Store, row: Row, now: Date, tx: Tx, hardOnly = false) {
  const active = "status IN ('pending','approved') AND expires_at > $5 AND id <> $6";
  const args = [...dimensions(row), now.toISOString(), row.id ?? 0];
  const [exact] = await store.run(`SELECT 1 FROM crm_channel_registrations WHERE norm_customer=$1
    AND country_code=$2 AND city_norm=$3 AND product_code=$4 AND ${active} LIMIT 1`, args, tx);
  if (exact) return 'hard';
  if (hardOnly) return 'none';
  const matches = await store.run(`SELECT norm_customer,(country_code=$2 AND city_norm=$3 AND product_code=$4) AS nearby
    FROM crm_channel_registrations WHERE ${active} AND ((country_code=$2 AND city_norm=$3 AND product_code=$4)
      OR char_length(norm_customer) BETWEEN char_length($1::text)*0.8 AND char_length($1::text)*1.25)`, args, tx);
  return matches.some(r => r.nearby || similar(String(row.norm_customer), String(r.norm_customer))) ? 'soft' : 'none';
}

export function channelView(row: Row, now: Date, viewer: CrmActor) {
  const summary = { id: String(row.id), status: statusOf(row, now) };
  if (masked(viewer)) return summary;
  return { ...summary, customerName: row.customer_name, countryCode: row.country_code, province: row.province, city: row.city,
    productCode: row.product_code, amount: row.amount, ownerId: String(row.owner_id), reason: row.reason,
    startsAt: row.starts_at ? iso(row.starts_at) : null, expiresAt: iso(row.expires_at) };
}

export async function channelAction(store: Store, actor: CrmActor, action: string, input: unknown, tx: Tx,
  clock: () => Date, geocode?: Geocoder) {
  if (action === 'check' || action === 'submit') {
    const data = await registration(store, actor, input, tx, clock(), geocode);
    if (action === 'submit') await occupy(store, data, tx);
    const now = clock();
    valid(new Date(data.expires_at) > now);
    const level = await conflict(store, data, now, tx);
    if (action === 'check') return { conflict: level };
    state(level !== 'hard', 'DUPLICATE');
    const values = { ...data, owner_id: actor.id, department: actor.department, team: actor.team, region_code: actor.region, status: 'pending' };
    const [record] = await store.run(`INSERT INTO crm_channel_registrations (${Object.keys(values).join(',')})
      VALUES (${Object.keys(values).map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`, Object.values(values), tx);
    await log(store, tx, actor.id, 'channel', 'submit', record);
    return { ...channelView(record, now, actor), conflict: level };
  }

  const approve = action === 'approve';
  valid(approve || action === 'reject');
  const data = fields(input, approve ? ['id'] : ['id', 'reason']);
  const reason = approve ? null : text(data.reason, 500);
  const record = await locked(store, 'channel', actor, id(data.id), tx);
  allowed(String(record.owner_id) !== actor.id);
  await occupy(store, record, tx);
  const now = clock();
  state(statusOf(record, now) === 'pending');
  if (approve) state(await conflict(store, record, now, tx, true) !== 'hard', 'DUPLICATE');
  const [updated] = await store.run(`UPDATE crm_channel_registrations SET status=$2,reason=$3,starts_at=$4,decided_by=$5
    WHERE id=$1 AND status='pending' AND expires_at>$6 RETURNING *`,
  [record.id, approve ? 'approved' : 'rejected', reason, approve ? now.toISOString() : null, actor.id, now.toISOString()], tx);
  state(updated);
  await log(store, tx, actor.id, 'channel', action, updated);
  return channelView(updated, now, actor);
}

export async function reminders(store: Store, read: ActorReader, notify: Notify, now: Date) {
  const due = await store.run(`SELECT id,owner_id FROM crm_channel_registrations WHERE status='approved'
    AND reminded_at IS NULL AND expires_at>$1 AND expires_at<=$1::timestamptz + interval '7 days' ORDER BY expires_at`,
  [now.toISOString()]);
  for (const row of due) {
    try {
      const owner = await read(String(row.owner_id));
      const eligible = await store.transact(async tx => {
        const { viewer } = await permissions(store, owner, 'channel', tx);
        const b = new Binds();
        return (await store.run(`SELECT id FROM crm_channel_registrations WHERE id=${b.add(row.id)}
          AND owner_id=${b.add(owner.id)} AND status='approved' AND reminded_at IS NULL
          AND expires_at>${b.add(now.toISOString())} AND ${scope('channel', viewer, b)}`, b.values, tx)).length === 1;
      });
      if (!eligible) continue;
      const result = await notify({ domain: 'crm', channel: 'feishu', recipientUserId: owner.id, eventType: 'status_change',
        objectId: 'channel-' + row.id, dedupeKey: 'crm-channel-expiry:' + row.id, title: '渠道报备保护期即将结束',
        actionUrl: '/crm/quotes' }) as { status?: string } | undefined;
      if (result?.status === 'failed' || result?.status === 'suppressed') continue;
      await store.run("UPDATE crm_channel_registrations SET reminded_at=$2 WHERE id=$1 AND status='approved' AND reminded_at IS NULL",
        [row.id, now.toISOString()]);
    } catch { /* A disabled owner must not prevent delivery to other owners. */ }
  }
}
