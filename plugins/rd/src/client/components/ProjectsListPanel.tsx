import { RdSelect } from '../ui/RdSelect';
import React, { useMemo, useState } from 'react';
import type { SavedViewFilters, SavedViewRecord } from '../../shared/power-ux/index.js';
import type { RdProject } from '../../shared/types.js';
import { useHorizontalGlide } from '../hooks/useGliding.js';
import { LINES, PDP_STAGES } from '../lib/ipd.js';
import { SavedViewsBar } from '../power-ux/index.js';

export interface ProjectsListPanelProps {
  projects: RdProject[];
  projTab: 'roadmap' | 'list';
  ovLine: string;
  ovTpl: 'PDP' | 'ALL';
  ovStatus: 'open' | 'done';
  ovShowTest: boolean;
  onChangeOvTpl: (tpl: 'PDP' | 'ALL') => void;
  onChangeOvStatus: (st: 'open' | 'done') => void;
  onChangeOvLine: (line: string) => void;
  onChangeOvShowTest: (show: boolean) => void;
  onClickProjectRow: (project: RdProject) => void;
}

export function isPdpProjectTemplate(project: RdProject): boolean {
  return (
    project.tpl === '产品开发流程' ||
    project.tpl.includes('产品开发') ||
    /PDP/i.test(project.tpl)
  );
}

export function ProjectsListPanel({
  projects,
  projTab,
  ovLine,
  ovTpl,
  ovStatus,
  ovShowTest,
  onChangeOvTpl,
  onChangeOvStatus,
  onChangeOvLine,
  onChangeOvShowTest,
  onClickProjectRow,
}: ProjectsListPanelProps) {
  const [activeSavedViewId, setActiveSavedViewId] = useState<number | null>(null);
  const ovTplPill = useHorizontalGlide(`${projTab}:${ovTpl}`, '.cs-tab-pill[data-state="active"]');
  const ovStPill = useHorizontalGlide(`${projTab}:${ovStatus}`, '.cs-tab-pill[data-state="active"]');

  const projectSavedFilters = useMemo<SavedViewFilters>(
    () => ({
      templateName: ovTpl,
      status: ovStatus,
      lineName: ovLine,
      isTest: ovShowTest,
    }),
    [ovTpl, ovStatus, ovLine, ovShowTest],
  );

  const handleApplyProjectView = (view: SavedViewRecord | null) => {
    setActiveSavedViewId(view?.id ?? null);
    if (!view) {
      onChangeOvTpl('PDP');
      onChangeOvStatus('open');
      onChangeOvLine('ALL');
      onChangeOvShowTest(false);
      return;
    }
    const f = view.filters ?? {};
    if (f.templateName === 'PDP' || f.templateName === 'ALL') onChangeOvTpl(f.templateName);
    if (f.status === 'open' || f.status === 'done') onChangeOvStatus(f.status);
    if (typeof f.lineName === 'string' && f.lineName) onChangeOvLine(f.lineName);
    if (typeof f.isTest === 'boolean') onChangeOvShowTest(f.isTest);
  };

  const filteredList = projects.filter((p) => {
    if (!ovShowTest && p.tst) return false;
    if (ovStatus === 'open' && p.fin) return false;
    if (ovStatus === 'done' && !p.fin) return false;
    if (ovTpl === 'PDP' && !isPdpProjectTemplate(p)) return false;
    if (ovLine !== 'ALL' && p.ln !== ovLine) return false;
    return true;
  });

  const groups: Record<string, RdProject[]> = {};
  for (const p of filteredList) {
    const key = p.ln || '未分线';
    (groups[key] = groups[key] ?? []).push(p);
  }
  const orderedGroups = [
    ...LINES.filter((l) => Boolean(groups[l])),
    ...Object.keys(groups).filter((l) => !(LINES as readonly string[]).includes(l)),
  ];

  return (
    <>
      <div style={{ padding: '10px 14px 0' }} data-projects-saved-views="true">
        <SavedViewsBar
          scope="projects"
          currentFilters={projectSavedFilters}
          activeViewId={activeSavedViewId}
          onApplyView={handleApplyProjectView}
        />
      </div>
      <div className="list-filter-bar cs-enter">
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="cs-tabs-pill" ref={ovTplPill.containerRef}>
            {ovTplPill.rect.ready && (
              <i
                className="cs-tab-pill-thumb"
                aria-hidden="true"
                style={{
                  transform: `translate3d(${ovTplPill.rect.left}px, 0, 0) scaleX(${ovTplPill.rect.width / 100})`,
                }}
              />
            )}
            <button
              type="button"
              className="cs-tab-pill"
              data-ovtpl="PDP"
              data-state={ovTpl === 'PDP' ? 'active' : 'inactive'}
              onClick={() => onChangeOvTpl('PDP')}
            >
              产品开发流程
            </button>
            <button
              type="button"
              className="cs-tab-pill"
              data-ovtpl="ALL"
              data-state={ovTpl === 'ALL' ? 'active' : 'inactive'}
              onClick={() => onChangeOvTpl('ALL')}
            >
              全部 8 类
            </button>
          </div>

          <div className="cs-tabs-pill" ref={ovStPill.containerRef}>
            {ovStPill.rect.ready && (
              <i
                className="cs-tab-pill-thumb"
                aria-hidden="true"
                style={{
                  transform: `translate3d(${ovStPill.rect.left}px, 0, 0) scaleX(${ovStPill.rect.width / 100})`,
                }}
              />
            )}
            <button
              type="button"
              className="cs-tab-pill"
              data-ovst="open"
              data-state={ovStatus === 'open' ? 'active' : 'inactive'}
              onClick={() => onChangeOvStatus('open')}
            >
              在研中
            </button>
            <button
              type="button"
              className="cs-tab-pill"
              data-ovst="done"
              data-state={ovStatus === 'done' ? 'active' : 'inactive'}
              onClick={() => onChangeOvStatus('done')}
            >
              已完结
            </button>
          </div>

          <RdSelect
            className="cs-select"
            id="ovLineSel"
            aria-label="按产研线筛选"
            value={ovLine}
            onValueChange={(nextValue) => onChangeOvLine(nextValue)}
            options={[
              { value: 'ALL', label: '全部产研线' },
              ...LINES.map((l) => ({ value: l, label: l })),
            ]}
          />
        </div>

        <label className="cs-switch-wrap">
          <input
            type="checkbox"
            id="chkShowTest"
            checked={ovShowTest}
            onChange={(e) => onChangeOvShowTest(e.target.checked)}
          />
          <span>显示测试项目</span>
        </label>
      </div>

      <div className="cs-table-wrap cs-enter">
        <table className="cs-table">
          <thead>
            <tr>
              <th>项目名称</th>
              <th>当前阶段</th>
              <th>IPD 六阶段</th>
              <th>计划发布日</th>
              <th>完成率</th>
              <th>过程诊断</th>
            </tr>
          </thead>
          <tbody>
            {orderedGroups.map((g) => {
              const rows = [...(groups[g] ?? [])].sort(
                (a, b) => b.hasWf - a.hasWf || b.rt - a.rt,
              );
              return [
                <tr className="list-group-row" key={`grp-${g}`}>
                  <td colSpan={6}>
                    {g}（{rows.length} 个）
                  </td>
                </tr>,
                ...rows.map((p) => {
                  const stIdx = (PDP_STAGES as readonly string[]).indexOf(p.st);
                  return (
                    <tr
                      key={p.id}
                      className="is-click"
                      data-open-proj={p.id}
                      onClick={() => onClickProjectRow(p)}
                    >
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            style={{ background: 'transparent', border: 0, color: 'inherit', padding: 0, textAlign: 'start', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}
                            onClick={(event) => { event.stopPropagation(); onClickProjectRow(p); }}
                          >
                            {p.lv === '公司级' && <span className="rm-star" aria-hidden="true">★</span>}
                            {p.n}
                          </button>
                          <span
                            data-project-source={p.source === 'native' ? 'native' : 'external'}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              padding: '1px 7px',
                              borderRadius: 999,
                              border: '1px solid var(--cs-border-subtle)',
                              background: 'var(--cs-surface)',
                              color: p.source === 'native' ? 'var(--cs-brand)' : 'var(--cs-muted)',
                              fontSize: 11,
                              fontWeight: 500,
                              lineHeight: '16px',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <span
                              aria-hidden="true"
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: '50%',
                                background: p.source === 'native' ? 'var(--cs-brand)' : 'var(--cs-muted)',
                                flexShrink: 0,
                              }}
                            />
                            {p.source === 'native' ? '原生 IPD' : '外部同步(只读)'}
                          </span>
                        </div>
                        {ovTpl === 'ALL' && <small>{p.tpl}</small>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{p.st}阶段</td>
                      <td>
                        {isPdpProjectTemplate(p) ? (
                          <span className="cs-mini-steps">
                            {PDP_STAGES.map((stName, i) => (
                              <i
                                key={stName}
                                className={`cs-mini-step ${
                                  p.fin || i < stIdx
                                    ? 'is-done'
                                    : i === stIdx
                                      ? 'is-cur'
                                      : ''
                                }`}
                              />
                            ))}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--cs-muted)', fontSize: 'var(--t-sm)' }}>
                            {p.tpl}
                          </span>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {!p.rel ? (
                          <span style={{ color: 'var(--cs-muted)' }}>未填</span>
                        ) : p.od > 0 ? (
                          <span className="cs-badge cs-badge--danger">
                            <i className="cs-dot" />超 {p.od} 天（{p.rel.slice(5)}）
                          </span>
                        ) : (
                          <span style={{ fontWeight: 500 }}>{p.rel}</span>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{p.rt}%</td>
                      <td>
                        {p.ws ? (
                          p.ws.delay > 0 ? (
                            <span className="cs-badge cs-badge--danger">
                              <i className="cs-dot" />延 {p.ws.delay} · 缺交付件{' '}
                              {p.ws.req_t - p.ws.req_f}
                            </span>
                          ) : (
                            <span className="cs-badge cs-badge--success">
                              <i className="cs-dot" />正常
                            </span>
                          )
                        ) : p.st === '立项' && p.rt >= 70 ? (
                          <span className="cs-badge cs-badge--warning">
                            <i className="cs-dot" />阶段与进度偏差
                          </span>
                        ) : (
                          <span style={{ color: 'var(--cs-muted)', fontSize: 'var(--t-sm)' }}>
                            —
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                }),
              ];
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
