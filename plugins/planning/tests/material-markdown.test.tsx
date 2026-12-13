import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import MaterialMarkdown from '../src/client/ui/material-markdown';

const render = (markdown: string) => renderToStaticMarkup(<MaterialMarkdown markdown={markdown} />);
it('renders GFM tables, links, task lists, strikethrough and nested emphasis', () => {
  const html = render('# Title\n\nName | Value\n---|---:\n**one**|~~two~~\n\n- [x] done\n\n> *note*\n\nhttps://example.org');
  for (const item of ['<h1>Title', '<table>', '<strong>one', '<del>two', 'checked=""', '<em>note', 'href="https://example.org"']) {
    expect(html).toContain(item);
  }
});
it('drops inline HTML and executable URLs while retaining safe relative links and code', () => {
  const html = render('<script>alert(1)</script>\n\n[x](javascript:alert) ![y](data:text/html,attack) [ok](/planning) `<img>`');
  expect(html).not.toMatch(/<script|javascript:|data:text|onerror=/);
  expect(html).toContain('href="/planning"');
  expect(html).toContain('&lt;img&gt;');
});
