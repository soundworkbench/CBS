import { csvCell } from './csvCell';
import type { PlmBomEnrichedRow, PlmPart } from '../../shared/plm';
import type { ClientPlmBomSelection } from './plmClientTypes';

function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number>>,
) {
  const lines = [
    headers.map(csvCell).join(','),
    ...rows.map((r) => r.map(csvCell).join(',')),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportBomCsv({ viewMode, visibleBomRows, bomSelection, partItems, currentPage, onToast }: {
  viewMode: 'tree' | 'parts';
  visibleBomRows: { row: PlmBomEnrichedRow }[];
  bomSelection: ClientPlmBomSelection;
  partItems: PlmPart[];
  currentPage: number;
  onToast?: (message: string) => void;
}) {
  if (viewMode === 'tree') {
    const rows = visibleBomRows.map(({ row: r }) => [
      `L${r.lvl}`,
      r.sap,
      r.part?.name ?? '',
      r.part?.productType ?? '',
      r.part?.rev ?? '',
      r.plant ?? r.part?.plants?.[0] ?? r.part?.tool ?? '',
      `${r.qty} ${r.unit}`,
      r.diff === 'add' ? '新增' : r.diff === 'mod' ? '升版' : r.diff === 'del' ? '删除' : '无变化',
      r.diffTxt ?? '',
      r.part?.sapSyncStatus ?? '',
    ]);
    downloadCsv(
      `EBOM_${bomSelection.productId}_${new Date().toISOString().slice(0, 10)}.csv`,
      ['层级', 'SAP 料号', '物料名称', 'SAP 类型', '版本', '工厂 / 工具', '用量', '红线状态', '变更说明', 'SAP 同步'],
      rows,
    );
    onToast?.(`已导出 ${bomSelection.productId} EBOM（${rows.length} 行）`);
    return;
  }

  const rows = partItems.map((p) => [
    p.sap,
    p.name,
    p.productType ?? '',
    p.productGroup ?? '',
    p.baseUnit || p.unit,
    p.plants?.join('/') ?? '',
    p.hasBom ? '有 BOM' : '',
    p.sapSyncStatus,
  ]);
  downloadCsv(
    `SAP_Materials_P${currentPage}_${new Date().toISOString().slice(0, 10)}.csv`,
    ['SAP 料号', '物料名称', 'SAP 类型', '物料组', '基本单位', '工厂', 'BOM 标记', 'SAP 同步'],
    rows,
  );
  onToast?.(`已导出当前页物料主数据（${rows.length} 条）`);
}
