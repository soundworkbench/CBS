// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { waitFor } from '@testing-library/react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMMENT_DELETED_PLACEHOLDER,
  COMMENT_MAX_BODY_LENGTH,
  DEFAULT_WORKBENCH_BASE_URL,
  type CollabCommentRecord,
  type CommentCreateResponse,
  type EscalationLogsListResponse,
  type EscalationScanSummary,
} from '../src/shared/collab-ops/index';
import {
  CollabOpsApiError,
  EntityCommentThread,
  EscalationCenterPanel,
  fetchCommentsApi,
  setCollabOpsApiClient,
} from '../src/client/collab-ops/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setCollabOpsApiClient(null);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setCollabOpsApiClient(null);
  vi.restoreAllMocks();
});

function setNativeTextareaValue(element: HTMLTextAreaElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('EntityCommentThread JSDOM behavior', () => {
  it('renders comments, supports @mention candidate selection, dispatch badges, and author retract', async () => {
    const initialComments: CollabCommentRecord[] = [
      {
        id: 1,
        entityType: 'task',
        entityId: 'T-101',
        parentCommentId: null,
        body: '已完成初版 BOM 核对。',
        mentions: [],
        authorUserId: '101',
        authorName: '硬件工程师',
        isDeleted: false,
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-10T08:00:00.000Z',
      },
      {
        id: 2,
        entityType: 'task',
        entityId: 'T-101',
        parentCommentId: null,
        body: COMMENT_DELETED_PLACEHOLDER,
        mentions: [],
        authorUserId: '202',
        authorName: '测试负责人',
        isDeleted: true,
        createdAt: '2026-12-10T08:10:00.000Z',
        updatedAt: '2026-12-10T08:15:00.000Z',
      },
    ];

    const onCreateComment = vi.fn(async (): Promise<CommentCreateResponse> => ({
      comment: {
        id: 3,
        entityType: 'task',
        entityId: 'T-101',
        parentCommentId: null,
        body: '请 @结构工程师 确认装配公差。',
        mentions: [{ userId: '301', displayName: '结构工程师', feishuOpenId: 'ou_test_me_001' }],
        authorUserId: '101',
        authorName: '硬件工程师',
        isDeleted: false,
        createdAt: '2026-12-10T09:00:00.000Z',
        updatedAt: '2026-12-10T09:00:00.000Z',
      },
      dispatches: [
        {
          deliveryMode: 'dry_run',
          sent: false,
          deduped: false,
          logId: 50,
          dedupeKey: 'comment:3:mention:ou_test_me_001',
          entityType: 'task',
          entityId: 'T-101',
          escalationLevel: 'L1_soon',
          recipientName: '结构工程师',
          recipientOpenId: 'ou_test_me_001',
          deepLink: `${DEFAULT_WORKBENCH_BASE_URL}#tasks?taskId=T-101&commentId=3`,
          cardPreview: {
            schema: '2.0',
            config: { wide_screen_mode: true },
            header: { template: 'indigo', title: { tag: 'plain_text', content: '评论提及' } },
            body: { elements: [] },
          },
          reason: '默认干跑预演',
        },
      ],
      policySnapshot: {
        liveEnabled: false,
        allowAll: false,
        allowlistCount: 0,
        safeDefaultActive: true,
        modeLabel: '通宵防打扰保护开启 · 默认干跑预演 (LIVE=false)',
      },
    }));

    const onDeleteComment = vi.fn(async (id: number) => ({
      comment: {
        ...initialComments[0]!,
        id,
        body: COMMENT_DELETED_PLACEHOLDER,
        mentions: [],
        isDeleted: true,
      },
      retracted: true,
    }));

    await act(async () => {
      root.render(
        React.createElement(EntityCommentThread, {
          entityType: 'task',
          entityId: 'T-101',
          currentUserId: '101',
          initialComments,
          mentionCandidates: [
            { userId: '301', displayName: '结构工程师', roleTitle: 'ME 负责', feishuOpenId: 'ou_test_me_001' },
            { userId: '302', displayName: '软件工程师', roleTitle: '嵌入式' },
          ],
          onCreateComment,
          onDeleteComment,
        }),
      );
    });

    expect(container.querySelector('[data-testid="comment-count-badge"]')?.textContent).toBe('2');
    expect(container.querySelector('[data-testid="comment-body-2"]')?.textContent).toBe(
      COMMENT_DELETED_PLACEHOLDER,
    );
    // Retract button shown for own non-deleted comment #1, hidden for deleted #2
    expect(container.querySelector('[data-testid="comment-retract-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="comment-retract-2"]')).toBeNull();

    // Typing @ opens candidate dropdown
    const textarea = container.querySelector('[data-testid="comment-input"]') as HTMLTextAreaElement;
    await act(async () => {
      setNativeTextareaValue(textarea, '请 @结构');
    });
    expect(container.querySelector('[data-testid="mention-dropdown"]')).not.toBeNull();
    const optBtn = container.querySelector('[data-testid="mention-option-301"]') as HTMLButtonElement;
    expect(optBtn).not.toBeNull();

    await act(async () => {
      optBtn.click();
    });
    expect(container.querySelector('[data-testid="selected-mentions"]')?.textContent).toContain('@结构工程师');

    // Submit comment & check dispatch status badge
    const submitBtn = container.querySelector('[data-testid="comment-submit-btn"]') as HTMLButtonElement;
    await act(async () => {
      submitBtn.click();
    });

    expect(onCreateComment).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="comment-count-badge"]')?.textContent).toBe('3');
    expect(container.querySelector('[data-testid="dispatch-badge-dry_run"]')?.textContent).toContain('结构工程师');

    // Retract comment #1
    const retractBtn = container.querySelector('[data-testid="comment-retract-1"]') as HTMLButtonElement;
    await act(async () => {
      retractBtn.click();
    });
    expect(onDeleteComment).toHaveBeenCalledWith(1);
    expect(container.querySelector('[data-testid="comment-body-1"]')?.textContent).toBe(
      COMMENT_DELETED_PLACEHOLDER,
    );
  });

  it('disables submit when comment exceeds 4000 characters', async () => {
    await act(async () => {
      root.render(
        React.createElement(EntityCommentThread, {
          entityType: 'issue',
          entityId: 'ISS-9',
          initialComments: [],
        }),
      );
    });

    const textarea = container.querySelector('[data-testid="comment-input"]') as HTMLTextAreaElement;
    await act(async () => {
      setNativeTextareaValue(textarea, '字'.repeat(COMMENT_MAX_BODY_LENGTH + 5));
    });

    const submitBtn = container.querySelector('[data-testid="comment-submit-btn"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    expect(container.querySelector('[data-testid="comment-char-counter"]')?.textContent).toContain(
      `${COMMENT_MAX_BODY_LENGTH + 5} / ${COMMENT_MAX_BODY_LENGTH}`,
    );
  });
});

describe('EscalationCenterPanel JSDOM behavior', () => {
  it('renders safety guard banner, runs default dry-run scan, filters logs, and expands card preview', async () => {
    const initialData: EscalationLogsListResponse = {
      items: [
        {
          id: 10,
          dedupeKey: '2026-12-10:task:T-1:L1_soon',
          entityType: 'task',
          entityId: 'T-1',
          escalationLevel: 'L1_soon',
          recipientName: '硬件工程师',
          recipientOpenId: null,
          deepLink: `${DEFAULT_WORKBENCH_BASE_URL}#tasks?taskId=T-1`,
          deliveryMode: 'dry_run',
          payload: { card: { schema: '2.0' }, reason: '默认干跑' },
          createdAt: '2026-12-10T08:00:00.000Z',
        },
        {
          id: 11,
          dedupeKey: '2026-12-10:review_node:PRJ-1:TR4:L3_manager',
          entityType: 'review_node',
          entityId: 'PRJ-1:TR4',
          escalationLevel: 'L3_manager',
          recipientName: 'PDT经理',
          recipientOpenId: null,
          deepLink: `${DEFAULT_WORKBENCH_BASE_URL}#flow?node=PRJ-1%3ATR4`,
          deliveryMode: 'blocked_non_allowlist',
          payload: { card: { schema: '2.0' }, reason: '非白名单已阻断' },
          createdAt: '2026-12-10T08:30:00.000Z',
        },
      ],
      total: 2,
      page: 1,
      pageSize: 100,
      hasMore: false,
      policySnapshot: {
        liveEnabled: false,
        allowAll: false,
        allowlistCount: 0,
        safeDefaultActive: true,
        modeLabel: '通宵防打扰保护开启 · 默认干跑预演 (LIVE=false)',
      },
      deliveryBreakdown: { dry_run: 1, allowlist_sent: 0, blocked_non_allowlist: 1, live_sent: 0 },
      levelBreakdown: { L1_soon: 1, L2_overdue: 0, L3_manager: 1 },
    };

    const scanSummary: EscalationScanSummary = {
      runDate: '2026-12-10',
      dryRunRequested: true,
      policySnapshot: initialData.policySnapshot,
      scannedCounts: { task: 5, issue: 2, review_node: 3, compliance_cert: 1 },
      candidatesFound: 2,
      createdLogs: 0,
      skippedDuplicateCount: 2,
      deliveryBreakdown: { dry_run: 0, allowlist_sent: 0, blocked_non_allowlist: 0, live_sent: 0 },
      levelBreakdown: { L1_soon: 0, L2_overdue: 0, L3_manager: 0 },
      dispatches: [],
    };

    const onRunScan = vi.fn(async () => scanSummary);
    const onLoadLogs = vi.fn(async () => initialData);

    await act(async () => {
      root.render(
        React.createElement(EscalationCenterPanel, {
          initialData,
          onRunScan,
          onLoadLogs,
        }),
      );
    });

    expect(container.querySelector('[data-testid="guard-policy-banner"]')?.textContent).toContain(
      '通宵防打扰保护开启',
    );
    await waitFor(() => {
      expect(container.querySelector('[data-testid="escalation-log-row-10"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="escalation-log-row-11"]')).not.toBeNull();
    });

    // Default safe dry-run scan trigger
    const dryRunBtn = container.querySelector('[data-testid="escalation-dryrun-btn"]') as HTMLButtonElement;
    await act(async () => {
      dryRunBtn.click();
    });
    expect(onRunScan).toHaveBeenCalledWith({ dryRun: true });
    expect(container.querySelector('[data-testid="escalation-scan-summary"]')?.textContent).toContain('同日去重跳过');

    // Filter by L3_manager
    const l3Btn = container.querySelector('[data-testid="filter-level-L3_manager"]') as HTMLButtonElement;
    await act(async () => {
      l3Btn.click();
    });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="escalation-log-row-10"]')).toBeNull();
      expect(container.querySelector('[data-testid="escalation-log-row-11"]')).not.toBeNull();
    });

    // Expand card preview JSON
    const previewBtn = await waitFor(() => {
      const btn = container.querySelector('[data-testid="escalation-preview-toggle-11"]') as HTMLButtonElement | null;
      expect(btn).not.toBeNull();
      return btn!;
    });
    await act(async () => {
      previewBtn.click();
    });
    expect(container.querySelector('[data-testid="escalation-card-preview-11"]')?.textContent).toContain(
      '非白名单已阻断',
    );
  });

  it('propagates structured API errors via CollabOpsApiError', async () => {
    setCollabOpsApiClient({
      request: vi.fn().mockRejectedValue({
        response: { status: 401, data: { code: 'UNAUTHORIZED', message: '请先登录' } },
      }),
    });

    await expect(
      fetchCommentsApi({ entityType: 'task', entityId: 'T-1' }),
    ).rejects.toBeInstanceOf(CollabOpsApiError);
  });
});

describe('Static Component & File-Size Contracts', () => {
  const pluginRoot = path.resolve(__dirname, '..');

  it('enforces zero antd imports, zero thick left color bars, and strict file line caps', () => {
    const clientDir = path.join(pluginRoot, 'src/client/collab-ops');
    const serverDir = path.join(pluginRoot, 'src/server/collab-ops');

    for (const file of fs.readdirSync(clientDir)) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content).not.toMatch(/from\s+['"]antd['"]/);
      expect(content).not.toMatch(/borderLeft\s*:\s*['"`][3-9]px/);
      if (file.endsWith('.tsx')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount, `${file} exceeds 550 lines`).toBeLessThan(550);
      }
    }

    for (const file of fs.readdirSync(serverDir)) {
      const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
      if (file.endsWith('.ts')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount, `${file} exceeds 600 lines`).toBeLessThan(600);
      }
    }
  });
});
