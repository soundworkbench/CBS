import { isDeepStrictEqual } from 'node:util';
import type { Row } from '../deal-fixture';

export const baseline = '16d3eb31';
export const cases = ['L0-C01', 'L0-C02', 'L0-C03', 'L0-C04', 'L0-C05', 'L0-C06', 'P0-R10', 'P0-R11', 'P0-R12'] as const;
type Case = typeof cases[number];
export type Manifest = {
  artifact: string;
  migration: string;
  snapshot: string;
  roles: string;
  switches: { G10: 'shadow'; G13: false; policyRevision: string; wordingRevision: string };
};
type State = {
  businessKey: string; status: string; version: number; owner: string | null;
  relations: Record<string, number>; events: Row[]; audit: Row[]; queue: Row[];
};
export type Observation = {
  case: Case;
  step: string;
  input: Row;
  http: { status: number; body: Row };
  before: State;
  after: State;
  clearedCache: boolean;
  // Explicit, per-snapshot mapping from volatile IDs and wall timestamps to stable names.
  // Never substitute business times, user IDs, versions or ownership.
  volatile: Record<string, string>;
};
export type Recording = {
  manifest: Manifest;
  observations: Observation[];
  evidence: {
    browserSessions: string[];
    paths: string[];
    nativeReceipts: string[];
    ontologyRun: string;
    poolScan?: { sunday: number; monday: number };
    selectedSuites: string[];
    externalDeliveries: number;
  };
  missing: string[];
  skipped: string[];
  defects: string[];
};

function normalize(value: unknown, mapping: Record<string, string>): unknown {
  if (Array.isArray(value)) return value.map(v => normalize(v, mapping));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, normalize(v, mapping)]));
  }
  return typeof value === 'string' && Object.hasOwn(mapping, value) ? mapping[value] : value;
}

export function differences(old: Observation, candidate: Observation) {
  const compare = ({ volatile, ...data }: Observation) => normalize(data, volatile);
  return !isDeepStrictEqual(compare(old), compare(candidate));
}

export function refusalChanged({ http, before, after }: Observation) {
  if (http.status < 400) return false;
  const { audit: prior, ...original } = before;
  const { audit: current, ...result } = after;
  return !isDeepStrictEqual(original, result) || !isDeepStrictEqual(prior, current.slice(0, prior.length)) ||
    current.slice(prior.length).some(row => !['denied', 'error'].includes(String(row.status)));
}

const name = (row: Observation) => row.case + '/' + row.step;
export function scanDefects({ sunday, monday }: NonNullable<Recording['evidence']['poolScan']>) {
  const issues: string[] = [];
  if (sunday !== 0) issues.push('weekend scan');
  if (monday !== 1) issues.push('Monday scan');
  return issues;
}

export function compareRecordings(expected: { baseline: string; released: Manifest; candidate: Manifest },
  released: Recording, candidate: Recording) {
  const missing: string[] = [], skipped: string[] = [], defects: string[] = [], unexplained: string[] = [];
  if (expected.baseline !== baseline) missing.push('blind baseline');
  for (const field of ['snapshot', 'roles', 'switches'] as const) {
    if (!isDeepStrictEqual(released.manifest[field], candidate.manifest[field])) unexplained.push(field);
  }
  for (const [side, recording] of [['released', released], ['candidate', candidate]] as const) {
    const { manifest, evidence, observations } = recording;
    const tag = (step: string) => side + '/' + step;
    missing.push(...recording.missing.map(tag));
    skipped.push(...recording.skipped.map(tag));
    defects.push(...recording.defects.map(tag));
    if (!isDeepStrictEqual(expected[side], manifest) || !/^(sha256:)?[0-9a-f]{64}$/i.test(manifest.artifact) ||
        !manifest.migration || !manifest.roles || !manifest.snapshot) missing.push(tag('manifest'));
    const { G10, G13, policyRevision, wordingRevision } = manifest.switches;
    if (G10 !== 'shadow' || G13 !== false || !policyRevision || policyRevision !== wordingRevision) defects.push(tag('switches'));
    if (!evidence.ontologyRun || !['crm', 'ontology-core'].every(s => evidence.selectedSuites.includes(s))) missing.push(tag('P0-R10'));
    if (!evidence.poolScan) missing.push(tag('pool scan'));
    else defects.push(...scanDefects(evidence.poolScan).map(tag));
    if (new Set(evidence.browserSessions.filter(Boolean)).size < 2 ||
        !['/crm/leads', '/crm/deals', '/crm/quotes'].every(path => evidence.paths.includes(path))) missing.push(tag('browser'));
    if (new Set(evidence.nativeReceipts.filter(Boolean)).size < 2) missing.push(tag('P0-R12'));
    if (evidence.externalDeliveries !== 0) defects.push(tag('delivery'));
    for (const key of cases) if (!observations.some(o => o.case === key)) missing.push(tag(key));
    const seen = new Set<string>();
    for (const row of observations) {
      const key = name(row);
      if (!row.step || !row.clearedCache || !row.after.businessKey || seen.has(key)) missing.push(tag(key));
      if (refusalChanged(row)) defects.push(tag(key) + '/refusal');
      if (row.http.status >= 400 && !row.http.body.code) missing.push(tag(key) + '/code');
      seen.add(key);
    }
  }
  const left = new Map(released.observations.map(row => [name(row), row]));
  const right = new Map(candidate.observations.map(row => [name(row), row]));
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const old = left.get(key), next = right.get(key);
    if (!old || !next) missing.push(key);
    else if (differences(old, next)) unexplained.push(key);
  }
  return { baseline, missing, skipped, defects, unexplained,
    comparable: [missing, skipped, defects, unexplained].every(group => group.length === 0) };
}

// The runner supplies disposable, migrated hosts and redacted observations. No endpoints or account data live here.
export async function replay(expected: Parameters<typeof compareRecordings>[0], open: (manifest: Manifest) => Promise<{
  reset(snapshot: string): Promise<void>;
  record(key: Case): Promise<Observation[]>;
  finish(): Promise<Omit<Recording, 'observations'>>;
  close(): Promise<void>;
}>) {
  async function capture(manifest: Manifest): Promise<Recording> {
    const host = await open(manifest);
    try {
      const observations: Observation[] = [];
      for (const key of cases) {
        await host.reset(expected.released.snapshot);
        const rows = await host.record(key);
        if (rows.some(row => row.case !== key)) throw new Error('Mismatched case');
        observations.push(...structuredClone(rows));
      }
      return { ...await host.finish(), observations };
    } finally { await host.close(); }
  }
  const released = await capture(expected.released);
  const candidate = await capture(expected.candidate);
  return { released, candidate, report: compareRecordings(expected, released, candidate) };
}
