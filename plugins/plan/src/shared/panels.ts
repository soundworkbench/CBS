import type { AnnualRelease, AnnualSnapshot, AnnualStatus, AnnualTransition, AnnualTransitionResult, AnnualView, ReviewSummary } from './annual-review';
import type { ArchNode, Resolution } from './legacy/architecture-version';
import type { resolveCatalog } from './legacy/catalog-version';
import type { PlanningScope } from './legacy/planning-units';
import type { GridEdit, GridRow } from './legacy/planning-cell-grid';
import type { PlanningLineProjection } from './legacy/planning-section-rows';
import type { TargetTier } from './legacy/target-tiers';

export type Unit = { id: string; name: string; scope: PlanningScope; aliases?: string[] };
export type TableAddress = { line: string; section: string; table: number };
export type WriteTable = TableAddress & { revision: number; edit: GridEdit; via?: 'upload' };
export type Table = {
  index: number; name: string; columns: string[]; rows: GridRow[];
  revision: number; editable: boolean; free: boolean; options: Record<number, string[]>;
};
export type SectionSummary = {
  number: string; title: string; group: string; status: string; tableCount: number; deadline: string | null;
};
export type Chapter = SectionSummary & { guidance: string; tables: Table[]; providers?: string[]; canConfirm?: boolean; checks?: Check[] };
export type AnnualWorkspace = { unit: Unit; owner: string | null; sections: SectionSummary[]; draftCount: number };
export type AnnualMy = {
  units: { unit: Unit; chapters: SectionSummary[] }[];
  collaborations: (SectionSummary & { unit: Unit; providers: string[] })[];
};
type ComparisonAmount = { amount: number; prefill: boolean } | null;
export type TargetComparison = {
  lines: Unit[];
  rows: { year: number; tier: TargetTier; company: ComparisonAmount; values: ComparisonAmount[];
    total: ComparisonAmount; difference: ComparisonAmount }[];
};
export type AnnualMaterial = { id: string; title: string; kind: 'document' | 'foundation'; updatedAt: string };
export type AnnualMaterialContent = { title: string } & ({ markdown: string } | {
  foundation: NonNullable<PlanningLineProjection['foundation']>;
});
export type AnnualDraft = { id: string; status: string; at: string; submitter: string; sections: string[] };
export type AnnualHistory = {
  id: string; at: string; kind: 'table' | 'template' | 'section'; actor: string | null; operation: string;
  table: number | null; revision: string | null; before: unknown; after: unknown;
};
export type AnnualExportInput = { line: string; section?: string; table?: number; mode: 'chapter' | 'table' | 'unit' | 'lines' | 'markdown' | 'template' };
export type AnnualExportFile = { name: string; mime: string; base64: string };
export type Check = { id: string; title: string; result: string; summary: string; items: { name: string; detail: string }[] };

export type TargetTiers = { tier: TargetTier; year: number; amount: number; unit: string; source: string; prefill?: boolean; proposed?: boolean }[];
export type Targets = {
  years: number[]; baseYear: number; tiers: TargetTiers;
  financial: Table | null; scorecard: Table | null; positioning: Table[];
  actual: { year: number; month: number; revenue: number | null; gross: number | null; perHead: number | null; marginRate: number | null } | null;
};

export type PlanningProductLine = { code: string; label: string; view: string; prefix: string };
export type Architecture = { baseline: ArchNode[]; owner: Resolution; revision: number } | null;
export type Catalog = (ReturnType<typeof resolveCatalog> & { baseline?: ReturnType<typeof resolveCatalog> }) | null;
export type CompanyArchitecture = { view: string; architecture: NonNullable<Architecture> }[];

export type OverviewUnit = Pick<Unit, 'id' | 'name' | 'scope'> & {
  owner: string | null;
  status: AnnualStatus;
  tiers: TargetTiers;
  sections: Pick<SectionSummary, 'number' | 'title' | 'group' | 'status'>[];
};
export type Overview = { years: number[]; company: OverviewUnit | null; lines: OverviewUnit[]; support?: OverviewUnit[] };
export type MarketCell = {
  cell_key: string;
  parent_cell_key?: string;
  cell_type?: 'application_l2' | 'industry_l2' | 'cross';
  application_id: string;
  application_name: string;
  application_group_id?: string;
  industry_id: string;
  industry_name: string;
  industry_group_id?: string;
  global_market_size_yi: number | null;
  serviceable_market_size_yi: number | null;
  our_revenue_2025_yi: number | null;
  competitor_revenue_allocated_yi: number | null;
  competitor_count: number | null;
  coverage_gap: boolean | null;
  our_solutions_on_sale: number;
  our_solutions_planned: number;
};
export type MarketSolution = { id: string; name: string; status: string };
export type MarketCompetitor = { company_id: string; name: string; allocated_revenue_yi: number | null; presence: string };
export type MarketDetail = MarketCell & {
  solutions?: MarketSolution[];
  segment_markets?: { id: string; name: string }[];
  competitors?: MarketCompetitor[];
  row_only_competitors?: MarketCompetitor[];
  other_allocated_companies?: MarketCompetitor[];
  parentCompetitors?: MarketCompetitor[];
  amount_rule?: string;
};
export type TechStatus = '未掌握' | '需迭代' | '已成熟' | '规划方向';
export type TechTree = {
  domains: { id: string; name: string; productCount?: number; technologies: {
    id: string; name: string; productCount?: number; trl?: number; statuses: TechStatus[];
    subtechnologies: { id: string; name: string; productCount?: number }[];
  }[] }[];
  platforms: { id: string; name: string; scope?: string; productCount?: number; technologies: string[] }[];
};

export type MarketGrid = { rows: MarketCell[]; aliases?: Record<'application' | 'industry', Record<string, string[]>> };

export type CatalogReference = {
  ontologyAvailable: boolean; rdAvailable: boolean; urn: string | null;
  models: { code: string; status: string; sap: string | null }[];
  rdNodes: { key: string; name: string; sap: string | null; versions?: string[] }[];
  cbb?: { name: string; sap: string }[];
};
export type CbbItem = { id: string; name: string; sap: string | null; category: string; grade: string; finished: number | null; boms: number | null };
export type CbbShelf = { available: boolean; items: CbbItem[] };

export type Reconciliation = {
  line: string; name: string; year: number; forecast: number | null; target: number | null; difference: number | null;
};
export type Growth = { reconciliation: Reconciliation[]; sections: Chapter[] };
export const budgetPhases = { estimate: '概算', budget: '预算', accounting: '核算', final: '决算' } as const;
export type BudgetPhase = keyof typeof budgetPhases;
export type BudgetVersion = { id: string; phase: BudgetPhase; at: string; actor: string; chapters: Chapter[] };
export type Budget = {
  sections: SectionSummary[]; checks: Check[]; draftReviews: { id: string; status: string; at: string }[];
  versions: Omit<BudgetVersion, 'chapters'>[]; canSaveVersion: boolean;
};
export type AiPackage = {
  unit: Unit; instructions: string; checks: Check[];
  sections: (Omit<Chapter, 'tables'> & { tables: { index: number; name: string; columns: string[]; rows: string[][] }[] })[];
};

export type McpCredential = { id: string; label: string; created_at: string; revoked_at: string | null; last_used_at: string | null };

export interface WorkbenchApi {
  mcpCredentials: { output: McpCredential[] };
  issueMcpCredential: { input: { label: string }; output: { credential: McpCredential; token: string } };
  revokeMcpCredential: { input: { id: string }; output: { id: string } };
  units: { output: Unit[] };
  overview: { output: Overview };
  productLines: { output: PlanningProductLine[] };
  companyArchitecture: { output: CompanyArchitecture };
  techTree: { output: TechTree };
  marketCells: { input: { level: 1 | 2 }; output: MarketGrid | null };
  marketDetail: { input: { level: 1 | 2; cell: string }; output: MarketDetail };
  targets: { input: { line: string }; output: Targets };
  architecture: { input: { view: string }; output: Architecture };
  catalog: { input: { productLine: string }; output: Catalog };
  productReference: { input: { key: string; code: string }; output: CatalogReference };
  cbb: { output: CbbShelf };
  growth: { input: { line: string }; output: Growth };
  budget: { input: { line: string }; output: Budget };
  chapter: { input: { line: string; section: string }; output: Chapter };
  annualMy: { output: AnnualMy };
  targetComparison: { output: TargetComparison };
  annualMaterials: { output: AnnualMaterial[] };
  annualMaterial: { input: Pick<AnnualMaterial, 'kind' | 'id'>; output: AnnualMaterialContent };
  annualWorkspace: { input: { line: string }; output: AnnualWorkspace };
  annualDrafts: { input: { line: string; page: number }; output: { total: number; pageSize: number; items: AnnualDraft[] } };
  annualHistory: { input: { line: string; section: string; page: number }; output: { pageSize: number; items: AnnualHistory[]; more: boolean } };
  annualExport: { input: AnnualExportInput; output: AnnualExportFile };
  confirmChapter: { input: { line: string; section: string; revisions: number[] }; output: Chapter };
  budgetVersion: { input: { line: string; id: string }; output: BudgetVersion };
  saveBudgetVersion: { input: { line: string; phase: BudgetPhase }; output: Omit<BudgetVersion, 'chapters'> };
  annualQueue: { output: { line: string; name: string }[] };
  annualState: { input: { line: string }; output: AnnualView };
  annualPreflight: { input: { line: string }; output: { revision: number; summary: ReviewSummary } };
  annualReleases: { input: { line: string }; output: AnnualRelease[] };
  annualRelease: { input: { line: string; id: string }; output: AnnualSnapshot };
  annualTransition: { input: AnnualTransition; output: AnnualTransitionResult };
  aiPackage: { input: { line: string }; output: AiPackage };
  saveTable: { input: WriteTable; output: Table };
}
