import React, { useEffect, useReducer, useRef, useState } from 'react';
import {
  WorkbenchPageShell, WorkbenchPageHeader, WorkbenchTabs, WorkbenchLoading, WorkbenchError, WorkbenchForbidden,
  WorkbenchStatGrid, WorkbenchStatCard, WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchPagination,
  WorkbenchFormCard, Label, Select, Button, Badge,
} from '@soundworkbench/workbench-kit/patterns';
import { Inbox, ClipboardCheck, UserRoundCheck, CircleCheck, RefreshCw, X } from 'lucide-react';
import organization from '../../../../org/default/organization.json';
import type { AuditEntry, Conflict, ConflictState, Crosswalk, Json, Page, Transition } from '../contracts';
import { CONFLICT_STATES } from '../contracts';
import { requestError, type WorkbenchApi } from './host-api';
import { propertyViews, type PropertyView } from './property-views';
import { initialWalk, walkReducer } from './walk-reducer';
import type { OntologyTab as Tab } from './route';
import { isRequestCancellation } from '@soundworkbench/workbench-kit/viewer';
import {
  actionLabels,
  formatAuditSummary,
  formatConflictKind,
  formatEntityType,
  formatRawLabel,
  ontologyWords,
  stateLabels,
} from './i18n';
import styles from '@ontology/style';

const defaultInChinese = organization.locale === 'zh-CN';
type OntologyWords = ReturnType<typeof ontologyWords>;
type Session = { actor: { id: string; roles: string[] }; confirmationRequired: boolean };
const stateIcons = { new: Inbox, ack: ClipboardCheck, assigned: UserRoundCheck, resolved: CircleCheck };

function resolveChinese(locale?: string): boolean {
  return typeof locale === 'string' && locale.trim()
    ? locale.trim().toLowerCase().startsWith('zh')
    : defaultInChinese;
}

function failureMessage(error: unknown, chinese: boolean, words: OntologyWords) {
  const failure = requestError(error);
  return { ...failure, message: chinese ? words.requestFailed : failure.message };
}

function useResource<T>(api: WorkbenchApi, action: string, query: object | null, refresh = 0, chinese = defaultInChinese) {
  const [result, setResult] = useState<{ key: string; data?: T; status?: number; error?: string }>();
  const input = query === null ? null : JSON.stringify(query);
  const key = action + ':' + refresh + ':' + input;
  useEffect(() => {
    if (input === null) return;
    let current = true;
    api.call<T>(action, JSON.parse(input)).then(
      (data) => { if (current) setResult({ key, data }); },
      (error: unknown) => { if (current && !isRequestCancellation(error)) {
        const failure = failureMessage(error, chinese, ontologyWords(chinese));
        setResult({ key, status: failure.status, error: failure.message });
      } },
    );
    return () => { current = false; };
  }, [api, action, input, key, chinese]);
  if (input === null) return;
  if (result?.key === key) return result;
  const data = api.peek?.<T>(action, input);
  return data === undefined ? undefined : { key, data, error: undefined, status: undefined };
}

function label(value: string) {
  return formatRawLabel(value);
}

function valueLabel(value: Json) {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function candidateName(urn: string) {
  return urn.slice(urn.lastIndexOf(':') + 1);
}

function available(row: Conflict, session?: Session): Transition[] {
  if (!session) return [];
  const { id, roles } = session.actor;
  const isSteward = roles.some((role) => role === 'root' || role === 'ontology_steward');
  const assigned = row.assignee_role && roles.includes(row.assignee_role);
  if (row.state === 'new' && isSteward) return ['ack'];
  if (row.state === 'ack' && isSteward) return ['assign'];
  if (row.state === 'assigned' && assigned && row.created_by_user_id !== id) return ['resolve', 'reject'];
  if (row.state === 'resolved' && assigned && row.decided_by_user_id === id) return ['undo'];
  return [];
}

function Pager({ offset, next, onChange, disabled = false, words }: {
  offset: number; next: number | null; onChange: (offset: number) => void; disabled?: boolean; words: OntologyWords;
}) {
  return <WorkbenchPagination label={words.pager} previous={words.previous} next={words.next}
    pageSize={30} offset={offset} nextOffset={next} onChange={onChange} disabled={disabled} />;
}

function Evidence({ row, words }: { row: Conflict; words: OntologyWords }) {
  const entries = row.provenance_json.properties;
  const properties = Array.isArray(entries) ? entries.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
      typeof entry.field !== 'string' || typeof entry.source !== 'string' || !Object.hasOwn(entry, 'value')) return [];
    return [{ field: entry.field, source: entry.source, value: entry.value!, authoritative: entry.authoritative === true }];
  }) : [];
  const weights = Object.entries(row.waterfall_weights_json);
  const max = Math.max(1, ...weights.map(([, weight]) => Math.abs(weight)));
  return <>
    <section className="ont-section"><h3>{words.provenance}</h3>
      {properties.length ? <dl className="ont-properties">{propertyViews(properties).map((view) =>
        <Property key={view.field} view={view} words={words} />)}</dl> : <p className="ont-muted">{words.noProvenance}</p>}
      {!properties.length && Object.keys(row.provenance_json).length > 0 &&
        <details><summary>{words.sourcePayload}</summary><pre>{JSON.stringify(row.provenance_json, null, 2)}</pre></details>}
    </section>
    <section className="ont-section">
      <div className="ont-subheading"><h3>{words.matchWeights}</h3><span>log₂(m/u)</span></div>
      {weights.length ? <ul className="ont-weights">{weights.map(([field, weight]) =>
        <li key={field}><span>{label(field)}</span>
          <div aria-hidden="true" className="ont-weight-scale">
            <i className={weight < 0 ? 'ont-weight-negative' : 'ont-weight-positive'}
              style={{ width: (Math.abs(weight) / max) * 50 + '%' }} />
          </div>
          <output>{weight > 0 ? '+' : ''}{weight.toFixed(2)}</output>
        </li>)}</ul> : <p className="ont-muted">{words.noWeights}</p>}
    </section>
  </>;
}

function Property({ view, words }: { view: PropertyView; words: OntologyWords }) {
  return <div><dt>{label(view.field)}</dt>
    <dd>
      {view.authoritative && <p><strong>{valueLabel(view.authoritative.value)}</strong>
        <span className="ont-muted"> · {view.authoritative.source}</span></p>}
      {view.supporting.length > 0 && <p className="ont-muted">{words.agrees}: {view.supporting.map((entry) => entry.source).join(', ')}</p>}
      {view.dissenting.map((entry, index) => <p key={index}><span className="ont-dissent">{words.differs}</span> {valueLabel(entry.value)} · {entry.source}</p>)}
      {view.unclassified.map((entry, index) => <p key={index}>{valueLabel(entry.value)} · {entry.source}</p>)}
    </dd>
  </div>;
}

export function AuditRows({ items, zh = defaultInChinese, pagination }: {
  items: AuditEntry[]; zh?: boolean; pagination?: React.ReactNode;
}) {
  const labels = ontologyWords(zh);
  return <WorkbenchDataTable label={labels.auditLog} rows={items} rowKey={entry => entry.seq_id}
    empty={labels.noAudit} pagination={pagination} columns={[
      { key: 'event', header: labels.auditEvent, cell: entry => <details>
        <summary><strong>{formatAuditSummary(entry.decision_trace_json?.transition, entry.action_name, zh)}</strong></summary>
        <dl className="ont-properties">
          <div><dt>{labels.sequence}</dt><dd>{entry.seq_id}</dd></div>
          <div><dt>{labels.entryHash}</dt><dd><code>{entry.entry_hash}</code></dd></div>
        </dl>
        <pre>{JSON.stringify({ before: entry.before_json, after: entry.after_json, trace: entry.decision_trace_json }, null, 2)}</pre>
      </details> },
      { key: 'time', header: labels.occurredAt, cell: entry => entry.decision_trace_json?.occurred_at
        ? new Date(String(entry.decision_trace_json.occurred_at)).toLocaleString(zh ? 'zh-CN' : undefined) : '—' },
    ]} />;
}

function ReadFailure({ result, retry, chinese }: { result: { status?: number; error?: string }; retry(): void; chinese: boolean }) {
  if (!result.error) return null;
  return result.status === 403 ? <WorkbenchForbidden message={result.error} /> :
    <WorkbenchError message={result.error} onRetry={retry} retryLabel={chinese ? '重试' : 'Retry'} />;
}

export function OntologyWorkbenchApp({ api, initialTab = 'conflicts', initialUrn = '', initialEntity = '', navigateTab, locale }: {
  api: WorkbenchApi; initialTab?: Tab; initialUrn?: string; initialEntity?: string; navigateTab?(tab: Tab): void; locale?: string;
}) {
  const inChinese = resolveChinese(locale);
  const words = ontologyWords(inChinese);
  const STATE_LABEL: Record<ConflictState, string> = stateLabels(inChinese);
  const ACTION_LABEL: Record<Transition, string> = actionLabels(inChinese);
  const [localTab, setTab] = useState<Tab>(initialTab);
  const tab = navigateTab ? initialTab : localTab;
  const [facet, setFacet] = useState<ConflictState | ''>('');
  const roleId = React.useId();
  const detail = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [candidate, setCandidate] = useState('');
  const [kind, setKind] = useState('');
  const [offset, setOffset] = useState(0);
  const [detailOffset, setDetailOffset] = useState(0);
  const [selected, setSelected] = useState<Conflict | null>(null);
  const [selectedUrn, setSelectedUrn] = useState<Crosswalk | null>(null);
  const [urnInput, setUrnInput] = useState(initialUrn);
  const [urnFilter, setUrnFilter] = useState(initialUrn);
  const [entityFilter, setEntityFilter] = useState(initialEntity);
  const [detailTab, setDetailTab] = useState<'evidence' | 'audit'>('evidence');
  const [refresh, setRefresh] = useState(0);
  const [reason, setReason] = useState('');
  const [role, setRole] = useState('ontology_reviewer');
  const [walk, dispatch] = useReducer(walkReducer, initialWalk);
  const inFlight = useRef(false);

  const [sessionRefresh, setSessionRefresh] = useState(0);
  const reload = () => setRefresh(value => value + 1);
  const session = useResource<Session>(api, 'session', {}, sessionRefresh, inChinese);
  const canAudit = session?.data?.actor.roles.some((role) => role !== 'ontology_integration');
  const conflictList = useResource<Page<Conflict>>(api, 'listConflicts', tab === 'conflicts'
    ? { offset, ...(facet && { state: facet }), ...(kind && { conflict_kind: kind }) } : null, refresh, inChinese);
  const crosswalk = useResource<Page<Crosswalk>>(api, 'listCrosswalk', tab === 'crosswalk'
    ? { offset, ...(urnFilter && { urn: urnFilter }), ...(entityFilter && { entity_id: entityFilter }) } : null, refresh, inChinese);
  const audit = useResource<Page<AuditEntry>>(api, 'listAudit', tab === 'audit' ? { offset } :
    tab === 'conflicts' && detailTab === 'audit' && selected ? { target_entity_id: selected.id, offset: detailOffset } : null, refresh, inChinese);
  const result = tab === 'conflicts' ? conflictList : tab === 'crosswalk' ? crosswalk : audit;
  const matchingRow = conflictList?.data?.items.find((row) => row.id === selected?.id);
  const selectedRow = walk.review?.row ?? matchingRow ?? selected;
  const review = walk.review?.transition;
  const actions = selectedRow ? available(selectedRow, session?.data) : [];
  const sending = walk.status === 'sending';

  useEffect(() => {
    if (selected?.id || selectedUrn?.id) detail.current?.focus();
  }, [selected?.id, selectedUrn?.id]);

  function select(row: Conflict) {
    setSelected(row);
    setDetailTab('evidence');
    setDetailOffset(0);
    dispatch({ type: 'reset' });
  }

  function resetSelection() {
    setSelected(null);
    setSelectedUrn(null);
    dispatch({ type: 'reset' });
  }

  function openTab(next: Tab) {
    if (navigateTab) return navigateTab(next);
    setTab(next);
    setOffset(0);
    resetSelection();
  }

  async function confirm(event: React.FormEvent) {
    event.preventDefault();
    if (!walk.review || inFlight.current) return;
    const { row, transition } = walk.review;
    const payload = {
      id: row.id, lock_version: row.lock_version, statement_hash: row.statement_hash, transition,
      ...(transition === 'assign' && { assignee_role: role }),
      ...((transition === 'resolve' || transition === 'reject') && { resolution_payload_json: { reason: reason.trim() } }),
    };
    const viewer = api.viewer?.();
    inFlight.current = true;
    dispatch({ type: 'send', row, transition });
    try {
      let confirmation: string | undefined;
      if (session?.data?.confirmationRequired) {
        const response = await api.call<{ token: string }>('issueConfirmation', { operation: 'applyConflictAction', payload });
        confirmation = response.token;
      }
      if (viewer && !viewer.isCurrent()) return;
      const saved = await api.call<Conflict>('applyConflictAction', { payload, ...(confirmation && { confirmation }) });
      if (saved?.id !== row.id || saved.lock_version !== row.lock_version + 1) {
        dispatch({ type: 'refused', status: 502, message: words.couldNotVerify });
        return;
      }
      setSelected(saved);
      dispatch({ type: 'saved', row: saved, message: words.saved });
      setRefresh((value) => value + 1);
    } catch (error) {
      if (viewer && !viewer.isCurrent()) return;
      const failure = failureMessage(error, inChinese, words);
      dispatch({ type: 'refused', ...failure, message: isRequestCancellation(error) ? words.couldNotVerify : failure.message });
      if (failure.status === 409) {
        setSelected(null);
        setRefresh((value) => value + 1);
      }
    } finally {
      inFlight.current = false;
    }
  }

  const title = tab === 'conflicts' ? words.conflicts : tab === 'crosswalk' ? words.crosswalk : words.audit;
  const description = tab === 'conflicts' ? words.subtitle :
    tab === 'crosswalk' ? words.crosswalkDescription : words.auditDescription;
  const query = candidate.trim().toLocaleLowerCase();
  const conflicts = conflictList?.data?.items.filter(row => !query ||
    [row.candidate_a_urn, row.candidate_b_urn].some(urn => urn.toLocaleLowerCase().includes(query))) ?? [];
  const pager = result?.data && <Pager offset={offset} next={result.data.nextOffset} disabled={sending} words={words}
    onChange={value => { setOffset(value); resetSelection(); }} />;

  return <section className="cry-ont-root" aria-label={words.title}>
    <style>{styles}</style>
    <WorkbenchPageShell>
      {navigateTab && tab !== 'conflicts' && <nav className="ont-path" aria-label={inChinese ? '面包屑' : 'Breadcrumb'}>
        <button type="button" disabled={sending} onClick={() => openTab('conflicts')}>{words.title}</button>
        <span aria-hidden="true"> / </span><span aria-current="page">{title}</span>
      </nav>}
      <WorkbenchPageHeader title={title} description={description} actions={
        <Button variant="outline" disabled={sending} onClick={reload}><RefreshCw size={16} aria-hidden />{words.refresh}</Button>
      } />
      {session?.error && <ReadFailure result={session} retry={() => setSessionRefresh(value => value + 1)} chinese={inChinese} />}
      {tab !== 'audit' && <div className="ont-standalone-tabs">
        <WorkbenchTabs<Tab> label={words.views} disabled={sending} value={tab} onChange={openTab} items={[
          { key: 'conflicts', label: words.conflicts }, { key: 'crosswalk', label: words.crosswalk },
        ]} />
      </div>}
      {conflictList?.data && <WorkbenchStatGrid>
        {CONFLICT_STATES.map(state => <WorkbenchStatCard key={state} label={STATE_LABEL[state]} icon={stateIcons[state]}
          value={conflicts.filter(row => row.state === state).length} description={words.pageCount} />)}
      </WorkbenchStatGrid>}
      <div className="ont-workspace">
        <section className="ont-results" aria-label={title}>
          {tab === 'conflicts' && <WorkbenchDataTableToolbar search={{
            'aria-label': words.findCandidate, placeholder: words.findCandidate, value: candidate, disabled: sending,
            onChange: event => { setCandidate(event.target.value); resetSelection(); },
          }} filters={<div className="ont-facets">
            <Select<ConflictState | ''> label={words.reviewState} value={facet} disabled={sending}
              onValueChange={value => { setFacet(value); setOffset(0); resetSelection(); }}
              options={[{ value: '', label: words.allStates }, ...CONFLICT_STATES.map(value => ({ value, label: STATE_LABEL[value] }))]} />
            <Select label={words.conflictKind} value={kind} disabled={sending}
              onValueChange={value => { setKind(value); setOffset(0); resetSelection(); }}
              options={[{ value: '', label: words.allKinds }, { value: 'fixed', label: words.fixed },
                { value: 'time_varying', label: words.timeVarying }]} />
          </div>} />}
          {tab === 'crosswalk' && <form onSubmit={event => {
            event.preventDefault(); setUrnFilter(urnInput.trim());
            setEntityFilter(''); setOffset(0); setSelectedUrn(null);
          }}>
            <WorkbenchDataTableToolbar search={{ 'aria-label': words.logicalUrn, placeholder: words.logicalUrnPlaceholder,
              value: urnInput, onChange: event => setUrnInput(event.target.value) }}
              actions={<Button type="submit">{words.search}</Button>} />
          </form>}
          {!result && <WorkbenchLoading message={words.loading} />}
          {result?.error && <ReadFailure result={result} retry={reload} chinese={inChinese} />}
          {conflictList?.data && <WorkbenchDataTable label={words.conflicts} rows={conflicts}
            rowKey={row => row.id} selected={row => selectedRow?.id === row.id}
            empty={words.noConflicts} pagination={pager} columns={[
              { key: 'candidates', header: words.candidates, cell: row =>
                <button className="ont-row-button" type="button" disabled={sending} aria-pressed={selectedRow?.id === row.id}
                  onClick={event => { opener.current = event.currentTarget; select(row); }}><strong>{candidateName(row.candidate_a_urn)} ↔ {candidateName(row.candidate_b_urn)}</strong>
                  <span>{formatEntityType(row.entity_type, inChinese)} · {formatConflictKind(row.conflict_kind, inChinese)}</span></button> },
              { key: 'probability', header: words.probability, cell: row => Math.round(row.match_probability * 1000) / 10 + '%' },
              { key: 'state', header: words.state, cell: row =>
                <Badge variant={row.state === 'assigned' ? 'default' : 'secondary'}>{STATE_LABEL[row.state]}</Badge> },
            ]} />}
          {crosswalk?.data && <WorkbenchDataTable label={words.crosswalk} rows={crosswalk.data.items}
            rowKey={row => row.id} selected={row => selectedUrn?.id === row.id}
            empty={words.noIdentities} pagination={pager} columns={[
              { key: 'urn', header: words.logicalUrn, cell: row =>
                <button className="ont-row-button" type="button" aria-pressed={selectedUrn?.id === row.id}
                  onClick={event => { opener.current = event.currentTarget; setSelectedUrn(row); }}><strong>{row.urn}</strong></button> },
              { key: 'source', header: words.source, cell: row => row.source_system },
              { key: 'identity', header: words.identity, cell: row =>
                <Badge variant="outline">{row.is_primary ? words.primary : words.alias}</Badge> },
            ]} />}
          {tab === 'audit' && audit?.data && <AuditRows items={audit.data.items} zh={inChinese} pagination={pager} />}
        </section>
        {((tab === 'conflicts' && (selectedRow || walk.message)) || (tab === 'crosswalk' && selectedUrn)) &&
        <aside className="sw-card ont-detail" aria-label={words.details} tabIndex={-1} ref={detail}>
          <div className="ont-detail-header">
            <h2>{tab === 'conflicts' ? words.conflictDetails : words.identityDetails}</h2>
            <Button variant="ghost" disabled={sending} aria-label={words.close} onClick={() => {
              resetSelection();
              opener.current?.focus();
            }}><X size={16} aria-hidden /></Button>
          </div>
          {tab === 'crosswalk' && selectedUrn && <>
            <dl className="ont-properties">
              <div><dt>{words.logicalUrn}</dt><dd>{selectedUrn.urn}</dd></div>
              <div><dt>{words.entity}</dt><dd>{selectedUrn.entity_id}</dd></div>
              <div><dt>{words.nativeId}</dt><dd>{selectedUrn.native_id}</dd></div>
            </dl>
          </>}
          {tab === 'conflicts' && selectedRow && <>
            <p className="ont-candidate">{selectedRow.candidate_a_urn}<br />{selectedRow.candidate_b_urn}</p>
            <WorkbenchTabs<'evidence' | 'audit'> label={words.reviewDetails} value={detailTab} onChange={setDetailTab}
              items={[{ key: 'evidence', label: words.evidence }, ...(canAudit ? [{ key: 'audit' as const, label: words.audit }] : [])]} />
            {detailTab === 'evidence' ? <Evidence row={selectedRow} words={words} /> : <>
              {audit?.error ? <ReadFailure result={audit} retry={reload} chinese={inChinese} /> :
                audit?.data ? <AuditRows items={audit.data.items} zh={inChinese} pagination={
                  <Pager offset={detailOffset} next={audit.data.nextOffset} onChange={setDetailOffset} words={words} />
                } /> : <WorkbenchLoading message={words.loading} />}
            </>}
            {selectedRow.decision_action && <p className="ont-muted">
              {selectedRow.decision_action === 'resolve' ? words.resolved : words.rejected}
              {selectedRow.resolution_payload_json?.reason && ' · ' + String(selectedRow.resolution_payload_json.reason)}
            </p>}
            {!review && actions.length > 0 && <div className="ont-actions">{actions.map((name) =>
              <Button key={name} variant={name === 'reject' || name === 'undo' ? 'outline' : 'default'}
                onClick={() => { dispatch({ type: 'review', row: selectedRow, transition: name }); setReason(''); }}>{ACTION_LABEL[name]}</Button>)}</div>}
            {review && <form onSubmit={confirm}>
              <WorkbenchFormCard title={ACTION_LABEL[review]} actions={<>
                <Button variant="outline" disabled={sending} onClick={() => dispatch({ type: 'reset' })}>{words.cancel}</Button>
                <Button type="submit" disabled={sending ||
                  ((review === 'resolve' || review === 'reject') && !reason.trim())}>{sending ? words.saving : words.confirm}</Button>
              </>}>
                {review === 'assign' && <div>
                  <Label htmlFor={roleId}>{words.reviewerRole}</Label>
                  <Select id={roleId} label={words.reviewerRole} value={role} disabled={sending} onValueChange={setRole}
                    options={[{ value: 'ontology_reviewer', label: words.ontologyReviewer },
                      { value: 'ontology_steward', label: words.ontologySteward }]} />
                </div>}
                {(review === 'resolve' || review === 'reject') && <div>
                  <Label htmlFor={roleId}>{words.reason}</Label>
                  <textarea id={roleId} data-slot="input" required maxLength={500}
                    disabled={sending} value={reason} onChange={event => setReason(event.target.value)} />
                </div>}
              </WorkbenchFormCard>
            </form>}
          </>}
          {walk.message && <p className="ont-notice" role={walk.status === 'saved' ? 'status' : 'alert'}>{walk.message}</p>}
        </aside>}
      </div>
    </WorkbenchPageShell>
  </section>;
}
