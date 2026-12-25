import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  Button,
  CollectionView,
  Input,
  Switch,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import type {
  GtmPolicy,
  McpRolePolicy,
  PolicySettings,
  SapMaterialType,
} from '../../shared/adminConfig';
import { GTM_APPEALS_DIMENSIONS, type GtmAppealsDimension } from '../../shared/gtm/types';
import { getStandardRoleLabel, STANDARD_WORKBENCH_ROLES } from '../../shared/access-control/types';

export interface PolicyMatrixConfigPanelProps {
  mcpPolicy: McpRolePolicy;
  mcpVersion: number;
  sapTypes: SapMaterialType[];
  sapVersion: number;
  gtmPolicy: GtmPolicy;
  gtmVersion: number;
  busy: boolean;
  onSavePolicy: <K extends 'mcp_role_policy' | 'sap_material_types' | 'gtm_policy'>(
    module: K,
    action: 'save' | 'reset',
    value?: PolicySettings[K],
  ) => Promise<void>;
}

type ToolGroupKey = keyof McpRolePolicy['toolGroupRoles'];

const TOOL_GROUPS: ReadonlyArray<{ key: ToolGroupKey; label: string; isWrite: boolean }> = [
  { key: 'read_tools', label: '只读查询', isWrite: false },
  { key: 'draft_write_tools', label: '起草写入', isWrite: true },
  { key: 'prereview_write_tools', label: '预审回写', isWrite: true },
  { key: 'governance_tools', label: '系统治理', isWrite: true },
];

const MATRIX_ROLES: ReadonlyArray<{ code: string; label: string }> =
  STANDARD_WORKBENCH_ROLES
    .map((code): { code: string; label: string } => ({ code, label: getStandardRoleLabel(code) }))
    .concat({ code: 'ipd_agent', label: 'IPD 智能体' });

const APPEALS_CODE_HINTS: Record<GtmAppealsDimension, string> = {
  price: '价格维度',
  availability: '可获得性',
  packaging: '外观包装',
  performance: '核心性能',
  ease_of_use: '易用体验',
  assurances: '可靠性保障',
  life_cycle_cost: '全周期成本',
  social_acceptance: '行业口碑',
};

function positiveInt(raw: string, fallback: number, max = 100000): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

export function PolicyMatrixConfigPanel({
  mcpPolicy,
  mcpVersion,
  sapTypes,
  sapVersion,
  gtmPolicy,
  gtmVersion,
  busy,
  onSavePolicy,
}: PolicyMatrixConfigPanelProps) {
  const [mcpDraft, setMcpDraft] = useState<McpRolePolicy>(mcpPolicy);
  const [sapDraft, setSapDraft] = useState<SapMaterialType[]>(sapTypes);
  const [gtmDraft, setGtmDraft] = useState<GtmPolicy>(gtmPolicy);

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  useEffect(() => {
    setMcpDraft(mcpPolicy);
  }, [mcpPolicy]);

  useEffect(() => {
    setSapDraft(sapTypes);
  }, [sapTypes]);

  useEffect(() => {
    setGtmDraft(gtmPolicy);
  }, [gtmPolicy]);

  function toggleMcpRole(group: ToolGroupKey, roleCode: string, isWrite: boolean) {
    if (isWrite && roleCode === 'rd_viewer') return;
    setMcpDraft(prev => {
      const current = prev.toolGroupRoles[group] ?? [];
      const exists = current.includes(roleCode);
      const nextRoles = exists
        ? current.filter(r => r !== roleCode)
        : [...current, roleCode];
      return {
        ...prev,
        toolGroupRoles: {
          ...prev.toolGroupRoles,
          [group]: nextRoles,
        },
      };
    });
  }

  function updateSapRow(code: string, patch: Partial<SapMaterialType>) {
    setSapDraft(prev => prev.map(row => (row.code === code ? { ...row, ...patch } : row)));
  }

  const mcpColumns = useMemo<readonly CollectionColumnOption<(typeof TOOL_GROUPS)[number]>[]>(() => [
    {
      key: 'label',
      label: '工具组',
      primary: true,
      width: 120,
      minWidth: 110,
      filter: true,
      filterValueGetter: (group) => group.label,
      render: (group) => <span className="font-medium">{group.label}</span>,
    },
    ...MATRIX_ROLES.map<CollectionColumnOption<(typeof TOOL_GROUPS)[number]>>((role) => ({
      key: role.code,
      label: role.label,
      align: 'center',
      minWidth: 100,
      filter: true,
      filterValueGetter: (group) => {
        const forbidden = group.isWrite && role.code === 'rd_viewer';
        const checked = !forbidden && (mcpDraft.toolGroupRoles[group.key] ?? []).includes(role.code);
        return checked ? '允许' : '禁止';
      },
      render: (group) => {
        const forbidden = group.isWrite && role.code === 'rd_viewer';
        const checked = !forbidden && (mcpDraft.toolGroupRoles[group.key] ?? []).includes(role.code);
        return (
          <input
            type="checkbox"
            aria-label={`${group.label} ${role.code}`}
            checked={checked}
            disabled={busy || forbidden}
            onChange={() => toggleMcpRole(group.key, role.code, group.isWrite)}
          />
        );
      },
    })),
  ], [busy, mcpDraft.toolGroupRoles]);

  const sapColumns = useMemo<readonly CollectionColumnOption<SapMaterialType>[]>(() => [
    {
      key: 'code',
      label: '编码',
      primary: true,
      width: 96,
      minWidth: 88,
      filter: true,
      filterValueGetter: (row) => row.code,
      render: (row) => <span className="font-mono">{row.code}</span>,
    },
    {
      key: 'label',
      label: '名称',
      minWidth: 170,
      filter: true,
      filterValueGetter: (row) => row.label,
      render: (row) => (
        <Input
          aria-label={`${row.code} 名称`}
          value={row.label}
          disabled={busy}
          onChange={e => updateSapRow(row.code, { label: e.target.value })}
        />
      ),
    },
    {
      key: 'isFinishedProduct',
      label: '整机',
      width: 84,
      minWidth: 76,
      filter: true,
      filterValueGetter: (row) => (row.isFinishedProduct ? '是' : '否'),
      render: (row) => (
        <Switch
          aria-label={`${row.code} 整机`}
          checked={row.isFinishedProduct}
          disabled={busy}
          onCheckedChange={checked => updateSapRow(row.code, { isFinishedProduct: checked })}
        />
      ),
    },
    {
      key: 'cleansable',
      label: '可清洗',
      width: 90,
      minWidth: 80,
      filter: true,
      filterValueGetter: (row) => (row.cleansable ? '是' : '否'),
      render: (row) => (
        <Switch
          aria-label={`${row.code} 可清洗`}
          checked={row.cleansable}
          disabled={busy}
          onCheckedChange={checked => updateSapRow(row.code, { cleansable: checked })}
        />
      ),
    },
    {
      key: 'bomGroup',
      label: 'BOM分组',
      minWidth: 150,
      filter: true,
      filterValueGetter: (row) => row.bomGroup,
      render: (row) => (
        <Input
          aria-label={`${row.code} BOM分组`}
          value={row.bomGroup}
          disabled={busy}
          onChange={e => updateSapRow(row.code, { bomGroup: e.target.value })}
        />
      ),
    },
    {
      key: 'precodePrefix',
      label: '预编码前缀',
      minWidth: 140,
      filter: true,
      filterValueGetter: (row) => row.precodePrefix,
      render: (row) => (
        <Input
          aria-label={`${row.code} 预编码前缀`}
          value={row.precodePrefix}
          disabled={busy}
          onChange={e => updateSapRow(row.code, { precodePrefix: e.target.value })}
        />
      ),
    },
    {
      key: 'enabled',
      label: '启用',
      width: 84,
      minWidth: 76,
      filter: true,
      filterValueGetter: (row) => (row.enabled ? '启用' : '停用'),
      render: (row) => (
        <Switch
          aria-label={`${row.code} 启用`}
          checked={row.enabled}
          disabled={busy}
          onCheckedChange={checked => updateSapRow(row.code, { enabled: checked })}
        />
      ),
    },
  ], [busy]);

  function updateAppealsLabel(dim: GtmAppealsDimension, value: string) {
    setGtmDraft(prev => ({
      ...prev,
      appealsLabels: {
        ...prev.appealsLabels,
        [dim]: value,
      },
    }));
  }

  const invalidWordRange = gtmDraft.onePagerMinWords > gtmDraft.onePagerMaxWords;

  return (
    <div className="grid min-w-0 gap-4">
      <section className="rd-config-panel grid gap-3" aria-label="MCP 工具与角色权限矩阵">
        <div className="rd-config-row">
          <h3 className="font-medium">MCP 工具与角色权限矩阵</h3>
          <span className="flex-1 text-[13px] text-muted-foreground">v{mcpVersion}</span>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void onSavePolicy('mcp_role_policy', 'reset')}
          >
            恢复默认
          </Button>
          <Button
            disabled={busy}
            onClick={() => void onSavePolicy('mcp_role_policy', 'save', mcpDraft)}
          >
            保存权限矩阵
          </Button>
        </div>

        <label className="inline-flex items-center gap-2 text-[13px]">
          <Switch
            aria-label="允许个人密钥直提写操作"
            checked={mcpDraft.allowPersonalKeyDirectWrite}
            disabled={busy}
            onCheckedChange={checked => setMcpDraft(prev => ({ ...prev, allowPersonalKeyDirectWrite: checked }))}
          />
          <span>允许个人密钥直提写操作</span>
        </label>

        <CollectionView<(typeof TOOL_GROUPS)[number]>
          label="MCP 工具与角色权限矩阵"
          items={TOOL_GROUPS}
          getItemId={(group) => group.key}
          columns={mcpColumns}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          searchable={false}
          exportable
        />
      </section>

      <section className="rd-config-panel grid gap-3" aria-label="SAP 物料类型 9001–9012 统一配置">
        <div className="rd-config-row">
          <h3 className="font-medium">SAP 物料类型 9001–9012 统一配置</h3>
          <span className="flex-1 text-[13px] text-muted-foreground">v{sapVersion}</span>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void onSavePolicy('sap_material_types', 'reset')}
          >
            恢复默认
          </Button>
          <Button
            disabled={busy}
            onClick={() => void onSavePolicy('sap_material_types', 'save', sapDraft)}
          >
            保存物料类型
          </Button>
        </div>

        <CollectionView<SapMaterialType>
          label="SAP 物料类型 9001–9012 统一配置"
          items={sapDraft}
          getItemId={(row) => row.code}
          columns={sapColumns}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          searchable={false}
          exportable
        />
      </section>

      <section className="rd-config-panel grid gap-3" aria-label="上市增长与 $APPEALS 配置">
        <div className="rd-config-row">
          <h3 className="font-medium">上市增长与 $APPEALS 配置</h3>
          <span className="flex-1 text-[13px] text-muted-foreground">v{gtmVersion}</span>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void onSavePolicy('gtm_policy', 'reset')}
          >
            恢复默认
          </Button>
          <Button
            disabled={busy || invalidWordRange}
            onClick={() => void onSavePolicy('gtm_policy', 'save', gtmDraft)}
          >
            保存上市配置
          </Button>
        </div>

        <div className="grid gap-2">
          <h4 className="text-[13px] font-medium">$APPEALS 八维标签</h4>
          <div className="grid gap-2 sm:grid-cols-2">
            {GTM_APPEALS_DIMENSIONS.map(dim => (
              <label key={dim} className="grid gap-1 text-[13px]">
                <span className="text-muted-foreground">{APPEALS_CODE_HINTS[dim]}（{dim}）</span>
                <Input
                  aria-label={`APPEALS ${dim}`}
                  value={gtmDraft.appealsLabels[dim]}
                  disabled={busy}
                  onChange={e => updateAppealsLabel(dim, e.target.value)}
                />
              </label>
            ))}
          </div>
        </div>

        <div className="rd-config-row">
          <label className="inline-flex items-center gap-2 text-[13px]">
            <span>货架晋升单数阈值</span>
            <Input
              aria-label="货架晋升单数阈值"
              type="number"
              min={1}
              max={100000}
              value={gtmDraft.lighthouseThreshold}
              disabled={busy}
              onChange={e => setGtmDraft(prev => ({
                ...prev,
                lighthouseThreshold: positiveInt(e.target.value, prev.lighthouseThreshold),
              }))}
            />
          </label>
          <label className="inline-flex items-center gap-2 text-[13px]">
            <span>一纸禅字数下限</span>
            <Input
              aria-label="一纸禅字数下限"
              type="number"
              min={1}
              max={100000}
              value={gtmDraft.onePagerMinWords}
              disabled={busy}
              onChange={e => setGtmDraft(prev => ({
                ...prev,
                onePagerMinWords: positiveInt(e.target.value, prev.onePagerMinWords),
              }))}
            />
          </label>
          <label className="inline-flex items-center gap-2 text-[13px]">
            <span>一纸禅字数上限</span>
            <Input
              aria-label="一纸禅字数上限"
              type="number"
              min={1}
              max={100000}
              value={gtmDraft.onePagerMaxWords}
              disabled={busy}
              onChange={e => setGtmDraft(prev => ({
                ...prev,
                onePagerMaxWords: positiveInt(e.target.value, prev.onePagerMaxWords),
              }))}
            />
          </label>
        </div>
        {invalidWordRange && (
          <p role="alert" className="text-[13px] text-destructive">一纸禅字数下限不能大于上限。</p>
        )}
      </section>
    </div>
  );
}
