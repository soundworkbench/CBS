import React from 'react';
import { useMemo } from 'react';
import type { PlanningBundleData } from '../../shared/types.js';
import {
  computeTechRelated,
  type TechSelection,
  type TechSelKind,
} from '../lib/ipd.js';

interface TechTreeViewProps {
  planning: PlanningBundleData;
  ttStatus: string;
  ttSel: TechSelection | null;
  onSelectTechNode: (kind: TechSelKind, id: string) => void;
}

function statusClass(s: string): string {
  if (s === '已成熟') return 'is-mature';
  if (s === '需迭代') return 'is-iterate';
  if (s === '未掌握') return 'is-unmastered';
  return 'is-planned';
}

export function TechTreeView({
  planning,
  ttStatus,
  ttSel,
  onSelectTechNode,
}: TechTreeViewProps) {
  const related = useMemo(() => computeTechRelated(planning, ttSel), [planning, ttSel]);

  return (
    <section className="cs-sheet-panel cs-enter">
      <div className="ttree-grid">
        {planning.techDomains.map((d) => {
          const items = d.techs.filter(
            (t) => ttStatus === 'ALL' || t.hist.includes(ttStatus),
          );
          return (
            <div className="ttree-col" key={d.id}>
              <div className="ttree-col-head">{d.name}</div>
              <div className="ttree-col-body">
                {items.length === 0 ? (
                  <span
                    style={{ color: 'var(--muted-foreground)', fontSize: '12px', padding: '4px 2px' }}
                  >
                    —
                  </span>
                ) : (
                  items.map((t) => {
                    const st = t.hist[0] ?? t.status;
                    const cls = ['ttree-card'];
                    if (ttSel && ttSel.kind === 'tech' && ttSel.id === t.id) {
                      cls.push('is-selected');
                    } else if (related) {
                      cls.push(related.relTech.has(t.id) ? 'is-rel' : 'is-dim');
                    }
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={cls.join(' ')}
                        data-tt-kind="tech"
                        data-tt-id={t.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTechNode('tech', t.id);
                        }}
                      >
                        <span className="ttree-name">{t.name}</span>
                        <span className={`ttree-st ${statusClass(st)}`}>
                          {t.hist.join(' / ') || st}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="ttree-band">
        <div className="ttree-band-lbl">技术平台</div>
        <div className="ttree-band-body">
          {planning.techPlatforms.map((tp) => {
            const cls = ['ttree-plat'];
            if (ttSel && ttSel.kind === 'tp' && ttSel.id === tp.id) cls.push('is-selected');
            else if (related) cls.push(related.relTp.has(tp.id) ? 'is-rel' : 'is-dim');
            return (
              <button
                key={tp.id}
                type="button"
                className={cls.join(' ')}
                data-tt-kind="tp"
                data-tt-id={tp.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTechNode('tp', tp.id);
                }}
              >
                {tp.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="ttree-band">
        <div className="ttree-band-lbl">产品平台</div>
        <div className="ttree-band-body">
          {planning.platforms.map((p) => {
            const cls = ['ttree-plat'];
            if (ttSel && ttSel.kind === 'plat' && ttSel.id === p.id) cls.push('is-selected');
            else if (related) cls.push(related.relPlat.has(p.id) ? 'is-rel' : 'is-dim');
            return (
              <button
                key={p.id}
                type="button"
                className={cls.join(' ')}
                data-tt-kind="plat"
                data-tt-id={p.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTechNode('plat', p.id);
                }}
              >
                {p.name}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
