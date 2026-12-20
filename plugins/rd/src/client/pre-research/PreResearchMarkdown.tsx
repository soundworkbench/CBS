import React, { useMemo } from 'react';

export interface MarkdownHeading {
  id: string;
  level: 1 | 2 | 3;
  text: string;
}

type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; id: string; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'code'; lang?: string; code: string }
  | { type: 'quote'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] };

function stripInlineSyntax(text: string): string {
  return text
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1');
}

export function renderInlineMarkdown(text: string): React.ReactNode {
  if (!text || (!text.includes('`') && !text.includes('**'))) {
    return text;
  }
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+?\*\*)/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      nodes.push(
        <code key={`ic-${key++}`} className="pr-md-inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      nodes.push(<strong key={`b-${key++}`}>{token.slice(2, -2)}</strong>);
    } else {
      nodes.push(token);
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes.length === 1 ? nodes[0] : nodes;
}

function slugifyHeading(text: string, idx: number): string {
  const clean = stripInlineSyntax(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
  return `pr-sec-${idx + 1}${clean ? `-${clean.slice(0, 32)}` : ''}`;
}

function splitPipeRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitPipeRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

export function parseMarkdownDocument(source: string): {
  headings: MarkdownHeading[];
  blocks: MarkdownBlock[];
} {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const headings: MarkdownHeading[] = [];
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const startIndex = i;
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code or formula block (``` or $$)
    if (trimmed.startsWith('```') || trimmed.startsWith('$$')) {
      const fence = trimmed.startsWith('```') ? '```' : '$$';
      const lang = fence === '```' ? trimmed.slice(3).trim() : 'formula';
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith(fence)) {
        buf.push(lines[i] ?? '');
        i += 1;
      }
      i += 1;
      blocks.push({ type: 'code', lang: lang || undefined, code: buf.join('\n') });
      continue;
    }

    // Heading (# / ## / ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]!.length as 1 | 2 | 3;
      const text = headingMatch[2]!.trim();
      const id = slugifyHeading(text, headings.length);
      headings.push({ id, level, text: stripInlineSyntax(text) });
      blocks.push({ type: 'heading', level, id, text });
      i += 1;
      continue;
    }

    // Pipe table rendered via CSS Grid
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1] ?? '')) {
      const headers = splitPipeRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? '').trim().includes('|')) {
        rows.push(splitPipeRow(lines[i] ?? ''));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const buf: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        buf.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', text: buf.join(' ') });
      continue;
    }

    // Unordered or ordered list
    if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const pattern = ordered ? /^\d+\.\s+/ : /^[-*+]\s+/;
      const items: string[] = [];
      while (i < lines.length && pattern.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(pattern, ''));
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Paragraph
    const para: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() !== '' &&
      !/^(#{1,3}\s+|```|\$\$|>|[-*+]\s+|\d+\.\s+)/.test((lines[i] ?? '').trim())
    ) {
      para.push((lines[i] ?? '').trim());
      i += 1;
    }
    if (i === startIndex) {
      para.push(trimmed);
      i += 1;
    }
    if (para.length > 0) {
      blocks.push({ type: 'paragraph', text: para.join(' ') });
    }
  }

  return { headings, blocks };
}

export interface PreResearchMarkdownProps {
  content: string;
  showToc?: boolean;
}

export function PreResearchMarkdown({ content, showToc = true }: PreResearchMarkdownProps) {
  const { headings, blocks } = useMemo(() => parseMarkdownDocument(content), [content]);

  const scrollToHeading = (id: string) => {
    const target = document.getElementById(id);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const article = (
    <article className="pr-md-article" data-pr-markdown-article="true">
      {blocks.length === 0 ? (
        <p>暂无正文内容。</p>
      ) : (
        blocks.map((block, idx) => {
          if (block.type === 'heading') {
            if (block.level === 1) return <h1 key={idx} id={block.id}>{renderInlineMarkdown(block.text)}</h1>;
            if (block.level === 2) return <h2 key={idx} id={block.id}>{renderInlineMarkdown(block.text)}</h2>;
            return <h3 key={idx} id={block.id}>{renderInlineMarkdown(block.text)}</h3>;
          }
          if (block.type === 'code') {
            return (
              <pre key={idx} data-lang={block.lang}>
                <code>{block.code}</code>
              </pre>
            );
          }
          if (block.type === 'quote') {
            return <blockquote key={idx}>{renderInlineMarkdown(block.text)}</blockquote>;
          }
          if (block.type === 'list') {
            return block.ordered ? (
              <ol key={idx}>
                {block.items.map((item, j) => <li key={j}>{renderInlineMarkdown(item)}</li>)}
              </ol>
            ) : (
              <ul key={idx}>
                {block.items.map((item, j) => <li key={j}>{renderInlineMarkdown(item)}</li>)}
              </ul>
            );
          }
          if (block.type === 'table') {
            const cols = Math.max(1, block.headers.length);
            const gridStyle: React.CSSProperties = {
              gridTemplateColumns: `repeat(${cols}, minmax(100px, 1fr))`,
            };
            return (
              <div key={idx} className="pr-md-table" role="grid">
                <div className="pr-md-table-row pr-md-table-row--head" style={gridStyle} role="row">
                  {block.headers.map((h, j) => (
                    <div key={j} className="pr-md-table-cell" role="columnheader">{renderInlineMarkdown(h)}</div>
                  ))}
                </div>
                {block.rows.map((row, rIdx) => (
                  <div key={rIdx} className="pr-md-table-row" style={gridStyle} role="row">
                    {block.headers.map((_, cIdx) => (
                      <div key={cIdx} className="pr-md-table-cell" role="gridcell">
                        {row[cIdx] !== undefined ? renderInlineMarkdown(row[cIdx]!) : '—'}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            );
          }
          return <p key={idx}>{renderInlineMarkdown(block.text)}</p>;
        })
      )}
    </article>
  );

  if (!showToc) return article;

  return (
    <div className="pr-md-layout">
      <nav className="pr-md-toc" aria-label="章节目录" data-pr-markdown-toc="true">
        <div className="pr-md-toc-title">章节目录</div>
        {headings.length === 0 ? (
          <div style={{ fontSize: 12 }}>未检测到章节标题</div>
        ) : (
          <ul className="pr-md-toc-list">
            {headings.map((h) => (
              <li key={h.id} style={{ paddingLeft: (h.level - 1) * 12 }}>
                <button
                  type="button"
                  className="pr-md-toc-btn"
                  data-toc-target={h.id}
                  onClick={() => scrollToHeading(h.id)}
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ul>
        )}
      </nav>
      {article}
    </div>
  );
}
