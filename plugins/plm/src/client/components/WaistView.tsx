import React from 'react';
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import type { PlanningBundleData } from '../../shared/types.js';
import {
  computeWaistRelated,
  type WaistKind,
  type WaistSelection,
} from '../lib/ipd.js';

interface WaistViewProps {
  planning: PlanningBundleData;
  waistSel: WaistSelection | null;
  onSelectNode: (kind: WaistKind, id: string) => void;
}

function WaistBridge({ fromW, toW }: { fromW: number; toW: number }) {
  const a = (100 - fromW) / 2;
  const b = (100 - toW) / 2;
  return (
    <div className="waist-bridge" aria-hidden="true">
      <span />
      <svg>
        <line x1={`${a}%`} y1="0" x2={`${b}%`} y2="12" />
        <line x1={`${100 - a}%`} y1="0" x2={`${100 - b}%`} y2="12" />
      </svg>
    </div>
  );
}

function WaistLayer({
  label,
  widthPct,
  isWaist = false,
  children,
}: {
  label: string;
  widthPct: number;
  isWaist?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`waist-row ${isWaist ? 'is-waist' : ''}`}>
      <div className="waist-lbl">{label}</div>
      <div className="waist-track">
        <div className="waist-box" style={{ '--w-pct': `${widthPct}%` } as CSSProperties}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function WaistView({ planning, waistSel, onSelectNode }: WaistViewProps) {
  const rel = useMemo(() => computeWaistRelated(planning, waistSel), [planning, waistSel]);

  const clsFor = (kind: WaistKind, id: string, extra = '') => {
    const c = ['waist-node'];
    if (extra) c.push(extra);
    if (waistSel && waistSel.kind === kind && waistSel.id === id) c.push('is-selected');
    else if (rel) c.push(rel[kind].has(id) ? 'is-rel' : 'is-dim');
    return c.join(' ');
  };

  return (
    <section className="cs-sheet-panel cs-enter">
      <div className="waist-wrap">
        <div className="waist-diagram">
          <WaistLayer label="行业" widthPct={100}>
            <div
              className="waist-groups"
              style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}
            >
              {planning.industries.map((g) => (
                <div className="waist-group" key={g.id}>
                  <span className="waist-gtitle">{g.name}</span>
                  <div className="waist-chips">
                    {g.nodes.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        className={clsFor('ind', n.id)}
                        data-w-kind="ind"
                        data-w-id={n.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectNode('ind', n.id);
                        }}
                      >
                        {n.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </WaistLayer>

          <WaistBridge fromW={100} toW={82} />

          <WaistLayer label="应用" widthPct={82}>
            <div
              className="waist-groups"
              style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
            >
              {planning.applications.map((g) => (
                <div className="waist-group" key={g.id}>
                  <span className="waist-gtitle">{g.name}</span>
                  <div className="waist-chips">
                    {g.nodes.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        className={clsFor('app', n.id)}
                        data-w-kind="app"
                        data-w-id={n.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectNode('app', n.id);
                        }}
                      >
                        {n.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </WaistLayer>

          <WaistBridge fromW={82} toW={72} />

          <WaistLayer label="产品类" widthPct={72}>
            <div
              className="waist-groups"
              style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}
            >
              {planning.lines.map((l) => (
                <div className="waist-group" key={l.code}>
                  <span className="waist-gtitle">{l.short}</span>
                  <div className="waist-chips">
                    {l.families.map((f) => (
                      <button
                        key={f.code}
                        type="button"
                        className={clsFor('fam', f.code)}
                        data-w-kind="fam"
                        data-w-id={f.code}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectNode('fam', f.code);
                        }}
                      >
                        {f.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </WaistLayer>

          <WaistBridge fromW={72} toW={50} />

          <WaistLayer label="产品线" widthPct={50} isWaist>
            <div className="waist-chips waist-chips--center">
              {planning.lines.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  className={clsFor('line', l.code, 'is-line')}
                  data-w-kind="line"
                  data-w-id={l.code}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectNode('line', l.code);
                  }}
                >
                  {l.short}
                </button>
              ))}
            </div>
          </WaistLayer>

          <WaistBridge fromW={50} toW={74} />

          <WaistLayer label="产品平台" widthPct={74}>
            <div className="waist-chips waist-chips--center">
              {planning.platforms.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={clsFor('plat', p.id)}
                  data-w-kind="plat"
                  data-w-id={p.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectNode('plat', p.id);
                  }}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </WaistLayer>

          <WaistBridge fromW={74} toW={86} />

          <WaistLayer label="技术平台" widthPct={86}>
            <div className="waist-chips waist-chips--center">
              {planning.techPlatforms.map((tp) => (
                <button
                  key={tp.id}
                  type="button"
                  className={clsFor('tp', tp.id)}
                  data-w-kind="tp"
                  data-w-id={tp.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectNode('tp', tp.id);
                  }}
                >
                  {tp.name}
                </button>
              ))}
            </div>
          </WaistLayer>

          <WaistBridge fromW={86} toW={100} />

          <WaistLayer label="核心技术" widthPct={100}>
            <div
              className="waist-groups"
              style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}
            >
              {planning.techDomains.map((d) => (
                <div className="waist-group" key={d.id}>
                  <span className="waist-gtitle">{d.name}</span>
                  <div className="waist-chips">
                    {d.techs.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={clsFor('tech', t.id)}
                        data-w-kind="tech"
                        data-w-id={t.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectNode('tech', t.id);
                        }}
                      >
                        {t.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </WaistLayer>
        </div>
      </div>
    </section>
  );
}
