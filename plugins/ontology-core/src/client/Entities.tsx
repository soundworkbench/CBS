import React, { useState } from 'react';
import {
  Badge, Button, Input, Select, WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchLoading,
  WorkbenchPagination, WorkbenchStatCard, WorkbenchStatGrid,
} from '@soundworkbench/workbench-kit/patterns';
import { Database, GitBranch, Inbox, RefreshCw } from 'lucide-react';
import { ENTITY_TYPES, type Entity360, type EntityRelation, type OntologyEntity, type Page, type SyncRun } from '../contracts';
import type { WorkbenchApi } from './host-api';
import { directoryQuery, pendingCount } from './adapters';
import { formatEntityType, formatTerm, ontologyWords, stateLabels } from './i18n';
import { AuditRows, ReadFailure, useResource } from './resources';

type EntityProps = {
  api: WorkbenchApi; chinese: boolean; refresh: number; retry(): void; open(id: string): void;
};

export function EntityDirectory({ api, chinese, refresh, retry, open }: EntityProps) {
  const words = ontologyWords(chinese);
  const [filters, setFilters] = useState({ keyword: '', entity_type: '', owner_line: '', status: '' });
  const [offset, setOffset] = useState(0);
  function change(key: keyof typeof filters, value: string) {
    setOffset(0);
    setFilters(previous => ({ ...previous, [key]: value }));
  }
  const active = Object.entries(filters).flatMap(([key, value]) => value.trim() ? [[key, value.trim()]] : []);
  const page = useResource<Page<OntologyEntity>>(api, 'listEntities',
    { ...directoryQuery, offset, ...Object.fromEntries(active) }, refresh, chinese);
  const overall = useResource<Page<OntologyEntity>>(api, 'listEntities',
    active.length ? { limit: 1, include_total: true } : null, refresh, chinese);
  const pending = useResource(api, 'pendingCount', {}, refresh, chinese, pendingCount);
  const mappings = useResource<Page<unknown>>(api, 'listCrosswalk', { limit: 1, include_total: true }, refresh, chinese);
  const sync = useResource<Page<SyncRun>>(api, 'listSyncRuns', { limit: 1 }, refresh, chinese);
  const syncItems = Array.isArray(sync?.data?.items) ? sync.data.items : null;
  const latest = syncItems?.[0];
  const entityItems = Array.isArray(page?.data?.items) ? page.data.items : null;
  const failure = [overall, pending, mappings, sync].find(result => result?.error);
  const total = (active.length ? overall : page)?.data?.total;
  return <>
    <WorkbenchStatGrid>
      <WorkbenchStatCard icon={Database} value={total ?? '—'} label={words.entityCount} />
      <WorkbenchStatCard icon={Inbox} value={pending?.data ?? '—'} label={words.pending} />
      <WorkbenchStatCard icon={GitBranch} value={mappings?.data?.total ?? '—'} label={words.mappings} />
      <WorkbenchStatCard icon={RefreshCw} label={words.latestSync}
        value={latest ? formatTerm(latest.status, chinese) : syncItems ? words.noSync : '—'}
        description={latest && <>{latest.source_system} · {new Date(latest.started_at).toLocaleString(chinese ? 'zh-CN' : 'en-US')}</>} />
    </WorkbenchStatGrid>
    {failure && <ReadFailure result={failure} retry={retry} chinese={chinese} />}
    <section className="sw-card border-border ont-results ont-directory" aria-label={words.directory}>
      <WorkbenchDataTableToolbar search={{
        'aria-label': words.findEntity, placeholder: words.findEntity, value: filters.keyword, maxLength: 250,
        onChange: event => change('keyword', event.target.value),
      }} filters={<div className="ont-facets">
        <Select label={words.entityType} value={filters.entity_type} onValueChange={value => change('entity_type', value)}
          options={[{ value: '', label: words.entityType }, ...ENTITY_TYPES.map(value => ({ value, label: formatEntityType(value, chinese) }))]} />
        <Input aria-label={words.owner} placeholder={words.owner} maxLength={180} value={filters.owner_line}
          onChange={event => change('owner_line', event.target.value)} />
        <Select label={words.state} value={filters.status} onValueChange={value => change('status', value)}
          options={[{ value: '', label: words.allStates }, ...['active', 'inactive', 'draft', 'archived'].map(value =>
            ({ value, label: formatTerm(value, chinese) }))]} />
      </div>} actions={<Button variant="outline" onClick={retry}><RefreshCw size={16} aria-hidden />{words.refresh}</Button>} />
      {!page && <WorkbenchLoading message={words.loading} />}
      {page?.error && <ReadFailure result={page} retry={retry} chinese={chinese} />}
      {entityItems && <div onClick={event => {
        const id = (event.target as HTMLElement).closest('tr')?.querySelector<HTMLElement>('[data-entity]')?.dataset.entity;
        if (id) open(id);
      }}>
        <WorkbenchDataTable rows={entityItems} rowKey={row => row.entity_id} label={words.directory} empty={words.noEntities}
          pagination={<div className="ont-subheading">
            <span>{words.total} {page?.data?.total ?? entityItems.length}</span>
            <WorkbenchPagination label={words.pager} previous={words.previous} next={words.next}
              offset={offset} pageSize={30} nextOffset={page?.data?.nextOffset ?? null} onChange={setOffset} />
          </div>} columns={[
            { key: 'name', header: words.name, cell: row =>
              <button type="button" data-entity={row.entity_id} className="ont-row-button"><strong>{row.display_name}</strong></button> },
            { key: 'code', header: words.code, cell: row => <code>{row.canonical_code}</code> },
            { key: 'type', header: words.entityType, cell: row => formatEntityType(row.entity_type, chinese) },
            { key: 'owner', header: words.owner, cell: row => row.owner_line || '—' },
            { key: 'status', header: words.state, cell: row => <Badge>{formatTerm(row.status, chinese)}</Badge> },
          ]} />
      </div>}
    </section>
  </>;
}

function Relations({ edges, incoming, chinese, open }: Pick<EntityProps, 'open' | 'chinese'> & {
  edges: EntityRelation[]; incoming: boolean;
}) {
  const words = ontologyWords(chinese);
  const groups = new Map<string, EntityRelation[]>();
  for (const edge of edges) {
    const group = groups.get(edge.relation_type) ?? [];
    group.push(edge);
    groups.set(edge.relation_type, group);
  }
  return <section className="sw-card border-border ont-results">
    <h2>{incoming ? words.upstream : words.downstream}</h2>
    {!groups.size && <p className="ont-muted">{words.noRelations}</p>}
    <dl className="ont-properties">{Array.from(groups, ([type, links]) => <div key={type}>
      <dt>{formatTerm(type, chinese)}</dt>
      {links.map(edge => {
        const id = incoming ? edge.from_entity_id : edge.to_entity_id;
        return <dd key={edge.id}><button className="ont-row-button" type="button" onClick={() => open(id)}>
          <strong>{id}</strong></button></dd>;
      })}
    </div>)}</dl>
  </section>;
}

export function EntityPanorama({ api, id, chinese, open, queue, retry, refresh }: EntityProps & { id: string; queue(): void }) {
  const words = ontologyWords(chinese);
  const detail = useResource<Entity360>(api, 'getEntity360', { entity_id: id }, refresh, chinese);
  if (detail?.error) return <ReadFailure result={detail} retry={retry} chinese={chinese} />;
  if (!detail?.data) return <WorkbenchLoading message={words.loading} />;
  const { entity, crosswalks, incoming_relations, outgoing_relations, open_conflicts, recent_audit } = detail.data;
  const period = (from: string, to: string | null) => <><time>{from}</time> → <time>{to ?? words.ongoing}</time></>;
  return <div className="ont-panorama">
    <section className="sw-card border-border ont-results">
      <div className="ont-subheading"><h2>{entity.display_name}</h2><Badge>{formatTerm(entity.status, chinese)}</Badge></div>
      <p><code>{entity.canonical_code}</code> · {formatEntityType(entity.entity_type, chinese)} · {entity.owner_line || words.noOwner}</p>
      <h3>{words.basics}</h3>
      <dl className="ont-properties">
        <div><dt>{words.entity} · {words.version} {entity.lock_version}</dt><dd>{entity.entity_id}</dd></div>
        <div><dt>{words.valid}</dt><dd>{period(entity.valid_at, entity.invalid_at)}</dd></div>
        <div><dt>{words.recorded}</dt><dd>{period(entity.created_at, entity.expired_at)}</dd></div>
        {Object.entries(entity.attrs_json).map(([key, value]) => <div key={key}>
          <dt>{key}</dt><dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
        </div>)}
      </dl>
    </section>
    <section className="sw-card border-border ont-results">
      <h2>{words.crosswalk}</h2>
      <WorkbenchDataTable label={words.crosswalk} rows={crosswalks} rowKey={row => row.id} pagination={null}
        empty={words.noIdentities} columns={[
          { key: 'urn', header: words.logicalUrn, cell: row => row.urn },
          { key: 'source', header: words.source, cell: row => row.source_system },
          { key: 'native', header: words.nativeId, cell: row => row.native_id },
          { key: 'primary', header: words.identity, cell: row => <Badge variant={row.is_primary ? 'default' : 'outline'}>
            {row.is_primary ? words.primary : words.alias}</Badge> },
        ]} />
    </section>
    <Relations edges={incoming_relations} incoming chinese={chinese} open={open} />
    <Relations edges={outgoing_relations} incoming={false} chinese={chinese} open={open} />
    <section className="sw-card border-border ont-results">
      <div className="ont-subheading"><h2>{words.pending}</h2><Button variant="outline" onClick={queue}>{words.conflicts}</Button></div>
      {open_conflicts.length === 0 && <p className="ont-muted">{words.noConflicts}</p>}
      {open_conflicts.map(row => <p key={row.id}><Badge>{stateLabels(chinese)[row.state]}</Badge> {row.candidate_a_urn} ↔ {row.candidate_b_urn}</p>)}
    </section>
    <section className="sw-card border-border ont-results">
      <h2>{words.recent}</h2>
      <AuditRows items={recent_audit} zh={chinese} />
    </section>
  </div>;
}
