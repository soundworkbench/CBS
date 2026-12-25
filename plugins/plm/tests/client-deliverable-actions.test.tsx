// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectDetailNodeSheet } from '../src/client/components/ProjectDetailNodeSheet';
import { NativeNodeDeliverablesCard } from '../src/client/ipd/NativeNodeDeliverablesCard';
import { readDeliverable } from '../src/client/ipd/DeliverableActions';
import { maxDeliverableBytes } from '../src/shared/ipd/deliverableFiles';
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

it('uploads and submits on the single native deliverable row, verifies by id and refreshes required progress', async () => {
  let verdict: IpdDeliverableStatus = 'pending';
  let version = 0;
  const refresh = vi.fn();
  const saveDeliverableContent = vi.fn(async (input: SaveDeliverableContentInput) => {
    verdict = input.status === 'verified' ? 'pass' : input.status === 'blocked' ? 'fail' : 'pending';
    return {
      eventEmitted: input.status === 'submitted',
      deliverable: {
        ...preset, id: 7, lockVersion: ++version, status: input.status!, lastVerifiedStatus: verdict,
        attachments: [{ id: 'file-id', filename: '其他名称.pdf' }],
      },
    };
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
  await screen.findByText('其他名称.pdf');
  expect(screen.getByRole('button', { name: '下载 其他名称.pdf' })).toBeTruthy();
  expect(saveDeliverableContent).toHaveBeenCalledWith({
    ...scope, deliverableName: preset.deliverableName, status: 'submitted',
    file: { filename: '其他名称.pdf', contentBase64: 'JVBERi0x' },
  });
  expect(screen.getAllByTestId(/^native-deliverable-row-/)).toHaveLength(1);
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
  fireEvent.click(screen.getByRole('button', { name: '提审' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(4));
  expect(saveDeliverableContent).toHaveBeenLastCalledWith({
    ...scope, deliverableId: 7, expectedLockVersion: 3, status: 'submitted',
  });
  fireEvent.change(screen.getByLabelText(preset.deliverableName + ' 上传文件'), {
    target: { files: [new File(['a,b'], 'report.csv')] },
  });
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(5));
  expect(saveDeliverableContent).toHaveBeenLastCalledWith({
    ...scope, deliverableId: 7, expectedLockVersion: 4, status: 'submitted',
    file: { filename: 'report.csv', contentBase64: 'YSxi' },
  });
  expect(screen.getAllByTestId(/^native-deliverable-row-/)).toHaveLength(1);
});

it('hides upload, submit and verify actions from read-only members', async () => {
  render(
    <NativeNodeDeliverablesCard
      {...scope}
      initialItems={[{ name: preset.deliverableName, status: '待核验', blocked: false }]}
      docsEditable={false}
      api={{ loadAgentDrawer }}
    />,
  );
  await screen.findByText(preset.deliverableName);
  expect(screen.queryByRole('button', { name: /上传文件|提审|核验通过|退回/ })).toBeNull();
  expect(screen.queryByLabelText(/上传文件/)).toBeNull();
});

it.each(['pdf', 'docx', 'xlsx', 'pptx', 'md', 'csv', 'txt', 'png', 'jpg', 'jpeg', 'zip', 'step', 'stp', 'iges', 'igs', 'stl'])(
  'reads .%s as a submitted attachment with 200 MB limit without deriving a deliverable name',
  async (extension) => {
    expect(maxDeliverableBytes).toBe(200 * 1024 * 1024);
    const filename = 'test.' + extension;
    expect(await readDeliverable(new File(['test'], filename))).toEqual({
      file: { filename, contentBase64: 'dGVzdA==' }, status: 'submitted',
    });
  },
);

it('accepts exactly 200 MB, rejects one extra byte before reading and shows the saved draft badge', async () => {
  const file = new File(['ISO-10303-21;'], '模型.STEP');
  const size = vi.spyOn(file, 'size', 'get').mockReturnValue(209715200);
  await expect(readDeliverable(file)).resolves.toMatchObject({ file: { filename: file.name } });
  size.mockReturnValue(209715201);
  await expect(readDeliverable(file)).rejects.toThrow('200 MB');
  size.mockRestore();
  const item = { ...preset, id: 8, status: 'draft' as const, attachments: [{ id: 'part', filename: file.name }] };
  render(<NativeNodeDeliverablesCard {...scope} initialItems={[]} docsEditable={false}
    api={{ loadAgentDrawer: async () => ({ ...await loadAgentDrawer(), deliverables: [item] }) }} />);
  expect(await screen.findByText('草稿')).toBeTruthy();
});
