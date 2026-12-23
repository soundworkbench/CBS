import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDangerDialog,
  DetailDrawer,
  EntityLink,
  Input,
  Label,
  StatusPill,
  WorkbenchDataCard,
  WorkbenchDataTable,
  WorkbenchDataTableToolbar,
  WorkbenchLoading,
  WorkbenchPagination,
} from '@soundworkbench/workbench-kit/patterns';
import { Plus } from 'lucide-react';
import type { DraftImpact, KnowledgeDraftStatus, KnowledgeSnippet, NodeTarget, Page } from '../contracts';
import type { Session } from './conflict-action';
import { createOntologyApi, type WorkbenchApi } from './host-api';
import { ontologyWords } from './i18n';
import { ReadFailure, failureMessage, useResource } from './resources';
import { entityPath } from './route';
import { Facet } from './TableControls';

const UUID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const REVIEWER_ROLES = new Set(['root', 'ontology_steward', 'ontology_reviewer']);
const ASSIGNABLE_ROLES = ['root', 'ontology_steward', 'ontology_reviewer', 'ontology_reader'] as const;

type StatusFilter = '' | 'draft' | 'approved' | 'rejected';

function statusTone(status: KnowledgeDraftStatus): 'warn' | 'ok' | 'danger' | 'neutral' {
  if (status === 'draft') return 'warn';
  if (status === 'approved') return 'ok';
  if (status === 'rejected') return 'danger';
  return 'neutral';
}

function statusLabel(status: KnowledgeDraftStatus, words: ReturnType<typeof ontologyWords>) {
  if (status === 'draft') return words.draftPending;
  if (status === 'approved') return words.draftApproved;
  if (status === 'rejected') return words.draftRejected;
  return words.draftArchived;
}

function riskTone(level: DraftImpact['risk_level']): 'danger' | 'warn' | 'ok' {
  if (level === 'high') return 'danger';
  if (level === 'medium') return 'warn';
  return 'ok';
}

function riskLabel(level: DraftImpact['risk_level'], words: ReturnType<typeof ontologyWords>) {
  if (level === 'high') return words.riskHigh;
  if (level === 'medium') return words.riskMedium;
  return words.riskLow;
}

function lockKindLabel(kind: NodeTarget['target_kind'], words: ReturnType<typeof ontologyWords>) {
  if (kind === 'entity') return words.lockKindEntity;
  if (kind === 'metric') return words.lockKindMetric;
  return words.lockKindRule;
}

function isDraftImpact(value: unknown): value is DraftImpact {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<DraftImpact>;
  return (candidate.risk_level === 'low' || candidate.risk_level === 'medium' || candidate.risk_level === 'high')
    && Array.isArray(candidate.locked_targets)
    && Array.isArray(candidate.affected_metrics);
}

function summarize(text: string, max = 88) {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > max ? singleLine.slice(0, max - 1) + '…' : singleLine;
}

function formatTimestamp(value: string | null | undefined, chinese: boolean) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString(chinese ? 'zh-CN' : 'en-US');
}

export function DraftReviewQueue({
  api,
  session,
  chinese,
  refresh,
  onRefresh,
  openEntity,
}: {
  api: WorkbenchApi;
  session?: Session;
  chinese: boolean;
  refresh: number;
  onRefresh(): void;
  openEntity(id: string): void;
}) {
  const words = ontologyWords(chinese);
  const ontology = useMemo(() => createOntologyApi(api), [api]);
  const roles = session?.actor.roles ?? [];
  const canReview = roles.some(role => REVIEWER_ROLES.has(role));
  const isAdmin = roles.includes('root');
  const actorId = session?.actor.id ?? '';

  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
  const [domainFilter, setDomainFilter] = useState('');
  const [reviewedCache, setReviewedCache] = useState<Record<string, KnowledgeSnippet>>({});
  const [drawerMode, setDrawerMode] = useState<'closed' | 'inspect' | 'create'>('closed');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);
  const [impact, setImpact] = useState<DraftImpact | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);
  const impactSeqRef = useRef(0);

  // Create draft form state
  const [snippetKey, setSnippetKey] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [scopeDomain, setScopeDomain] = useState('');
  const [entityRef, setEntityRef] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [visibilityRoles, setVisibilityRoles] = useState<string[]>([]);

  const createDirty = drawerMode === 'create' && Boolean(
    snippetKey.trim() || draftTitle.trim() || scopeDomain.trim() || entityRef.trim() || draftContent.trim() || visibilityRoles.length,
  );
  const inspectDirty = drawerMode === 'inspect' && Boolean(rejectReason.trim());

  const query = canReview
    ? { offset, ...(domainFilter.trim() && { domain_id: domainFilter.trim() }) }
    : null;
  const draftPage = useResource<Page<KnowledgeSnippet>>(api, 'listDrafts', query, refresh, chinese);

  const mergedRows = useMemo(() => {
    const serverItems = Array.isArray(draftPage?.data?.items) ? draftPage.data.items : [];
    const byId = new Map<string, KnowledgeSnippet>();
    for (const item of serverItems) byId.set(item.id, item);
    for (const item of Object.values(reviewedCache)) {
      if (!domainFilter.trim() || item.domain_id === domainFilter.trim()) {
        byId.set(item.id, item);
      }
    }
    return Array.from(byId.values());
  }, [draftPage?.data?.items, reviewedCache, domainFilter]);

  const visibleRows = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return mergedRows.filter(row => {
      if (statusFilter && row.status !== statusFilter) return false;
      if (!term) return true;
      return [row.title, row.snippet_key, row.created_by, row.domain_id, row.content, row.review_note ?? '']
        .some(value => value.toLocaleLowerCase().includes(term));
    });
  }, [mergedRows, search, statusFilter]);

  const selectedDraft = selectedId ? mergedRows.find(row => row.id === selectedId) ?? null : null;
  const selectedIndex = selectedDraft ? visibleRows.findIndex(row => row.id === selectedDraft.id) : -1;

  useEffect(() => {
    const seq = ++impactSeqRef.current;
    if (drawerMode !== 'inspect' || !selectedDraft || selectedDraft.status !== 'draft') {
      setImpact(null);
      setImpactLoading(false);
      setImpactError(null);
      return;
    }
    setImpact(null);
    setImpactError(null);
    setImpactLoading(true);
    ontology.previewDraftImpact({ draft_id: selectedDraft.id }).then(
      data => {
        if (impactSeqRef.current !== seq) return;
        setImpact(isDraftImpact(data) ? data : null);
        setImpactLoading(false);
      },
      () => {
        if (impactSeqRef.current !== seq) return;
        setImpactError(words.impactLoadFailed);
        setImpactLoading(false);
      },
    );
    return () => {
      impactSeqRef.current += 1;
    };
  }, [drawerMode, selectedDraft?.id, selectedDraft?.status, ontology, words.impactLoadFailed]);

  const lockedTargets = impact?.locked_targets ?? [];
  const hasLockedTargets = lockedTargets.length > 0;
  const blockedByLock = hasLockedTargets && !isAdmin;

  function openInspect(row: KnowledgeSnippet) {
    setSelectedId(row.id);
    setRejectReason('');
    setApproveConfirmOpen(false);
    setNotice(null);
    setDrawerMode('inspect');
  }

  function openCreate() {
    setSelectedId(null);
    setSnippetKey('');
    setDraftTitle('');
    setScopeDomain(domainFilter.trim());
    setEntityRef('');
    setDraftContent('');
    setVisibilityRoles([]);
    setNotice(null);
    setDrawerMode('create');
  }

  function closeDrawer() {
    setDrawerMode('closed');
    setApproveConfirmOpen(false);
    setRejectReason('');
  }

  async function handleReview(action: 'approve' | 'reject') {
    if (!selectedDraft || submitting || !canReview) return;
    if (action === 'approve' && blockedByLock) return;
    if (action === 'reject' && !rejectReason.trim()) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const updated = await ontology.reviewDraft({
        id: selectedDraft.id,
        action,
        lock_version: selectedDraft.lock_version,
        review_note: action === 'reject' ? rejectReason.trim() : null,
        ...(action === 'approve' && hasLockedTargets && isAdmin ? { override_lock: true } : {}),
      });
      setReviewedCache(prev => ({ ...prev, [updated.id]: updated }));
      setApproveConfirmOpen(false);
      setRejectReason('');
      setNotice({
        kind: 'status',
        text: action === 'approve' ? words.draftApprovedNotice : words.draftRejectedNotice,
      });
      onRefresh();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setNotice({ kind: 'alert', text: failure.message });
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePropose(event: React.FormEvent) {
    event.preventDefault();
    if (submitting || !snippetKey.trim() || !draftTitle.trim() || !scopeDomain.trim() || !draftContent.trim()) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const created = await ontology.proposeDraft({
        snippet_key: snippetKey.trim(),
        title: draftTitle.trim(),
        domain_id: scopeDomain.trim(),
        entity_ref: entityRef.trim() || null,
        content: draftContent.trim(),
        visibility_roles_json: visibilityRoles,
      });
      setReviewedCache(prev => ({ ...prev, [created.id]: created }));
      setDrawerMode('closed');
      setNotice({ kind: 'status', text: words.draftCreated });
      onRefresh();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setNotice({ kind: 'alert', text: failure.message });
    } finally {
      setSubmitting(false);
    }
  }

  const pager = canReview && draftPage?.data && (offset > 0 || draftPage.data.nextOffset != null)
    ? <WorkbenchPagination
        label={words.pager}
        previous={words.previous}
        next={words.next}
        pageSize={30}
        offset={offset}
        nextOffset={draftPage.data.nextOffset ?? null}
        disabled={submitting}
        onChange={value => { setOffset(value); setSelectedId(null); }}
      />
    : null;

  const sameAuthor = Boolean(selectedDraft && actorId && selectedDraft.created_by === actorId);
  const canDecideSelected = Boolean(canReview && selectedDraft && selectedDraft.status === 'draft' && !sameAuthor);

  if (!session) {
    return <WorkbenchLoading message={words.loading} />;
  }

  return (
    <div className="ont-gov-stack">
      {notice && (
        <p className="ont-notice" role={notice.kind === 'status' ? 'status' : 'alert'}>
          {notice.text}
        </p>
      )}

      {!canReview && (
        <div className="ont-readonly-banner" role="status">
          <span>{words.draftReadonlyHint}</span>
          <Button size="sm" onClick={openCreate}>
            <Plus size={15} aria-hidden />
            {words.newDraft}
          </Button>
        </div>
      )}

      {canReview && (
        <WorkbenchDataCard
          toolbar={
            <WorkbenchDataTableToolbar
              search={{
                'aria-label': words.findDraft,
                placeholder: words.findDraft,
                value: search,
                onChange: event => setSearch(event.target.value),
              }}
              filters={
                <div className="ont-facets">
                  <Facet
                    chinese={chinese}
                    title={words.reviewState}
                    value={statusFilter}
                    onChange={value => setStatusFilter(value as StatusFilter)}
                    options={[
                      { value: 'draft', label: words.draftPending },
                      { value: 'approved', label: words.draftApproved },
                      { value: 'rejected', label: words.draftRejected },
                    ]}
                  />
                  <Input
                    aria-label={words.scopeDomain}
                    placeholder={words.domainFilterPlaceholder}
                    value={domainFilter}
                    onChange={event => { setDomainFilter(event.target.value); setOffset(0); }}
                  />
                </div>
              }
              hasActiveFilters={Boolean(search.trim() || statusFilter || domainFilter.trim())}
              onReset={() => { setSearch(''); setStatusFilter(''); setDomainFilter(''); setOffset(0); }}
              resetLabel={chinese ? '重置' : 'Reset'}
              actions={
                <Button size="sm" onClick={openCreate}>
                  <Plus size={15} aria-hidden />
                  {words.newDraft}
                </Button>
              }
            />
          }
          pagination={pager}
        >
          {!draftPage && <WorkbenchLoading message={words.loading} />}
          {draftPage?.error && <ReadFailure result={draftPage} retry={onRefresh} chinese={chinese} />}
          {draftPage?.data && (
            <WorkbenchDataTable
              label={words.drafts}
              rows={visibleRows}
              rowKey={row => row.id}
              selected={row => drawerMode === 'inspect' && selectedDraft?.id === row.id}
              empty={words.noDrafts}
              pagination={null}
              columns={[
                {
                  key: 'title',
                  header: words.draftTitle,
                  hideable: false,
                  cell: row => (
                    <button
                      type="button"
                      className="ont-row-button"
                      title={`${row.title} (${row.snippet_key})`}
                      aria-pressed={drawerMode === 'inspect' && selectedDraft?.id === row.id}
                      onClick={() => openInspect(row)}
                    >
                      <strong>{row.title}</strong>
                      <span className="ont-mono" title={row.snippet_key}>{row.snippet_key}</span>
                    </button>
                  ),
                },
                {
                  key: 'layer',
                  header: words.layer,
                  cell: row => (
                    <StatusPill tone={row.layer === 'modeled' ? 'info' : 'neutral'}>
                      {row.layer === 'modeled' ? words.layerModeled : words.layerLearned}
                    </StatusPill>
                  ),
                },
                {
                  key: 'domain_id',
                  header: words.scopeDomain,
                  cell: row => <span className="ont-compact-cell">{row.domain_id}</span>,
                },
                {
                  key: 'created_by',
                  header: words.proposer,
                  cell: row => <span className="whitespace-nowrap">{row.created_by}</span>,
                },
                {
                  key: 'summary',
                  header: words.conflictOrReviewReason,
                  cell: row => (
                    <div className="ont-cell-summary">
                      <span>{row.review_note ? row.review_note : summarize(row.content)}</span>
                      {row.entity_ref && UUID_PATTERN.test(row.entity_ref) && (
                        <EntityLink
                          href={entityPath(row.entity_ref)}
                          onClick={event => { event.preventDefault(); openEntity(row.entity_ref!); }}
                        >
                          {row.entity_ref.slice(0, 8)}
                        </EntityLink>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'status',
                  header: words.state,
                  cell: row => <StatusPill tone={statusTone(row.status)}>{statusLabel(row.status, words)}</StatusPill>,
                },
              ]}
            />
          )}
        </WorkbenchDataCard>
      )}

      <DetailDrawer
        open={drawerMode !== 'closed'}
        onOpenChange={open => { if (!open) closeDrawer(); }}
        size="md"
        title={drawerMode === 'create' ? words.createDraftTitle : (selectedDraft?.title ?? words.draftDetails)}
        code={drawerMode === 'inspect' ? selectedDraft?.snippet_key : undefined}
        status={drawerMode === 'inspect' && selectedDraft
          ? <StatusPill tone={statusTone(selectedDraft.status)}>{statusLabel(selectedDraft.status, words)}</StatusPill>
          : undefined}
        closeLabel={words.close}
        dirty={createDirty || inspectDirty}
        dirtyConfirmTitle={words.dirtyDiscardTitle}
        dirtyConfirmDescription={words.dirtyDiscardDesc}
        dirtyConfirmActionLabel={words.dirtyDiscardConfirm}
        dirtyConfirmCancelLabel={words.dirtyDiscardCancel}
        onPrev={drawerMode === 'inspect' && selectedIndex > 0
          ? () => openInspect(visibleRows[selectedIndex - 1]!)
          : undefined}
        onNext={drawerMode === 'inspect' && selectedIndex >= 0 && selectedIndex < visibleRows.length - 1
          ? () => openInspect(visibleRows[selectedIndex + 1]!)
          : undefined}
        footer={
          drawerMode === 'create' ? (
            <div className="ont-drawer-footer-actions">
              <Button variant="outline" disabled={submitting} onClick={closeDrawer}>{words.cancel}</Button>
              <Button
                type="submit"
                form="ont-create-draft-form"
                disabled={submitting || !snippetKey.trim() || !draftTitle.trim() || !scopeDomain.trim() || !draftContent.trim()}
              >
                {submitting ? words.saving : words.submitDraft}
              </Button>
            </div>
          ) : undefined
        }
      >
        {drawerMode === 'create' && (
          <form id="ont-create-draft-form" className="ont-drawer-form" onSubmit={handlePropose}>
            <div className="ont-field">
              <Label htmlFor="ont-draft-key">{words.snippetKey}</Label>
              <Input
                id="ont-draft-key"
                required
                maxLength={120}
                value={snippetKey}
                onChange={event => setSnippetKey(event.target.value)}
              />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-draft-title">{words.draftTitle}</Label>
              <Input
                id="ont-draft-title"
                required
                maxLength={120}
                value={draftTitle}
                onChange={event => setDraftTitle(event.target.value)}
              />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-draft-domain">{words.scopeDomain}</Label>
              <Input
                id="ont-draft-domain"
                required
                maxLength={120}
                value={scopeDomain}
                onChange={event => setScopeDomain(event.target.value)}
              />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-draft-entity">{words.entityRef}</Label>
              <Input
                id="ont-draft-entity"
                maxLength={255}
                value={entityRef}
                onChange={event => setEntityRef(event.target.value)}
              />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-draft-content">{words.draftContent}</Label>
              <textarea
                id="ont-draft-content"
                data-slot="input"
                rows={5}
                required
                maxLength={16000}
                value={draftContent}
                onChange={event => setDraftContent(event.target.value)}
              />
            </div>
            <div className="ont-field">
              <Label>{words.visibilityRoles}</Label>
              <div className="ont-role-checks">
                {ASSIGNABLE_ROLES.map(role => (
                  <label key={role} className="ont-check-item">
                    <Checkbox
                      checked={visibilityRoles.includes(role)}
                      onCheckedChange={checked => setVisibilityRoles(prev =>
                        checked === true ? [...prev, role] : prev.filter(item => item !== role))}
                    />
                    <span>{role}</span>
                  </label>
                ))}
              </div>
              <span className="ont-muted">{words.allRolesVisible}</span>
            </div>
          </form>
        )}

        {drawerMode === 'inspect' && selectedDraft && (
          <div className="ont-drawer-sections">
            <dl className="ont-properties">
              <div>
                <dt>{words.layer}</dt>
                <dd>
                  <StatusPill tone={selectedDraft.layer === 'modeled' ? 'info' : 'neutral'}>
                    {selectedDraft.layer === 'modeled' ? words.layerModeled : words.layerLearned}
                  </StatusPill>
                </dd>
              </div>
              <div><dt>{words.scopeDomain}</dt><dd>{selectedDraft.domain_id}</dd></div>
              <div><dt>{words.proposer}</dt><dd>{selectedDraft.created_by}</dd></div>
              {selectedDraft.entity_ref && (
                <div>
                  <dt>{words.entityRef}</dt>
                  <dd>
                    {UUID_PATTERN.test(selectedDraft.entity_ref) ? (
                      <EntityLink
                        href={entityPath(selectedDraft.entity_ref)}
                        onClick={event => { event.preventDefault(); closeDrawer(); openEntity(selectedDraft.entity_ref!); }}
                      >
                        {selectedDraft.entity_ref}
                      </EntityLink>
                    ) : selectedDraft.entity_ref}
                  </dd>
                </div>
              )}
              <div>
                <dt>{words.visibilityRoles}</dt>
                <dd>
                  {selectedDraft.visibility_roles_json.length
                    ? selectedDraft.visibility_roles_json.join(', ')
                    : words.allRolesVisible}
                </dd>
              </div>
              {selectedDraft.reviewed_by && (
                <div><dt>{words.reviewedBy}</dt><dd>{selectedDraft.reviewed_by}</dd></div>
              )}
              {selectedDraft.review_note && (
                <div><dt>{words.conflictOrReviewReason}</dt><dd>{selectedDraft.review_note}</dd></div>
              )}
              <div><dt>{words.updatedAt}</dt><dd>{formatTimestamp(selectedDraft.updated_at, chinese)}</dd></div>
            </dl>

            <section className="ont-section">
              <h3>{words.fullContent}</h3>
              <div className="ont-content-box">{selectedDraft.content}</div>
            </section>

            {Object.keys(selectedDraft.provenance_json ?? {}).length > 0 && (
              <section className="ont-section">
                <details>
                  <summary>{words.provenance}</summary>
                  <pre>{JSON.stringify(selectedDraft.provenance_json, null, 2)}</pre>
                </details>
              </section>
            )}

            {selectedDraft.status === 'draft' && (
              <section className="ont-impact-card" aria-label={words.impactReportTitle}>
                <div className="ont-impact-header">
                  <h3>{words.impactReportTitle}</h3>
                  {impact && (
                    <StatusPill tone={riskTone(impact.risk_level)}>
                      {riskLabel(impact.risk_level, words)}
                    </StatusPill>
                  )}
                </div>

                {impactLoading && <p className="ont-muted">{words.impactLoading}</p>}
                {impactError && <p className="ont-notice" role="alert">{impactError}</p>}

                {impact && (
                  <>
                    {hasLockedTargets && (
                      <div className="ont-lock-warning" role="alert">
                        <span className="ont-lock-warning-title">{words.lockedTargetsWarning}</span>
                        <ul className="ont-lock-list">
                          {lockedTargets.map(target => (
                            <li key={`${target.target_kind}:${target.target_key}`}>
                              <Badge variant="outline">{lockKindLabel(target.target_kind, words)}</Badge>
                              <span className="ont-mono">{target.target_key}</span>
                              <span>{target.lock_reason}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <dl className="ont-impact-grid">
                      <div className="ont-impact-stat">
                        <dt>{words.affectedEntities}</dt>
                        <dd>{impact.affected_entities_count}</dd>
                      </div>
                      <div className="ont-impact-stat">
                        <dt>{words.affectedRelations}</dt>
                        <dd>{impact.affected_relations_count}</dd>
                      </div>
                      <div className="ont-impact-stat">
                        <dt>{words.modeledOverrides}</dt>
                        <dd>{impact.modeled_override_count}</dd>
                      </div>
                    </dl>

                    <div className="ont-impact-metrics">
                      <span className="ont-muted">{words.affectedMetrics}</span>
                      {impact.affected_metrics.length > 0 ? (
                        <div className="ont-impact-metrics-list">
                          {impact.affected_metrics.map(metric => (
                            <Badge key={metric.metric_code} variant="outline">
                              {metric.display_name} ({metric.metric_code})
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="ont-muted">{words.noAffectedMetrics}</span>
                      )}
                    </div>
                  </>
                )}
              </section>
            )}

            {canReview && selectedDraft.status === 'draft' && (
              <section className="ont-section ont-review-box">
                {sameAuthor && <p className="ont-notice" role="status">{words.separationOfDutiesHint}</p>}
                {blockedByLock && <p className="ont-notice" role="status">{words.lockedApproveBlocked}</p>}
                <div className="ont-actions">
                  <Button
                    size="sm"
                    disabled={!canDecideSelected || submitting || blockedByLock}
                    onClick={() => setApproveConfirmOpen(true)}
                  >
                    {words.approvePublish}
                  </Button>
                </div>
                <div className="ont-field">
                  <Label htmlFor="ont-draft-reject-reason">{words.rejectReasonRequired}</Label>
                  <textarea
                    id="ont-draft-reject-reason"
                    data-slot="input"
                    rows={3}
                    maxLength={2000}
                    disabled={!canDecideSelected || submitting}
                    placeholder={words.rejectReasonPlaceholder}
                    value={rejectReason}
                    onChange={event => setRejectReason(event.target.value)}
                  />
                </div>
                <div className="ont-actions">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canDecideSelected || submitting || !rejectReason.trim()}
                    onClick={() => handleReview('reject')}
                  >
                    {submitting ? words.saving : words.rejectDraft}
                  </Button>
                </div>
              </section>
            )}
          </div>
        )}
      </DetailDrawer>

      <ConfirmDangerDialog
        open={approveConfirmOpen}
        onOpenChange={setApproveConfirmOpen}
        title={hasLockedTargets && isAdmin ? words.overrideLockTitle : words.approveDraftTitle}
        description={selectedDraft?.title}
        impactSummary={
          hasLockedTargets && isAdmin
            ? `${words.overrideLockImpact} ${lockedTargets.map(item => `${item.target_key} (${item.lock_reason})`).join('; ')}`
            : words.approveDraftImpact
        }
        confirmLabel={hasLockedTargets && isAdmin ? words.overrideLockConfirm : words.approvePublish}
        cancelLabel={words.cancel}
        loading={submitting}
        onConfirm={() => handleReview('approve')}
      />
    </div>
  );
}
