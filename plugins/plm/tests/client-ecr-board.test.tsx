// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { PlmEcn, PlmEcr } from '../src/shared/plm/index';
import { PlmEcnBoard } from '../src/client/plm/PlmEcnBoard';
import { KIT_RECORDS_STYLE_ID } from '../src/client/ui/WorkbenchDensity';
import { SAMPLE_ECR } from './ecr-sample';

afterEach(cleanup);

describe('Engineering change tabs', () => {
  it('keeps 工程变更 tab order (变更申请 -> 变更执行 -> 影响与替料) and wires CollectionView views, search, filters, reset and drawer triggers', async () => {
    const sampleEcns: PlmEcn[] = [
      {
        id: 'ECN-2026-0101',
        title: '电源模块散热改进',
        status: '评审中',
        tool: 'Altium',
        owner: '张工程',
        date: '2026-08-01',
        switchMode: '自然切换',
        feishuLink: 'https://example.com/ecn/101',
        sourceEcrNo: 'ECR-2026-0008',
        sapSync: '待推 SAP',
        changes: [{ op: '替换', sap: '4010001234', desc: '替换电容' }],
        impact: ['FERT-2730 · 库存评估'],
        steps: [{ name: '研发初审', state: 'done' }, { name: 'CCB 评审', state: 'doing' }],
        updatedAt: '2026-08-01T00:00:00Z',
      },
      {
        id: 'ECN-2026-0102',
        title: '外壳模具公差收敛',
        status: '已生效',
        tool: 'Creo',
        owner: '李结构',
        date: '2026-08-01',
        switchMode: '立即切换',
        feishuLink: 'https://example.com/ecn/102',
        sapSync: '已同步',
        closedVerifiedAt: '2026-08-01T00:00:00Z',
        changes: [{ op: '升版', sap: '4020005678', desc: '更新图纸' }],
        impact: [],
        steps: [{ name: '研发初审', state: 'done' }],
        updatedAt: '2026-08-01T00:00:00Z',
      },
    ];
    const sampleEcrs: PlmEcr[] = [
      SAMPLE_ECR,
      {
        ...SAMPLE_ECR,
        id: 2,
        ecrNo: 'ECR-2026-0010',
        title: '麦克风阵列防尘网升级',
        status: 'notified_archived',
        notifyStatus: 'notified',
        targetMaterials: ['4030009999'],
      },
    ];

    const onSelectEcn = vi.fn();
    const onSelectEcr = vi.fn();
    const onOpenEcrNotify = vi.fn();
    const onChangeSubTab = vi.fn();

    function BoardHarness() {
      const [subTab, setSubTab] = React.useState<'ecr' | 'ecn' | 'impact'>('ecr');
      const [searchQuery, setSearchQuery] = React.useState('');
      return (
        <PlmEcnBoard
          ecns={sampleEcns}
          ecrs={sampleEcrs}
          subTab={subTab}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedEcnId={null}
          selectedEcrNo={null}
          onChangeSubTab={(next) => {
            onChangeSubTab(next);
            setSubTab(next);
          }}
          onSelectEcn={onSelectEcn}
          onOpenNewEcn={vi.fn()}
          onSelectEcr={onSelectEcr}
          onOpenNewEcr={vi.fn()}
          onOpenEcrNotify={onOpenEcrNotify}
        />
      );
    }

    const { container, getByRole } = render(<BoardHarness />);

    // Verify 工程变更 subtab order & standard underline sw-tabs (no pill variant)
    const subTabBar = container.querySelector('[data-plm-change-subtab="true"]')!;
    expect(subTabBar.getAttribute('data-variant')).toBeNull();
    const subTabs = Array.from(container.querySelectorAll('[data-plm-subtab]'));
    expect(subTabs.length).toBeLessThanOrEqual(4);
    const subTabLabels = subTabs.map((el) => el.textContent?.replace(/\d+$/, '').trim());
    expect(subTabLabels).toEqual(['变更申请', '变更执行', '影响与替料']);
    for (const label of subTabLabels) {
      expect(label!.length).toBeLessThanOrEqual(5);
    }
    expect(subTabs[0]!.getAttribute('aria-selected')).toBe('true');

    // Wait for lazy PlmEcrBoard + AG Grid on default 变更申请 tab and verify CollectionView + records.css injection
    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-ecr-board] [data-slot="collection-view"]')).not.toBeNull();
        expect(container.querySelectorAll('[data-plm-ecr-board] [data-record-id]')).toHaveLength(2);
      },
      { timeout: 10000 },
    );
    expect(document.getElementById(KIT_RECORDS_STYLE_ID)).not.toBeNull();

    const ecrBoard = container.querySelector<HTMLElement>('[data-plm-ecr-board]')!;
    expect(ecrBoard.querySelector('[data-slot="saved-views-bar"]')).not.toBeNull();
    expect(ecrBoard.querySelectorAll('[data-record-id]')).toHaveLength(2);

    // Search in ECR CollectionView
    const ecrSearch = getByRole('searchbox', { name: '搜索变更申请' }) as HTMLInputElement;
    fireEvent.change(ecrSearch, { target: { value: '麦克风' } });
    await waitFor(() => {
      expect(ecrBoard.querySelectorAll('[data-record-id]')).toHaveLength(1);
    });
    expect(ecrBoard.querySelector('[data-record-id="ECR-2026-0010"]')).not.toBeNull();

    // Reset ECR CollectionView search
    fireEvent.click(within(ecrBoard).getByRole('button', { name: '重置' }));
    expect(ecrSearch.value).toBe('');
    await waitFor(() => {
      expect(ecrBoard.querySelectorAll('[data-record-id]')).toHaveLength(2);
    });

    // Switch ECR view preset on SavedViewsBar to 变更通知
    const notifyViewBtn = Array.from(
      ecrBoard.querySelectorAll<HTMLButtonElement>('[data-slot="saved-views-bar"] .sw-rc-view-strip button'),
    ).find((btn) => btn.textContent?.includes('变更通知'))!;
    expect(notifyViewBtn).toBeTruthy();
    expect(notifyViewBtn.textContent).toContain('1');
    fireEvent.click(notifyViewBtn);
    expect(notifyViewBtn.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => {
      expect(ecrBoard.querySelectorAll('[data-record-id]')).toHaveLength(1);
    });
    fireEvent.click(ecrBoard.querySelector('[data-plm-ecr-open-detail="ECR-2026-0010"]')!);
    expect(onSelectEcr).toHaveBeenCalledWith(sampleEcrs[1]);
    fireEvent.click(ecrBoard.querySelector('[data-plm-ecr-open-notify="ECR-2026-0010"]')!);
    expect(onOpenEcrNotify).toHaveBeenCalledWith(sampleEcrs[1]);

    // Switch to 变更执行 (ecn) tab
    fireEvent.click(container.querySelector('[data-plm-subtab="ecn"]')!);
    expect(onChangeSubTab).toHaveBeenCalledWith('ecn');
    const ecnBoard = container.querySelector<HTMLElement>('[data-plm-ecn-board]')!;
    expect(ecnBoard.querySelector('[data-slot="collection-view"]')).not.toBeNull();
    expect(ecnBoard.querySelector('[data-slot="saved-views-bar"]')).not.toBeNull();
    expect(ecnBoard.querySelectorAll('.cs-dot')).toHaveLength(0);
    await waitFor(
      () => {
        expect(ecnBoard.querySelectorAll('[data-record-id]')).toHaveLength(2);
      },
      { timeout: 10000 },
    );

    // Preset view filter on ECN SavedViewsBar (已生效)
    const effectiveViewBtn = Array.from(
      ecnBoard.querySelectorAll<HTMLButtonElement>('[data-slot="saved-views-bar"] .sw-rc-view-strip button'),
    ).find((btn) => btn.textContent?.includes('已生效'))!;
    expect(effectiveViewBtn).toBeTruthy();
    expect(effectiveViewBtn.textContent).toContain('1');
    fireEvent.click(effectiveViewBtn);
    expect(effectiveViewBtn.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => {
      expect(ecnBoard.querySelectorAll('[data-record-id]')).toHaveLength(1);
    });
    expect(ecnBoard.querySelector('[data-record-id="ECN-2026-0102"]')).not.toBeNull();

    // Search + reset on ECN CollectionView
    const ecnSearch = getByRole('searchbox', { name: '搜索变更单与 ECR' }) as HTMLInputElement;
    fireEvent.change(ecnSearch, { target: { value: '散热' } });
    await waitFor(() => {
      expect(ecnBoard.querySelectorAll('[data-record-id]')).toHaveLength(0);
    });
    fireEvent.click(within(ecnBoard).getByRole('button', { name: '重置' }));
    expect(ecnSearch.value).toBe('');

    // Switch back to 全部变更 view and click an ECN row to open ECN drawer
    const allEcnViewBtn = Array.from(
      ecnBoard.querySelectorAll<HTMLButtonElement>('[data-slot="saved-views-bar"] .sw-rc-view-strip button'),
    ).find((btn) => btn.textContent?.includes('全部变更'))!;
    fireEvent.click(allEcnViewBtn);
    await waitFor(
      () => {
        expect(ecnBoard.querySelectorAll('[data-record-id]')).toHaveLength(2);
      },
      { timeout: 10000 },
    );

    fireEvent.click(ecnBoard.querySelector('[data-record-id="ECN-2026-0101"]')!);
    expect(onSelectEcn).toHaveBeenCalledWith(sampleEcns[0]);
  });
});
