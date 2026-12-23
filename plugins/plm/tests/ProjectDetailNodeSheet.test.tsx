// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectDetailNodeSheet } from '../src/client/components/ProjectDetailNodeSheet';
import type { IpdWorkflowNodeDetail } from '../src/client/ipd';
import { devNodes, meegleProject, nativeProject } from './fixtures/projectDetail';

vi.mock('../src/client/deferPanel', () => ({ deferPanel: () => () => null }));
afterEach(cleanup);

it.each([
  [nativeProject, 'native'], [meegleProject, 'native'], [meegleProject, 'meegle'],
] as const)('shows required items from the snapshot and the loaded node for $0.id / $1', (project, source) => {
  const node = { ...devNodes[1], dv: [{ n: '项目计划', r: 1, f: [] }] };
  const sheet = (deliverables: unknown[]) => (
    <ProjectDetailNodeSheet open project={project} node={node} isReadOnly onClose={vi.fn()}
      nodeDetail={{ source, nodeKey: node.k, deliverables } as IpdWorkflowNodeDetail} />
  );
  const { rerender } = render(sheet([]));
  expect(screen.getByText('0/1')).toBeTruthy();
  expect(screen.getByText('待上传（必需）')).toBeTruthy();
  rerender(sheet([
    { deliverableName: '项目计划', artifactRefId: '', lastVerifiedStatus: 'pending', isRequired: true },
    { deliverableName: '需求说明书', artifactRefId: 'DOC-1', lastVerifiedStatus: 'pass', isRequired: true },
  ]));
  expect(screen.getByText('节点交付件（2）')).toBeTruthy();
  expect(screen.getByText('1/2')).toBeTruthy();
  expect(screen.getByText('待核验')).toBeTruthy();
  expect(screen.getByText('DOC-1 · 已通过')).toBeTruthy();
});
