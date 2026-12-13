import { namedRefs, normalized } from '../shared/reader';
import { MIRROR_TABLE_BY_SECTION as tables } from './collections';
import { personalFollows } from './reader';
import { safeProjectedId } from './sync/pii-sanitizer';
import { mirrorItem, mirrorPayload, text, type InsightsData } from './workbench-data';

export async function exhibitionCalendar(data: InsightsData, owner: string, sourceId?: string) {
  const followed = new Set((await personalFollows(data, owner))
    .filter(({ target_type }) => target_type === 'company').map(({ target_key }) => target_key));
  const lineLabels = new Map<string, string>();
  for await (const row of data.liveRows(tables.taxonomy, { node_type: 'productLines' })) {
    const code = safeProjectedId(row.source_id);
    const label = text(mirrorPayload(row).name);
    if (code && label) lineLabels.set(code, label);
  }
  const items = [];
  for await (const row of data.liveRows(tables.exhibitions, sourceId ? { source_id: sourceId } : {})) {
    const item = mirrorItem(row);
    if (!item.sourceId) continue;
    const participants = new Map<string, { id: string; filterKey: string; name: string; followed: boolean }>();
    for (const { id, name } of namedRefs(item.payload.participants)) {
      const code = safeProjectedId(id);
      const label = name || code;
      if (!label) continue;
      const filterKey = code || 'name:' + normalized(label);
      participants.set(filterKey, { id: code, filterKey, name: label, followed: followed.has(code) });
    }
    const lines = namedRefs(item.payload.lines).map(({ id, name }) => ({ id, name: lineLabels.get(id) ?? name }));
    items.push({ ...item, participants: [...participants.values()], lines,
      hasFollowedCompany: [...participants.values()].some(({ followed }) => followed) });
  }
  return { items };
}
