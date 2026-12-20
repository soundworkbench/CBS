import { errorText } from '../../api/feedback';
import React, { useState } from 'react';
import { exportPlmCadBridge } from '../plmApi.js';
import type { PlmCadBridgeExportFormat } from '../../../shared/plm/index.js';
import { triggerBlobDownload } from './vaultShared.js';

const BRIDGE_CARDS: Array<{
  format: PlmCadBridgeExportFormat;
  title: string;
  subtitle: string;
  spec: string;
}> = [
  {
    format: 'orcad_cis',
    title: 'OrCAD CIS 器件库',
    subtitle: 'Cadence 原理图选型库',
    spec: 'SAP 料号 / 器件规格 / 封装 / 首选 AVL',
  },
  {
    format: 'altium_dblib',
    title: 'Altium DbLib 器件库',
    subtitle: 'Altium Designer 数据库库表',
    spec: 'Part Number / Description / Lifecycle / Supplier',
  },
  {
    format: 'solidworks_props',
    title: 'SolidWorks 属性库',
    subtitle: 'MCAD 自定义属性与明细栏映射',
    spec: '料号 / 图号 / 物料类型 / 单位 / 工厂',
  },
];

export interface CadBridgePanelProps {
  onOpenCadImport: () => void;
  onToast?: (msg: string) => void;
}

export function CadBridgePanel({ onOpenCadImport, onToast }: CadBridgePanelProps) {
  const [bridgeQuery, setBridgeQuery] = useState('');
  const [exportingFormat, setExportingFormat] = useState<PlmCadBridgeExportFormat | null>(null);

  const handleBridgeExport = async (format: PlmCadBridgeExportFormat) => {
    setExportingFormat(format);
    try {
      const res = await exportPlmCadBridge({
        format,
        q: bridgeQuery.trim() || undefined,
        limit: 500,
      });
      const blob = new Blob([res.content], {
        type: res.mimeType || 'text/csv;charset=utf-8;',
      });
      triggerBlobDownload(blob, res.fileName);
      onToast?.(`已导出 ${res.fileName}（${res.rowCount} 条 SAP 器件）`);
    } catch (err) {
      onToast?.(errorText(err, '器件库导出失败'));
    } finally {
      setExportingFormat(null);
    }
  };

  return (
    <div className="plm-bridge-wrap" data-plm-cad-bridge="true">
      <div className="plm-bar">
        <div className="plm-bar-left" style={{ gap: 8 }}>
          <input
            type="search"
            className="plm-inline-search"
            placeholder="按料号 / 规格筛选导出器件（留空导出前 500 条）"
            value={bridgeQuery}
            onChange={(e) => setBridgeQuery(e.target.value)}
          />
        </div>
        <div className="plm-bar-right">
          <span className="plm-meta-line">支持 OrCAD / Altium / SolidWorks 轻量化集成</span>
        </div>
      </div>

      <div className="plm-bridge-grid" style={{ gridTemplateColumns: '1fr' }}>
        {BRIDGE_CARDS.map((card) => {
          const isExporting = exportingFormat === card.format;
          return (
            <div className="plm-bridge-card" key={card.format} data-plm-bridge={card.format}>
              <div className="plm-bridge-head">
                <strong>{card.title}</strong>
                <span className="plm-tool">{card.subtitle}</span>
              </div>
              <div className="cs-node-meta">{card.spec}</div>
              <div className="plm-detail-actions" style={{ marginTop: 'auto', paddingTop: 10 }}>
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-sm"
                  disabled={isExporting}
                  onClick={() => void handleBridgeExport(card.format)}
                >
                  {isExporting ? '同步导出中…' : '一键下载器件库'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
