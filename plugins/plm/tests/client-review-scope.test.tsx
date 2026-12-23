// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { setWorkbenchApiClient } from '../src/client/api/workbenchApi';
import { buildStageChecklist, PROJECT_DETAIL_STAGES } from '../src/client/components/projectDetailModel';
import { PlmTrReadinessCard } from '../src/client/plm/PlmTrReadinessCard';
import { devNodes, nativeProject } from './fixtures/projectDetail';

afterEach(() => {
  cleanup();
  setWorkbenchApiClient(null);
});

it('counts only the selected review outputs in a workflow snapshot', () => {
  const stage = PROJECT_DETAIL_STAGES.find(s => s.key === 'develop')!;
  const gate = devNodes[2]!;
  const result = buildStageChecklist(stage, devNodes, null, null, gate.k);
  expect(result.totalCount).toBe(1);
  expect(result.vetoItems.map(item => item.title)).toEqual([gate.dv[0]!.n]);
  expect(result.regularItems).toEqual([]);
});

it('reloads the card for each selected gate and clears the MP warning when leaving release', async () => {
  const request = vi.fn(async ({ params }: { params: { nodeKey: string } }) => {
    const mp = params.nodeKey === 'node_6_15';
    const checks = [{ key: 'openEcnsCleared', label: '变更清零', status: 'pass' }];
    if (mp) checks.push({ key: 'bomBaselineFrozen', label: 'SAP 正式 BOM 基线已冻结', status: 'fail' });
    return { data: { data: { checks, passedCount: 1, totalCount: checks.length, overallStatus: mp ? 'fail' : 'pass' } } };
  });
  setWorkbenchApiClient({ request } as any);
  const card = (nodeKey: string, stage: string) =>
    <PlmTrReadinessCard projectId={nativeProject.id} nodeKey={nodeKey} stage={stage} />;
  const view = render(card('node_4_17', 'develop'));
  expect(await screen.findByText('齐套通过 1/1')).toBeTruthy();
  expect(screen.queryByText(/BOM/)).toBeNull();
  view.rerender(card('node_6_15', 'release'));
  expect(await screen.findByText('SAP 正式 BOM 基线已冻结')).toBeTruthy();
  expect(screen.getByText('存在阻塞 1/2')).toBeTruthy();
  view.rerender(card('node_5_24', 'verify'));
  expect(await screen.findByText('齐套通过 1/1')).toBeTruthy();
  expect(screen.queryByText(/BOM/)).toBeNull();
  expect(request.mock.calls.map(([call]) => call.params.nodeKey)).toEqual(['node_4_17', 'node_6_15', 'node_5_24']);
});
