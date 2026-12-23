import React from 'react';
import { useMemo } from 'react';
import type {
  PlanningBundleData,
  PlanningLine,
  PlanningProduct,
  PlanningSeries,
} from '../../shared/types.js';

interface ProductTreeViewProps {
  planning: PlanningBundleData;
  ptLine: string;
  ptFamily: string;
  ptQuery: string;
  selectedProductId: string | null;
  onSelectProduct: (product: PlanningProduct, line: PlanningLine) => void;
}

export function ProductTreeView({
  planning,
  ptLine,
  ptFamily,
  ptQuery,
  selectedProductId,
  onSelectProduct,
}: ProductTreeViewProps) {
  const line = useMemo(
    () => planning.lines.find((l) => l.code === ptLine) ?? planning.lines[0],
    [planning.lines, ptLine],
  );

  const seriesByFam = useMemo(() => {
    const map: Record<string, PlanningSeries[]> = {};
    for (const s of planning.series) {
      if (s.fc) {
        (map[s.fc] = map[s.fc] ?? []).push(s);
      }
    }
    return map;
  }, [planning.series]);

  const q = ptQuery.trim().toLowerCase();

  const rows = useMemo(() => {
    if (!line) return [];
    const fams = line.families.filter((f) => ptFamily === 'ALL' || f.code === ptFamily);
    return fams
      .map((f) => {
        let fProds = planning.products.filter((p) => p.fc === f.code);
        if (q) {
          fProds = fProds.filter(
            (p) =>
              p.n.toLowerCase().includes(q) ||
              (p.c && p.c.toLowerCase().includes(q)) ||
              f.name.toLowerCase().includes(q),
          );
        }
        if (q && fProds.length === 0) return null;

        const fSeries = seriesByFam[f.code] ?? [];
        const bySeries = new Map<
          string,
          { id: string; name: string; res: boolean; items: PlanningProduct[] }
        >();
        for (const s of fSeries) {
          bySeries.set(s.id, { id: s.id, name: s.name, res: s.res, items: [] });
        }
        const unseries: PlanningProduct[] = [];
        for (const p of fProds) {
          const bucket = p.sr ? bySeries.get(p.sr) : undefined;
          if (bucket) bucket.items.push(p);
          else unseries.push(p);
        }

        const groups: Array<{ id: string; name: string; res: boolean; items: PlanningProduct[] }> =
          [];
        for (const g of bySeries.values()) {
          if (g.items.length > 0 || (!q && g.res)) groups.push(g);
        }
        if (unseries.length > 0) {
          groups.push({
            id: `${f.code}-unseries`,
            name: groups.length > 0 ? '未分系列' : '',
            res: false,
            items: unseries,
          });
        }

        return { family: f, groups };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [line, ptFamily, planning.products, q, seriesByFam]);

  if (!line) return null;

  return (
    <section className="cs-sheet-panel cs-enter">
      <div className="ptree-table" id="ptreeBody">
        {rows.length === 0 ? (
          <div className="ptree-empty">未找到匹配「{ptQuery}」的产品</div>
        ) : (
          rows.map(({ family, groups }) => (
            <div className="ptree-row" key={family.code}>
              <div className="ptree-fam">
                <span className="ptree-fam-name">{family.name}</span>
                {family.st && family.st !== '现售' && (
                  <span className="ptree-fam-meta">{family.st}</span>
                )}
              </div>
              <div className="ptree-body">
                {groups.length === 0 ? (
                  <span style={{ color: 'var(--muted-foreground)', fontSize: '12px' }}>
                    暂无已登记产品
                  </span>
                ) : (
                  groups.map((g) => (
                    <div className="ptree-series" key={g.id}>
                      {g.name && (
                        <div className="ptree-series-head">
                          <span>{g.name}</span>
                          {g.res && <span className="cs-badge cs-badge--info">在研系列</span>}
                        </div>
                      )}
                      <div className="ptree-prods">
                        {g.items.length > 0 ? (
                          g.items.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              className={`ptree-prod ${selectedProductId === p.id ? 'is-selected' : ''}`}
                              data-prod-id={p.id}
                              onClick={() => onSelectProduct(p, line)}
                            >
                              {p.n}
                            </button>
                          ))
                        ) : (
                          <span style={{ color: 'var(--muted-foreground)', fontSize: '12px' }}>
                            在研中，具体型号待补充
                          </span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
