import organization from '../default-organization.json';
// 产品目录的“基线 + 负责人版本”：基线是产品目录页现有的数据（情报中心事实数据生成），负责人版本是叠加在基线上的改动清单。
// 一份版本对应一个规划单元下的一条目录产品线。页面、MCP 和服务端读写共用这里的校验与叠加规则，三处结果一致。

export const CATALOG_LINES = organization.lines;
export type CatalogLine = typeof CATALOG_LINES[number]['code'];
/** 单元编号或产品线别名对应的目录产品线。 */
export const lineOfAlias = (value: unknown): CatalogLine | null => {
  const token = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return CATALOG_LINES.find(item => item.code === token || item.prefix === token)?.code ?? null;
};

export type CatalogFamily = { code: string; name: string };
export type CatalogSeries = { id: string; name: string; family: string };
export type CatalogProduct = {
  id: string; name: string; code: string; family: string; series: string | null; status: string; note: string; origin: string;
  sap?: string;
  specs?: { key: string; label: string; values: string[] }[];
  counterparts?: { id: string; company: string; model: string; strength: string; position: string; status: string }[];
};
export type CatalogBaseline = { families: CatalogFamily[]; series: CatalogSeries[]; products: CatalogProduct[] };

/** 产品成熟度。 */
export const CATALOG_MATURITIES = ['M1', 'M2', 'M3', 'M4'] as const;
export type CatalogMaturity = typeof CATALOG_MATURITIES[number];

/** 改动的对象：不写 kind 是产品；kind 为 family 是产品类（id 即产品类编号），series 是系列。 */
export type CatalogNodeKind = 'family' | 'series';
type ProductOp<T> = T & { kind?: undefined };
export type CatalogProductOp = ProductOp<
  | { op: 'add'; id: string; name: string; family: string; series?: string; status?: string; note?: string; code?: string }
  | { op: 'remove'; id: string }
  | { op: 'rename'; id: string; name: string }
  | { op: 'status'; id: string; status: string }
  | { op: 'note'; id: string; note: string }
  | { op: 'move'; id: string; family: string; series?: string }
  | { op: 'tags'; id: string; tags: string[]; maturity?: CatalogMaturity | null }
  | { op: 'clear'; id: string }>;
export type CatalogNodeOp =
  | { op: 'add'; kind: 'family'; id: string; name: string; note?: string }
  | { op: 'add'; kind: 'series'; id: string; name: string; family: string; note?: string }
  | { op: 'remove'; kind: CatalogNodeKind; id: string }
  | { op: 'rename'; kind: CatalogNodeKind; id: string; name: string }
  | { op: 'note'; kind: CatalogNodeKind; id: string; note: string }
  | { op: 'clear'; kind: CatalogNodeKind; id: string };
export type CatalogOp = CatalogProductOp | CatalogNodeOp;

const CATALOG_NODE_LABEL: Record<CatalogNodeKind, string> = { family: '产品类', series: '系列' };

export type CatalogChange = 'added' | 'removed' | 'changed';
export type CatalogField = 'name' | 'status' | 'note' | 'family' | 'series';
/** 标签与成熟度只来自负责人版本，基线产品没有。 */
export type CatalogMarks = { tags: string[]; maturity: CatalogMaturity | null };
export type ResolvedProduct = CatalogProduct & CatalogMarks & { change: CatalogChange | null; was?: Partial<Pick<CatalogProduct, CatalogField> & CatalogMarks> };
type NodeDiff = { note: string; change: CatalogChange | null; was?: { name?: string; note?: string } };
export type ResolvedFamily = CatalogFamily & NodeDiff;
export type ResolvedSeries = CatalogSeries & NodeDiff;
/** refused：写入时直接拒绝的情形（新增编号与基线重复、删除的产品类或系列下还有产品）；已存的改动因基线变化落入这些情形时只标失效。 */
export type StaleCatalogOp = { index: number; op: CatalogOp; reason: string; refused?: true };
export type CatalogResolution = {
  families: ResolvedFamily[]; series: ResolvedSeries[]; products: ResolvedProduct[]; stale: StaleCatalogOp[];
  counts: { added: number; removed: number; changed: number; stale: number; total: number };
};
const FIELDS: CatalogField[] = ['name', 'status', 'note', 'family', 'series'];

/**
 * 把改动清单按顺序叠加到一条产品线的基线上。目标产品、产品类或系列在基线里找不到、或已被本版本删除的改动不生效，列入 stale（失效）；
 * 基线以后删掉或移走产品时，对应改动自动变成失效，不会静默丢掉。删除的产品类或系列在叠加完后仍有产品时，删除不生效。
 */
export function resolveCatalog(baseline: CatalogBaseline, ops: CatalogOp[]): CatalogResolution {
  type Entry = { product: CatalogProduct; base: CatalogProduct | null; removed: boolean; marks: CatalogMarks };
  type NodeShape = { id: string; name: string; family: string; note: string };
  type NodeEntry = { node: NodeShape; base: NodeShape | null; removed: number | null };
  const noMarks = (): CatalogMarks => ({ tags: [], maturity: null });
  const entries = new Map<string, Entry>(baseline.products.map(product => [product.id, { product: { ...product }, base: product, removed: false, marks: noMarks() }]));
  const nodeEntry = (node: NodeShape): NodeEntry => ({ node: { ...node }, base: node, removed: null });
  const nodes: Record<CatalogNodeKind, Map<string, NodeEntry>> = {
    family: new Map(baseline.families.map(item => [item.code, nodeEntry({ id: item.code, name: item.name, family: item.code, note: '' })])),
    series: new Map(baseline.series.map(item => [item.id, nodeEntry({ id: item.id, name: item.name, family: item.family, note: '' })])),
  };
  const stale: StaleCatalogOp[] = [];
  const familyProblem = (code: string) => {
    const family = nodes.family.get(code);
    return !family ? '产品类不在本线' : family.removed !== null ? '产品类已删除' : null;
  };
  const placementProblem = (family: string, series: string | undefined) => {
    const problem = familyProblem(family); if (problem || series === undefined) return problem;
    const target = nodes.series.get(series);
    return !target || target.node.family !== family ? '系列不属于该产品类' : target.removed !== null ? '系列已删除' : null;
  };
  ops.forEach((op, index) => {
    const fail = (reason: string, refused?: true) => { stale.push({ index, op, reason, ...(refused ? { refused } : {}) }); };
    if (op.kind) {
      const map = nodes[op.kind], label = CATALOG_NODE_LABEL[op.kind], node = map.get(op.id);
      if (op.op === 'add') {
        if (node) return fail(`${label} ${op.id} 已被「${node.node.name}」占用，换一个本线没用过的${op.kind === 'family' ? '编号' : ' id'}`, true);
        const family = op.kind === 'family' ? op.id : op.family;
        if (op.kind === 'series') { const problem = familyProblem(family); if (problem) return fail(problem); }
        map.set(op.id, { node: { id: op.id, name: op.name, family, note: op.note ?? '' }, base: null, removed: null });
        return;
      }
      if (op.op === 'clear') return;
      if (!node) return fail(`目标${label}不在本线基线里`);
      if (op.op === 'remove') node.removed = index;
      else if (op.op === 'rename') node.node.name = op.name;
      else node.node.note = op.note;
      return;
    }
    const target = entries.get(op.id);
    if (op.op === 'add') {
      if (target) return fail('同 id 产品已存在');
      const problem = placementProblem(op.family, op.series); if (problem) return fail(problem);
      entries.set(op.id, { removed: false, base: null, marks: noMarks(), product: { id: op.id, name: op.name, code: op.code ?? '', family: op.family, series: op.series ?? null, status: op.status ?? '', note: op.note ?? '', origin: '负责人新增' } });
      return;
    }
    if (op.op === 'clear') return;
    if (!target) return fail('目标产品不在本线基线里');
    if (op.op === 'remove') target.removed = true;
    else if (op.op === 'rename') target.product.name = op.name;
    else if (op.op === 'status') target.product.status = op.status;
    else if (op.op === 'note') target.product.note = op.note;
    else if (op.op === 'tags') target.marks = { tags: [...op.tags], maturity: op.maturity ?? null };
    else if (op.op === 'move') {
      const problem = placementProblem(op.family, op.series); if (problem) return fail(problem);
      target.product.family = op.family; target.product.series = op.series ?? null;
    }
  });

  // 删除的产品类或系列下还有产品（没有移走或标删除）时，删除不生效。
  const live = [...entries.values()].filter(entry => !entry.removed).map(entry => entry.product);
  for (const kind of ['series', 'family'] as const) for (const entry of nodes[kind].values()) {
    if (entry.removed === null) continue;
    const inside = live.filter(product => kind === 'family' ? product.family === entry.node.id : product.series === entry.node.id);
    if (!inside.length) continue;
    const names = inside.slice(0, 3).map(product => product.name).join('、') + (inside.length > 3 ? ' 等' : '');
    stale.push({ index: entry.removed, op: ops[entry.removed], reason: `${CATALOG_NODE_LABEL[kind]}「${entry.node.name}」下还有 ${inside.length} 个产品（${names}），先用 move 移走或标删除`, refused: true });
    entry.removed = null;
  }
  stale.sort((a, b) => a.index - b.index);

  const counts = { added: 0, removed: 0, changed: 0, stale: stale.length, total: 0 };
  const diffNode = (entry: NodeEntry, gone: boolean): (NodeShape & NodeDiff) | null => {
    if (!entry.base) { if (gone) return null; counts.added++; return { ...entry.node, change: 'added' }; }
    if (gone) { counts.removed++; return { ...entry.base, change: 'removed' }; }
    const differing = (['name', 'note'] as const).filter(field => entry.node[field] !== entry.base![field]);
    if (!differing.length) return { ...entry.node, change: null };
    counts.changed++;
    return { ...entry.node, change: 'changed', was: Object.fromEntries(differing.map(field => [field, entry.base![field]])) };
  };
  const familyGone = (code: string) => nodes.family.get(code)?.removed != null;
  const families: ResolvedFamily[] = [];
  for (const entry of nodes.family.values()) {
    const item = diffNode(entry, entry.removed !== null); if (!item) continue;
    const { id, family: _family, ...rest } = item;
    families.push({ code: id, ...rest });
  }
  const series: ResolvedSeries[] = [];
  for (const entry of nodes.series.values()) {
    // 系列跟着所属产品类一起删除。
    const item = diffNode(entry, entry.removed !== null || familyGone(entry.node.family)); if (item) series.push(item);
  }
  const products: ResolvedProduct[] = [];
  for (const { product, base, removed, marks } of entries.values()) {
    if (!base) {
      if (removed) continue;
      products.push({ ...product, ...marks, change: 'added' }); counts.added++; continue;
    }
    if (removed) { products.push({ ...base, ...noMarks(), change: 'removed' }); counts.removed++; continue; }
    const was: Partial<Pick<CatalogProduct, CatalogField> & CatalogMarks> = Object.fromEntries(FIELDS.filter(field => product[field] !== base[field]).map(field => [field, base[field]]));
    if (marks.tags.length) was.tags = [];
    if (marks.maturity) was.maturity = null;
    if (!Object.keys(was).length) { products.push({ ...product, ...marks, change: null }); continue; }
    products.push({ ...product, ...marks, change: 'changed', was });
    counts.changed++;
  }
  counts.total = counts.added + counts.removed + counts.changed;
  return { families, series, products, stale, counts };
}
