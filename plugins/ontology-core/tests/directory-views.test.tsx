// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryEntity, Entity360, LockedNode } from '../src/contracts';
import { formatOwnerLine, isBareEnglishAbbreviation } from '../src/client/owner-lines';
import { buildEntityGraph } from '../src/client/entity-graph';
import { OntologyRoute } from '../src/client/OntologyRoute';
import type { WorkbenchApi } from '../src/client/host-api';
import { conflict, maker } from './fixtures';

afterEach(() => {
  cleanup();
  delete (globalThis as { __WORKBENCH_ORG__?: unknown }).__WORKBENCH_ORG__;
});

describe('ownerLineLabels neutral resolution', () => {
  it('resolves window.__WORKBENCH_ORG__.ownerLineLabels first and masks bare 2-4 letter abbreviations in zh-CN', () => {
    expect(isBareEnglishAbbreviation('AB')).toBe(true);
    expect(isBareEnglishAbbreviation('ABCD')).toBe(true);
    expect(isBareEnglishAbbreviation('Line A')).toBe(false);
    expect(isBareEnglishAbbreviation('ABCDE')).toBe(false);

    // Without dictionary: zh-CN masks bare 2-4 letter English abbreviations; en keeps raw
    expect(formatOwnerLine('BUX', true)).toBe('未配置产线');
    expect(formatOwnerLine('BUX', false)).toBe('BUX');
    expect(formatOwnerLine('Line A', true)).toBe('Line A');
    expect(formatOwnerLine('', true)).toBe('未指定产线');
    expect(formatOwnerLine(null, false)).toBe('Unassigned');

    // Runtime window.__WORKBENCH_ORG__.ownerLineLabels overrides fallback
    (globalThis as { __WORKBENCH_ORG__?: unknown }).__WORKBENCH_ORG__ = {
      ownerLineLabels: {
        BUX: { zh: '标准产线甲', en: 'Standard Line Alpha' },
        LINE_B: '产线乙',
      },
    };
    expect(formatOwnerLine('BUX', true)).toBe('标准产线甲');
    expect(formatOwnerLine('bux', false)).toBe('Standard Line Alpha');
    expect(formatOwnerLine('LINE_B', true)).toBe('产线乙');
  });
});

describe('buildEntityGraph real-owner crosswalk edges', () => {
  it('connects crosswalks by real entity_id / canonical_id rather than array index to downstream entities', () => {
    const focusId = '550e8400-e29b-41d4-a716-446655440201';
    const down1Id = '550e8400-e29b-41d4-a716-446655440202';
    const down2Id = '550e8400-e29b-41d4-a716-446655440203';
    const up1Id = '550e8400-e29b-41d4-a716-446655440204';

    const detail: Entity360 = {
      entity: {
        id: focusId,
        entity_id: focusId,
        entity_type: 'product_model',
        canonical_code: 'MOD-FOCUS',
        display_name: 'Focus Model',
        owner_line: 'Line A',
        status: 'active',
        attrs_json: {},
        valid_at: '2026-01-01T00:00:00Z',
        invalid_at: null,
        created_at: '2026-01-01T00:00:00Z',
        expired_at: null,
        provenance_json: {},
        lock_version: 1,
      },
      incoming_relations: [{
        id: 'rel-up',
        from_entity_id: up1Id,
        to_entity_id: focusId,
        relation_type: 'contains',
        attrs_json: {},
        valid_at: '2026-01-01T00:00:00Z',
        invalid_at: null,
        created_at: '2026-01-01T00:00:00Z',
        expired_at: null,
        provenance_json: {},
        lock_version: 0,
        from_display_name: 'Upstream Assembly',
        from_canonical_code: 'UP-1',
        to_display_name: 'Focus Model',
        to_canonical_code: 'MOD-FOCUS',
      }],
      outgoing_relations: [
        {
          id: 'rel-down-1',
          from_entity_id: focusId,
          to_entity_id: down1Id,
          relation_type: 'uses_module',
          attrs_json: {},
          valid_at: '2026-01-01T00:00:00Z',
          invalid_at: null,
          created_at: '2026-01-01T00:00:00Z',
          expired_at: null,
          provenance_json: {},
          lock_version: 0,
          from_display_name: 'Focus Model',
          from_canonical_code: 'MOD-FOCUS',
          to_display_name: 'Downstream One',
          to_canonical_code: 'DOWN-1',
        },
        {
          id: 'rel-down-2',
          from_entity_id: focusId,
          to_entity_id: down2Id,
          relation_type: 'uses_module',
          attrs_json: {},
          valid_at: '2026-01-01T00:00:00Z',
          invalid_at: null,
          created_at: '2026-01-01T00:00:00Z',
          expired_at: null,
          provenance_json: {},
          lock_version: 0,
          from_display_name: 'Focus Model',
          from_canonical_code: 'MOD-FOCUS',
          to_display_name: 'Downstream Two',
          to_canonical_code: 'DOWN-2',
        },
      ],
      crosswalks: [
        // Belongs to focus entity (index 0 must NOT chain to down1Id)
        { id: 'cw-focus', urn: 'urn:erp:1001', entity_id: focusId, entity_type: 'product_model', source_system: 'erp', native_id: '1001', is_primary: true },
        // Belongs explicitly to down2Id (index 1 must link to down2Id, NOT down1Id or focusId)
        { id: 'cw-down2', urn: 'urn:plm:2002', entity_id: down2Id, entity_type: 'product_model', source_system: 'plm', native_id: '2002', is_primary: false },
      ],
      open_conflicts: [conflict],
      recent_audit: [],
    };

    const graph = buildEntityGraph(detail, { showConflicts: true });
    const cwEdges = graph.edges.filter(edge => edge.kind === 'crosswalk');
    expect(cwEdges).toEqual([
      { id: 'cw:cw-focus', from: `entity:${focusId}`, to: 'crosswalk:cw-focus', kind: 'crosswalk', label: 'erp' },
      { id: 'cw:cw-down2', from: `entity:${down2Id}`, to: 'crosswalk:cw-down2', kind: 'crosswalk', label: 'plm' },
    ]);
    expect(graph.tiers.conflict).toHaveLength(1);

    const noConflictGraph = buildEntityGraph(detail, { showConflicts: false });
    expect(noConflictGraph.tiers.conflict).toHaveLength(0);
  });
});

describe('EntityDirectory three views, transparent matrix scope, and batch lock partial failure resync', () => {
  const rows: DirectoryEntity[] = [
    { entity_id: '550e8400-e29b-41d4-a716-446655440301', canonical_code: 'M-1', display_name: 'Drive Alpha', entity_type: 'product_model', owner_line: 'Line A', status: 'active' },
    { entity_id: '550e8400-e29b-41d4-a716-446655440302', canonical_code: 'M-2', display_name: 'Drive Beta', entity_type: 'product_model', owner_line: 'Line B', status: 'active' },
  ];

  it('removes duplicate owner-line text input, shows transparent overview scope, drills down to list, and refreshes lock state on partial batch failure', async () => {
    const lockedNodes: LockedNode[] = [];
    let listLockedCalls = 0;
    const invalidate = vi.fn();

    const request = vi.fn(async (action: string, input?: Record<string, unknown>) => {
      switch (action) {
        case 'session':
          return { actor: { ...maker, roles: ['root', 'ontology_steward'] }, confirmationRequired: false };
        case 'listEntities': {
          const ownerLine = typeof input?.owner_line === 'string' ? input.owner_line : '';
          const entityType = typeof input?.entity_type === 'string' ? input.entity_type : '';
          const filtered = rows.filter(
            row => (!ownerLine || row.owner_line === ownerLine) && (!entityType || row.entity_type === entityType),
          );
          // Report total=45 when unfiltered to verify transparent partial-sample scope notice
          const total = !ownerLine && !entityType ? 45 : filtered.length;
          return { items: filtered, total, nextOffset: total > filtered.length ? 30 : null };
        }
        case 'listConflicts':
          return { items: [], total: 0, nextOffset: null };
        case 'listCrosswalk':
          return { items: [], total: 0, nextOffset: null };
        case 'listSyncRuns':
          return { items: [], nextOffset: null };
        case 'listLockedNodes':
          listLockedCalls++;
          return { items: [...lockedNodes], nextOffset: null };
        case 'setNodeLock': {
          const targetKey = String(input?.target_key ?? '');
          if (targetKey === rows[1]!.entity_id) {
            throw Object.assign(new Error('Conflict'), { response: { status: 409, data: { errors: [{ message: 'Lock conflict' }] } } });
          }
          const saved: LockedNode = {
            id: 'lock-1',
            target_kind: 'entity',
            target_key: targetKey,
            lock_reason: String(input?.lock_reason ?? 'Protected'),
            locked_by: maker.id,
            locked_at: '2026-01-01T00:00:00Z',
            active: Boolean(input?.active),
            lock_version: 1,
          };
          lockedNodes.splice(0, lockedNodes.length, saved);
          return saved;
        }
        default:
          throw new Error(action);
      }
    });

    const api: WorkbenchApi = {
      invalidate,
      call: async <T,>(action: string, input?: object) => await request(action, input as Record<string, unknown>) as T,
    };

    render(<MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    await screen.findByText('Drive Alpha');

    // Duplicate "输入完整产线名" input must not exist
    expect(screen.queryByPlaceholderText('输入完整产线名')).toBeNull();

    // Switch to Overview tab and verify transparent scope notice + drill-down
    fireEvent.click(screen.getByRole('tab', { name: '总览' }));
    const scopeNote = await screen.findByTestId('ont-matrix-scope');
    expect(scopeNote.textContent).toContain('2');
    expect(scopeNote.textContent).toContain('45');

    // Click cell for Line A × product_model (value 1) to drill down to List view
    const matrixTable = screen.getByRole('table', { name: '产线 × 类型覆盖矩阵' });
    const lineARow = within(matrixTable).getByRole('row', { name: /Line A/ });
    fireEvent.click(within(lineARow).getAllByRole('button', { name: '1' })[0]!);

    // Back in List view with Line A filtered
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith('listEntities', expect.objectContaining({
        owner_line: 'Line A',
        entity_type: 'product_model',
      }));
    });

    // Reset filters so both rows are shown, then test batch lock with partial failure
    fireEvent.click(screen.getByRole('button', { name: '重置筛选' }));
    await screen.findByText('Drive Beta');

    const lockCallsBeforeBatch = listLockedCalls;
    fireEvent.click(screen.getByRole('checkbox', { name: '全选本页实体' }));
    fireEvent.click(screen.getByRole('button', { name: '批量锁定' }));

    await screen.findByText('成功 1 项，失败 1 项');
    // Must invalidate cache and re-sync listLockedNodes after partial failure
    expect(invalidate).toHaveBeenCalled();
    await waitFor(() => {
      expect(listLockedCalls).toBeGreaterThan(lockCallsBeforeBatch);
    });
    // The one that succeeded is now shown as locked after resync
    await screen.findByText('已锁定');
  });
});
