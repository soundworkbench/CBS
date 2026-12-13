import type { PlanningScope } from './planning-units.js';
import { planningTemplateLayout } from './planning-template-display.js';
import { isCommittedPath } from './planning-prefill.js';

export const reviewPathColumns = {
  market: '评审市场编号', customers: '客户类别', products: '产品', technologies: '技术',
  state: '路径状态', role: '收入归因', revenue: '评审收入（万元）', margin: '评审毛利（万元）',
} as const;

type PlanningTemplateSection = { number: string };
type PlanningTemplateTable = { key: string; columns: string[]; templateRows: string[][] };
type Origin = {source_line_id?:string;sourceLineId?:string;source_line_name?:string;sourceLineName?:string};
type Path = Origin & {
  id: string; name: string; incrementSource: string; targetMarkets: { id: string; name: string | null }[];
  targetCustomers: string[]; products: { id: string | null; name: string | null }[];
  technologies?: unknown[]; revenue: { base: number; unit?: string } | null; margin: number | null; keyAssumptions: string[];
  controlPoints: { id: string; content: string; owner: string; deadline?: string }[]; state: string; reviewConclusion: string; revenueRole?: string;
};
export type PlanningLineProjection = {
  paths: { rows: Path[] };
  parameters?: (Origin & { id:string; name:string; value:string; nature:string; owner:string })[];
  foundation?: { waist: { layer:string; onsale:{summary:string;items:{name:string;detail:string}[]}; planned:{summary:string;items:{name:string;detail:string}[]}; note:string }[]; competitors:{ rows:Record<string,unknown>[] } };
  marketChoices?: { rows:Record<string,unknown>[] };
  newtypes?: { roadmapItems?: Record<string,unknown>[] };
  requirements?: { sellingPointGroups:{ productVersion:string; points:Record<string,unknown>[] }[]; technologyRequirements:Record<string,unknown>[] };
};
export type ProjectedPlanningTable = { columns: string[]; rows: string[][] };
const value = (row: Record<string,unknown>, ...keys: string[]) => String(keys.map(key => row[key]).find(item => item !== undefined && item !== null) ?? '');
const waistCell = (cell: {summary:string;items:{name:string;detail:string}[]}) => [cell.summary, ...cell.items.map(item => item.detail ? `${item.name}（${item.detail}）` : item.name)].filter(Boolean).join('；');
const percent = (item:unknown) => typeof item === 'number' && Number.isFinite(item) ? `${Number((item*100).toFixed(4))}%` : '';
const capacity = (amount:unknown, unit:unknown) => typeof amount === 'number' ? `${amount} ${typeof unit === 'string' ? unit : ''}`.trim() : '';
const listText=(item:unknown)=>Array.isArray(item)?item.map(entry=>entry&&typeof entry==='object'?value(entry as Record<string,unknown>,'name','model','id'):String(entry??'')).filter(Boolean).join('、'):item==null?'':String(item);
const byHeader = (columns:string[], fields:{ headers:readonly string[]; value:string }[]) => columns.map(header => fields.find(field => field.headers.some(label => header.includes(label)))?.value ?? '');

/**
 * The one typed, section-aware projection used by both the chapter and XLSX.
 * Deliberately avoid a catch-all regexp mapper: similarly named columns in the
 * planning templates have different meanings (notably 3.3 and 3.9).
 */
export function projectSectionTable(scope:PlanningScope, section:PlanningTemplateSection, table:PlanningTemplateTable, index:number, line?:PlanningLineProjection):ProjectedPlanningTable {
  let columns=[...table.columns];
  if(scope==='product_line'&&line&&section.number==='3.11'){
    columns=['产品版本','上市说明','卖点 ID','B · 客户价值','A · 竞争优势','F · 功能/性能','F · 技术与对齐','备注'];
  }
  if(scope==='product_line'&&line&&section.number==='3.12') columns=['需求编号',...table.columns.slice(0,2),'掌握程度',...table.columns.slice(2)];
  const rows=sectionTableRows(scope,section,{...table,columns},index,line);
  const origins=scope==='product_line'&&line ? sectionOrigins(section.number,index,line) : [];
  const review = scope === 'product_line' && section.number === '3.3' && index === 1;
  const withOrigins = (review || origins.some(Boolean)) && !columns.includes('原线');
  const extended = withOrigins ? [...columns, '原线'] : columns;
  return {
    columns: review ? [...extended, ...Object.values(reviewPathColumns)] : extended,
    rows: withOrigins ? rows.map((row, position) => [...columns.map((_, column) => row[column] ?? ''), origins[position] ?? '']) : rows,
  };
}

const origin=(item:Origin)=>String(item.source_line_name??item.sourceLineName??item.source_line_id??item.sourceLineId??'');
const originsOf=(items:(Origin|Record<string,unknown>)[])=>[...new Set(items.map(origin).filter(Boolean))].join('、');
function sectionOrigins(section:string,index:number,line:PlanningLineProjection):string[]{
  if(section==='1.6')return (line.parameters??[]).map(origin);
  if(section==='3.4')return (line.marketChoices?.rows??[]).map(origin);
  if(section==='3.3'&&index>0)return line.paths.rows.map(origin);
  if(section==='5.3')return line.paths.rows.filter(path=>isCommittedPath(path.state,path.reviewConclusion)).map(origin);
  if(section==='3.11')return (line.requirements?.sellingPointGroups??[]).flatMap(group=>group.points.map(origin));
  if(section==='3.12')return (line.requirements?.technologyRequirements??[]).map(origin);
  if(section==='3.10'){
    const roadmap=line.newtypes?.roadmapItems??[];
    const explicit=new Set(roadmap.map(item=>value(item,'product_version','productVersion','name')));
    return [...roadmap.map(origin),...(line.requirements?.sellingPointGroups??[]).filter(group=>!explicit.has(group.productVersion)).map(group=>originsOf(group.points))];
  }
  if(section==='5.5'){
    const paths=line.paths.rows.filter(path=>isCommittedPath(path.state,path.reviewConclusion)&&path.revenueRole!=='渠道归因');
    return [...new Set(paths.map(path=>path.incrementSource))].map(source=>originsOf(paths.filter(path=>path.incrementSource===source)));
  }
  return [];
}

/** Path references always come from the same line record, never the generic strategy list. */
export function sectionTableRows(scope: PlanningScope, section: PlanningTemplateSection, table: PlanningTemplateTable, index: number, line?: PlanningLineProjection) {
  const { rows } = planningTemplateLayout(scope, section.number, table);
  if (scope !== 'product_line' || !line) return rows;
  const paths = line.paths.rows;
  const committed = paths.filter(path => isCommittedPath(path.state, path.reviewConclusion));
  const totals = rows.filter(row => row.some(cell => /^\*\*.+\*\*$/.test(cell.trim())));
  if (section.number === '1.6') return (line.parameters ?? []).map(item => byHeader(table.columns,[{headers:['ID','编号'],value:item.id},{headers:['参数','名称'],value:item.name},{headers:['取值','值'],value:item.value},{headers:['性质'],value:item.nature},{headers:['负责人','责任人'],value:item.owner}]));
  if (section.number === '3.2') return (line.foundation?.waist ?? []).map(item => byHeader(table.columns,[{headers:['层级','细腰'],value:item.layer},{headers:['当前构成','现售','存量'],value:waistCell(item.onsale)},{headers:['新增','规划'],value:waistCell(item.planned)},{headers:['关键依赖','说明','备注'],value:item.note}]));
  if (section.number === '3.4') return (line.marketChoices?.rows ?? []).map(item => byHeader(table.columns,[{headers:['ID','编号'],value:value(item,'id','marketId')},{headers:['细分市场'],value:value(item,'marketName')},{headers:['一级应用'],value:value(item,'applicationName')},{headers:['行业'],value:value(item,'industryName')},{headers:['容量'],value:capacity(item.capacityValue,item.capacityUnit)},{headers:['在位对手','竞争'],value:value(item,'topCompetitors')},{headers:['覆盖','现售'],value:value(item,'lineOffersOnsale','onsaleSolutions')},{headers:['定位'],value:value(item,'positioning')},{headers:['预计份额'],value:percent(item.expectedShare)},{headers:['预计毛利率'],value:percent(item.expectedMarginRate)},{headers:['预计毛利'],value:value(item,'expectedMargin')},{headers:['理由'],value:value(item,'reason')} ]));
  if (section.number === '3.9') return (line.foundation?.competitors.rows ?? []).map(item => {const company=value(item,'name','companyName'),models=value(item,'modelCount'),products=listText(item.products??item.productFamilies??item.families),revenue=value(item,'relatedRevenue','relatedYi');return byHeader(table.columns,[{headers:['主要对手/对位产品'],value:[company,models&&`${models} 个型号`,products,revenue&&`声振收入 ${revenue}`].filter(Boolean).join(' · ')},{headers:['我方产品'],value:value(item,'ourProduct')},{headers:['型号数','型号数量'],value:models},{headers:['对位产品','产品类'],value:products},{headers:['收入'],value:revenue},{headers:['证据','备注'],value:value(item,'note','basis')} ]);});
  if (section.number === '3.10') {
    const roadmap=line.newtypes?.roadmapItems ?? [];
    const explicit=new Set(roadmap.map(item=>value(item,'product_version','productVersion','name')));
    const derived=(line.requirements?.sellingPointGroups ?? []).filter(group=>!explicit.has(group.productVersion)).map(group=>{let previous='';const launches=group.points.map(point=>{const raw=value(point,'launchTime','launch_time');if(raw==='同上')return previous;if(raw)previous=raw;return raw;}).filter(Boolean);return {id:group.points.map(point=>value(point,'id')).filter(Boolean).join('、'),productVersion:group.productVersion,launchTime:[...new Set(launches)].join('；'),status:[...new Set(group.points.map(point=>value(point,'status')).filter(Boolean))].join('；'),key_features:group.points.map(point=>value(point,'functionSpec')).filter(Boolean).join('；'),dependent_technologies:''};});
    return [...roadmap,...derived].map(item=>byHeader(table.columns,[{headers:['ID','编号'],value:value(item,'id')},{headers:['产品版本','版本','产品'],value:value(item,'product_version','productVersion','name')},{headers:['上市','日期'],value:value(item,'launch_date','launchTime')},{headers:['规划状态'],value:value(item,'status')},{headers:['关键特性','特性'],value:value(item,'key_features')},{headers:['依赖技术','技术'],value:value(item,'dependent_technologies')} ]));
  }
  if (section.number === '3.11') {
    return (line.requirements?.sellingPointGroups ?? []).flatMap(group=>group.points.map(item=>[group.productVersion,value(item,'launchTime','launch_time'),value(item,'id'),value(item,'value'),value(item,'advantage'),value(item,'functionSpec'),Array.isArray(item.technologies)?item.technologies.map(x=>`${value(x as Record<string,unknown>,'name','id')}${value(x as Record<string,unknown>,'align')?`（${value(x as Record<string,unknown>,'align')}）`:''}`).join('、'):'',value(item,'note')]));
  }
  if (section.number === '3.12') return (line.requirements?.technologyRequirements ?? []).map(item => byHeader(table.columns,[{headers:['ID','编号'],value:value(item,'id')},{headers:['产品版本','版本'],value:value(item,'productVersion')},{headers:['技术'],value:value(item,'technologyName')},{headers:['掌握'],value:value(item,'mastery','masteryOrStatus')},{headers:['获取'],value:value(item,'acquisition')},{headers:['时间','截止'],value:value(item,'neededBy')},{headers:['影响'],value:value(item,'competitiveImpact')},{headers:['差距'],value:value(item,'currentGap')},{headers:['备份路线','备选'],value:value(item,'backupRoute')},{headers:['对齐'],value:value(item,'alignment')} ]));
  if (section.number === '3.3' && index === 1) return paths.map(path => [path.id, path.incrementSource,
    [...path.targetMarkets.map(market => market.name ?? market.id), ...path.targetCustomers, ...path.products.map(product => product.name ?? product.id)].filter(Boolean).join('、'),
    path.name, path.revenue ? String(path.revenue.base) : '', path.margin == null ? '' : String(path.margin),
    path.keyAssumptions.join('；'), path.controlPoints.map(point => [point.id,point.content,point.owner,point.deadline].filter(Boolean).join('｜')).join('；'),
  ]).concat(totals);
  if (section.number === '3.3' && index === 2) return paths.map(path => {
    const row = Array<string>(table.columns.length).fill(''); row[0] = path.id;
    const conclusion = table.columns.findIndex(header => /处理结论/.test(header));
    if (conclusion >= 0) row[conclusion] = path.reviewConclusion;
    return row;
  }).concat(totals);
  if (section.number === '5.3') return committed.map(path => [
    path.id, path.name, '增量', path.products.map(product => product.name ?? product.id).filter(Boolean).join('、'),
    path.revenue ? String(path.revenue.base) : '', path.margin == null ? '' : String(path.margin),
    path.controlPoints.map(point => [point.id,point.content,point.owner,point.deadline].filter(Boolean).join('｜')).join('；'), [...new Set(path.controlPoints.map(point => point.owner).filter(Boolean))].join('、'), path.state,
  ]).concat(totals);
  if (section.number === '5.5') {
    const productPaths = committed.filter(path => path.revenueRole !== '渠道归因');
    const groups = new Map<string,Path[]>(); productPaths.forEach(path => groups.set(path.incrementSource, [...(groups.get(path.incrementSource) ?? []), path]));
    return [...groups].map(([source, list]) => byHeader(table.columns,[{headers:['增量来源','来源'],value:source},{headers:['收入'],value:list.every(path=>path.revenue!=null)?String(list.reduce((sum,path)=>sum+path.revenue!.base,0)):''},{headers:['毛利'],value:list.every(path=>path.margin!=null)?String(list.reduce((sum,path)=>sum+path.margin!,0)):''},{headers:['路径'],value:list.map(path=>path.id).join('、')},{headers:['说明'],value:list.map(path=>path.name).join('；')}])).concat(totals);
  }
  if (section.number === '5.8') return rows.map(row => row.map(cell => cell.replace(/`?PATH-01`?/g, committed[0]?.id ?? '')));
  return rows;
}
