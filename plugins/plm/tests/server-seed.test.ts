import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@nocobase/database';
import { seedWorkbenchCollections } from '../src/server/seed';

function assertNoInvalidValues(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    expect(Number.isFinite(value), `Non-finite number at ${path}: ${String(value)}`).toBe(true);
    return;
  }
  if (value instanceof Date) {
    expect(Number.isNaN(value.getTime()), `Invalid Date at ${path}`).toBe(false);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoInvalidValues(item, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      assertNoInvalidValues(entry, `${path}.${key}`);
    }
  }
}

describe('seedWorkbenchCollections', () => {
  it('produces only finite numbers and valid dates for all rd_projects and rd_workflow_nodes rows', async () => {
    const insertedProjects: Array<Record<string, unknown>> = [];
    const insertedNodes: Array<Record<string, unknown>> = [];

    const collections = new Map<string, unknown>([
      [
        'rd_projects',
        {
          model: {
            count: vi.fn(async () => 0),
            bulkCreate: vi.fn(async (rows: Array<Record<string, unknown>>) => {
              insertedProjects.push(...rows);
              return rows;
            }),
          },
        },
      ],
      [
        'rd_workflow_nodes',
        {
          model: {
            bulkCreate: vi.fn(async (rows: Array<Record<string, unknown>>) => {
              insertedNodes.push(...rows);
              return rows;
            }),
          },
        },
      ],
    ]);

    const mockDb = {
      getCollection: (name: string) => collections.get(name),
      sequelize: {
        transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn({}),
      },
    } as unknown as Database;

    const result = await seedWorkbenchCollections(mockDb);

    expect(result.seededRd).toBe(true);
    expect(result.counts.projects).toBeGreaterThan(0);
    expect(insertedProjects.length).toBe(result.counts.projects);

    for (let i = 0; i < insertedProjects.length; i++) {
      const row = insertedProjects[i];
      assertNoInvalidValues(row, `rd_projects[${i}]`);
      expect(typeof row.missing_deliverables_count).toBe('number');
      expect(Number.isFinite(row.missing_deliverables_count)).toBe(true);
      expect(typeof row.overdue_days).toBe('number');
      expect(Number.isFinite(row.overdue_days)).toBe(true);
      expect(row.synced_at).toBeInstanceOf(Date);
    }

    for (let i = 0; i < insertedNodes.length; i++) {
      assertNoInvalidValues(insertedNodes[i], `rd_workflow_nodes[${i}]`);
    }
  });
});
