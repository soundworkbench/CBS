import organization from '../default-organization.json';
// 细腰架构的“基线 + 负责人版本”：基线是事实库生成的线级定义，负责人版本是叠加在基线上的改动清单。
// 页面、MCP 和服务端读写共用这里的校验与叠加规则，保证三处看到的结果一致。

export const ARCHITECTURE_VIEWS = organization.lines.map(({ view, code, label }) => ({ view, lineId: code, label }));
export type ArchitectureView = typeof ARCHITECTURE_VIEWS[number]['view'];

/** 细腰图从上到下的全部节点种类。 */
export const NODE_KINDS = ['industry_group', 'industry', 'application_group', 'application', 'family', 'system', 'asset', 'platform', 'cbb', 'tech_platform', 'core_tech'] as const;
export type NodeKind = typeof NODE_KINDS[number];
export const NODE_KIND_LABELS: Record<NodeKind, string> = {
  industry_group: '一级行业', industry: '二级行业', application_group: '一级应用', application: '二级应用',
  family: '产品族', system: '系统', asset: '配套', platform: '产品平台', cbb: 'CBB', tech_platform: '技术平台', core_tech: '核心技术',
};
/** 带归属的种类：add 的 parent 与 move 的 to 指向这里列出的种类。 */
export const PARENT_KIND: Partial<Record<NodeKind, NodeKind>> = { system: 'family', asset: 'family', industry: 'industry_group', application: 'application_group' };
const ESTIMATE_UNITS = ['万元', '亿元'] as const;
export type Estimate = { value: number; unit: typeof ESTIMATE_UNITS[number] };

/** links 存关联节点的 nodeKey（“种类:id”），只在有关联时出现；estimate 只在行业、应用上出现。 */
export type ArchNode = { productCount?: number; kind: NodeKind; id: string; name: string; status: string; note: string; parent: string | null; platforms: string[]; links?: string[]; estimate?: Estimate };
export type NodeRef = { kind: NodeKind; id: string };

export type ArchOp =
  | { op: 'add'; kind: NodeKind; id: string; name: string; status?: string; note?: string; parent?: string; platform?: string; estimate?: Estimate }
  | { op: 'remove'; kind: NodeKind; id: string }
  | { op: 'rename'; kind: NodeKind; id: string; name: string }
  | { op: 'status'; kind: NodeKind; id: string; status: string }
  | { op: 'note'; kind: NodeKind; id: string; note: string }
  | { op: 'move'; kind: NodeKind; id: string; to: NodeRef }
  | { op: 'link' | 'unlink'; kind: NodeKind; id: string; to: NodeRef }
  | { op: 'estimate'; kind: NodeKind; id: string; estimate: Estimate | null }
  | { op: 'clear'; kind: NodeKind; id: string };

const nodeKey = (kind: NodeKind, id: string) => `${kind}:${id}`;

export type NodeChange = 'added' | 'removed' | 'changed';
export type NodeField = 'name' | 'status' | 'note' | 'parent' | 'platforms' | 'links' | 'estimate';
export type ResolvedNode = ArchNode & { change: NodeChange | null; was?: Partial<Pick<ArchNode, NodeField>> };
export type StaleOp = { index: number; op: ArchOp; reason: string };
export type Resolution = {
  nodes: ResolvedNode[]; stale: StaleOp[];
  counts: { added: number; removed: number; changed: number; stale: number; total: number };
};

const FIELDS: NodeField[] = ['name', 'status', 'note', 'parent', 'platforms', 'links', 'estimate'];
const fieldValue = (node: ArchNode, field: NodeField) => field === 'links' ? node.links ?? [] : field === 'estimate' ? node.estimate ?? null : node[field];
const sameValue = (a: unknown, b: unknown) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b);
/** 叠加结果只在有关联、有估算时带这两个字段，与基线快照的写法一致。 */
function tidy<T extends ArchNode>(node: T): T {
  const { links, estimate, ...rest } = node;
  return { ...rest, ...(links?.length ? { links } : {}), ...(estimate ? { estimate } : {}) } as T;
}

/**
 * 把改动清单按顺序叠加到基线上。目标、归属或关联对象在基线里找不到的改动不生效，列入 stale（失效），
 * 基线以后改名或删节点时，对应改动自动变成失效，不会静默丢掉。负责人新建的关联，对象在版本里被删掉时也算失效。
 */
export function resolveArchitecture(baseline: ArchNode[], ops: ArchOp[]): Resolution {
  type Entry = { node: ArchNode; base: ArchNode | null; removed: boolean };
  const entries = new Map<string, Entry>(baseline.map(node => [nodeKey(node.kind, node.id), { node: { ...node, platforms: [...node.platforms], links: [...node.links ?? []] }, base: node, removed: false }]));
  const stale: StaleOp[] = [];
  const live = (kind: NodeKind, id: string) => { const entry = entries.get(nodeKey(kind, id)); return entry && !entry.removed ? entry : undefined; };
  const newLinks = new Map<string, { index: number; op: ArchOp; from: Entry; to: NodeRef }>();
  ops.forEach((op, index) => {
    const fail = (reason: string) => { stale.push({ index, op, reason }); };
    const target = entries.get(nodeKey(op.kind, op.id));
    if (op.op === 'add') {
      if (target) return fail('同类节点已存在');
      const parentKind = PARENT_KIND[op.kind];
      if (op.parent !== undefined && parentKind && !live(parentKind, op.parent)) return fail(`归属的${NODE_KIND_LABELS[parentKind]}不存在`);
      if (op.platform !== undefined && !live('platform', op.platform)) return fail('归属的平台不存在');
      entries.set(nodeKey(op.kind, op.id), { removed: false, base: null, node: { kind: op.kind, id: op.id, name: op.name, status: op.status ?? '', note: op.note ?? '', parent: op.parent ?? null, platforms: op.platform ? [op.platform] : [], links: [], ...(op.estimate ? { estimate: op.estimate } : {}) } });
      return;
    }
    if (op.op === 'clear') return;
    if (!target) return fail('目标节点不存在');
    if (op.op === 'remove') target.removed = true;
    else if (op.op === 'rename') target.node.name = op.name;
    else if (op.op === 'status') target.node.status = op.status;
    else if (op.op === 'note') target.node.note = op.note;
    else if (op.op === 'estimate') { if (op.estimate) target.node.estimate = op.estimate; else delete target.node.estimate; }
    else if (op.op === 'move') {
      if (!live(op.to.kind, op.to.id)) return fail('新归属节点不存在');
      if (op.to.kind === 'platform') target.node.platforms = [op.to.id]; else target.node.parent = op.to.id;
    } else {
      const key = nodeKey(op.to.kind, op.to.id), links = target.node.links!;
      if (op.op === 'link') {
        if (!live(op.to.kind, op.to.id)) return fail('关联的节点不存在');
        if (!links.includes(key)) { links.push(key); newLinks.set(`${nodeKey(op.kind, op.id)}>${key}`, { index, op, from: target, to: op.to }); }
      } else {
        if (!links.includes(key)) return fail('没有这条关联');
        links.splice(links.indexOf(key), 1);
        newLinks.delete(`${nodeKey(op.kind, op.id)}>${key}`);
      }
    }
  });
  // 负责人新建的关联，对象后来在版本里被删掉：关联不生效，改动列入失效。基线原有的关联不受影响。
  for (const { index, op, from, to } of newLinks.values()) {
    if (live(to.kind, to.id)) continue;
    from.node.links = from.node.links!.filter(key => key !== nodeKey(to.kind, to.id));
    stale.push({ index, op, reason: '关联的节点已删除' });
  }
  stale.sort((a, b) => a.index - b.index);
  const nodes: ResolvedNode[] = [];
  const counts = { added: 0, removed: 0, changed: 0, stale: stale.length, total: 0 };
  for (const { node, base, removed } of entries.values()) {
    if (!base) {
      if (removed) continue;
      nodes.push({ ...tidy(node), change: 'added' }); counts.added++; continue;
    }
    if (removed) { nodes.push({ ...base, change: 'removed' }); counts.removed++; continue; }
    const differing = FIELDS.filter(field => !sameValue(fieldValue(node, field), fieldValue(base, field)));
    if (!differing.length) { nodes.push({ ...base, change: null }); continue; }
    nodes.push({ ...tidy(node), change: 'changed', was: Object.fromEntries(differing.map(field => [field, fieldValue(base, field)])) });
    counts.changed++;
  }
  counts.total = counts.added + counts.removed + counts.changed;
  return { nodes, stale, counts };
}
