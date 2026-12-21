function selectorSpecificity(selector: string): [number, number, number] {
  const withoutWhere = selector.replace(/:where\([^)]*\)/g, '');
  const ids = (withoutWhere.match(/#[-\w]+/g) ?? []).length;
  const attrs = (withoutWhere.match(/\[[^\]]+\]/g) ?? []).length;
  const classes = (withoutWhere.match(/\.[-\w]+/g) ?? []).length;
  const pseudoClasses = (withoutWhere.match(/:(?!:|has\(|is\(|not\()[-\w]+/g) ?? []).length;
  const stripped = withoutWhere
    .replace(/#[-\w]+|\[[^\]]+\]|\.[-\w]+|::?[-\w]+(\([^)]*\))?/g, ' ')
    .replace(/[>+~]/g, ' ');
  const elements = stripped.trim() ? stripped.trim().split(/\s+/).length : 0;
  return [ids, attrs + classes + pseudoClasses, elements];
}

function compareSpecificity(a: [number, number, number], b: [number, number, number]): number {
  return (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);
}

// Resolve winning CSS property across ordered <style> elements (<head> plugin styles followed by <body> shell styles)
// using W3C specificity + source order, compensating for jsdom ignoring specificity in getComputedStyle.
export function resolveCascadedProperty(element: Element, prop: string, stylesInDomOrder: string[]): string | undefined {
  let winner: { spec: [number, number, number]; order: number; value: string } | undefined;
  let order = 0;
  for (const css of stylesInDomOrder) {
    for (const [, rawSelectors, rawBody] of css.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      let declValue: string | undefined;
      for (const decl of rawBody!.split(';')) {
        const idx = decl.indexOf(':');
        if (idx === -1) continue;
        if (decl.slice(0, idx).trim().toLowerCase() === prop.toLowerCase()) {
          declValue = decl.slice(idx + 1).trim();
        }
      }
      if (declValue === undefined) continue;
      for (const rawSel of rawSelectors!.split(',')) {
        const sel = rawSel.trim();
        if (!sel || sel.includes(':has(')) continue;
        let matches = false;
        try { matches = element.matches(sel); } catch { matches = false; }
        if (!matches) continue;
        const spec = selectorSpecificity(sel);
        order += 1;
        if (!winner || compareSpecificity(spec, winner.spec) >= 0) {
          winner = { spec, order, value: declValue };
        }
      }
    }
  }
  return winner?.value;
}
