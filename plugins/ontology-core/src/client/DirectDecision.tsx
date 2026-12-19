import React, { useState } from 'react';
import { Button, Input, Label, Select } from '@soundworkbench/workbench-kit/patterns';
import { ENTITY_TYPES, isProjectionType, type Conflict, type Crosswalk, type EntityType, type DirectoryEntity, type Page } from '../contracts';
import type { WorkbenchApi } from './host-api';
import { ontologyWords } from './i18n';
import { ReadFailure, useResource } from './resources';

export type Decision = { reason: string } & (
  | { action: 'merge_into_entity'; urn: string; target_entity_id: string; entity_type: EntityType }
  | { action: 'create_master_entity'; urn: string; entity: { canonical_code: string; display_name: string; entity_type: EntityType } }
  | { action: 'ignore_false_positive' }
);

async function candidateMappings(api: WorkbenchApi, input: object) {
  const urns = Object.values(input) as string[];
  const pages = await Promise.all(urns.map(urn => api.call<Page<Crosswalk>>('listCrosswalk', { urn })));
  return pages.flatMap(page => page.items).filter(item => urns.includes(item.urn));
}

export function DirectDecision({ api, row, chinese, disabled, submit }: {
  api: WorkbenchApi; row: Conflict; chinese: boolean; disabled: boolean; submit(decision: Decision): void;
}) {
  const words = ontologyWords(chinese);
  const [refresh, setRefresh] = useState(0);
  const [keyword, setKeyword] = useState('');
  const [choice, setChoice] = useState('');
  const [source, setSource] = useState(row.candidate_b_urn);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const type = ENTITY_TYPES.find(value => value === row.entity_type);
  const mappings = useResource(api, 'candidateMappings', { a: row.candidate_a_urn, b: row.candidate_b_urn },
    refresh, chinese, candidateMappings);
  // The ingestor sorts the pair. Either side can be the unmapped source.
  const unlinked = [row.candidate_a_urn, row.candidate_b_urn].filter(urn => !mappings?.data?.some(item => item.urn === urn));
  const urn = unlinked.length === 1 ? unlinked[0]! : source;
  const existing = mappings?.data?.find(item => item.entity_type === type);
  const targets = useResource<Page<DirectoryEntity>>(api, 'listEntities', type && mappings?.data && unlinked.length && !existing
    ? { entity_type: type, ...(keyword.trim() && { keyword: keyword.trim() }) } : null, refresh, chinese);
  const target = existing?.entity_id || targets?.data?.items.find(item => item.entity_id === choice)?.entity_id;
  const failure = mappings?.error ? mappings : targets?.error ? targets : undefined;
  const locked = disabled || !mappings?.data || !unlinked.length || !type;
  return <section className="ont-section ont-decision">
    <h3>{words.direct}</h3>
    <Label>{words.reason}<Input disabled={disabled} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></Label>
    {failure && <ReadFailure result={failure} retry={() => setRefresh(value => value + 1)} chinese={chinese} />}
    {mappings?.data && unlinked.length > 0 && <div>
      <p className="ont-muted">{words.incoming}</p>
      {unlinked.length === 1 ? <code>{urn}</code> :
        <Select label={words.incoming} value={source} disabled={disabled} onValueChange={setSource}
          options={unlinked.map(value => ({ value, label: value }))} />}
    </div>}
    {existing ? <p>{words.target} · {existing.urn} · {existing.entity_id}</p> :
      <div className="ont-results">
        <Input disabled={locked} aria-label={words.mergeSearch} placeholder={words.mergeSearch} maxLength={250} value={keyword}
          onChange={event => { setKeyword(event.target.value); setChoice(''); }} />
        <Select label={words.target} disabled={locked || !targets?.data} value={choice} onValueChange={setChoice}
          options={[{ value: '', label: words.chooseTarget }, ...(targets?.data?.items ?? []).map(item =>
            ({ value: item.entity_id, label: item.display_name + ' · ' + item.canonical_code }))]} />
      </div>}
    <Button disabled={locked || !target} onClick={() => type && target && submit({
      action: 'merge_into_entity', target_entity_id: target, entity_type: type, urn, reason: reason.trim() || words.merge,
    })}>{words.merge}</Button>
    {!isProjectionType(row.entity_type) && <>
      <div className="ont-facets">
        <Input aria-label={words.code} placeholder={words.code} value={code} maxLength={180} disabled={locked}
          onChange={event => setCode(event.target.value)} />
        <Input aria-label={words.name} placeholder={words.name} value={name} maxLength={250} disabled={locked}
          onChange={event => setName(event.target.value)} />
      </div>
      <Button variant="outline" disabled={locked || !code.trim() || !name.trim()} onClick={() => type && submit({
        action: 'create_master_entity', entity: { canonical_code: code.trim(), display_name: name.trim(), entity_type: type },
        urn, reason: reason.trim() || words.create,
      })}>{words.create}</Button>
    </>}
    <Button variant="outline" disabled={disabled} onClick={() => submit({
      action: 'ignore_false_positive', reason: reason.trim() || words.ignore,
    })}>{words.ignore}</Button>
  </section>;
}
