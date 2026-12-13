// Extract plain text without decoding entities or changing engineering notation.
// Callers must still render the result as text.
function tagEnd(text: string, start: number): number {
  let quote = '';
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function afterHiddenSection(text: string, from: number, tag: string): number {
  for (let i = text.indexOf('</', from); i !== -1; i = text.indexOf('</', i + 2)) {
    let end = i + 2 + tag.length;
    if (text.slice(i + 2, end).toLowerCase() !== tag) continue;
    while (end < text.length && /\s/.test(text[end])) end++;
    if (text[end] === '>') return end + 1;
  }
  return -1;
}

export function sanitizePlainText(raw: string): string {
  const text = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (!text.includes('<') || !text.includes('>')) return text;
  // A compact comparison ends at a clause boundary, a chained comparison,
  // or a new line containing the next measurement. Match only at this operator.
  const comparison = /[\w)]<[a-z]\w*(?=$|[<,，;；。！？、]|[\r\n]+[ \t]*[a-z]\w*[ \t]*>[ \t]*[+-]?\d)/iy;
  const operands: string[] = [];
  const pieces: string[] = [];
  const unmatched = new Set<string>();
  let from = 0;

  function finishOperand(end: number) {
    pieces.push(text.slice(from, end));
    // Do not reinterpret tag-like text newly formed across joined runs.
    operands.push(pieces.join('').replace(/<(?=\/?[a-z]|[!?])/gi, '&lt;'));
    pieces.length = 0;
  }

  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '<') continue;
    comparison.lastIndex = i - 1;
    if (i > 0 && comparison.test(text)) {
      finishOperand(i);
      from = i + 1;
      continue;
    }
    const closing = text[i + 1] === '/';
    const name = i + (closing ? 2 : 1);
    if (name >= text.length || !/[a-z]/i.test(text[name])) continue;
    const end = tagEnd(text, name);
    if (end < 0) break;
    pieces.push(text.slice(from, i));
    from = end + 1;
    if (!closing) {
      const tag = text.slice(name, end).split(/[\s/]/, 1)[0].toLowerCase();
      if ((tag === 'script' || tag === 'style') && !unmatched.has(tag)) {
        // Strip only paired sections. Keep following notes if the export was truncated.
        const next = afterHiddenSection(text, from, tag);
        if (next < 0) unmatched.add(tag);
        else from = next;
      }
    }
    i = from - 1;
  }
  finishOperand(text.length);
  return operands.join('<').trim();
}
