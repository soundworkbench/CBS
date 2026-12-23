// @vitest-environment jsdom
import React from 'react';
import { webcrypto } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DashboardProofsPanel } from '../src/client/pages/DashboardProofsPanel';
import { computeProofSha256 } from '../src/server/services/decisionProof';
import type { QmsDecisionProof } from '../src/shared/inspection';

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const proof: QmsDecisionProof = {
  id: 1, proofCode: 'PRF-1', decisionType: 'inspection_release', subjectType: 'inspection',
  subjectId: 1, subjectCode: 'INS-1', ruleVersion: 'v1', trustLevel: 'certified_rule',
  verdict: 'pass', inputSnapshotJson: {}, checksJson: {}, canonicalSha256: '',
  issuedBy: '测试员', issuedAt: '2026-01-02T00:00:00.000Z',
};
proof.canonicalSha256 = computeProofSha256(proof);

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const search = (value: string) => fireEvent.change(screen.getByRole('searchbox', { name: '搜索裁决凭证' }), {
  target: { value },
});
const response = (item = proof, page = 1, total = 1) =>
  Response.json({ data: { items: [item], total, page, pageSize: 20 } });

describe('DashboardProofsPanel', () => {
  it('sends single facets and search to the list endpoint and returns to page one on each change or reset', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      requests.push(url);
      const page = Number(new URLSearchParams(url.split('?')[1]).get('page'));
      return response({ ...proof, proofCode: 'PAGE-' + page }, page, 25);
    });
    render(<DashboardProofsPanel />);
    await screen.findByText('PAGE-1');
    expect(screen.getByText(/^(?:(?:共|筛选出)\s*)?25\s*[项条]$/)).toBeTruthy();
    const expectQuery = async (page: number, filters: Record<string, string>) => {
      await screen.findByText('PAGE-' + page);
      const [path, params] = requests.at(-1)!.split('?');
      expect(path).toBe('/api/qmsWorkbench:listDecisionProofs');
      expect(Object.fromEntries(new URLSearchParams(params))).toEqual({
        ...filters, page: String(page), pageSize: '20',
      });
    };
    const nextPage = async (filters: Record<string, string>) => {
      fireEvent.click(button('下一页'));
      await expectQuery(2, filters);
    };
    await nextPage({});
    search('  关键字  ');
    const keyword = { keyword: '关键字' };
    await expectQuery(1, keyword);
    await nextPage(keyword);
    fireEvent.click(button(/^裁决类型/));
    fireEvent.click(await screen.findByRole('option', { name: '供应商冻结' }));
    await expectQuery(1, { ...keyword, decisionType: 'supplier_freeze' });
    fireEvent.click(screen.getByRole('option', { name: '检验批次放行' }));
    const decision = { ...keyword, decisionType: 'inspection_release' };
    await expectQuery(1, decision);
    await nextPage(decision);
    fireEvent.click(button(/^可信度/));
    fireEvent.click(await screen.findByRole('option', { name: '已认证规则' }));
    const combined = { ...decision, trustLevel: 'certified_rule' };
    await expectQuery(1, combined);
    await nextPage(combined);
    fireEvent.click(button('重置'));
    await expectQuery(1, {});
    expect(document.querySelector('button button')).toBeNull();
  });

  it('aborts a previous search and ignores its late response', async () => {
    let signalA: AbortSignal | null | undefined;
    let finishA!: (response: Response) => void;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const keyword = new URLSearchParams(url.split('?')[1]).get('keyword');
      if (keyword === 'A') {
        signalA = init.signal;
        return new Promise<Response>(resolve => { finishA = resolve; });
      }
      return response(keyword ? { ...proof, proofCode: 'PRF-B' } : proof);
    });
    render(<DashboardProofsPanel />);
    await screen.findByText(proof.proofCode);
    search('A');
    expect(signalA?.aborted).toBe(false);
    search('B');
    expect(signalA?.aborted).toBe(true);
    await screen.findByText('PRF-B');
    await act(async () => finishA(response({ ...proof, proofCode: 'PRF-A' }, 1, 40)));
    expect(screen.getByText('PRF-B')).toBeTruthy();
    expect(screen.getByText(/^(?:(?:共|筛选出)\s*)?1\s*[项条]$/)).toBeTruthy();
    expect(screen.queryByText('PRF-A')).toBeNull();
  });

  it('retries a failure, refreshes and verifies the proof offline from the primary column drawer', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const request = vi.fn(async () => response()).mockRejectedValueOnce(new Error('凭证加载失败'));
    vi.stubGlobal('fetch', request);
    render(<DashboardProofsPanel />);
    expect((await screen.findByRole('alert')).textContent).toContain('凭证加载失败');
    fireEvent.click(button('重试'));
    await screen.findByText(proof.proofCode);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(button('刷新'));
    await waitFor(() => expect(button('刷新').hasAttribute('disabled')).toBe(false));
    expect(request).toHaveBeenCalledTimes(3);
    fireEvent.click(button(proof.proofCode));
    const drawer = within(await screen.findByRole('dialog'));
    expect(drawer.getByText('裁决凭证 · PRF-1')).toBeTruthy();
    fireEvent.click(drawer.getByRole('button', { name: '离线验签复算' }));
    await drawer.findByText(/验签通过/);
    expect(request).toHaveBeenCalledTimes(3);
    expect(document.querySelector('button button')).toBeNull();
  });
});
