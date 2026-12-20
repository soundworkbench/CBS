import React, { useEffect, useMemo, useState } from 'react';
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@soundworkbench/workbench-kit';
import {
  Badge, Button, Input, Label, StatusPill, Tabs, TabsContent, TabsList, TabsTrigger, WorkbenchHoverCard, WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchLoading,
  WorkbenchPagination, WorkbenchStatCard, WorkbenchStatGrid,
} from '@soundworkbench/workbench-kit/patterns';
import { Database, GitBranch, Inbox, Maximize2, RefreshCw, X } from 'lucide-react';
import { ENTITY_TYPES, type DirectoryEntity, type Entity360, type Entity360Relation, type LockedNode, type OntologyEntity, type Page, type SyncRun } from '../contracts';
import type { Session } from './conflict-action';
import { createOntologyApi, type WorkbenchApi } from './host-api';
import { pendingCount, peekPending } from './adapters';
import { countQuery, directoryQuery, latestSyncQuery, lockedEntitiesQuery } from './queries';
import { attributeLabel, formatEntityType, formatRelation, formatSource, formatTerm, ontologyWords } from './i18n';
import { ConflictStatus, EntityStatus, Facet, useVisibleColumns } from './TableControls';
import { AuditRows, ReadFailure, failureMessage, listAllLockedNodes, useResource } from './resources';

type EntityProps = {
  api: WorkbenchApi; session?: Session; chinese: boolean; refresh: number; retry(): void; open(id: string): void;
};

type PanoramaProps = EntityProps & { queue(): void };

export function EntityDirectory({ api, session, chinese, refresh, retry, open, queue }: PanoramaProps) {
  const [preview, setPreview] = useState<string>();
  const opener = React.useRef<HTMLButtonElement | null>(null);
  const words = ontologyWords(chinese);
  const [filters, setFilters] = useState({ keyword: '', entity_type: '', owner_line: '', status: '' });
  const [offset, setOffset] = useState(0);
  function change(key: keyof typeof filters, value: string) {
    setOffset(0);
    setFilters(previous => ({ ...previous, [key]: value }));
  }
  const active = Object.entries(filters).flatMap(([key, value]) => value.trim() ? [[key, value.trim()]] : []);
  const page = useResource<Page<DirectoryEntity>>(api, 'listEntities',
    { ...directoryQuery, offset, ...Object.fromEntries(active) }, refresh, chinese);
  const overall = useResource<Page<DirectoryEntity>>(api, 'listEntities',
    active.length ? countQuery : null, refresh, chinese);
  const pending = useResource(api, 'pendingCount', {}, refresh, chinese, pendingCount);
  const mappings = useResource<Page<unknown>>(api, 'listCrosswalk', countQuery, refresh, chinese);
  const sync = useResource<Page<SyncRun>>(api, 'listSyncRuns', latestSyncQuery, refresh, chinese);
  const lockedPage = useResource<Page<LockedNode>>(api, 'listLockedNodes', lockedEntitiesQuery, refresh, chinese, listAllLockedNodes);
  const lockedKeys = useMemo(() => {
    const items = Array.isArray(lockedPage?.data?.items) ? lockedPage.data.items : [];
    return new Set(items.filter(item => item.active).map(item => item.target_key.toLowerCase()));
  }, [lockedPage?.data?.items]);
  const syncItems = Array.isArray(sync?.data?.items) ? sync.data.items : null;
  const latest = syncItems?.[0];
  const entityItems = Array.isArray(page?.data?.items) ? page.data.items : null;
  const failure = [overall, pending, mappings, sync].find(result => result?.error);
  const total = (active.length ? overall : page)?.data?.total;
  const lines = new Set((entityItems ?? []).flatMap(row => row.owner_line ? [row.owner_line] : []));
  if (filters.owner_line.trim()) lines.add(filters.owner_line.trim());
  const { columns, toggle } = useVisibleColumns<DirectoryEntity>(chinese, [
    { key: 'name', header: words.name, hideable: false, cell: row =>
      <WorkbenchHoverCard disabled={!!preview} align="start" trigger={
        <button type="button" aria-haspopup="dialog" data-entity={row.entity_id} className="ont-row-button">
          <strong>{row.display_name}</strong>
        </button>}>
        <strong>{row.display_name}</strong>
        <p>{row.canonical_code} · {formatEntityType(row.entity_type, chinese)} · {row.owner_line || words.noOwner}</p>
      </WorkbenchHoverCard> },
    { key: 'code', header: words.code, cell: row => <code>{row.canonical_code}</code> },
    { key: 'type', header: words.entityType, cell: row => formatEntityType(row.entity_type, chinese) },
    { key: 'owner', header: words.owner, cell: row => row.owner_line || '—' },
    { key: 'status', header: words.state, cell: row => {
      const isLocked = (row.entity_id ? lockedKeys.has(row.entity_id.toLowerCase()) : false)
        || (row.canonical_code ? lockedKeys.has(row.canonical_code.toLowerCase()) : false);
      return <div className="ont-cell-summary">
        <EntityStatus status={row.status} chinese={chinese} />
        {isLocked && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
      </div>;
    } },
  ]);
  return <>
    <WorkbenchStatGrid>
      <WorkbenchStatCard icon={Database} value={total ?? '—'} label={words.entityCount} />
      <WorkbenchStatCard icon={Inbox} value={pending?.data ?? peekPending(api) ?? '—'} label={words.pending} />
      <WorkbenchStatCard icon={GitBranch} value={mappings?.data?.total ?? '—'} label={words.mappings} />
      <WorkbenchStatCard icon={RefreshCw} label={words.latestSync}
        value={latest ? formatTerm(latest.status, chinese) : syncItems ? words.noSync : '—'}
        description={latest && <>{formatSource(latest.source_system, chinese)} · {new Date(latest.started_at).toLocaleString(chinese ? 'zh-CN' : 'en-US')}</>} />
    </WorkbenchStatGrid>
    {failure && <ReadFailure result={failure} retry={retry} chinese={chinese} />}
    <section className="sw-card border-border ont-results ont-directory" aria-label={words.directory}>
      <WorkbenchDataTableToolbar search={{
        'aria-label': words.findEntity, placeholder: words.findEntity, value: filters.keyword, maxLength: 250,
        onChange: event => change('keyword', event.target.value),
      }} filters={<div className="ont-facets">
        <Facet chinese={chinese} title={words.entityType} value={filters.entity_type} onChange={value => change('entity_type', value)}
          options={ENTITY_TYPES.map(value => ({ value, label: formatEntityType(value, chinese) }))} />
        <Facet chinese={chinese} title={words.owner} value={filters.owner_line.trim()} onChange={value => change('owner_line', value)}
          options={Array.from(lines, value => ({ value, label: value }))} />
        <Input aria-label={words.owner} placeholder={chinese ? '输入完整产线名' : 'Exact line name'} maxLength={180}
          value={filters.owner_line} onChange={event => change('owner_line', event.target.value)} />
        <Facet chinese={chinese} title={words.state} value={filters.status} onChange={value => change('status', value)}
          options={['active', 'inactive', 'draft', 'archived'].map(value => ({ value, label: formatTerm(value, chinese) }))} />
      </div>} actions={<>{toggle}<Button size="sm" variant="outline" onClick={retry}><RefreshCw size={16} aria-hidden />{words.refresh}</Button></>} />
      {!page && <WorkbenchLoading message={words.loading} />}
      {page?.error && <ReadFailure result={page} retry={retry} chinese={chinese} />}
      {entityItems && <div onClick={event => {
        const button = (event.target as HTMLElement).closest('tr')?.querySelector<HTMLButtonElement>('[data-entity]');
        if (button?.dataset.entity) {
          opener.current = button;
          setPreview(button.dataset.entity);
        }
      }}>
        <WorkbenchDataTable rows={entityItems} rowKey={row => row.entity_id} label={words.directory} empty={words.noEntities}
          pagination={<div className="ont-subheading">
            <span>{words.total} {page?.data?.total ?? entityItems.length}</span>
            <WorkbenchPagination label={words.pager} previous={words.previous} next={words.next}
              offset={offset} pageSize={30} nextOffset={page?.data?.nextOffset ?? null} onChange={setOffset} />
          </div>} columns={columns} />
      </div>}
    </section>
    {preview && <Sheet modal={false} open onOpenChange={next => { if (!next) setPreview(undefined); }}>
      <SheetContent side="right" className="ont-preview" showCloseButton={false} aria-describedby={undefined}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (document.activeElement === document.body) opener.current?.focus({ preventScroll: true });
        }}>
        <header className="ont-preview-header">
          <SheetTitle>{words.panorama}</SheetTitle>
          <Button size="sm" variant="outline" onClick={() => open(preview)}><Maximize2 size={14} aria-hidden />{words.fullscreen}</Button>
          <SheetClose asChild><Button size="icon-sm" variant="ghost" aria-label={words.close}><X size={16} aria-hidden /></Button></SheetClose>
        </header>
        <EntityPanorama key={preview} id={preview} preview api={api} session={session} chinese={chinese} refresh={refresh}
          retry={retry} open={setPreview} queue={queue} />
      </SheetContent>
    </Sheet>}
  </>;
}

function Relations({ edges, incoming, chinese, open }: Pick<EntityProps, 'open' | 'chinese'> & {
  edges: Entity360Relation[]; incoming: boolean;
}) {
  const words = ontologyWords(chinese);
  const groups = new Map<string, Entity360Relation[]>();
  for (const edge of edges) {
    const group = groups.get(edge.relation_type) ?? [];
    group.push(edge);
    groups.set(edge.relation_type, group);
  }
  return <section className="sw-card border-border ont-results">
    <h2>{incoming ? words.upstream : words.downstream}</h2>
    {!groups.size && <p className="ont-muted">{words.noRelations}</p>}
    <dl className="ont-properties">{Array.from(groups, ([type, links]) => <div key={type}>
      <dt>{formatRelation(type, chinese)}</dt>
      {links.map(edge => {
        const id = incoming ? edge.from_entity_id : edge.to_entity_id;
        const name = incoming ? edge.from_display_name : edge.to_display_name;
        const code = incoming ? edge.from_canonical_code : edge.to_canonical_code;
        return <dd key={edge.id}><button className="ont-row-button" type="button" data-entity={id} onClick={() => open(id)}>
          <strong>{name || code || words.missingEntity}</strong>
          {code && name && code !== name && <span>{code}</span>}
        </button></dd>;
      })}
    </div>)}</dl>
  </section>;
}

function Attributes({ fields, chinese }: { fields: OntologyEntity['attrs_json']; chinese: boolean }) {
  const raw = Object.entries(fields);
  const visible = raw.flatMap(([key, value]) => {
    const label = attributeLabel(key, chinese);
    if (!label || value == null) return [];
    if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
      return [{ key, label, text: value.join(chinese ? '、' : ', ') }];
    }
    if (typeof value === 'object') return [];
    const text = key === 'source_system' ? formatSource(String(value), chinese)
      : key === 'status' ? formatTerm(String(value), chinese) : String(value);
    return [{ key, label, text }];
  });
  return <>
    {visible.length > 0 && <dl className="ont-properties">{visible.map(({ key, label, text }) =>
      <div key={key}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>}
    {raw.length > 0 && <details><summary>{ontologyWords(chinese).rawFields}</summary>
      <pre>{JSON.stringify(fields, null, 2)}</pre>
    </details>}
  </>;
}

export function EntityPanorama({ api, session, id, chinese, open, queue, retry, refresh, preview }: PanoramaProps & { id: string; preview?: boolean }) {
  const words = ontologyWords(chinese);
  const ontology = useMemo(() => createOntologyApi(api), [api]);
  const isAdmin = Boolean(session?.actor?.roles?.includes('root'));
  const detail = useResource<Entity360>(api, 'getEntity360', { entity_id: id }, refresh, chinese);
  const lockedPage = useResource<Page<LockedNode>>(api, 'listLockedNodes', lockedEntitiesQuery, refresh, chinese, listAllLockedNodes);
  const [localLock, setLocalLock] = useState<LockedNode | null>(null);
  const [lockFormOpen, setLockFormOpen] = useState(false);
  const [lockReason, setLockReason] = useState('');
  const [lockSaving, setLockSaving] = useState(false);
  const [lockNotice, setLockNotice] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);

  useEffect(() => {
    setLocalLock(null);
    setLockFormOpen(false);
    setLockReason('');
    setLockNotice(null);
  }, [id]);

  if (detail?.error) return <ReadFailure result={detail} retry={retry} chinese={chinese} />;
  if (!detail?.data) return <WorkbenchLoading message={words.loading} />;
  const { entity, crosswalks, incoming_relations, outgoing_relations, open_conflicts, recent_audit } = detail.data;
  const candidateKeys = new Set([
    ...(entity.entity_id ? [entity.entity_id.toLowerCase()] : []),
    ...(entity.canonical_code ? [entity.canonical_code.toLowerCase()] : []),
    ...crosswalks.flatMap(item => item.urn ? [item.urn.toLowerCase()] : []),
  ]);
  const serverLock = (Array.isArray(lockedPage?.data?.items) ? lockedPage.data.items : [])
    .find(item => item.active && candidateKeys.has(item.target_key.toLowerCase())) ?? null;
  const matchedLocalLock = localLock && candidateKeys.has(localLock.target_key.toLowerCase())
    ? localLock
    : null;
  const activeLock = matchedLocalLock
    ? (matchedLocalLock.active ? matchedLocalLock : null)
    : serverLock;

  async function handleLock(event: React.FormEvent) {
    event.preventDefault();
    if (!isAdmin || lockSaving || !lockReason.trim()) return;
    setLockSaving(true);
    setLockNotice(null);
    try {
      const targetKey = matchedLocalLock?.target_key ?? entity.entity_id;
      const saved = await ontology.setNodeLock({
        target_kind: 'entity',
        target_key: targetKey,
        active: true,
        lock_reason: lockReason.trim(),
        ...(matchedLocalLock && !matchedLocalLock.active ? { lock_version: matchedLocalLock.lock_version } : {}),
      });
      setLocalLock(saved);
      setLockFormOpen(false);
      setLockReason('');
      setLockNotice({ kind: 'status', text: words.nodeLockedNotice });
      retry();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setLockNotice({ kind: 'alert', text: failure.message });
    } finally {
      setLockSaving(false);
    }
  }

  async function handleUnlock() {
    if (!isAdmin || lockSaving || !activeLock) return;
    setLockSaving(true);
    setLockNotice(null);
    try {
      const saved = await ontology.setNodeLock({
        target_kind: 'entity',
        target_key: activeLock.target_key,
        active: false,
        lock_version: activeLock.lock_version,
      });
      setLocalLock(saved);
      setLockNotice({ kind: 'status', text: words.nodeUnlockedNotice });
      retry();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setLockNotice({ kind: 'alert', text: failure.message });
    } finally {
      setLockSaving(false);
    }
  }

  const time = (value: string) => {
    const date = new Date(value);
    return <time dateTime={value}>{Number.isNaN(date.getTime()) ? value : date.toLocaleString(chinese ? 'zh-CN' : 'en-US')}</time>;
  };
  const period = (from: string, to: string | null) => <>{time(from)} → {to ? time(to) : words.ongoing}</>;
  const basics = <section className="sw-card border-border ont-results">
      <div className="ont-subheading">
        <h2>{entity.display_name}</h2>
        <div className="ont-cell-summary">
          <EntityStatus status={entity.status} chinese={chinese} />
          {activeLock && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
        </div>
      </div>
      <p><code>{entity.canonical_code}</code> · {formatEntityType(entity.entity_type, chinese)} · {entity.owner_line || words.noOwner}</p>
      {(activeLock || isAdmin) && (
        <div className="ont-lock-bar">
          <div className="ont-lock-bar-row">
            {activeLock ? (
              <span className="ont-muted">{words.lockReasonLabel}: {activeLock.lock_reason}</span>
            ) : (
              <span className="ont-muted">{words.lockNode}</span>
            )}
            {isAdmin && (
              activeLock ? (
                <Button size="sm" variant="outline" disabled={lockSaving} onClick={handleUnlock}>
                  {lockSaving ? words.saving : words.unlockNode}
                </Button>
              ) : !lockFormOpen ? (
                <Button size="sm" variant="outline" onClick={() => { setLockFormOpen(true); setLockNotice(null); }}>
                  {words.lockNode}
                </Button>
              ) : null
            )}
          </div>
          {isAdmin && !activeLock && lockFormOpen && (
            <form className="ont-lock-form" onSubmit={handleLock}>
              <div className="ont-field">
                <Label htmlFor="ont-entity-lock-reason">{words.lockReasonLabel}</Label>
                <Input
                  id="ont-entity-lock-reason"
                  required
                  maxLength={500}
                  placeholder={words.lockReasonPlaceholder}
                  value={lockReason}
                  onChange={event => setLockReason(event.target.value)}
                />
              </div>
              <div className="ont-actions">
                <Button size="sm" type="submit" disabled={lockSaving || !lockReason.trim()}>
                  {lockSaving ? words.saving : words.confirmLock}
                </Button>
                <Button size="sm" variant="outline" disabled={lockSaving} onClick={() => { setLockFormOpen(false); setLockReason(''); }}>
                  {words.cancel}
                </Button>
              </div>
            </form>
          )}
          {lockNotice && (
            <p className="ont-notice" role={lockNotice.kind === 'status' ? 'status' : 'alert'}>
              {lockNotice.text}
            </p>
          )}
        </div>
      )}
      <h3>{words.basics}</h3>
      <dl className="ont-properties">
        <div><dt>{words.entity} · {words.version} {entity.lock_version}</dt><dd>{entity.entity_id}</dd></div>
        <div><dt>{words.valid}</dt><dd>{period(entity.valid_at, entity.invalid_at)}</dd></div>
        <div><dt>{words.recorded}</dt><dd>{period(entity.created_at, entity.expired_at)}</dd></div>
      </dl>
      <Attributes fields={entity.attrs_json} chinese={chinese} />
    </section>;
  const mappings = <section className="sw-card border-border ont-results">
      <h2>{words.crosswalk}</h2>
      <WorkbenchDataTable label={words.crosswalk} rows={crosswalks} rowKey={row => row.id} pagination={null}
        empty={words.noIdentities} columns={[
          { key: 'urn', header: words.logicalUrn, cell: row => row.urn },
          { key: 'source', header: words.source, cell: row => <span className="whitespace-nowrap">{formatSource(row.source_system, chinese)}</span> },
          { key: 'native', header: words.nativeId, cell: row => row.native_id },
          { key: 'primary', header: words.identity, cell: row => <Badge variant={row.is_primary ? 'default' : 'outline'}>
            {row.is_primary ? words.primary : words.alias}</Badge> },
        ]} />
    </section>;
  const relations = <>
    <Relations edges={incoming_relations} incoming chinese={chinese} open={open} />
    <Relations edges={outgoing_relations} incoming={false} chinese={chinese} open={open} />
  </>;
  const pending = <section className="sw-card border-border ont-results">
      <div className="ont-subheading"><h2>{words.pending}</h2><Button size="sm" variant="outline" onClick={queue}>{words.conflicts}</Button></div>
      {open_conflicts.length === 0 && <p className="ont-muted">{words.noConflicts}</p>}
      {open_conflicts.map(row => <p key={row.id}><ConflictStatus state={row.state} chinese={chinese} /> {row.candidate_a_urn} ↔ {row.candidate_b_urn}</p>)}
    </section>;
  const audit = <section className="sw-card border-border ont-results">
      <h2>{words.recent}</h2>
      <AuditRows items={recent_audit} zh={chinese} />
    </section>;
  if (!preview) return <div className="ont-panorama">{basics}{mappings}{relations}{pending}{audit}</div>;
  const groups = [
    { key: 'properties', label: words.properties, content: <>{basics}{pending}</> },
    { key: 'relations', label: words.relations, content: relations },
    { key: 'mappings', label: words.ledger, content: mappings },
    { key: 'audit', label: words.history, content: audit },
  ];
  return <Tabs defaultValue="properties" className="ont-preview-tabs">
    <TabsList aria-label={words.panorama}>
      {groups.map(group => <TabsTrigger key={group.key} value={group.key}
        onClick={event => event.currentTarget.focus()}>{group.label}</TabsTrigger>)}
    </TabsList>
    {groups.map(group => <TabsContent className="ont-panorama" key={group.key} value={group.key}>
      {group.content}
    </TabsContent>)}
  </Tabs>;
}
