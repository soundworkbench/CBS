/**
 * Pure React safe Markdown preview renderer for IPD deliverable documents and review summaries.
 * Strictly avoids `dangerouslySetInnerHTML`, raw HTML injection, and unsafe URL schemes.
 */

import React, { useMemo } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit';
import { IPD_TOKENS } from './ipdStyles.js';

export interface SafeMarkdownPreviewProps {
  content: string | null | undefined;
  emptyText?: string;
}

type CellAlign = 'left' | 'center' | 'right';

type BlockNode =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'code'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'table'; headers: string[]; alignments: CellAlign[]; rows: string[][] }
  | { type: 'hr' };

const SAFE_URL_RE = /^https?:\/\/[^\s)]+$/i;

function parseTableCells(line: string): string[] {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let idx = 0; idx < text.length; idx += 1) {
    if (text[idx] === '\\' && text[idx + 1] === '|') {
      cur += '|';
      idx += 1;
    } else if (text[idx] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += text[idx];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isTableHeaderPair(headerLine: string, sepLine: string): boolean {
  if (!headerLine.includes('|') || !sepLine.includes('|')) return false;
  const headers = parseTableCells(headerLine);
  const sepCells = parseTableCells(sepLine);
  if (headers.length === 0 || sepCells.length === 0) return false;
  return sepCells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function parseAlignments(sepLine: string): CellAlign[] {
  return parseTableCells(sepLine).map((cell) => {
    if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
    if (cell.endsWith(':')) return 'right';
    return 'left';
  });
}

function parseBlocks(raw: string): BlockNode[] {
  const lines = raw.replace(/\r\n|\r|\u2028|\u2029/g, '\n').split('\n');
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const prevI = i;
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
    } else if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', text: codeLines.join('\n') });
    } else if (/^[-*_]{3,}$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
    } else if (/^(#{1,3})\s+(.+)$/.test(trimmed)) {
      const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/)!;
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, text: headingMatch[2].trim() });
      i += 1;
    } else if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      if (quoteLines.length > 0) {
        blocks.push({ type: 'quote', text: quoteLines.join(' ') });
      }
    } else if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ type: 'ul', items });
      }
    } else if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ type: 'ol', items });
      }
    } else if (i + 1 < lines.length && isTableHeaderPair(trimmed, lines[i + 1].trim())) {
      const headers = parseTableCells(trimmed);
      const alignments = parseAlignments(lines[i + 1].trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowTrimmed = lines[i].trim();
        if (!rowTrimmed || !rowTrimmed.includes('|')) break;
        rows.push(parseTableCells(rowTrimmed));
        i += 1;
      }
      blocks.push({ type: 'table', headers, alignments, rows });
    } else {
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('```') &&
        !/^#{1,3}\s+/.test(lines[i].trim()) &&
        !lines[i].trim().startsWith('>') &&
        !/^[-*+]\s+/.test(lines[i].trim()) &&
        !/^\d+\.\s+/.test(lines[i].trim()) &&
        !/^[-*_]{3,}$/.test(lines[i].trim()) &&
        !(i + 1 < lines.length && isTableHeaderPair(lines[i].trim(), lines[i + 1].trim()))
      ) {
        paraLines.push(lines[i].trim());
        i += 1;
      }
      if (paraLines.length > 0) {
        blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
      }
    }

    if (i <= prevI) {
      if (trimmed) {
        blocks.push({ type: 'paragraph', text: trimmed });
      }
      i = prevI + 1;
    }
  }

  return blocks;
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} style={{ fontWeight: 600, color: IPD_TOKENS.textPrimary }}>
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          style={{
            padding: '1px 4px',
            borderRadius: '3px',
            border: `1px solid ${IPD_TOKENS.border}`,
            backgroundColor: IPD_TOKENS.surfaceSubtle,
            fontSize: '11.5px',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          }}
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && SAFE_URL_RE.test(linkMatch[2].trim())) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2].trim()}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: IPD_TOKENS.brand, textDecoration: 'underline' }}
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(linkMatch ? linkMatch[1] : token);
      }
    } else {
      nodes.push(token);
    }
    lastIdx = match.index + token.length;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

export function SafeMarkdownPreview({
  content,
  emptyText = '暂无正文内容。',
}: SafeMarkdownPreviewProps) {
  const blocks = useMemo(() => (content?.trim() ? parseBlocks(content) : []), [content]);

  if (blocks.length === 0) {
    return (
      <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted, lineHeight: 1.5 }}>
        {emptyText}
      </div>
    );
  }

  return (
    <div
      data-testid="safe-markdown-preview"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        fontSize: '12px',
        lineHeight: 1.55,
        color: IPD_TOKENS.textPrimary,
        wordBreak: 'break-word',
      }}
    >
      {blocks.map((block, index) => {
        const key = `md-${index}`;
        if (block.type === 'heading') {
          const fontSize = block.level === 1 ? '14px' : block.level === 2 ? '13px' : '12.5px';
          return (
            <div key={key} style={{ fontSize, fontWeight: 600, color: IPD_TOKENS.textPrimary, marginTop: '2px' }}>
              {renderInline(block.text, key)}
            </div>
          );
        }
        if (block.type === 'hr') {
          return (
            <hr
              key={key}
              style={{ border: 0, borderTop: `1px solid ${IPD_TOKENS.border}`, margin: '4px 0' }}
            />
          );
        }
        if (block.type === 'code') {
          return (
            <pre
              key={key}
              style={{
                margin: 0,
                padding: '7px 9px',
                border: `1px solid ${IPD_TOKENS.border}`,
                borderRadius: IPD_TOKENS.radius,
                backgroundColor: IPD_TOKENS.surfaceSubtle,
                fontSize: '11.5px',
                overflowX: 'auto',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              }}
            >
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.type === 'quote') {
          return (
            <div
              key={key}
              style={{
                padding: '6px 9px',
                border: `1px solid ${IPD_TOKENS.border}`,
                borderRadius: IPD_TOKENS.radius,
                backgroundColor: IPD_TOKENS.surfaceSubtle,
                color: IPD_TOKENS.textMuted,
              }}
            >
              {renderInline(block.text, key)}
            </div>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={key} style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
              {block.items.map((item, idx) => (
                <li key={`${key}-li-${idx}`}>{renderInline(item, `${key}-li-${idx}`)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={key} style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
              {block.items.map((item, idx) => (
                <li key={`${key}-li-${idx}`}>{renderInline(item, `${key}-li-${idx}`)}</li>
              ))}
            </ol>
          );
        }
        if (block.type === 'table') {
          const colCount = block.headers.length;
          return (
            <div key={key} style={{ overflowX: 'auto' }}>
              <Table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: '12px',
                  border: `1px solid ${IPD_TOKENS.border}`,
                }}
              >
                <TableHeader>
                  <TableRow style={{ backgroundColor: IPD_TOKENS.surfaceSubtle }}>
                    {block.headers.map((header, colIdx) => (
                      <TableHead
                        key={`${key}-th-${colIdx}`}
                        style={{
                          padding: '5px 8px',
                          textAlign: block.alignments[colIdx] ?? 'left',
                          fontWeight: 600,
                          color: IPD_TOKENS.textPrimary,
                          border: `1px solid ${IPD_TOKENS.border}`,
                        }}
                      >
                        {renderInline(header, `${key}-th-${colIdx}`)}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {block.rows.map((row, rowIdx) => (
                    <TableRow key={`${key}-tr-${rowIdx}`}>
                      {Array.from({ length: colCount }, (_, colIdx) => (
                        <TableCell
                          key={`${key}-td-${rowIdx}-${colIdx}`}
                          style={{
                            padding: '5px 8px',
                            textAlign: block.alignments[colIdx] ?? 'left',
                            color: IPD_TOKENS.textPrimary,
                            border: `1px solid ${IPD_TOKENS.border}`,
                          }}
                        >
                          {renderInline(row[colIdx] ?? '', `${key}-td-${rowIdx}-${colIdx}`)}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          );
        }
        return (
          <p key={key} style={{ margin: 0 }}>
            {renderInline(block.text, key)}
          </p>
        );
      })}
    </div>
  );
}
