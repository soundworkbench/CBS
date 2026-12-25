import JSZip from 'jszip';
import type { TestCaseRecord } from './types';

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const headers = ['用例编号', '目录', '标题', '类型', '优先级', '状态', '前置条件', '步骤与预期', '关联需求', '责任角色'];

function cell(value: string) {
  const clean = value.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '');
  const text = /^\s*[=+\-@]/u.test(clean) ? "'" + clean : clean;
  const xml = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<c t="inlineStr"><is><t xml:space="preserve">' + xml + '</t></is></c>';
}

function row(values: string[]) {
  return '<row>' + values.map(cell).join('') + '</row>';
}

function caseRows(c: TestCaseRecord) {
  // Keep each step intact when continuation rows are needed for Excel's cell length limit.
  const groups = [''];
  c.steps.forEach(({ step, expected }, index) => {
    const line = (index + 1) + '. ' + step + '\n预期：' + expected;
    const last = groups.length - 1;
    if (groups[last].length + line.length + 1 > 32766) groups.push(line);
    else groups[last] += (groups[last] ? '\n' : '') + line;
  });
  return groups.map(steps => row([c.caseCode, c.suiteName, c.title, c.caseType, c.priority, c.status,
    c.preconditions, steps, c.linkedReqIds.join('; '), c.ownerRole])).join('');
}

function relation(type: string, target: string) {
  return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="' + relationships + '/' + type + '" Target="' + target + '"/></Relationships>';
}

export function buildTestCasesXlsx(cases: TestCaseRecord[]) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', [
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
    '</Types>',
  ].join(''));
  zip.file('_rels/.rels', relation('officeDocument', 'xl/workbook.xml'));
  zip.file('xl/_rels/workbook.xml.rels', relation('worksheet', 'worksheets/sheet1.xml'));
  zip.file('xl/workbook.xml', '<workbook xmlns="' + spreadsheet + '" xmlns:r="' + relationships +
    '"><sheets><sheet name="测试用例" sheetId="1" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/worksheets/sheet1.xml', '<worksheet xmlns="' + spreadsheet +
    '"><cols><col min="1" max="10" width="24" customWidth="1"/></cols><sheetData>' +
    row(headers) + cases.map(caseRows).join('') + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
