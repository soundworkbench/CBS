// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { PlmQualityComplianceView } from '../src/client/plm/quality/PlmQualityComplianceView';
import {
  QUALITY_BULK_IMPORT_ALLOWED_ROLES,
  QUALITY_BULK_IMPORT_DENIED_REASON,
} from '../src/client/plm/quality/qualityShared';
import {
  WAVE2_AVL_IMPORT_ALLOWED_ROLES,
  WAVE2_CERT_IMPORT_ALLOWED_ROLES,
} from '../src/server/wave2-ops/errors';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify({ data: body }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('PlmQualityComplianceView bulk import role access & disabled hint', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('plmWorkbench:plmQualityIssues')) {
        return makeJsonResponse({ items: [], openCount: 0, criticalOpenCount: 0 });
      }
      if (url.includes('plmWorkbench:plmRequirements')) {
        return makeJsonResponse({ items: [], passCount: 0, failCount: 0, pendingCount: 0, passRate: 0 });
      }
      if (url.includes('plmWorkbench:plmCerts')) {
        return makeJsonResponse({ items: [], expiringSoonCount: 0, expiredCount: 0 });
      }
      return makeJsonResponse({});
    }) as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('aligns frontend role allowlist with backend cert/AVL bulk import allowlists', () => {
    const backendUnion = Array.from(
      new Set([...WAVE2_CERT_IMPORT_ALLOWED_ROLES, ...WAVE2_AVL_IMPORT_ALLOWED_ROLES]),
    ).sort();
    expect([...QUALITY_BULK_IMPORT_ALLOWED_ROLES].sort()).toEqual(backendUnion);
  });

  it.each(['quality_admin', 'compliance_admin', 'avl_admin', 'rd_builder'])(
    'enables bulk import button and opens QualityBulkImportModal for permitted role %s',
    async (role) => {
      const { container } = render(
        <WithWorkbenchRole role={role}>
          <PlmQualityComplianceView
            subTab="certs"
            readOnly={role === 'compliance_admin' || role === 'avl_admin'}
            defaultMaterial="5010001735"
            searchQuery=""
            onChangeSubTab={vi.fn()}
            onOpenDrawer={vi.fn()}
          />
        </WithWorkbenchRole>,
      );

      const bulkBtn = container.querySelector<HTMLButtonElement>(
        '[data-plm-quality-bulk-import-btn="true"]',
      );
      expect(bulkBtn).toBeTruthy();
      expect(bulkBtn?.disabled).toBe(false);
      expect(bulkBtn?.getAttribute('title')).toBeNull();
      expect(container.querySelector('[data-plm-quality-bulk-import-hint="true"]')).toBeNull();

      fireEvent.click(bulkBtn!);
      await waitFor(
        () => {
          expect(screen.getByText(/质量合规与采购 AVL 批量导入/)).toBeTruthy();
        },
        { timeout: 5000 },
      );
    },
  );

  it.each([
    { role: 'rd_member', hideSubTabs: false },
    { role: 'rd_viewer', hideSubTabs: true },
  ])(
    'disables bulk import button with explicit title and visible reason hint for unauthorized role $role (hideSubTabs=$hideSubTabs)',
    async ({ role, hideSubTabs }) => {
      const { container } = render(
        <WithWorkbenchRole role={role}>
          <PlmQualityComplianceView
            subTab="certs"
            hideSubTabs={hideSubTabs}
            readOnly={role === 'rd_viewer'}
            defaultMaterial="5010001735"
            searchQuery=""
            onChangeSubTab={vi.fn()}
            onOpenDrawer={vi.fn()}
          />
        </WithWorkbenchRole>,
      );

      const bulkBtn = container.querySelector<HTMLButtonElement>(
        '[data-plm-quality-bulk-import-btn="true"]',
      );
      expect(bulkBtn).toBeTruthy();
      expect(bulkBtn?.disabled).toBe(true);
      expect(bulkBtn?.getAttribute('title')).toBe(QUALITY_BULK_IMPORT_DENIED_REASON);

      const hintEl = container.querySelector<HTMLElement>(
        '[data-plm-quality-bulk-import-hint="true"]',
      );
      expect(hintEl).toBeTruthy();
      expect(hintEl?.textContent?.trim()).toBe(QUALITY_BULK_IMPORT_DENIED_REASON);
      expect(bulkBtn?.getAttribute('aria-describedby')).toBe(hintEl?.id);

      fireEvent.click(bulkBtn!);
      expect(screen.queryByText(/质量合规与采购 AVL 批量导入/)).toBeNull();
    },
  );
});
