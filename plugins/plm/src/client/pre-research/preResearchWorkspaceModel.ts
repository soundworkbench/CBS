import {
  getPreResearchCategoryPriority,
  mapPreResearchCategoryLabel,
  type PreResearchDocumentItem,
  type PreResearchDomainKey,
} from './preResearchApi';

export type PreResearchMainTab = 'topics' | 'docs' | 'reviews_patents';

export const PRE_RESEARCH_TABS: ReadonlyArray<{ key: PreResearchMainTab; label: string }> = [
  { key: 'topics', label: '预研课题' },
  { key: 'docs', label: '资料总库' },
  { key: 'reviews_patents', label: '评审与专利' },
];

export const DOMAIN_FILTERS: readonly PreResearchDomainKey[] = ['all', 'chip', 'sensor', 'system'];

export type DocFormatFilter = 'all' | 'html' | 'md' | 'archive' | 'other';

export const DOC_FORMAT_FILTERS: ReadonlyArray<{ key: DocFormatFilter; label: string }> = [
  { key: 'all', label: '全部格式' },
  { key: 'html', label: 'HTML' },
  { key: 'md', label: 'Markdown' },
  { key: 'archive', label: '工程归档' },
  { key: 'other', label: '其他' },
];

export function matchDocFormat(doc: PreResearchDocumentItem, filter: DocFormatFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'html') return doc.isInlineHtml || doc.format === 'html';
  if (filter === 'md') return doc.format === 'md' || doc.format === 'markdown';
  if (filter === 'archive') return doc.isBinary;
  return !doc.isInlineHtml && doc.format !== 'html' && doc.format !== 'md' && doc.format !== 'markdown' && !doc.isBinary;
}

export function buildPreResearchDocTree(documents: readonly PreResearchDocumentItem[]) {
  const map = new Map<
    string,
    { topicKey: string; topicTitle: string; count: number; categories: Map<string, number> }
  >();
  for (const doc of documents) {
    const key = doc.topicKey || 'ungrouped';
    const entry = map.get(key) ?? {
      topicKey: key,
      topicTitle: doc.topicTitle || key,
      count: 0,
      categories: new Map<string, number>(),
    };
    entry.count += 1;
    const cat = mapPreResearchCategoryLabel(doc.category);
    entry.categories.set(cat, (entry.categories.get(cat) ?? 0) + 1);
    map.set(key, entry);
  }
  return Array.from(map.values()).map((entry) => ({
    ...entry,
    categories: new Map(
      Array.from(entry.categories.entries()).sort(
        ([a], [b]) => getPreResearchCategoryPriority(a) - getPreResearchCategoryPriority(b),
      ),
    ),
  }));
}
