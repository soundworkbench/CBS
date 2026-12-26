import { expect, it } from 'vitest';
import { baseline, compareRecordings, differences, refusalChanged, type Manifest, type Observation, type Recording } from './replay';
import { masked, phone } from './fixture';
import { publicOnly } from './quote-fixture';

const manifest: Manifest = {
  artifact: 'a'.repeat(64), migration: 'fixture', roles: 'synthetic', snapshot: 'fixture',
  switches: { G10: 'shadow', G13: false, policyRevision: '1', wordingRevision: '1' },
};
const expected = { baseline, released: manifest, candidate: manifest };
const state = { businessKey: 'case-A', status: 'active', version: 2, owner: '4', relations: { contacts: 1 },
  events: [], audit: [], queue: [] };
const paused: Observation = {
  case: 'P0-R10', step: 'stale', input: { accountId: 'case-A', version: 2 },
  http: { status: 503, body: { code: 'POOL_ENTRY_PAUSED', requestId: 'request-one' } },
  before: state, after: state, clearedCache: true, volatile: { 'request-one': 'request' },
};

it('detects leaks, field type drift, broken associations and successful effects after refusal', () => {
  expect(() => masked({ nested: [phone] })).toThrow();
  expect(() => publicOnly({ detail: { unitCost: 42 } })).toThrow();
  const same = structuredClone(paused);
  same.http.body.requestId = 'request-two';
  same.volatile = { 'request-two': 'request' };
  expect(differences(paused, same)).toBe(false);
  expect(differences(paused, { ...same, input: { accountId: 'case-A', version: '2' } })).toBe(true);
  for (const change of [{ version: 3 }, { status: 'claimed' }, { owner: '5' }, { relations: { contacts: 0 } },
    { queue: [{ delivered: true }] }, { events: [{ action: 'return' }] }, { audit: [{ status: 'ok' }] }]) {
    const corrupt = { ...paused, after: { ...state, ...change } };
    expect(refusalChanged(corrupt)).toBe(true);
    expect(differences(paused, corrupt)).toBe(true);
  }
  expect(refusalChanged({ ...paused, after: { ...state, audit: [{ status: 'denied' }] } })).toBe(false);
});

it('separates old defects, skips, missing host evidence and candidate drift even when collection is empty', () => {
  const empty: Recording = {
    manifest, observations: [], missing: [], skipped: [], defects: [],
    evidence: { browserSessions: [], paths: [], nativeReceipts: [], ontologyRun: '', selectedSuites: [], externalDeliveries: 0 },
  };
  const report = compareRecordings(expected, empty, empty);
  expect(report.comparable).toBe(false);
  expect(report.missing).toEqual(expect.arrayContaining(['released/browser', 'candidate/L0-C01', 'candidate/P0-R12']));
  const drift = compareRecordings(expected,
    { ...empty, observations: [paused], evidence: { ...empty.evidence, poolScan: { sunday: 1, monday: 1 } } },
    { ...empty, observations: [{ ...paused, http: { status: 200, body: {} } }], skipped: ['browser'] });
  expect(drift).toMatchObject({ comparable: false, defects: ['released/weekend scan'], skipped: ['candidate/browser'],
    unexplained: ['P0-R10/stale'] });
});
