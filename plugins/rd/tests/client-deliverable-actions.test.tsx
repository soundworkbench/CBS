// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectDetailNodeSheet } from '../src/client/components/ProjectDetailNodeSheet';
import { NodeAgentSections } from '../src/client/ipd/NodeAgentSections';
import { readDeliverable } from '../src/client/ipd/DeliverableActions';
import type {
  IpdAgentDeliverableRecord, IpdDeliverableStatus, IpdWorkflowNodeDetail, SaveDeliverableContentInput,
} from '../src/client/ipd/ipdClientTypes';
import { devNodes, nativeProject } from './fixtures/projectDetail';

vi.mock('../src/client/collab-ops/index', () => ({ EntityCommentThread: () => null }));
afterEach(cleanup);
const node = devNodes[1];
const scope = { projectId: nativeProject.id, nodeKey: node.k };
const preset: IpdAgentDeliverableRecord = {
  ...scope, id: null, deliverableName: node.dv[0].n, isRequired: true, artifactKind: 'document', artifactRefId: '',
  status: 'pending', lastVerifiedStatus: 'pending', lockVersion: 0, contentMarkdown: null, artifactUrl: null,
  aiDraftMeta: null, updatedAt: null,
};
const loadAgentDrawer = async () => ({
  ...scope, nodeReadonly: false, deliverables: [preset], latestReviewFinding: null,
});

it('uploads to the preset, verifies by id and refreshes required progress on both decisions', async () => {
  let verdict: IpdDeliverableStatus = 'pending';
  let version = 0;
  const refresh = vi.fn();
  const saveDeliverableContent = vi.fn(async (input: SaveDeliverableContentInput) => {
    verdict = input.status === 'verified' ? 'pass' : input.status === 'blocked' ? 'fail' : 'pending';
    return { eventEmitted: false, deliverable: {
      ...preset, id: 7, lockVersion: ++version, status: input.status!, lastVerifiedStatus: verdict,
      attachments: [{ id: 'file-id', filename: '其他名称.pdf' }],
    } };
  });
  function Sheet() {
    const [lastVerifiedStatus, setVerdict] = useState<IpdDeliverableStatus>('pending');
    const detail = {
      nodeKey: node.k, source: 'native', status: 'in_progress', projectWorkItemId: scope.projectId,
      deliverables: [{ deliverableName: preset.deliverableName, artifactRefId: '', isRequired: true, lastVerifiedStatus }],
    } as IpdWorkflowNodeDetail;
    return <ProjectDetailNodeSheet open project={nativeProject} node={node} nodeDetail={detail}
      isReadOnly={false} onClose={vi.fn()} agentApi={{ loadAgentDrawer, saveDeliverableContent }}
      onUpdated={() => { refresh(); setVerdict(verdict); }} />;
  }
  render(<Sheet />);
  const input = await screen.findByLabelText(preset.deliverableName + ' 上传文件');
  expect(screen.getByText('0/1')).toBeTruthy();
  fireEvent.change(input, { target: { files: [new File(['%PDF-1'], '其他名称.pdf')] } });
  await screen.findByText('下载 其他名称.pdf');
  expect(saveDeliverableContent).toHaveBeenCalledWith({
    ...scope, deliverableName: preset.deliverableName, status: 'draft',
    file: { filename: '其他名称.pdf', contentBase64: 'JVBERi0x' },
  });
  expect(screen.getAllByTestId(/^agent-deliverable-card-/)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '核验通过' }));
  await screen.findByText('1/1');
  expect(screen.getByText('已通过')).toBeTruthy();
  expect(saveDeliverableContent).toHaveBeenLastCalledWith({
    ...scope, deliverableId: 7, expectedLockVersion: 1, status: 'verified',
  });
  fireEvent.click(screen.getByRole('button', { name: '退回' }));
  await screen.findByText('0/1');
  expect(screen.getByText('已退回')).toBeTruthy();
  expect(saveDeliverableContent).toHaveBeenLastCalledWith({
    ...scope, deliverableId: 7, expectedLockVersion: 2, status: 'blocked',
  });
  fireEvent.change(screen.getByLabelText(preset.deliverableName + ' 上传文件'), {
    target: { files: [new File(['test'], 'test.txt')] },
  });
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(4));
  expect(saveDeliverableContent).toHaveBeenLastCalledWith({
    ...scope, deliverableId: 7, expectedLockVersion: 3, status: 'draft',
    file: { filename: 'test.txt', contentBase64: 'dGVzdA==' },
  });
  expect(screen.getAllByTestId(/^agent-deliverable-card-/)).toHaveLength(1);
});

it('hides upload and both decisions from read-only members', async () => {
  render(<NodeAgentSections {...scope} nodeName={node.n} isReadonly api={{ loadAgentDrawer }} />);
  await screen.findByText(preset.deliverableName);
  expect(screen.queryByRole('button', { name: /上传文件|核验通过|退回/ })).toBeNull();
  expect(screen.queryByLabelText(/上传文件/)).toBeNull();
});

it.each(['pdf', 'docx', 'xlsx', 'pptx', 'md', 'txt', 'png', 'jpg', 'jpeg', 'zip'])(
  'reads .%s as an attachment without deriving a deliverable name', async extension => {
    const filename = 'test.' + extension;
    expect(await readDeliverable(new File(['test'], filename))).toEqual({
      file: { filename, contentBase64: 'dGVzdA==' }, status: 'draft',
    });
  },
);
