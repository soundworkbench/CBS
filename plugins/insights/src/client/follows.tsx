import React from 'react';
import { followKey, followTypeLabels, followTypes, SOURCE_FOLLOW_PREFIX, type FollowTarget } from '../shared/reader';
import { errorMessage, InsightsRuntime, request, useRead } from './api';
import { ResultState } from './components';

interface Follows {
  items: FollowTarget[];
  recommendations: (FollowTarget & { group?: string })[];
}

export function FollowManager() {
  const api = React.useContext(InsightsRuntime)?.api;
  const [refresh, setRefresh] = React.useState(0);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [keyword, setKeyword] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const result = useRead<Follows>('listFollows', {}, refresh);
  const chosen = result.value?.recommendations.filter((item) => selected.has(followKey(item))) ?? [];

  async function change(values: object, done?: () => void) {
    if (!api || busy) return;
    setBusy(true);
    setError('');
    try {
      await request(api, 'batchFollow', 'post', values);
      done?.();
      setRefresh((value) => value + 1);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <div className="cry-ins-follow-manager">
    <ResultState {...result} error={error || result.error} />
    <section className="sw-card sw-form-card cry-ins-panel">
      <h2>已关注{result.value && ' · ' + result.value.items.length}</h2>
      {result.value?.items.length === 0 && <p>暂无关注。选择一家公司、主题或关键词开始。</p>}
      {followTypes.map((type) => {
        const items = result.value?.items.filter((item) => item.target_type === type);
        if (!items?.length) return null;
        return <div className="cry-ins-follow-group" key={type}>
          <h3>{followTypeLabels[type]}</h3>
          <ul>{items.map(({ target_type, target_key, label }) =>
            <li key={target_key}><span>{label}{target_key.startsWith(SOURCE_FOLLOW_PREFIX) && ' · 来源'}</span>
              <button data-slot="button" type="button" disabled={busy} aria-label={'取消关注 ' + label}
                onClick={() => void change({ remove: [{ target_type, target_key }] })}>取消关注</button>
            </li>)}</ul>
        </div>;
      })}
    </section>
    <section className="sw-card sw-form-card cry-ins-panel">
      <h2>推荐关注</h2>
      {result.value?.recommendations.length === 0 && <p>当前没有新的推荐关注。</p>}
      {followTypes.map((type) => {
        const items = result.value?.recommendations.filter((item) => item.target_type === type);
        if (!items?.length) return null;
        return <div className="cry-ins-follow-group" key={type}>
          <h3>{followTypeLabels[type]}</h3>
          <div className="sw-form-grid cry-ins-follow-options">{items.map((item) => {
            const key = followKey(item);
            return <label data-slot="label" key={key}><input className="sw-checkbox" type="checkbox" checked={selected.has(key)} disabled={busy}
              onChange={(event) => {
                const checked = event.target.checked;
                setSelected((value) => {
                  const next = new Set(value);
                  if (checked) next.add(key);
                  else next.delete(key);
                  return next;
                });
              }} />
              <span>{item.label}{item.group && <small>{item.group}</small>}</span>
            </label>;
          })}</div>
        </div>;
      })}
      <button data-slot="button" data-variant="default" className="cry-ins-primary" type="button" disabled={busy || !chosen.length}
        onClick={() => void change({
          add: chosen.map(({ target_type, target_key, label }) => ({ target_type, target_key, label })),
        }, () => setSelected(new Set()))}>批量关注{chosen.length > 0 && '（' + chosen.length + '）'}</button>
    </section>
    <form className="sw-card sw-form-card sw-form-grid cry-ins-panel" onSubmit={(event) => {
      event.preventDefault();
      const label = keyword.trim();
      if (!label || label.startsWith(SOURCE_FOLLOW_PREFIX)) {
        setError('请输入可用于匹配资讯的业务关键词。');
        return;
      }
      void change({ add: [{ target_type: 'keyword', target_key: label, label }] }, () => setKeyword(''));
    }}>
      <label data-slot="label">自定义关键词<input data-slot="input" value={keyword} onChange={(event) => setKeyword(event.target.value)}
        maxLength={100} placeholder="例如：声学检测" required /></label>
      <div className="sw-form-actions"><button data-slot="button" data-variant="default" className="cry-ins-primary" type="submit" disabled={busy || !keyword.trim()}>添加关键词</button></div>
    </form>
  </div>;
}
