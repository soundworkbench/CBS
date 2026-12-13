export const digestKinds = ['daily', 'weekly'] as const;
export type DigestKind = typeof digestKinds[number];
export const digestSections = ['news', 'tenders'] as const;

export interface DigestEntry {
  title: string;
  summary: string;
  source: string;
  publishedAt: string;
  url: string | null;
  section: typeof digestSections[number];
  sourceId?: string;
}
export interface DigestSection { title: string; items: DigestEntry[] }
export interface DigestHighlight { title: string; detail?: string }
export interface DigestIssue {
  edition_key: string;
  kind: DigestKind;
  period_label: string;
  issue_no: number;
  published_at: string;
  highlights_json: DigestHighlight[];
  item_count: number;
  source_count: number;
  read_minutes: number;
  origin: 'upstream' | 'generated';
  save_locked?: true;
}
export interface DigestEdition extends DigestIssue { sections_json: DigestSection[] }
export interface DigestArchive {
  issues: DigestIssue[];
  edition: DigestEdition | null;
  canGenerate: boolean;
}
