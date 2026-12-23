import { WorkbenchDataGrid, EmptyState } from '@soundworkbench/workbench-kit';
import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  fetchPlmBaselineDiff,
  fetchPlmBaselines,
  freezePlmBaseline,
} from './plmApi.js';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { useWorkbenchRoleAccess } from '../access-control';
import type {
  PlmBaselineDiffResponse,
  PlmBaselineDiffRow,
  PlmBaselineStageTag,
  PlmBomBaseline,
} from '../../shared/plm/index.js';

export interface PlmBaselineDiffDrawerProps {
  productId: string;
  productName: string;
  bomKey?: string;
  plant?: string;
  initialMode: 'freeze' | 'diff';
  onToast?: (msg: string) => void;
}

const STAGE_TAGS: PlmBaselineStageTag[] = ['EVT', 'DVT', 'PVT', 'MP'];
const QTY_COL_STYLE = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } as const;

function renderDiffStatusBadge(status: PlmBaselineDiffRow['status']) {
  if (status === 'added') {
    return <span className="plm-diff-pill plm-diff-pill--add">+ 新增</span>;
  }
  if (status === 'removed') {
    return <span className="plm-diff-pill plm-diff-pill--del">- 删除</span>;
  }
  if (status === 'qty_changed') {
    return <span className="plm-diff-pill plm-diff-pill--mod">~ 用量</span>;
  }
  if (status === 'rev_changed') {
    return <span className="plm-diff-pill plm-diff-pill--mod">↑ 升版</span>;
  }
  return <span className="plm-muted">一致</span>;
}

export function PlmBaselineDiffDrawer(props: PlmBaselineDiffDrawerProps) {
  return <BaselineComparison key={JSON.stringify([props.productId, props.plant, props.bomKey])} {...props} />;
}

function BaselineComparison({
  productId,
  productName,
  bomKey,
  plant,
  initialMode,
  onToast,
}: PlmBaselineDiffDrawerProps) {
  const canFreeze = useWorkbenchRoleAccess(WORKBENCH_WRITE_ALLOWED_ROLES);
  const [selectedMode, setMode] = useState<'diff' | 'freeze'>(initialMode);
  const mode = canFreeze ? selectedMode : 'diff';
  const [baselines, setBaselines] = useState<PlmBomBaseline[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [listRevision, setListRevision] = useState(0);

  // Freeze form
  const [stageTag, setStageTag] = useState<PlmBaselineStageTag>('DVT');
  const [name, setName] = useState(`${productName} DVT 冻结基线`);
  const [note, setNote] = useState('');
  const [freezing, setFreezing] = useState(false);
  const [freezeError, setFreezeError] = useState<string | null>(null);

  // Diff state
  const [fromBaseline, setFromBaseline] = useState<string>('');
  const [toBaseline, setToBaseline] = useState<string>('current');
  const [onlyChanged, setOnlyChanged] = useState<boolean>(true);
  const [diff, setDiff] = useState<{
    from: string;
    to: string;
    result?: PlmBaselineDiffResponse;
    error?: string;
  }>();

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setName(`${productName} ${stageTag} 冻结基线`);
  }, [productName, stageTag]);

  useEffect(() => {
    let active = true;
    setLoadingList(true);
    setListError(null);
    fetchPlmBaselines({ productId, plant, bomKey })
      .then(({ items }) => {
        if (!active) return;
        const list = items.filter((baseline) =>
          (baseline.productId || baseline.material).toLowerCase() === productId.toLowerCase()
          && (baseline.plant || '') === (plant || '')
          && (baseline.bomKey || '') === (bomKey || ''),
        );
        setBaselines(list);
        setFromBaseline((prev) => list.some((b) => b.baselineNo === prev) ? prev : list[0]?.baselineNo ?? '');
        setToBaseline((prev) => list.some((b) => b.baselineNo === prev) ? prev : 'current');
      })
      .catch((err) => {
        if (active) setListError(errorText(err, '加载基线列表失败'));
      })
      .finally(() => { if (active) setLoadingList(false); });
    return () => { active = false; };
  }, [productId, plant, bomKey, listRevision]);

  useEffect(() => {
    if (mode !== 'diff' || !fromBaseline) return;
    let active = true;
    setDiff(undefined);
    fetchPlmBaselineDiff(fromBaseline, toBaseline)
      .then((result) => {
        if (active) setDiff({ from: fromBaseline, to: toBaseline, result });
      })
      .catch((err) => {
        if (active) setDiff({
          from: fromBaseline,
          to: toBaseline,
          error: errorText(err, '基线对比失败'),
        });
      });
    return () => { active = false; };
  }, [mode, fromBaseline, toBaseline]);

  const currentDiff = diff?.from === fromBaseline && diff.to === toBaseline ? diff : undefined;
  const diffResult = currentDiff?.result;

  const handleFreeze = async (e: FormEvent) => {
    e.preventDefault();
    if (!canFreeze) return;
    if (!name.trim()) {
      setFreezeError('请填写基线名称');
      return;
    }
    setFreezeError(null);
    setFreezing(true);
    try {
      const res = await freezePlmBaseline({
        productId,
        bomKey,
        plant,
        stageTag,
        name: name.trim(),
        note: note.trim() || undefined,
      });
      setBaselines((prev) => [res.baseline, ...prev.filter((b) => b.baselineNo !== res.baseline.baselineNo)]);
      setListRevision((value) => value + 1);
      setFromBaseline(res.baseline.baselineNo);
      setToBaseline('current');
      setNote('');
      setMode('diff');
      onToast?.(`已冻结基线 ${res.baseline.baselineNo}（${res.baseline.rowCount} 项）`);
    } catch (err) {
      setFreezeError(errorText(err, '冻结基线失败'));
    } finally {
      setFreezing(false);
    }
  };

  const visibleDiffRows = useMemo(() => {
    const rows = diffResult?.rows ?? [];
    if (!onlyChanged) return rows;
    return rows.filter((r) => r.status !== 'same');
  }, [diffResult, onlyChanged]);

  return (
    <div className="plm-drawer-stack" data-plm-baseline-drawer="true">
      <div className="plm-seg-row">
        <button
          type="button"
          className={`plm-seg-btn ${mode === 'diff' ? 'is-active' : ''}`}
          onClick={() => setMode('diff')}
        >
          红线对比
        </button>
        {canFreeze && (
          <button
            type="button"
            className={`plm-seg-btn ${mode === 'freeze' ? 'is-active' : ''}`}
            onClick={() => setMode('freeze')}
          >
            冻结基线
          </button>
        )}
      </div>

      {mode === 'freeze' ? (
        <form className="plm-form" onSubmit={handleFreeze}>
          {freezeError && <div className="cs-alert cs-alert--danger">{freezeError}</div>}

          <div className="cs-node-row">
            <div className="cs-deliv-row">
              <span className="plm-muted">当前父件</span>
              <strong className="plm-code">{productId}</strong>
            </div>
            <div className="cs-deliv-row">
              <span className="plm-muted">产品名称</span>
              <span>{productName}</span>
            </div>
            {plant && (
              <div className="cs-deliv-row">
                <span className="plm-muted">工厂</span>
                <strong className="plm-code">{plant}</strong>
              </div>
            )}
          </div>

          <div className="plm-field">
            <label htmlFor="plmBlStage">阶段标签</label>
            <div className="plm-chip-group">
              {STAGE_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`plm-choice-chip ${stageTag === tag ? 'is-active' : ''}`}
                  onClick={() => setStageTag(tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          <div className="plm-field">
            <label htmlFor="plmBlName">基线名称</label>
            <input
              id="plmBlName"
              className="plm-input"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="plm-field">
            <label htmlFor="plmBlNote">冻结说明（可选）</label>
            <Textarea
              id="plmBlNote"
              className="plm-textarea"
              placeholder="例如：TR4 评审通过，锁定 DVT 试产 BOM"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <div className="plm-detail-actions">
            <button
              type="submit"
              className="cs-btn cs-btn--primary"
              disabled={freezing}
              data-plm-submit-freeze="true"
            >
              {freezing ? '冻结中…' : '立即冻结 BOM 基线'}
            </button>
          </div>
        </form>
      ) : (
        <div className="plm-drawer-stack">
          {loadingList && baselines.length === 0 ? (
            <div className="plm-empty">正在加载已冻结基线…</div>
          ) : listError ? (
            <div role="alert" className="cs-alert cs-alert--danger">
              {listError}
              <button type="button" className="cs-btn cs-btn--secondary" onClick={() => setListRevision((value) => value + 1)}>重试</button>
            </div>
          ) : baselines.length === 0 ? (
            <div className="cs-node-row">
              <div className="cs-node-meta">当前产品暂无冻结基线</div>
              {canFreeze && (
                <div className="plm-detail-actions" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="cs-btn cs-btn--primary plm-btn-sm"
                    onClick={() => setMode('freeze')}
                  >
                    冻结首份基线
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="plm-grid-2">
                <div className="plm-field">
                  <label htmlFor="plmDiffFrom">基准基线 (From)</label>
                  <RdSelect
                    id="plmDiffFrom"
                    className="cs-select"
                    style={{ width: '100%' }}
                    value={fromBaseline}
                    onValueChange={(nextValue) => setFromBaseline(nextValue)}
                    options={baselines.map((b) => ({ value: b.baselineNo, label: `[${b.stageTag}] ${b.baselineNo} · ${b.name}` }))}
                  />
                </div>

                <div className="plm-field">
                  <label htmlFor="plmDiffTo">对比目标 (To)</label>
                  <RdSelect
                    id="plmDiffTo"
                    className="cs-select"
                    style={{ width: '100%' }}
                    value={toBaseline}
                    onValueChange={(nextValue) => setToBaseline(nextValue)}
                    options={[
                      { value: 'current', label: '当前实时 BOM' },
                      ...baselines.map((b) => ({ value: b.baselineNo, label: `[${b.stageTag}] ${b.baselineNo} · ${b.name}` })),
                    ]}
                  />
                </div>
              </div>

              {currentDiff?.error && <div role="alert" className="cs-alert cs-alert--danger">{currentDiff.error}</div>}

              {!currentDiff ? (
                <div className="plm-empty">正在计算双版本红线差异…</div>
              ) : diffResult ? (
                <>
                  <div className="plm-muted">
                    {diffResult.fromBaseline.baselineNo} · {diffResult.fromBaseline.name}
                    {' → '}
                    {diffResult.toBaseline.baselineNo === 'current' ? diffResult.toBaseline.name :
                      `${diffResult.toBaseline.baselineNo} · ${diffResult.toBaseline.name}`}
                  </div>
                  <div className="plm-diff-summary-bar">
                    <span className="plm-diff-pill plm-diff-pill--add">
                      +{diffResult.counts.added} 新增
                    </span>
                    <span className="plm-diff-pill plm-diff-pill--del">
                      -{diffResult.counts.removed} 删除
                    </span>
                    <span className="plm-diff-pill plm-diff-pill--mod">
                      ~{diffResult.counts.qtyChanged} 用量
                    </span>
                    <span className="plm-diff-pill plm-diff-pill--mod">
                      ↑{diffResult.counts.revChanged} 升版
                    </span>
                    <label className="plm-inline-check">
                      <Checkbox
                        checked={onlyChanged}
                        onCheckedChange={(next) => setOnlyChanged(next === true)}
                      />
                      <span>仅看差异</span>
                    </label>
                  </div>

                  {visibleDiffRows.length > 100 ? (
                    <WorkbenchDataGrid<PlmBaselineDiffRow> label="基线差异" rowData={visibleDiffRows}
                      defaultColDef={{ sortable: true, filter: true, resizable: true, minWidth: 100 }}
                      columnDefs={[
                        { field: 'status', headerName: '差异', cellRenderer: ({ data }: { data: PlmBaselineDiffRow }) => renderDiffStatusBadge(data.status) },
                        { field: 'sap', headerName: '料号' }, { field: 'name', headerName: '名称' },
                        { field: 'itemNo', headerName: '行号' },
                        { headerName: '父级路径', valueGetter: ({ data }) => data?.parentPath?.join(' › ') },
                        {
                          field: 'fromQty',
                          headerName: '原用量',
                          type: 'rightAligned',
                          cellStyle: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
                        },
                        {
                          field: 'toQty',
                          headerName: '目标用量',
                          type: 'rightAligned',
                          cellStyle: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
                        },
                        { field: 'unit', headerName: '单位' },
                        { field: 'fromRev', headerName: '原版本' }, { field: 'toRev', headerName: '目标版本' },
                      ]} />
                  ) : <div className="plm-wu-table-wrap">
                    <table className="plm-wu-table" data-plm-baseline-diff-table="true">
                      <thead>
                        <tr>
                          <th>差异</th>
                          <th>料号 / 名称</th>
                          <th style={QTY_COL_STYLE}>用量</th>
                          <th>版本</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleDiffRows.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="plm-empty">
                              <EmptyState title="所选版本无差异" />
                            </td>
                          </tr>
                        ) : (
                          visibleDiffRows.map((r, idx) => (
                            <tr key={`${r.sap}-${idx}`}>
                              <td>{renderDiffStatusBadge(r.status)}</td>
                              <td>
                                <span className="plm-wu-parent-name" title={r.name}>
                                  {r.name || r.sap}
                                </span>
                                <span className="plm-code" style={{ fontSize: 11 }}>
                                  {r.sap}{r.itemNo && ` · 行号 ${r.itemNo}`}
                                </span>
                                {Boolean(r.parentPath?.length) && (
                                  <span className="plm-wu-parent-name plm-muted">{r.parentPath?.join(' › ')}</span>
                                )}
                              </td>
                              <td className="plm-qty" style={QTY_COL_STYLE}>
                                {r.fromQty !== r.toQty
                                  ? `${r.fromQty ?? '—'} → ${r.toQty ?? '—'}`
                                  : `${r.toQty ?? r.fromQty ?? '—'} ${r.unit}`}
                              </td>
                              <td className="plm-muted">
                                {r.fromRev !== r.toRev
                                  ? `${r.fromRev ?? '—'} → ${r.toRev ?? '—'}`
                                  : (r.toRev ?? r.fromRev ?? '—')}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>}
                </>
              ) : null}
            </>
          )}
        </div>
      )}
    </div>
  );
}
