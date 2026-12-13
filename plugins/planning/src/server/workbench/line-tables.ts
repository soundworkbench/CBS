import { SALES_DEPARTMENTS as departments } from '../../shared/legacy/planning-units';
type Line = { lineId:string; name:string; aliases:string[]; status:string };
type Table = {columns:string[];templateRows:string[][];[key:string]:unknown};
const token=(value:string)=>value.replace(/[`*]/g,'').replace(/（归档）/g,'').replace(/产品线$/,'').trim();
const excluded=(value:string)=>token(value)==='公研';

/** 4.3 已由经营数据预填出各业务单元行时，去掉按产品线追加的空列（甲类产品等）。 */
export function withoutLineColumns<T extends Table>(tables:T[],lines:Line[]):T[] {
  const names=new Set(lines.filter(line=>line.status==='active').map(line=>line.name));
  return tables.map(table=>{
    const keep=table.columns.map((header,index)=>!(names.has(header)&&table.columns.slice(index).every(next=>names.has(next))));
    if(keep.every(Boolean))return table;
    return {...table,columns:table.columns.filter((_,index)=>keep[index]),templateRows:table.templateRows.map(row=>row.filter((_,index)=>keep[index]??true))};
  });
}

/** Project only identified line headers/rows. Original cells remain in metadata. */
export function companyLineTables<T extends Table>(section:string,tables:T[],lines:Line[]) {
  const active=lines.filter(line=>line.status==='active');
  if(!active.length)return tables;
  const identity=(value:string)=>lines.find(line=>[line.lineId,line.name,...line.aliases].some(alias=>token(alias)===token(value)));
  const combine=(cells:{label:string;value:string}[])=>cells.filter(cell=>cell.value!=='').map(cell=>`${cell.label}：${cell.value}`).join('\n');
  return tables.map(table=>{
    const groups:{name:string;indices:number[];line?:Line}[]=[];
    table.columns.forEach((header,index)=>{
      const line=identity(header);
      if(excluded(header)||line?.status==='archived')return;
      const existing=line&&groups.find(group=>group.line?.lineId===line.lineId);
      if(existing)existing.indices.push(index);else groups.push({name:line?.name??header,indices:[index],line});
    });
    let columns=groups.map(group=>group.name);
    let rows=table.templateRows.map(row=>groups.map(group=>group.indices.length===1?row[group.indices[0]]??'':combine(group.indices.map(index=>({label:table.columns[index],value:row[index]??''})))));
    const lineColumn=columns.findIndex(header=>header.startsWith('产品线/'));
    if(lineColumn>=0){
      const grouped=new Map<string,{source:string;row:string[]}[]>();
      const retained:string[][]=[];
      for(const row of rows){
        const label=row[lineColumn]??'';const line=identity(label);
        if(excluded(label)||line?.status==='archived')continue;
        if(line){const entries=grouped.get(line.lineId)??[];entries.push({source:label,row});grouped.set(line.lineId,entries);}else retained.push(row);
      }
      const projected=active.flatMap(line=>{
        const entries=grouped.get(line.lineId);
        if(!entries?.length)return [];
        return [columns.map((_,index)=>index===lineColumn?line.name:entries.length===1?entries[0].row[index]:combine(entries.map(entry=>({label:entry.source,value:entry.row[index]??''}))))];
      });
      const blank=retained.findIndex(row=>row.every(cell=>cell===''));
      if(['2.5','3.1','3.2'].includes(section)&&!projected.length&&blank>=0){
        retained.splice(blank,1,...active.map(line=>columns.map((_,index)=>index===lineColumn?line.name:'')));
      }
      rows=[...projected,...retained];
    }
    if(section==='4.3'&&!groups.some(group=>group.line)){
      columns=[...columns,...active.map(line=>line.name)];rows=rows.map(row=>[...row,...active.map(()=>'')]);
    }
    return {...table,columns,templateRows:rows,sourceTable:table};
  });
}

const sharedUnits=['公司市场组','销售运作支持'];
const cellName=(value:string)=>value.replace(/[`*]/g,'').replace(/小计$/,'').trim();
/** 销售规划按单个销售部呈现：只留本部门的行与列，下拉占位换成本部门；公司市场组、销售运作支持的费用行留在公司规划 4.3。原单元格仍在库里。 */
export function salesDepartmentTables<T extends Table>(tables:T[],department:string) {
  return tables.map(table=>{
    const keep=table.columns.map(header=>!departments.includes(header)||header===department);
    const expensePackage=table.columns[0]==='单元';
    const rows=table.templateRows.filter(row=>{
      const first=cellName(row[0]??'');
      if(departments.includes(first)&&first!==department)return false;
      if(expensePackage&&sharedUnits.includes(first))return false;
      return true;
    }).map(row=>row.filter((_,index)=>keep[index]).map(cell=>{
      const text = cell.replace(/[`*]/g, '').trim();
      if (/^<[^<>]*>$/.test(text) && departments.some(name => text.includes(name))) return department;
      if (departments.some(name => cell.trim() === '**' + name + '小计**')) return `**${department}小计**`;
      return cell.replace(/销售部划分（[^）]+）/g, '本销售部口径');
    }));
    return {...table,columns:table.columns.filter((_,index)=>keep[index]),templateRows:rows,sourceTable:table};
  });
}
