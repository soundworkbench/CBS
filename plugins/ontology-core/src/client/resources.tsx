import React, { useEffect, useState } from 'react';
import { WorkbenchDataTable, WorkbenchError, WorkbenchForbidden } from '@soundworkbench/workbench-kit/patterns';
import organization from '../../../../org/default/organization.json';
import type { AuditEntry } from '../contracts';
import { formatAuditSummary, ontologyWords } from './i18n';
import { requestError, type WorkbenchApi } from './host-api';

const defaultInChinese = organization.locale === 'zh-CN';
type OntologyWords = ReturnType<typeof ontologyWords>;

export function failureMessage(error: unknown, chinese: boolean, words: OntologyWords) {
  const failure = requestError(error);
  return { ...failure, message: chinese ? words.requestFailed : failure.message };
}

export function useResource<T>(api: WorkbenchApi, action: string, query: object | null, refresh = 0, chinese = defaultInChinese,
  load?: (api: WorkbenchApi, input: object) => Promise<T>) {
  const [result, setResult] = useState<{ api: WorkbenchApi; key: string; data?: T; status?: number; error?: string }>();
  const input = query === null ? null : JSON.stringify(query);
  const key = action + ':' + refresh + ':' + input;
  useEffect(() => {
    if (input === null) {
      setResult(undefined);
      return;
    }
    const viewer = api.viewer?.();
    let current = true;
    const active = () => current && viewer?.isCurrent() !== false;
    const request = load ? load(api, JSON.parse(input)) : api.call<T>(action, JSON.parse(input));
    request.then(
      (data) => { if (active()) setResult({ api, key, data }); },
      (error: unknown) => {
        // A cancelled transport is retryable while this view still owns the request.
        if (!active()) return;
        const failure = failureMessage(error, chinese, ontologyWords(chinese));
        setResult({ api, key, status: failure.status, error: failure.message });
      },
    );
    return () => { current = false; };
  }, [api, action, input, key, chinese, load]);
  if (input === null) return;
  if (result?.api === api && result.key === key) return result;
  const data = api.peek?.<T>(action, input);
  return data === undefined ? undefined : { key, data, error: undefined, status: undefined };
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
        ? new Date(String(entry.decision_trace_json.occurred_at)).toLocaleString(zh ? 'zh-CN' : 'en-US') : '—' },
    ]} />;
}

export function ReadFailure({ result, retry, chinese }: { result: { status?: number; error?: string }; retry(): void; chinese: boolean }) {
  if (!result.error) return null;
  return result.status === 403 ? <WorkbenchForbidden message={result.error} /> :
    <WorkbenchError message={result.error} onRetry={retry} retryLabel={chinese ? '重试' : 'Retry'} />;
}
