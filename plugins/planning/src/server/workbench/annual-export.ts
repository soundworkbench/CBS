import { strToU8, zipSync } from 'fflate';
import { displaySectionNumber, planningProvider } from '../../shared/legacy/planning-copy';
import type { AnnualExportFile, AnnualExportInput, Chapter } from '../../shared/panels';
import type { Database } from '../database';
import { chapters, listUnits, readLine, readSections, type Actor } from './annual';
import { annualState, frozenAnnualChapters, requireAnnualDraft } from './annual-state';
import { WorkbenchError } from './errors';
import { annualChapterChecks } from './review';

const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const contentTypes = 'http://schemas.openxmlformats.org/package/2006/content-types';

function xml(value: string) {
  return value.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!)
    .replaceAll('\r', '&#13;');
}

type Sheet = { title: string; rows: string[][] };

function excelColumn(index: number) {
  let label = '';
  for (let column = index + 1; column > 0; column = Math.floor((column - 1) / 26)) {
    label = String.fromCharCode(65 + (column - 1) % 26) + label;
  }
  return label;
}

function workbook(sheets: Sheet[]) {
  const files: Record<string, Uint8Array> = {};
  const write = (path: string, body: string) => {
    files[path] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body);
  };
  const ids = sheets.map((_, index) => index + 1);
  write('[Content_Types].xml', `<Types xmlns="${contentTypes}">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
    ${ids.map((id) => `<Override PartName="/xl/worksheets/sheet${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
  </Types>`);
  write('_rels/.rels', `<Relationships xmlns="${relationships}">
    <Relationship Id="rId1" Type="${relationship}/officeDocument" Target="xl/workbook.xml"/>
  </Relationships>`);
  write('xl/workbook.xml', `<workbook xmlns="${spreadsheet}" xmlns:r="${relationship}"><sheets>
    ${sheets.map(({ title }, index) => {
      const id = index + 1;
      const name = (id + ' ' + title.replace(/[\[\]:*?/\\']/g, ' ')).slice(0, 31);
      return `<sheet name="${xml(name)}" sheetId="${id}" r:id="rId${id}"/>`;
    }).join('')}
  </sheets></workbook>`);
  write('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${relationships}">
    ${ids.map((id) => `<Relationship Id="rId${id}" Type="${relationship}/worksheet" Target="worksheets/sheet${id}.xml"/>`).join('')}
  </Relationships>`);
  sheets.forEach(({ rows }, index) => {
    const rowXml = rows.map((cells, row) => `<row r="${row + 1}">` + cells.map((cell, column) =>
      `<c r="${excelColumn(column)}${row + 1}" t="inlineStr"><is><t xml:space="preserve">${xml(cell)}</t></is></c>`).join('') + '</row>').join('');
    write(`xl/worksheets/sheet${index + 1}.xml`, `<worksheet xmlns="${spreadsheet}"><sheetData>${rowXml}</sheetData></worksheet>`);
  });
  return Buffer.from(zipSync(files));
}

const titleOf = (chapter: Chapter) => displaySectionNumber(chapter.number) + ' ' + chapter.title;
const checkTitle = '规划自查';
const checkColumns = ['编号', '自查项', '结果', '摘要', '明细项', '说明'];
const markdownCell = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/\r?\n/g, '<br>');

function markdownTable(columns: string[], rows: string[][]) {
  const row = (values: string[]) => '| ' + values.map(markdownCell).join(' | ') + ' |';
  return [row(columns), row(columns.map(() => '---')), ...rows.map(row)].join('\n');
}

function markdown(name: string, chapter: Chapter, checkRows: string[][]) {
  return [
    '# ' + name + ' · ' + titleOf(chapter), chapter.status,
    (chapter.providers ?? []).map(planningProvider).join('、'), chapter.guidance,
    ...chapter.tables.flatMap(({ name, columns, rows }) => [
      '## ' + name, markdownTable(columns, rows.map(({ cells }) => cells)),
    ]),
    ...(checkRows.length ? ['## ' + checkTitle, markdownTable(checkColumns, checkRows)] : []),
  ].filter(Boolean).join('\n\n') + '\n';
}

export async function annualExport(db: Database, actor: Actor, input: AnnualExportInput): Promise<AnnualExportFile> {
  return db.transaction(async (query) => {
    await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const requested = await readLine(query, input.line);
    if (input.mode === 'template') await requireAnnualDraft(query, requested.recordId);
    if (input.mode === 'lines' && requested.scope !== 'product_line') throw new WorkbenchError(400, '下载三线适用于产品线');
    const units = input.mode === 'lines' ? (await listUnits(query)).filter(({ scope }) => scope === 'product_line') : [requested];
    const singleTable = input.mode === 'table' || input.mode === 'template';
    const sheets: Sheet[] = [];
    let name = input.mode === 'lines' ? '三线年度计划' : requested.name + '年度计划';
    if (input.section) name += '-' + displaySectionNumber(input.section);
    for (const unit of units) {
      const line = unit.id === requested.id ? requested : await readLine(query, unit.id);
      const frozen = await frozenAnnualChapters(query, line.recordId);
      const numbers = input.section ? [input.section] : (await readSections(query, line)).map(({ number }) => number);
      const current = frozen ? (input.section ? frozen.filter(({ number }) => number === input.section) : frozen)
        : await chapters(query, line, actor, numbers);
      if (!current.length) throw new WorkbenchError(404, '填报板块不存在');
      const review = !singleTable && current.find(({ number }) => number === '7');
      const checks = review && annualChapterChecks(line, (await annualState(query, line.recordId)).state, review.number);
      const checkRows = (checks || []).flatMap(({ id, title, result, summary, items }) => {
        const fields = [id, title, result, summary];
        return items.length ? items.map(({ name, detail }) => [...fields, name, detail]) : [[...fields, '', '']];
      });
      if (input.mode === 'markdown') return { name: name + '.md', mime: 'text/markdown;charset=utf-8',
        base64: Buffer.from(markdown(line.name, current[0], checkRows)).toString('base64') };
      if (!singleTable) sheets.push({ title: line.name + ' 章节',
        rows: [['单元', '章节', '状态', '责任角色', '填写指引'], ...current.map((chapter) =>
          [line.name, titleOf(chapter), chapter.status, (chapter.providers ?? []).map(planningProvider).join('、'), chapter.guidance])] });
      for (const chapter of current) {
        if (chapter === review && checkRows.length) {
          sheets.push({ title: '7 ' + checkTitle + ' · ' + line.name, rows: [checkColumns, ...checkRows] });
        }
        const tables = input.table === undefined ? chapter.tables : chapter.tables.filter(({ index }) => index === input.table);
        if (singleTable && !tables.length) throw new WorkbenchError(404, '表格不存在');
        for (const table of tables) {
          const title = line.name + ' ' + displaySectionNumber(chapter.number) + ' ' + table.name;
          if (input.mode === 'template') {
            if (!table.editable) throw new WorkbenchError(403, '当前表格无编辑权限');
            name += '-表' + (table.index + 1) + '-导入模板';
            sheets.push({ title, rows: [
              ['规划工作台', line.id, chapter.number, String(table.index), String(table.revision)],
              ['行标识', ...table.columns], ...table.rows.map(({ key, cells }) => [key, ...cells]),
            ] });
          } else {
            if (input.mode === 'table') name += '-表' + (table.index + 1);
            sheets.push({ title, rows: [table.columns, ...table.rows.map(({ cells }) => cells)] });
          }
        }
      }
    }
    return { name: name + '.xlsx', mime: excelMime, base64: workbook(sheets).toString('base64') };
  });
}
