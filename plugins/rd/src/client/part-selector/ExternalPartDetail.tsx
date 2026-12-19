import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow, WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import React, { useState } from 'react';
import { operatingTemperature, PROVIDER_LABELS, type ExternalPart } from '../../shared/part-selector';
import { numericCell, ScrollableTable } from '../ui/WorkbenchDensity';
import { formatTierPrices, PartCompareModal } from './PartCompareModal';
import { buttonStyle, partStyles as s } from './partSelectorStyles';
import { usePartComparison, type PartComparison } from './usePartComparison';

export interface ExternalPartDetailPageProps {
  part: ExternalPart;
  canImport?: boolean;
  comparison?: PartComparison;
  backLabel?: string;
  onBack: () => void;
  onImport?: (part: ExternalPart) => void;
}

export function ExternalPartDetailPage({
  part,
  canImport = false,
  comparison,
  backLabel = '返回器件选型',
  onBack,
  onImport,
}: ExternalPartDetailPageProps) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const [comparing, setComparing] = useState(false);
  const compare = usePartComparison(comparison);
  const title = [part.manufacturer, part.mpn].filter(Boolean).join(' ') || part.externalPartNo;
  const providerLabel = PROVIDER_LABELS[part.provider];
  const temp = operatingTemperature(part);
  const showPhoto = Boolean(part.photoUrl && !photoFailed);

  return (
    <div style={s.shell} data-external-part-detail={part.externalPartNo}>
      <div>
        <div style={s.spread} aria-label="返回与外部料号">
          <div style={s.row}>
            <button type="button" onClick={onBack} style={buttonStyle()}>{backLabel}</button>
            <span style={s.pill}>{providerLabel}</span>
            <span style={{ ...s.pill, ...s.mono }}>{part.externalPartNo}</span>
          </div>
          <div style={s.row}>
            {canImport && onImport && (
              <button
                type="button"
                style={buttonStyle(true)}
                data-ext-detail-import={part.externalPartNo}
                onClick={() => onImport(part)}
              >
                一键引入
              </button>
            )}
          </div>
        </div>
        <WorkbenchPageHeader title={title} />
      </div>

      <div style={s.heroGrid}>
        <section style={{ ...s.panel, ...s.padded }} aria-label="外部器件信息">
          <div style={s.row}>
            <span style={s.pill}>{providerLabel}</span>
            {part.lifecycle && <span style={s.pill}>{part.lifecycle}</span>}
            {part.rohsStatus && <span style={s.pill}>{part.rohsStatus}</span>}
          </div>

          <div style={{ ...s.stage, marginTop: 12, padding: 12 }}>
            {showPhoto ? (
              <img
                src={part.photoUrl ?? undefined}
                alt={title}
                onError={() => setPhotoFailed(true)}
                style={{ maxWidth: '100%', maxHeight: 168, objectFit: 'contain', borderRadius: 4 }}
              />
            ) : (
              <span style={s.muted}>暂无实物主图</span>
            )}
          </div>

          <dl style={s.infoGrid}>
            {Object.entries({
              品牌: part.manufacturer,
              MPN: part.mpn,
              供应商料号: part.externalPartNo,
              封装: part.packageCode,
              工作温区: temp,
              器件描述: part.description,
            }).map(([label, value]) => (
              <div key={label}>
                <dt style={s.muted}>{label}</dt>
                <dd style={s.infoValue}>{value || '—'}</dd>
              </div>
            ))}
          </dl>

          {part.datasheetUrl && (
            <div style={{ ...s.row, marginTop: 12 }}>
              <a
                href={part.datasheetUrl}
                target="_blank"
                rel="noreferrer noopener"
                style={buttonStyle()}
              >
                规格书 PDF ↗
              </a>
            </div>
          )}
        </section>

        <section style={{ ...s.panel, ...s.padded }} aria-label="供货与公开目录参考">
          <h3 style={s.sectionTitle}>供货与公开目录参考</h3>
          <div style={{ ...s.spread, marginTop: 10 }}>
            <span style={s.muted}>现货库存</span>
            <strong style={numericCell}>
              {part.stockQty !== null ? `${part.stockQty.toLocaleString()} pcs` : '—'}
            </strong>
          </div>
          <div style={{ ...s.spread, marginTop: 6 }}>
            <span style={s.muted}>标准交期</span>
            <strong>{part.leadTime || '—'}</strong>
          </div>
          <div style={{ ...s.spread, marginTop: 6 }}>
            <span style={s.muted}>生命周期</span>
            <strong>{part.lifecycle || '—'}</strong>
          </div>
          <div style={{ ...s.spread, marginTop: 6 }}>
            <span style={s.muted}>合规状态</span>
            <strong>{part.rohsStatus || '—'}</strong>
          </div>

          <div style={{ ...s.stage, minHeight: 0, display: 'block', padding: '10px 12px', marginTop: 12 }}>
            <div style={s.muted}>公开目录阶梯价</div>
            <strong style={{ display: 'block', marginTop: 2 }}>{formatTierPrices(part.publicTierPrices)}</strong>
            {part.publicTierPrices.length > 0 && (
              <div style={{ ...s.muted, whiteSpace: 'pre-line', marginTop: 4 }}>
                {formatTierPrices(part.publicTierPrices, true)}
              </div>
            )}
          </div>

          <div style={s.row}>
            <button
              type="button"
              style={buttonStyle(false, compare.unavailable(part))}
              disabled={compare.unavailable(part)}
              aria-pressed={compare.selected(part)}
              onClick={() => compare.toggle(part)}
            >
              {compare.selected(part) ? '已在对比' : '加入对比'}
            </button>
            {compare.parts.length >= 2 && (
              <button type="button" style={buttonStyle()} onClick={() => setComparing(true)}>
                查看对比
              </button>
            )}
            {part.datasheetUrl && (
              <a
                href={part.datasheetUrl}
                target="_blank"
                rel="noreferrer noopener"
                style={buttonStyle()}
              >
                打开规格书 ↗
              </a>
            )}
          </div>
        </section>
      </div>

      <section style={s.panel} aria-label="完整电气参数">
        <div style={s.sectionHeader}>
          <h3 style={s.sectionTitle}>完整电气参数</h3>
          <span style={s.pill}>{part.parameters.length}</span>
        </div>
        {part.parameters.length > 0 ? (
          <ScrollableTable label="完整电气参数表" style={s.tableWrap}>
            <Table style={s.table}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" style={s.th}>参数项</TableHead>
                  <TableHead scope="col" style={s.th}>规格值</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {part.parameters.map((param) => (
                  <TableRow key={param.key}>
                    <TableCell style={{ ...s.td, fontWeight: 500, width: '36%' }}>{param.label}</TableCell>
                    <TableCell style={s.td}>{param.value}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollableTable>
        ) : (
          <div style={s.empty}>暂无公开电气参数</div>
        )}
      </section>

      {comparing && <PartCompareModal parts={compare.parts} onClose={() => setComparing(false)} />}
    </div>
  );
}
