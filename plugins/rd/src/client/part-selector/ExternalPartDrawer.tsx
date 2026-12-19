import { Table, TableBody, TableCell, TableRow } from '@soundworkbench/workbench-kit/patterns';
import React, { useState } from 'react';
import { operatingTemperature, partKey, PROVIDER_LABELS, type ExternalPart } from '../../shared/part-selector';
import { DetailSheet } from '../components/DetailSheet';
import { numericCell } from '../ui/WorkbenchDensity';
import { formatTierPrices } from './PartCompareModal';
import { buttonStyle, partStyles as s } from './partSelectorStyles';

export function ExternalPartDrawerBody({ part }: { part: ExternalPart }) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const title = [part.manufacturer, part.mpn].filter(Boolean).join(' ') || part.externalPartNo;
  const temp = operatingTemperature(part);
  const showPhoto = Boolean(part.photoUrl && !photoFailed);

  return (
    <div style={{ display: 'grid', gap: 14 }} data-ext-part-drawer-body={part.externalPartNo}>
      <div style={s.row}>
        <span style={s.pill}>{PROVIDER_LABELS[part.provider]}</span>
        {part.lifecycle && <span style={s.pill}>{part.lifecycle}</span>}
        {part.rohsStatus && <span style={s.pill}>{part.rohsStatus}</span>}
      </div>

      {showPhoto && (
        <div style={{ ...s.stage, minHeight: 112, marginBottom: 0, padding: 10 }}>
          <img
            src={part.photoUrl ?? undefined}
            alt={title}
            onError={() => setPhotoFailed(true)}
            style={{ maxWidth: '100%', maxHeight: 132, objectFit: 'contain', borderRadius: 4 }}
          />
        </div>
      )}

      <dl style={{ ...s.infoGrid, margin: 0 }}>
        <div>
          <dt style={s.muted}>封装</dt>
          <dd style={s.infoValue}>{part.packageCode || '—'}</dd>
        </div>
        <div>
          <dt style={s.muted}>工作温区</dt>
          <dd style={s.infoValue}>{temp || '—'}</dd>
        </div>
        <div>
          <dt style={s.muted}>现货库存</dt>
          <dd style={{ ...s.infoValue, ...numericCell }}>
            {part.stockQty !== null ? `${part.stockQty.toLocaleString()} pcs` : '—'}
          </dd>
        </div>
        <div>
          <dt style={s.muted}>标准交期</dt>
          <dd style={s.infoValue}>{part.leadTime || '—'}</dd>
        </div>
      </dl>

      <div style={{ ...s.stage, minHeight: 0, display: 'block', padding: '10px 12px', marginBottom: 0 }}>
        <div style={s.muted}>公开目录参考价</div>
        <strong style={{ display: 'block', marginTop: 2 }}>{formatTierPrices(part.publicTierPrices)}</strong>
        {part.publicTierPrices.length > 0 && (
          <div style={{ ...s.muted, whiteSpace: 'pre-line', marginTop: 4 }}>
            {formatTierPrices(part.publicTierPrices, true)}
          </div>
        )}
      </div>

      {part.datasheetUrl && (
        <div>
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

      <section style={s.panel} aria-label="核心参数">
        <div style={s.sectionHeader}>
          <h3 style={s.sectionTitle}>核心参数</h3>
          <span style={s.pill}>{part.parameters.length}</span>
        </div>
        {part.parameters.length > 0 ? (
          <Table style={s.table}>
            <TableBody>
              {part.parameters.map((param) => (
                <TableRow key={param.key}>
                  <TableCell style={{ ...s.td, color: 'var(--muted-foreground)', width: '42%' }}>{param.label}</TableCell>
                  <TableCell style={{ ...s.td, fontWeight: 500 }}>{param.value}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div style={s.empty}>暂无公开核心参数</div>
        )}
      </section>
    </div>
  );
}

export function ExternalPartStandaloneDrawer({
  part,
  canImport,
  onClose,
  onExpandDetail,
  onImport,
}: {
  part: ExternalPart | null;
  canImport: boolean;
  onClose: () => void;
  onExpandDetail: (part: ExternalPart) => void;
  onImport: (part: ExternalPart) => void;
}) {
  const title = part ? ([part.manufacturer, part.mpn].filter(Boolean).join(' ') || part.externalPartNo) : '';
  const subtitle = part
    ? [PROVIDER_LABELS[part.provider], part.externalPartNo, part.packageCode].filter(Boolean).join(' · ')
    : '';

  return (
    <DetailSheet
      open={Boolean(part)}
      swapKey={part ? `ext-part:${partKey(part)}` : ''}
      title={title}
      subtitle={subtitle}
      headerAction={part && (
        <button
          type="button"
          className="cs-sheet-ghost-action"
          data-sheet-expand-detail="true"
          onClick={() => onExpandDetail(part)}
        >
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            width="14"
            height="14"
            aria-hidden="true"
          >
            <path d="M9.5 2.5h4v4M13.5 2.5L8.75 7.25M6.5 13.5h-4v-4M2.5 13.5l4.75-4.75" />
          </svg>
          <span>完整详情</span>
        </button>
      )}
      body={part ? <ExternalPartDrawerBody part={part} /> : null}
      footer={part ? (
        <div className="plm-detail-actions">
          {canImport && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-ext-drawer-import={part.externalPartNo}
              onClick={() => onImport(part)}
            >
              一键引入
            </button>
          )}
          {part.datasheetUrl && (
            <a
              href={part.datasheetUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="cs-btn cs-btn--secondary"
            >
              规格书 PDF ↗
            </a>
          )}
        </div>
      ) : null}
      onRequestClose={onClose}
    />
  );
}
