import React from 'react';
import type {
  PlanningBundleResponse,
  PlanningLine,
  PlanningProduct,
} from '../../shared/types';
import {
  computeWaistRelated,
  type TechSelection,
  type TechSelKind,
  type WaistKind,
  type WaistSelection,
} from '../lib/ipd';
import { PlmCrossLinkCard } from '../plm/PlmCrossLinkCard';
import type { PlmTabKey } from '../plm/PlmView';
import type { NavKey } from './Sidebar';
import type { SheetState, WorkbenchSheetProps } from './WorkbenchDrawers';

export interface PlanningDrawerCallbacks {
  setNav: (nav: NavKey) => void;
  setPtLine: (line: string) => void;
  setPtFamily: (fam: string) => void;
  setWaistSel: (sel: WaistSelection | null) => void;
  setTtSel: (sel: TechSelection | null) => void;
  setSelectedProductId: (id: string | null) => void;
  setImmediateClose: (immediate: boolean) => void;
  setSheet: (sheet: SheetState) => void;
  closeSheet: (immediate?: boolean) => void;
  handleNavigateToPlm: (opts: {
    productId?: string;
    tab?: PlmTabKey | string;
    subTab?: string;
  }) => void;
}

export function buildWaistSheetProps(
  planning: PlanningBundleResponse,
  kind: WaistKind,
  id: string,
  cb: PlanningDrawerCallbacks,
): WorkbenchSheetProps {
  const rel = computeWaistRelated(planning, { kind, id });
  const kindNames: Record<WaistKind, string> = {
    ind: '行业',
    app: '应用',
    fam: '产品类',
    line: '产品线',
    plat: '产品平台',
    tp: '技术平台',
    tech: '核心技术',
  };
  let title = id;
  let desc = '';
  let footerBtn: React.ReactNode = (
    <button
      type="button"
      className="cs-btn cs-btn--secondary"
      id="btnCloseSheetFoot"
      onClick={() => {
        cb.setWaistSel(null);
        cb.closeSheet(false);
      }}
    >
      关闭
    </button>
  );

  if (kind === 'ind') {
    for (const g of planning.industries) {
      const n = g.nodes.find((x) => x.id === id);
      if (n) {
        title = n.name;
        desc = `所属行业大类：${g.name}`;
      }
    }
  } else if (kind === 'app') {
    for (const g of planning.applications) {
      const n = g.nodes.find((x) => x.id === id);
      if (n) {
        title = n.name;
        desc = `所属应用域：${g.name}`;
      }
    }
  } else if (kind === 'fam') {
    for (const l of planning.lines) {
      const f = l.families.find((x) => x.code === id);
      if (f) {
        const cnt = planning.products.filter((p) => p.fc === f.code).length;
        title = f.name;
        desc = `${l.name} · 目录产品 ${cnt} 款${f.note ? ` · ${f.note}` : ''}`;
        footerBtn = (
          <button
            type="button"
            className="cs-btn cs-btn--primary"
            id="btnGoPtree"
            onClick={() => {
              cb.setNav('ptree');
              cb.setPtLine(l.code);
              cb.setPtFamily(f.code);
              cb.setWaistSel(null);
              cb.closeSheet(true);
            }}
          >
            在产品树中查看
          </button>
        );
      }
    }
  } else if (kind === 'line') {
    const l = planning.lines.find((x) => x.code === id);
    if (l) {
      title = l.name;
      desc = l.desc;
      footerBtn = (
        <button
          type="button"
          className="cs-btn cs-btn--primary"
          id="btnGoPtree"
          onClick={() => {
            cb.setNav('ptree');
            cb.setPtLine(l.code);
            cb.setPtFamily('ALL');
            cb.setWaistSel(null);
            cb.closeSheet(true);
          }}
        >
          查看本产线产品树
        </button>
      );
    }
  } else if (kind === 'plat') {
    const p = planning.platforms.find((x) => x.id === id);
    if (p) {
      title = p.name;
      desc = `${p.st}${p.note ? ` · ${p.note}` : ''}`;
    }
  } else if (kind === 'tp') {
    const t = planning.techPlatforms.find((x) => x.id === id);
    if (t) {
      title = t.name;
      desc = t.scope || '支撑多产品线的公共技术底座。';
      footerBtn = (
        <button
          type="button"
          className="cs-btn cs-btn--primary"
          id="btnGoTtree"
          onClick={() => {
            cb.setNav('ttree');
            cb.setTtSel({ kind: 'tp', id });
            cb.setWaistSel(null);
            cb.closeSheet(true);
          }}
        >
          在技术树中查看
        </button>
      );
    }
  } else if (kind === 'tech') {
    for (const d of planning.techDomains) {
      const t = d.techs.find((x) => x.id === id);
      if (t) {
        title = t.name;
        desc = `${d.name}领域 · ${t.hist.join(' / ') || t.status}`;
        footerBtn = (
          <button
            type="button"
            className="cs-btn cs-btn--primary"
            id="btnGoTtree"
            onClick={() => {
              cb.setNav('ttree');
              cb.setTtSel({ kind: 'tech', id });
              cb.setWaistSel(null);
              cb.closeSheet(true);
            }}
          >
            在技术树中查看
          </button>
        );
      }
    }
  }

  const nameOf = (k: WaistKind, xid: string): string => {
    if (k === 'line') return planning.lines.find((l) => l.code === xid)?.short ?? xid;
    if (k === 'fam') {
      for (const l of planning.lines) {
        const f = l.families.find((x) => x.code === xid);
        if (f) return f.name;
      }
      return xid;
    }
    if (k === 'plat') return planning.platforms.find((p) => p.id === xid)?.name ?? xid;
    if (k === 'tp') return planning.techPlatforms.find((t) => t.id === xid)?.name ?? xid;
    if (k === 'tech') {
      for (const d of planning.techDomains) {
        const t = d.techs.find((x) => x.id === xid);
        if (t) return t.name;
      }
      return xid;
    }
    return xid;
  };

  const renderSection = (label: string, k: WaistKind, set: Set<string> | undefined) => {
    if (!set) return null;
    const arr = [...set].filter((x) => !(k === kind && x === id));
    if (arr.length === 0) return null;
    return (
      <div className="cs-node-row" key={`wsec-${k}`}>
        <div className="cs-node-name">
          {label}（{arr.length}）
        </div>
        <div className="cs-rel-chips">
          {arr.slice(0, 12).map((x) => (
            <button
              key={`${k}:${x}`}
              type="button"
              className="cs-rel-chip"
              data-w-jump={`${k}:${x}`}
              onClick={() => {
                cb.setWaistSel({ kind: k, id: x });
                cb.setSheet({ type: 'waist', kind: k, id: x });
              }}
            >
              {nameOf(k, x)}
            </button>
          ))}
        </div>
      </div>
    );
  };

  return {
    open: true,
    swapKey: `waist-${kind}-${id}`,
    title,
    subtitle: `${kindNames[kind]} · 规划中心细腰架构`,
    focusNodeKey: null,
    body: (
      <>
        {desc && <div className="cs-alert">{desc}</div>}
        {renderSection('关联产品线', 'line', rel?.line)}
        {renderSection('关联产品类', 'fam', rel?.fam)}
        {renderSection('支撑产品平台', 'plat', rel?.plat)}
        {renderSection('支撑技术平台', 'tp', rel?.tp)}
        {renderSection('支撑核心技术', 'tech', rel?.tech)}
      </>
    ),
    footer: footerBtn,
  };
}

export function buildProductSheetProps(
  planning: PlanningBundleResponse,
  prod: PlanningProduct,
  line: PlanningLine,
  cb: PlanningDrawerCallbacks,
): WorkbenchSheetProps {
  const fam = line.families.find((f) => f.code === prod.fc);
  const ser = planning.series.find((s) => s.id === prod.sr);
  const plats = (planning.links.famPlat[prod.fc] ?? [])
    .map((pid) => planning.platforms.find((x) => x.id === pid)?.name)
    .filter((x): x is string => Boolean(x));

  return {
    open: true,
    swapKey: `prod-${prod.id}`,
    title: prod.n,
    subtitle: `${line.name} · ${fam?.name || prod.fc}`,
    focusNodeKey: null,
    body: (
      <>
        <div className="cs-node-row">
          <div className="cs-node-name">目录归属</div>
          <div className="cs-deliv-row">
            <span>产品线</span>
            <strong>{line.name}</strong>
          </div>
          <div className="cs-deliv-row">
            <span>产品类</span>
            <strong>{fam?.name || prod.fc}</strong>
          </div>
          {ser && (
            <div className="cs-deliv-row">
              <span>产品系列</span>
              <strong>{ser.name}</strong>
            </div>
          )}
          {prod.c && (
            <div className="cs-deliv-row">
              <span>型号编码</span>
              <strong>{prod.c}</strong>
            </div>
          )}
          <div className="cs-deliv-row">
            <span>数据来源</span>
            <strong>{prod.s || '规划中心'}</strong>
          </div>
        </div>
        {plats.length > 0 && (
          <div className="cs-node-row">
            <div className="cs-node-name">所属产品类关联平台</div>
            <div className="cs-node-meta">{plats.join(' · ')}</div>
          </div>
        )}
        <PlmCrossLinkCard
          productId={prod.c || undefined}
          productName={prod.n}
          onNavigateToPlm={cb.handleNavigateToPlm}
        />
      </>
    ),
    footer: (
      <>
        {prod.u && (
          <a
            className="cs-btn cs-btn--primary"
            href={prod.u}
            target="_blank"
            rel="noopener noreferrer"
          >
            查看官网产品页 ↗
          </a>
        )}
        <button
          type="button"
          className="cs-btn cs-btn--secondary"
          id="btnProdToWaist"
          onClick={() => {
            cb.setNav('waist');
            cb.setWaistSel({ kind: 'fam', id: prod.fc });
            cb.setSelectedProductId(null);
            cb.setImmediateClose(false);
            cb.setSheet({ type: 'waist', kind: 'fam', id: prod.fc });
          }}
        >
          在细腰架构中定位
        </button>
      </>
    ),
  };
}

export function buildTechSheetProps(
  planning: PlanningBundleResponse,
  kind: TechSelKind,
  id: string,
  cb: PlanningDrawerCallbacks,
): WorkbenchSheetProps {
  const { tpTech, platTp } = planning.links;
  let title = id;
  let sub = '';
  let bodyContent: React.ReactNode = null;

  if (kind === 'tech') {
    let domain = '';
    let tech = null;
    for (const d of planning.techDomains) {
      const found = d.techs.find((x) => x.id === id);
      if (found) {
        domain = d.name;
        tech = found;
      }
    }
    if (tech) {
      title = tech.name;
      sub = `${domain}领域 · 专业技术`;
      const tps = planning.techPlatforms.filter((tp) => (tpTech[tp.id] ?? []).includes(id));
      bodyContent = (
        <>
          <div className="cs-node-row">
            <div className="cs-node-name">掌握状态（规划中心快照）</div>
            <div className="cs-deliv-row">
              <span>状态</span>
              <strong>{tech.hist.join('、') || tech.status}</strong>
            </div>
            <div className="cs-deliv-row">
              <span>说明</span>
              <span>{tech.note || tech.status}</span>
            </div>
          </div>
          {tps.length > 0 && (
            <div className="cs-node-row">
              <div className="cs-node-name">关联技术平台（{tps.length}）</div>
              <div className="cs-rel-chips">
                {tps.map((tp) => (
                  <button
                    key={tp.id}
                    type="button"
                    className="cs-rel-chip"
                    data-tt-jump={`tp:${tp.id}`}
                    onClick={() => {
                      cb.setTtSel({ kind: 'tp', id: tp.id });
                      cb.setSheet({ type: 'tech', kind: 'tp', id: tp.id });
                    }}
                  >
                    {tp.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      );
    }
  } else if (kind === 'tp') {
    const tp = planning.techPlatforms.find((x) => x.id === id);
    if (tp) {
      title = tp.name;
      sub = '公共技术平台';
      const techs = (tpTech[id] ?? [])
        .map((tid) => {
          for (const d of planning.techDomains) {
            const found = d.techs.find((x) => x.id === tid);
            if (found) return found;
          }
          return null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      const plats = planning.platforms.filter((p) => (platTp[p.id] ?? []).includes(id));
      bodyContent = (
        <>
          {tp.scope && <div className="cs-alert">{tp.scope}</div>}
          {techs.length > 0 && (
            <div className="cs-node-row">
              <div className="cs-node-name">承载专业技术（{techs.length}）</div>
              <div className="cs-rel-chips">
                {techs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="cs-rel-chip"
                    data-tt-jump={`tech:${t.id}`}
                    onClick={() => {
                      cb.setTtSel({ kind: 'tech', id: t.id });
                      cb.setSheet({ type: 'tech', kind: 'tech', id: t.id });
                    }}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {plats.length > 0 && (
            <div className="cs-node-row">
              <div className="cs-node-name">支撑产品平台（{plats.length}）</div>
              <div className="cs-rel-chips">
                {plats.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="cs-rel-chip"
                    data-tt-jump={`plat:${p.id}`}
                    onClick={() => {
                      cb.setTtSel({ kind: 'plat', id: p.id });
                      cb.setSheet({ type: 'tech', kind: 'plat', id: p.id });
                    }}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      );
    }
  } else {
    const p = planning.platforms.find((x) => x.id === id);
    if (p) {
      title = p.name;
      sub = `${p.st} · 产品平台`;
      const tps = (platTp[id] ?? [])
        .map((tid) => planning.techPlatforms.find((x) => x.id === tid))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      bodyContent = (
        <>
          {p.note && <div className="cs-alert">{p.note}</div>}
          {tps.length > 0 && (
            <div className="cs-node-row">
              <div className="cs-node-name">依赖技术平台（{tps.length}）</div>
              <div className="cs-rel-chips">
                {tps.map((tp) => (
                  <button
                    key={tp.id}
                    type="button"
                    className="cs-rel-chip"
                    data-tt-jump={`tp:${tp.id}`}
                    onClick={() => {
                      cb.setTtSel({ kind: 'tp', id: tp.id });
                      cb.setSheet({ type: 'tech', kind: 'tp', id: tp.id });
                    }}
                  >
                    {tp.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      );
    }
  }

  return {
    open: true,
    swapKey: `tech-${kind}-${id}`,
    title,
    subtitle: sub,
    focusNodeKey: null,
    body: bodyContent,
    footer: (
      <button
        type="button"
        className="cs-btn cs-btn--secondary"
        id="btnTechToWaist"
        onClick={() => {
          cb.setNav('waist');
          cb.setWaistSel({ kind, id });
          cb.setTtSel(null);
          cb.setImmediateClose(false);
          cb.setSheet({ type: 'waist', kind, id });
        }}
      >
        在细腰架构中定位
      </button>
    ),
  };
}
