import { describe, expect, it } from 'vitest';
import * as substitute from '../src/server/bom-substitute/errors';
import * as commercial from '../src/server/commercial-loop/errors';
import * as dfmea from '../src/server/dfmea-lab/errors';
import * as rma from '../src/server/doc-rma-pilot/errors';
import * as drawing from '../src/server/drawing-diff/errors';
import * as impact from '../src/server/ecn-impact/errors';
import * as firmware from '../src/server/firmware-bom/errors';
import * as ipd from '../src/server/ipd-ops/errors';
import { buildLockTxOpts, extractAffectedCount } from '../src/server/shared/db-error-utils';

describe('shared database helpers', () => {
  it('preserves domain-specific unique constraint detection and nested code precedence', () => {
    const detectors = [substitute, commercial, ipd, firmware].map(domain => domain.isUniqueConstraintError);
    const detect = (error: unknown) => detectors.map(check => check(error));
    for (const error of [null, 'duplicate key', { code: '23503' }]) {
      expect(detect(error)).toEqual([false, false, false, false]);
    }
    for (const error of [{ name: 'SequelizeUniqueConstraintError' }, { code: '23505' },
      { parent: { code: '23505' } }, { original: { code: '23505' } }]) {
      expect(detect(error)).toEqual([true, true, true, true]);
    }
    expect(detect({ code: 'SQLITE_CONSTRAINT_UNIQUE' })).toEqual([false, false, false, true]);
    expect(detect({ message: 'DUPLICATE KEY' })).toEqual([false, false, true, true]);
    expect(detect({ message: 'duplicate key value' })).toEqual([false, true, true, true]);
    expect(detect({ message: 'UNIQUE constraint' })).toEqual([false, true, true, true]);
    expect(detect({ code: 'other', parent: { code: '23505' } })).toEqual([false, true, true, false]);
    expect(detect({ parent: { code: 'other' }, original: { code: '23505' } })).toEqual([false, true, true, true]);
  });

  it('preserves transaction identity, lock overrides and strict numeric row counts', () => {
    const transaction = { LOCK: { UPDATE: Symbol('row lock') } };
    expect(buildLockTxOpts(undefined)).toEqual({});
    expect(buildLockTxOpts({})).toEqual({ transaction: {}, lock: 'UPDATE' });
    expect(buildLockTxOpts(transaction).transaction).toBe(transaction);
    expect(buildLockTxOpts(transaction).lock).toBe(transaction.LOCK.UPDATE);
    expect(extractAffectedCount(2)).toBe(2);
    expect(extractAffectedCount([3, []])).toBe(3);
    for (const result of [undefined, null, [], ['1'], '1', { rowCount: 1 }]) {
      expect(extractAffectedCount(result)).toBe(0);
    }
  });

  it.each([
    [substitute.assertCasAffectedOne, substitute.BomSubstituteServiceError],
    [commercial.assertCasAffectedOne, commercial.CommercialLoopError],
    [dfmea.assertCasAffectedOne, dfmea.DfmeaLabError],
    [rma.assertCasAffectedOne, rma.DocRmaPilotError],
    [drawing.assertCasAffectedOne, drawing.DrawingDiffError],
    [impact.assertCasAffectedOne, impact.EcnImpactServiceError],
    [firmware.assertCasAffectedOne, firmware.FirmwareBomError],
  ] as const)('preserves the domain CAS error and its details %#', (check, DomainError) => {
    check([1], '节点', 7);
    check(1, '节点', 7);
    for (const affectedCount of [0, 2]) {
      const conflict = () => check([affectedCount], '节点', 7);
      expect(conflict).toThrow(DomainError);
      expect(conflict).toThrow(expect.objectContaining({
        code: 'OPTIMISTIC_LOCK_CONFLICT',
        status: 409,
        message: '节点 已被其他工程师并发修改，请刷新后重试',
        details: { entityLabel: '节点', expectedLockVersion: 7, affectedCount },
      }));
    }
  });
});
