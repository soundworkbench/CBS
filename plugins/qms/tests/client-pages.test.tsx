// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { DashboardPage } from '../src/client/pages/DashboardPage';
import { NcrPage } from '../src/client/pages/NcrPage';
import { CapaPage } from '../src/client/pages/CapaPage';
import { ScarPage } from '../src/client/pages/ScarPage';
import { TrainingPage } from '../src/client/pages/TrainingPage';
import {
  QMS_BLUEPRINT_IFRAME_SANDBOX,
  SystemBlueprintPage,
} from '../src/client/pages/SystemBlueprintPage';
import { QmsClientApiError } from '../src/client/api';

describe('QMS client skeleton pages & SystemBlueprintPage', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders SystemBlueprintPage iframe with strict sandbox (zero allow-same-origin)', async () => {
    render(
      <SystemBlueprintPage
        fetcher={async () => ({ html: '<main><h1>质量工作台系统蓝图</h1></main>' })}
      />,
    );

    const frame = await waitFor(() => screen.getByTitle('质量工作台系统蓝图'));
    const sandbox = frame.getAttribute('sandbox') ?? '';
    expect(sandbox).toBe(QMS_BLUEPRINT_IFRAME_SANDBOX);
    expect(sandbox).toContain('allow-scripts');
    expect(sandbox).toContain('allow-popups');
    expect(sandbox).toContain('allow-popups-to-escape-sandbox');
    expect(sandbox).not.toContain('allow-same-origin');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('shows forbidden state when blueprint API returns 401/403', async () => {
    render(
      <SystemBlueprintPage
        fetcher={async () => {
          throw new QmsClientApiError(401, 'UNAUTHENTICATED', '请先登录后再访问质量工作台');
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('请先登录');
    });
  });

  it('renders all 5 Phase 1 skeleton pages with WorkbenchPage, Phase 2 notice, and Chinese role labels', () => {
    const cases = [
      { Component: DashboardPage, title: '质量总览' },
      { Component: NcrPage, title: '不合格品' },
      { Component: CapaPage, title: '纠正预防' },
      { Component: ScarPage, title: '供应改善' },
      { Component: TrainingPage, title: '培训签收' },
    ];

    for (const { Component, title } of cases) {
      const { container } = render(<Component roleLabel="质量工程师" />);
      expect(container.querySelector('[data-slot="workbench-page"]')).not.toBeNull();
      expect(container.querySelector('[data-slot="data-card"]')).not.toBeNull();
      expect(screen.getByRole('heading', { name: title })).toBeTruthy();
      expect(container.textContent).toContain('Phase 2');
      expect(container.textContent).toContain('质量工程师');
      expect(container.textContent).not.toContain('qms_qe');
      cleanup();
    }
  });
});
