import { hasContactData, shellSearchResultSchema } from '../../workbench-shell/src/shared/registration';
import { isPriceFreeSearchResult } from '../../workbench-shell/src/shared/search-privacy';
import type { DirectoryEntity, Page } from './contracts';
import { formatEntityType, ontologyWords } from './client/i18n';
import { formatOwnerLine } from './client/owner-lines';
import { entityPath } from './client/route';

export async function searchEntities(query: string, chinese: boolean,
  list: (input: { keyword: string; limit: number }) => Promise<Page<DirectoryEntity>>) {
  const words = ontologyWords(chinese);
  const keyword = query.trim();
  if (!keyword || keyword.length > 250) return [];
  const { items } = await list({ keyword, limit: 12 });
  return items.flatMap(row => {
    const ownerLabel = formatOwnerLine(row.owner_line, chinese, { emptyLabel: words.noOwner });
    const detail = formatEntityType(row.entity_type, chinese) + ' · ' + ownerLabel;
    const name = row.display_name;
    const code = row.canonical_code;
    if ([name, code, detail].some(hasContactData)) return [];
    const result = {
      id: 'entity:' + row.entity_id, path: entityPath(row.entity_id),
      label: name + ' · ' + code, detail,
    };
    if (!isPriceFreeSearchResult(result)) return [];
    const shortCode = code.slice(0, 70);
    result.label = name.slice(0, 97 - shortCode.length) + ' · ' + shortCode;
    const parsed = shellSearchResultSchema.safeParse(result);
    return parsed.success ? [parsed.data] : [];
  });
}
