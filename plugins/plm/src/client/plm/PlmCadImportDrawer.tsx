import { errorText } from '../api/feedback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/table';
import { RdSelect } from '../ui/RdSelect';
import React, { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { importPlmCadBom } from './plmApi.js';
import type {
  PlmCadBomImportAnalyzedRow,
  PlmCadBomImportResponse,
} from '../../shared/plm/index.js';

export interface PlmCadImportDrawerProps {
  defaultParentMaterial: string;
  defaultParentName?: string;
  onSelectPartSap?: (sap: string) => void;
  onToast?: (msg: string) => void;
}

const CAD_TOOLS = ['SolidWorks', 'UG', 'Cadence', 'Altium'] as const;

const SAMPLE_CAD_CSV = `sapCode,name,qty,unit,designator
HALB-SAMPLE-001,主机前壳组件,1,EA,MECH-1
HALB-SAMPLE-002,8层主控 PCBA,1,EA,U1
HAWA-SAMPLE-001,1/2英寸测试传声器,1,EA,MIC1
ROH-SAMPLE-001,新增导热硅胶垫 2mm,2,EA,PAD1`;

function renderImportBadge(diff: PlmCadBomImportAnalyzedRow['bomDiff']) {
  if (diff === 'unmatched_sap') {
    return (
      <span className="cs-badge cs-badge--danger">
        <i className="cs-dot" />
        未建码
      </span>
    );
  }
  if (diff === 'added') {
    return <span className="plm-diff-pill plm-diff-pill--add">+ 新增</span>;
  }
  if (diff === 'qty_changed') {
    return <span className="plm-diff-pill plm-diff-pill--mod">~ 用量变更</span>;
  }
  return (
    <span className="cs-badge cs-badge--success">
      <i className="cs-dot" />
      匹配一致
    </span>
  );
}

export function PlmCadImportDrawer({
  defaultParentMaterial,
  defaultParentName,
  onSelectPartSap,
  onToast,
}: PlmCadImportDrawerProps) {
  const [tool, setTool] = useState<string>('SolidWorks');
  const [parentMaterial, setParentMaterial] = useState<string>(defaultParentMaterial || '');
  const [csvText, setCsvText] = useState<string>('');
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<PlmCadBomImportResponse | null>(null);

  const importColumns = useMemo<readonly WorkbenchColumn<PlmCadBomImportAnalyzedRow>[]>(() => [
    {
      key: 'bomDiff',
      header: '状态',
      cell: (r) => renderImportBadge(r.bomDiff),
    },
    {
      key: 'sapCode',
      header: '料号 / 名称',
      cell: (r) => {
        const content = (
          <>
            <span className="plm-wu-parent-name" title={r.sapName || r.inputName}>
              {r.sapName || r.inputName || r.sapCode}
            </span>
            <span className="plm-code" style={{ fontSize: 11 }}>
              {r.sapCode}
              {r.designator ? ` · ${r.designator}` : ''}
            </span>
          </>
        );
        if (r.matchedInSap && onSelectPartSap) {
          return (
            <button
              type="button"
              onClick={() => onSelectPartSap(r.sapCode)}
              style={{
                border: 'none',
                background: 'transparent',
                padding: 0,
                textAlign: 'left',
                cursor: 'pointer',
                color: 'inherit',
                font: 'inherit',
                display: 'block',
                width: '100%',
              }}
            >
              {content}
            </button>
          );
        }
        return <div>{content}</div>;
      },
    },
    {
      key: 'qty',
      header: '用量',
      align: 'right',
      cell: (r) => (
        <span className="plm-qty" style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          {r.currentBomQty !== null && r.currentBomQty !== r.qty
            ? `${r.currentBomQty} → ${r.qty} ${r.unit}`
            : `${r.qty} ${r.unit}`}
        </span>
      ),
    },
  ], [onSelectPartSap]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
        setErrorMsg(null);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleAnalyze = async (e: FormEvent) => {
    e.preventDefault();
    if (!parentMaterial.trim()) {
      setErrorMsg('请填写目标父件 SAP 料号');
      return;
    }
    if (!csvText.trim()) {
      setErrorMsg('请上传或粘贴 CAD 导出的 CSV BOM');
      return;
    }
    setErrorMsg(null);
    setAnalyzing(true);
    try {
      const res = await importPlmCadBom({
        tool,
        parentMaterial: parentMaterial.trim(),
        csvText: csvText.trim(),
      });
      setResult(res);
      onToast?.(
        `校验完成：共 ${res.totalRows} 行，匹配 SAP ${res.matchedCount} 行，未建码 ${res.unmatchedCount} 行`,
      );
    } catch (err) {
      setErrorMsg(errorText(err, 'CAD BOM 校验失败'));
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="plm-drawer-stack" data-plm-cad-import-drawer="true">
      <form className="plm-form" onSubmit={handleAnalyze}>
        {errorMsg && <div className="cs-alert cs-alert--danger">{errorMsg}</div>}

        <div className="plm-grid-2">
          <div className="plm-field">
            <label htmlFor="plmImportTool">来源 CAD 工具</label>
            <RdSelect
              id="plmImportTool"
              className="cs-select"
              style={{ width: '100%' }}
              value={tool}
              onValueChange={(nextValue) => setTool(nextValue)}
              options={CAD_TOOLS.map((t) => ({ value: t, label: t }))}
            />
          </div>
          <div className="plm-field">
            <label htmlFor="plmImportParent">目标父件料号</label>
            <input
              id="plmImportParent"
              className="plm-input"
              type="text"
              required
              placeholder={defaultParentName || '例如：FERT... 整机料号'}
              value={parentMaterial}
              onChange={(e) => setParentMaterial(e.target.value)}
            />
          </div>
        </div>

        <div className="plm-field">
          <div className="cs-node-head">
            <label htmlFor="plmImportCsv">CAD BOM CSV（料号,名称,用量,单位,位号）</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <label className="cs-btn cs-btn--secondary plm-btn-sm" style={{ cursor: 'pointer' }}>
                选择 CSV 文件
                <input
                  type="file"
                  accept=".csv,.txt"
                  style={{ display: 'none' }}
                  onChange={handleFileChange}
                />
              </label>
              <button
                type="button"
                className="cs-btn cs-btn--secondary plm-btn-sm"
                onClick={() => setCsvText(SAMPLE_CAD_CSV)}
              >
                示例数据
              </button>
            </div>
          </div>
          <Textarea
            id="plmImportCsv"
            className="plm-textarea"
            rows={6}
            placeholder={'sapCode,name,qty,unit,designator\nHALB-SAMPLE-001,前壳组件,1,EA,MECH-1'}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
          />
        </div>

        <div className="plm-detail-actions">
          <button
            type="submit"
            className="cs-btn cs-btn--primary"
            disabled={analyzing}
            data-plm-run-cad-import="true"
          >
            {analyzing ? '比对 27k SAP 主数据中…' : '自动校对 SAP 与当前 EBOM 差异'}
          </button>
        </div>
      </form>

      {result && (
        <div className="cs-node-row" data-plm-cad-import-result="true">
          <div className="cs-node-head">
            <span className="cs-node-name">校验与差异结果（{result.totalRows} 行）</span>
            <span className="plm-code">{result.parentMaterial}</span>
          </div>

          <div className="plm-diff-summary-bar">
            <span className="cs-badge cs-badge--success">SAP 匹配 {result.matchedCount}</span>
            {result.unmatchedCount > 0 && (
              <span className="cs-badge cs-badge--danger">未建码 {result.unmatchedCount}</span>
            )}
            {result.addedCount > 0 && (
              <span className="plm-diff-pill plm-diff-pill--add">+{result.addedCount} 新增</span>
            )}
            {result.qtyChangedCount > 0 && (
              <span className="plm-diff-pill plm-diff-pill--mod">
                ~{result.qtyChangedCount} 用量
              </span>
            )}
          </div>

          <div className="plm-wu-table-wrap">
            <WorkbenchDataTable<PlmCadBomImportAnalyzedRow>
              label="CAD BOM 校验与差异结果"
              rows={result.rows}
              rowKey={(r) => `${r.lineNo}-${r.sapCode}`}
              columns={importColumns}
              pagination={null}
              empty="暂无校验结果"
            />
          </div>

          {result.removedFromCurrentBom.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div className="cs-node-meta" style={{ marginBottom: 4 }}>
                当前 EBOM 中有但导入表缺失（{result.removedFromCurrentBom.length} 项）
              </div>
              <div className="cs-rel-chips">
                {result.removedFromCurrentBom.slice(0, 12).map((rem) => (
                  <span key={rem.sapCode} className="plm-diff-pill plm-diff-pill--del">
                    - {rem.sapCode} {rem.name} (×{rem.currentBomQty})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
