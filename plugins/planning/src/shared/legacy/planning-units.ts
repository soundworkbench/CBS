import organization from '../default-organization.json';
/** 规划单元：公司、三条产品线，以及四个销售部、公研、职能管理六个配套单元。 */
export const UNIT_SCOPES = ['sales', 'research', 'function'] as const;
export type UnitScope = typeof UNIT_SCOPES[number];
export type PlanningScope = 'company' | 'product_line' | UnitScope;
export const PLANNING_SCOPES: readonly PlanningScope[] = ['company', 'product_line', ...UNIT_SCOPES];

export type PlanningUnitDefinition = { lineId: string; recordId: string; scope: UnitScope; name: string; position: number };
/** 四个销售部各是一个独立单元，共用 sales 的板块定义；公研、职能管理各自一个单元。 */
export const PLANNING_UNITS: readonly PlanningUnitDefinition[] = organization.units as PlanningUnitDefinition[];
export const SALES_DEPARTMENTS = PLANNING_UNITS.filter(unit => unit.scope === 'sales').map(unit => unit.name);
export const UNIT_NAMES: Record<UnitScope, string> = { sales: '销售', research: '公研', function: '职能管理' };

export const isUnitScope = (value: unknown): value is UnitScope => UNIT_SCOPES.includes(value as UnitScope);
export const unitOfLine = (lineId: string): PlanningUnitDefinition | null =>
  PLANNING_UNITS.find(unit => unit.lineId === lineId.toUpperCase()) ?? null;
