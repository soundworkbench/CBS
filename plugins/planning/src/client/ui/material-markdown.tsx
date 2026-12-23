import React from 'react';
import { Checkbox, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@soundworkbench/workbench-kit';
import { marked, type Token, type Tokens, type MarkedToken } from 'marked';

function safeUrl(url: string, image = false) {
  try {
    const { protocol } = new URL(url, 'https://example.org');
    if (protocol === 'https:' || protocol === 'http:' || (!image && protocol === 'mailto:')) return url;
  } catch { /* Malformed links retain their label. */ }
}

// Render lexer tokens as React children. HTML and unknown tokens have no executable path.
function render(tokens: Token[]): React.ReactNode {
  return tokens.map((item, i) => {
    const token = item as MarkedToken;
    switch (token.type) {
      case 'heading': return React.createElement('h' + token.depth, { key: i }, render(token.tokens));
      case 'paragraph': return <p key={i}>{render(token.tokens)}</p>;
      case 'blockquote': return <blockquote key={i}>{render(token.tokens)}</blockquote>;
      case 'strong': return <strong key={i}>{render(token.tokens)}</strong>;
      case 'em': return <em key={i}>{render(token.tokens)}</em>;
      case 'del': return <del key={i}>{render(token.tokens)}</del>;
      case 'br': return <br key={i} />;
      case 'hr': return <hr key={i} />;
      case 'code': return <pre key={i}><code>{token.text}</code></pre>;
      case 'codespan': return <code key={i}>{token.text}</code>;
      case 'escape': return token.text;
      case 'text': return token.tokens ? <React.Fragment key={i}>{render(token.tokens)}</React.Fragment> : token.text;
      case 'link': return <a key={i} href={safeUrl(token.href)} title={token.title ?? undefined}>{render(token.tokens)}</a>;
      case 'image': return <img key={i} src={safeUrl(token.href, true)} alt={token.text} title={token.title ?? undefined} />;
      case 'list': {
        const List = token.ordered ? 'ol' : 'ul';
        return <List key={i} start={token.start || undefined}>{token.items.map((entry, index) =>
          <li key={index}>{entry.task && <Checkbox disabled checked={entry.checked} />}{render(entry.tokens)}</li>)}</List>;
      }
      case 'table': {
        const row = (cells: Tokens.TableCell[], Cell: typeof TableHead | typeof TableCell, key: number) =>
          <TableRow key={key}>{cells.map((cell, j) => <Cell key={j} data-align={cell.align ?? undefined}>{render(cell.tokens)}</Cell>)}</TableRow>;
        return <div key={i} className="plan-market-scroll"><Table>
          <TableHeader>{row(token.header, TableHead, 0)}</TableHeader>
          <TableBody>{token.rows.map((cells, index) => row(cells, TableCell, index))}</TableBody>
        </Table></div>;
      }
      default: return null;
    }
  });
}

export default function MaterialMarkdown({ markdown }: { markdown: string }) {
  return <article className="plan-material-document">{render(marked.lexer(markdown, { gfm: true }))}</article>;
}
