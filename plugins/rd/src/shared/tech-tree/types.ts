/**
 * Shared SSOT Types for Technology Tree (`工程 → 复用 → 技术树`)
 * with bidirectional CBB Shelf & TRL 1–9 linkage.
 */

export const TECH_TREE_NODE_KINDS = ['domain', 'technology', 'subtechnology'] as const;
export type TechTreeNodeKind = (typeof TECH_TREE_NODE_KINDS)[number];

export const TECH_TREE_STATUSES = [
  '未掌握',
  '需迭代',
  '已成熟',
  '规划方向',
  '待评价',
] as const;
export type TechTreeStatus = (typeof TECH_TREE_STATUSES)[number];

export const TECH_TREE_LINK_TYPES = ['platform_tech', 'tech_product', 'tech_cbb'] as const;
export type TechTreeLinkType = (typeof TECH_TREE_LINK_TYPES)[number];

export interface DefaultTechTreeDomainSpec {
  readonly code: string;
  readonly name: string;
  readonly sortOrder: number;
}

export const DEFAULT_TECH_TREE_DOMAINS: readonly DefaultTechTreeDomainSpec[] = [
  { code: 'TD-ACOUSTICS', name: '声学', sortOrder: 1 },
  { code: 'TD-ALGORITHM', name: '算法', sortOrder: 2 },
  { code: 'TD-CHIP', name: '芯片', sortOrder: 3 },
  { code: 'TD-OTHER', name: '其他', sortOrder: 4 },
] as const;

export interface TechTreeTrlSummary {
  techCode: string;
  currentTrl: number;
  targetTrlForNpi: number;
  riskFlag: 'ready_for_npi' | 'needs_pre_research' | 'blocked_low_trl';
  npiBlocked: boolean;
  assessedAt: string;
}

export interface TechTreeCbbLinkSummary {
  sapCode: string;
  name: string;
  reuseGrade: string | null;
  distinctFinishedCount: number | null;
  note: string;
}

export interface TechTreeSubtechnologyNode {
  id: number | null;
  nodeCode: string;
  parentCode: string;
  domainCode: string;
  displayName: string;
  statuses: TechTreeStatus[];
  trlTechCode: string | null;
  trlSummary: TechTreeTrlSummary | null;
  ownerRole: string;
  summary: string;
  sortOrder: number;
  productCount: number;
  linkedProductCodes: string[];
  linkedCbbs: TechTreeCbbLinkSummary[];
  lockVersion: number;
}

export interface TechTreeTechnologyNode {
  id: number | null;
  nodeCode: string;
  parentCode: string;
  domainCode: string;
  displayName: string;
  statuses: TechTreeStatus[];
  trlTechCode: string | null;
  trlSummary: TechTreeTrlSummary | null;
  ownerRole: string;
  summary: string;
  sortOrder: number;
  productCount: number;
  linkedProductCodes: string[];
  linkedCbbs: TechTreeCbbLinkSummary[];
  subtechnologies: TechTreeSubtechnologyNode[];
  lockVersion: number;
}

export interface TechTreeDomainNode {
  id: number | null;
  nodeCode: string;
  displayName: string;
  summary: string;
  sortOrder: number;
  productCount: number;
  technologies: TechTreeTechnologyNode[];
  lockVersion: number;
}

export interface TechTreePlatformNode {
  id: number | null;
  platformCode: string;
  displayName: string;
  technicalScope: string;
  ownerRole: string;
  sortOrder: number;
  technologyCodes: string[];
  technologyNames: string[];
  linkedCbbs: TechTreeCbbLinkSummary[];
  lockVersion: number;
}

export interface TechTreeResponse {
  source: 'rd_ssot' | 'planning_fallback' | 'default_empty';
  domains: TechTreeDomainNode[];
  platforms: TechTreePlatformNode[];
  summary: {
    domainCount: number;
    technologyCount: number;
    subtechnologyCount: number;
    platformCount: number;
    trlLinkedCount: number;
    cbbLinkedCount: number;
    productLinkedCount: number;
  };
  updatedAt: string;
}
