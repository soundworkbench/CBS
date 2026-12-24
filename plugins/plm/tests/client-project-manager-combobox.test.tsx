// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { ProjectManagerCombobox } from '../src/client/ipd/ProjectManagerCombobox';
import { FormalReviewStep3RoleSection } from '../src/client/ipd/FormalReviewStep3RoleSection';
import type { IpdEmployeeDirectoryItem } from '../src/client/ipd/ipdClientTypes';

afterEach(() => {
  cleanup();
  setIpdApiClient(null);
  vi.restoreAllMocks();
});

describe('ProjectManagerCombobox remote search & emptyText', () => {
  it('triggers debounced server-side search for members beyond the initial 200-person page and merges/deduplicates candidates', async () => {
    const initialItems: IpdEmployeeDirectoryItem[] = [
      { userId: 'u-1', name: '陈明', departmentName: '研发部', source: 'directory' },
      { userId: 'u-2', name: '林工', departmentName: '硬件部', source: 'directory' },
    ];
    const request = vi.fn(async (cfg: { url: string; params?: { q?: string; limit?: number } }) => {
      if (!cfg.url.includes('ipdEmployeeDirectory')) return { data: {} };
      const q = cfg.params?.q ?? '';
      if (q.includes('赵远舟')) {
        return {
          data: {
            items: [
              { userId: null, name: '赵远舟', departmentName: '市场部', source: 'directory' },
              { userId: 'u-1', name: '陈明', departmentName: '研发部', source: 'directory' },
            ],
            total: 2,
            source: 'directory',
          },
        };
      }
      if (q.includes('不存在')) {
        return { data: { items: [], total: 0, source: 'directory' } };
      }
      return { data: { items: initialItems, total: 260, source: 'directory' } };
    });
    setIpdApiClient({ request } as any);

    const onChange = vi.fn();
    const onSelectItem = vi.fn();

    render(
      <ProjectManagerCombobox
        value=""
        onChange={onChange}
        onSelectItem={onSelectItem}
        data-testid="mgr-combo"
      />,
    );

    const input = screen.getByTestId('mgr-combo');
    fireEvent.focus(input);
    expect(await screen.findByText('陈明')).toBeTruthy();
    expect(screen.queryByText('赵远舟')).toBeNull();

    // Typing a member beyond #200 triggers debounced server-side query with q
    fireEvent.change(input, { target: { value: '赵远舟' } });
    const remoteOption = await screen.findByText('赵远舟');
    expect(remoteOption).toBeTruthy();

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:ipdEmployeeDirectory',
          params: expect.objectContaining({ q: '赵远舟', limit: 200 }),
        }),
      );
    });

    fireEvent.mouseDown(remoteOption);
    expect(onChange).toHaveBeenCalledWith('赵远舟');
    expect(onSelectItem).toHaveBeenCalledWith(
      expect.objectContaining({ name: '赵远舟', departmentName: '市场部', userId: null }),
    );
  });

  it('uses neutral default emptyText and supports custom emptyText', async () => {
    const preloaded: IpdEmployeeDirectoryItem[] = [
      { userId: 'u-1', name: '陈明', departmentName: '研发部', source: 'directory' },
    ];

    const { rerender } = render(
      <ProjectManagerCombobox
        value=""
        onChange={vi.fn()}
        preloadedItems={preloaded}
        data-testid="default-empty-combo"
      />,
    );

    const input = screen.getByTestId('default-empty-combo');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '查无此人' } });
    expect(await screen.findByText('未找到匹配的成员')).toBeTruthy();
    expect(screen.queryByText('未找到匹配的项目经理')).toBeNull();

    rerender(
      <ProjectManagerCombobox
        value=""
        onChange={vi.fn()}
        preloadedItems={preloaded}
        emptyText="未找到匹配的市场经理"
        data-testid="default-empty-combo"
      />,
    );
    expect(await screen.findByText('未找到匹配的市场经理')).toBeTruthy();
  });

  it('FormalReviewStep3RoleSection searches beyond preloaded list and shows role-specific emptyText for 市场经理', async () => {
    const onSearchReviewers = vi.fn(async (q: string) => {
      if (q.includes('赵远舟')) {
        return {
          items: [{ userId: null, name: '赵远舟', departmentName: '市场部', source: 'directory' as const }],
          total: 1,
          source: 'directory' as const,
        };
      }
      return { items: [], total: 0, source: 'directory' as const };
    });
    const onAddReviewer = vi.fn();

    render(
      <FormalReviewStep3RoleSection
        roleRows={[
          { roleKey: 'marketing_manager', roleName: '市场经理', reviewers: [], decision: 'yes' },
        ]}
        selectableReviewers={[
          { userId: 'u-1', name: '陈明', departmentName: '研发部', source: 'directory' },
        ]}
        onSearchReviewers={onSearchReviewers}
        overallDecision="pass"
        reviewTodosText=""
        uniqueReviewerCount={0}
        canSubmit={false}
        disabled={false}
        starting={false}
        lastReceipt={null}
        onAddReviewer={onAddReviewer}
        onRemoveReviewer={vi.fn()}
        onDecisionChange={vi.fn()}
        onOverallDecisionChange={vi.fn()}
        onReviewTodosChange={vi.fn()}
        onStart={vi.fn()}
        onPrev={vi.fn()}
        onGoSignoff={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('step3-role-adjust-marketing_manager'));
    const picker = screen.getByTestId('step3-role-picker-marketing_manager');
    fireEvent.focus(picker);

    // Non-matching query displays role-specific empty text instead of "未找到匹配的项目经理"
    fireEvent.change(picker, { target: { value: '查无此人' } });
    expect(await screen.findByText('未找到匹配的市场经理')).toBeTruthy();
    expect(screen.queryByText('未找到匹配的项目经理')).toBeNull();

    // Searching a member ranked beyond 200 triggers onSearchReviewers and allows selecting them
    fireEvent.change(picker, { target: { value: '赵远舟' } });
    const match = await screen.findByText('赵远舟');
    fireEvent.mouseDown(match);
    expect(onSearchReviewers).toHaveBeenCalledWith('赵远舟', expect.any(AbortSignal));
    expect(onAddReviewer).toHaveBeenCalledWith(
      'marketing_manager',
      expect.objectContaining({ name: '赵远舟', departmentName: '市场部', userId: null }),
    );
  });
});
