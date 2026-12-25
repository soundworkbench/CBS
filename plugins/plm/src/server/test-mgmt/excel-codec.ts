import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { inflateRawSync } from 'node:zlib';
import { TestMgmtError } from './errors';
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
  return workbook(row(headers) + cases.map(caseRows).join(''));
}

function workbook(rows: string) {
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
    rows + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export const IMPORT_HEADERS = ['目录路径', '用例标题', '测试类型', '优先级', '前置条件', '测试步骤', '预期结果', '关联需求编号', '责任角色'];
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export function buildTestCasesImportTemplate() {
  return workbook(row(IMPORT_HEADERS) + row(['系统/固件', '重启后版本校验', 'firmware_regression', 'P1',
    '已安装目标固件', '重启设备\n读取版本号', '设备启动完成\n版本与目标一致', '', '测试工程师']));
}

function invalid(reason: string): never {
  throw new TestMgmtError('INVALID_IMPORT_FILE', 400, reason);
}

interface InputRow { rowNumber: number; cells: string[] }

function appendRow(rows: InputRow[], rowNumber: number, cells: string[]) {
  if (!cells.some(value => value.trim())) return;
  if (rows.length >= 501) invalid('每次最多导入 500 行用例');
  rows.push({ rowNumber, cells: Array.from(cells, c => c?.trim() ?? '') });
}

function csvRows(text: string) {
  const rows: InputRow[] = [];
  let line = 1, start = 1, field = '';
  let quoted = false, closed = false;
  let fields: string[] = [];
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === undefined) invalid('CSV 引号未闭合');
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; closed = true; }
      } else {
        if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line++;
        field += c;
      }
    } else if (c === ',' || c === '\r' || c === '\n' || c === undefined) {
      fields.push(field);
      if (fields.length > 64) invalid('CSV 列数过多');
      field = '';
      closed = false;
      if (c !== ',') {
        appendRow(rows, start, fields);
        fields = [];
        if (c === '\r' && text[i + 1] === '\n') i++;
        start = ++line;
      }
    } else if (closed || (c === '"' && field)) invalid('CSV 引号位置错误');
    else if (c === '"') quoted = true;
    else field += c;
  }
  return rows;
}

const MAX_EXPANDED = 12 * 1024 * 1024;
const MAX_RATIO = 150;

async function xlsxRows(bytes: Buffer) {
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files);
  if (entries.length > 256) invalid('工作簿文件项过多');
  let total = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    // JSZip 3 exposes the central directory sizes on its compressed object.
    const { compressedSize, uncompressedSize } = (entry as JSZip.JSZipObject & {
      _data: { compressedSize: number; uncompressedSize: number };
    })._data;
    total += uncompressedSize;
    if (compressedSize < 0 || uncompressedSize < 0 || total > MAX_EXPANDED ||
        uncompressedSize > compressedSize * MAX_RATIO) invalid('工作簿解压大小或膨胀比超限');
  }
  if (total > bytes.length * MAX_RATIO) invalid('工作簿膨胀比超限');
  function readXml(file: JSZip.JSZipObject) {
    // Bound the inflater itself in case the declared length is false.
    const data = (file as JSZip.JSZipObject & { _data: {
      compression: { magic: string }; uncompressedSize: number; compressedContent: Buffer;
    } })._data;
    const content = data.compression.magic === '\x08\x00'
      ? inflateRawSync(data.compressedContent, { maxOutputLength: data.uncompressedSize })
      : data.compressedContent;
    if (content.length !== data.uncompressedSize) invalid('工作簿解压长度无效');
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(content);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) invalid('工作簿不支持 DTD');
    let count = 0;
    for (const char of xml) if (char === '<' && ++count > 80000) invalid('工作簿结构过大');
    return new DOMParser({ errorHandler: () => invalid('工作簿 XML 无效') }).parseFromString(xml, 'application/xml');
  }
  const elements = (parent: Document | Element, name: string) =>
    Array.from(parent.getElementsByTagNameNS('*', name));
  const stringOf = (parent: Element) => elements(parent, 't').map(t => t.textContent).join('');
  const shared = zip.file('xl/sharedStrings.xml');
  const strings = shared ? elements(readXml(shared), 'si').map(stringOf) : [];
  const sheet = zip.file('xl/worksheets/sheet1.xml');
  if (!sheet) invalid('缺少第一张用例工作表');
  const doc = readXml(sheet);
  if (elements(doc, 'f').length) invalid('请将工作表公式转换为值');
  const rows: InputRow[] = [];
  let lastRow = 0, resolved = 0;
  for (const row of elements(doc, 'row')) {
    const rowNumber = Number(row.getAttribute('r') || lastRow + 1);
    if (!Number.isSafeInteger(rowNumber) || rowNumber <= lastRow) invalid('工作表行号无效');
    lastRow = rowNumber;
    const cells: string[] = [];
    for (const cell of elements(row, 'c')) {
      const ref = cell.getAttribute('r');
      const index = ref ? ref.charCodeAt(0) - 65 : cells.length;
      if ((ref && !/^[A-Z]\d+$/.test(ref)) || index < cells.length || index >= 26) invalid('工作表列号无效');
      const type = cell.getAttribute('t');
      const raw = elements(cell, 'v')[0]?.textContent ?? '';
      const value = type === 's' ? strings[Number(raw)] : type === 'inlineStr' ? stringOf(cell) : raw;
      if (value === undefined || (type === 's' && !/^\d+$/.test(raw))) invalid('工作簿共享字符串无效');
      resolved += value.length;
      if (resolved > MAX_EXPANDED) invalid('工作表文本过大');
      cells[index] = value;
    }
    appendRow(rows, rowNumber, cells);
  }
  return rows;
}

export async function parseTestCasesFile(filename: string, contentBase64: string) {
  if (!/\.(csv|xlsx)$/i.test(filename)) invalid('仅支持 .xlsx 和 .csv 文件');
  if (contentBase64.length > 4 * Math.ceil(MAX_IMPORT_BYTES / 3)) invalid('文件不能超过 2 MB');
  const bytes = Buffer.from(contentBase64, 'base64');
  if (bytes.length > MAX_IMPORT_BYTES || !bytes.length || bytes.toString('base64') !== contentBase64) {
    invalid('文件编码或大小无效');
  }
  try {
    const [header, ...rows] = /\.csv$/i.test(filename)
      ? csvRows(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      : await xlsxRows(bytes);
    if (!header || IMPORT_HEADERS.some((name, i) => header.cells[i] !== name) ||
        header.cells.slice(IMPORT_HEADERS.length).some(Boolean)) invalid('请使用标准导入模板表头');
    if (!rows.length) invalid('没有可导入的用例');
    return rows;
  } catch (error) {
    if (error instanceof TestMgmtError) throw error;
    invalid('文件损坏或编码无效');
  }
}
