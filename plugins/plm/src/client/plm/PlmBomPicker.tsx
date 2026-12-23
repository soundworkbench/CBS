import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PlmBomOptionItem, PlmBomSummaryCard } from '../../shared/plm/index.js';
import { searchPlmBoms } from './plmApi.js';
import { getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes.js';

export function formatCount(n: number): string {
  return n.toLocaleString('zh-CN');
}

export interface PlmBomPickerProps {
  bomSummaries: PlmBomSummaryCard[];
  totalBomHeaders?: number;
  bomSelection: ClientPlmBomSelection;
  activeBomTitle: string;
  activeBomPlant?: string;
  onSelect: (selection: ClientPlmBomSelection) => void;
}

export function PlmBomPicker({
  bomSummaries,
  totalBomHeaders,
  bomSelection,
  activeBomTitle,
  activeBomPlant,
  onSelect,
}: PlmBomPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [results, setResults] = useState<PlmBomOptionItem[]>([]);
  const [resultTotal, setResultTotal] = useState<number>(0);
  const [searching, setSearching] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const reqSeqRef = useRef(0);

  // Quick real SAP FERT finished-goods suggestions from server overview (ZERO fake demo products!)
  const quickSapOptions = useMemo(() => {
    return bomSummaries.filter((b) => b.dataSource !== 'seed').slice(0, 8);
  }, [bomSummaries]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (rootRef.current && target && !rootRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const seq = ++reqSeqRef.current;
    setSearching(true);
    searchPlmBoms({
      q: debouncedQuery || undefined,
      dataSource: 'sap_live',
      page: 1,
      pageSize: 30,
    })
      .then((res) => {
        if (seq !== reqSeqRef.current) return;
        setResults(res.items ?? []);
        setResultTotal(res.total ?? 0);
      })
      .catch(() => {
        if (seq !== reqSeqRef.current) return;
        setResults([]);
        setResultTotal(0);
      })
      .finally(() => {
        if (seq === reqSeqRef.current) setSearching(false);
      });
  }, [open, debouncedQuery]);

  const totalHint =
    typeof totalBomHeaders === 'number' && totalBomHeaders > 0
      ? `搜索 ${formatCount(totalBomHeaders)} 份 SAP BOM（料号 / 名称 / 工厂）`
      : '搜索 SAP BOM 料号、名称或工厂…';

  const triggerLabel = activeBomTitle.trim() || '选择 SAP BOM 父件';

  return (
    <div className="plm-bom-picker" ref={rootRef} data-plm-bom-picker="true">
      <button
        type="button"
        id="plmProductSelect"
        className="plm-bom-picker-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="切换 SAP BOM 父件"
        title={triggerLabel}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="plm-bom-picker-label">
          {triggerLabel}
          {activeBomPlant ? ` · ${activeBomPlant}` : ''}
        </span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          width="14"
          height="14"
          style={{ flexShrink: 0, opacity: 0.65 }}
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div className="plm-bom-picker-popover" role="listbox" aria-label="选择 EBOM 父件">
          <div className="plm-bom-picker-search">
            <input
              ref={inputRef}
              type="search"
              data-plm-bom-picker-input="true"
              placeholder={totalHint}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="plm-bom-picker-list">
            {!debouncedQuery && quickSapOptions.length > 0 && (
              <>
                <div className="plm-bom-picker-section">
                  <span>整机成品推荐（SAP FERT）</span>
                  <span>{quickSapOptions.length} 款</span>
                </div>
                {quickSapOptions.map((opt) => {
                  const typeMeta = getSapTypeMeta(opt.productType);
                  const targetId = opt.material || opt.id;
                  const isActive =
                    (opt.bomKey && bomSelection.bomKey === opt.bomKey) ||
                    (!opt.bomKey && bomSelection.productId === targetId);
                  return (
                    <button
                      key={`quick-${opt.bomKey || opt.id}`}
                      type="button"
                      role="option"
                      aria-selected={Boolean(isActive)}
                      className={`plm-bom-picker-item ${isActive ? 'is-active' : ''}`}
                      onClick={() => {
                        onSelect({
                          mode: 'sap',
                          productId: targetId,
                          material: opt.material || targetId,
                          plant: opt.plant,
                          bomKey: opt.bomKey,
                          label: opt.productName,
                        });
                        setOpen(false);
                      }}
                    >
                      <div className="plm-bom-picker-item-main">
                        <span className="plm-bom-picker-item-name" title={opt.productName}>
                          {opt.productName}
                        </span>
                        <span className="plm-bom-picker-item-sub">
                          <span className="plm-code">{targetId}</span>
                          {opt.plant && (
                            <>
                              <span>·</span>
                              <span>工厂 {opt.plant}</span>
                            </>
                          )}
                          <span>·</span>
                          <span>{opt.rowCount} 项</span>
                        </span>
                      </div>
                      {typeMeta && <span className={typeMeta.className}>{typeMeta.label}</span>}
                    </button>
                  );
                })}
              </>
            )}

            <div className="plm-bom-picker-section">
              <span>
                {debouncedQuery
                  ? `匹配结果（${formatCount(resultTotal)} 份 BOM）`
                  : `SAP S/4HANA 实量 BOM（共 ${formatCount(resultTotal || totalBomHeaders || 0)} 份）`}
              </span>
              {searching && <span>检索中…</span>}
            </div>

            {!searching && results.length === 0 ? (
              <div className="plm-bom-picker-empty">
                {debouncedQuery
                  ? `未找到匹配 "${debouncedQuery}" 的 SAP BOM`
                  : '暂无 SAP 实量 BOM，请先执行 SAP 同步'}
              </div>
            ) : (
              results.map((item) => {
                const typeMeta = getSapTypeMeta(item.productType);
                const targetId = item.material || item.id;
                const isActive =
                  (item.bomKey && bomSelection.bomKey === item.bomKey) ||
                  (!item.bomKey && bomSelection.productId === targetId);
                return (
                  <button
                    key={item.bomKey || `${item.id}-${item.plant ?? ''}`}
                    type="button"
                    role="option"
                    aria-selected={Boolean(isActive)}
                    className={`plm-bom-picker-item ${isActive ? 'is-active' : ''}`}
                    onClick={() => {
                      onSelect({
                        mode: 'sap',
                        productId: targetId,
                        material: item.material || targetId,
                        plant: item.plant,
                        bomKey: item.bomKey,
                        label: item.name,
                      });
                      setOpen(false);
                    }}
                  >
                    <div className="plm-bom-picker-item-main">
                      <span className="plm-bom-picker-item-name" title={item.name}>
                        {item.name || targetId}
                      </span>
                      <span className="plm-bom-picker-item-sub">
                        <span className="plm-code">{targetId}</span>
                        {item.plant && (
                          <>
                            <span>·</span>
                            <span>工厂 {item.plant}</span>
                          </>
                        )}
                        <span>·</span>
                        <span>{item.itemCount} 项</span>
                      </span>
                    </div>
                    {typeMeta && <span className={typeMeta.className}>{typeMeta.label}</span>}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
