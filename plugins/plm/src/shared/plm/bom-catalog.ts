import type { DraftBomStatus } from '../draft-ebom/types';

export interface PlmBomCatalogFilter {
  /** Omit for a global keyword search. Without keywords the default is all formal BOMs. */
  groupKey?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface PlmBomCatalogNode {
  id: string;
  label: string;
  keywords: string[];
  count: number;
  hitCount: number;
  children?: PlmBomCatalogNode[];
}

export interface PlmBomCatalogItem {
  bomKey: string;
  productId: string;
  productName: string;
  sapCode: string | null;
  productType: string | null;
  plant: string | null;
  baseRev: string;
  lineCount: number;
  dataSource: 'sap_live' | 'draft';
  isDraft: boolean;
  draftBomId: number | null;
  draftStatus: DraftBomStatus | null;
}

export interface PlmBomCatalogTree {
  shortcuts: Array<PlmBomCatalogNode & { key: 'all' | 'finished' | 'pcba_semi' | 'drafts' }>;
  groups: PlmBomCatalogNode[];
  items: PlmBomCatalogItem[];
  total: number;
  page: number;
  pageSize: number;
  treeCounts: Record<string, number>;
}
