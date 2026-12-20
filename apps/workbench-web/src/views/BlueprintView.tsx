import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  SystemBlueprintView,
  type BlueprintWorkbenchSpec,
} from '@soundworkbench/workbench-kit/blueprint';
import '@soundworkbench/workbench-kit/blueprint.css';
import type { BlueprintSummary } from '../../../../plugins/workbench-shell/src/shared/server-registry';
import { useAPIClient } from '../nocobase-compat';
import './BlueprintView.css';

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

function isBlueprintSummary(value: unknown): value is BlueprintSummary {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<BlueprintSummary>;
  return typeof candidate.id === 'string' && candidate.id.length > 0 && typeof candidate.name === 'string';
}

function isBlueprintSpec(value: unknown): value is BlueprintWorkbenchSpec {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<BlueprintWorkbenchSpec>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id.length > 0 &&
    typeof candidate.title === 'string' &&
    Array.isArray(candidate.nodes)
  );
}

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; items: BlueprintSummary[] }
  | { status: 'error'; message: string };

type DetailState =
  | { status: 'idle' }
  | { status: 'loading'; targetId: string }
  | { status: 'ready'; targetId: string; spec: BlueprintWorkbenchSpec }
  | { status: 'not_found'; targetId: string }
  | { status: 'error'; targetId: string; message: string };

export default function BlueprintView() {
  const apiClient = useAPIClient();
  const navigate = useNavigate();
  const { workbenchId: rawWorkbenchId } = useParams<{ workbenchId?: string }>();
  const requestedId = rawWorkbenchId?.trim() || null;

  const [listState, setListState] = useState<ListState>({ status: 'loading' });
  const [detailState, setDetailState] = useState<DetailState>({ status: 'idle' });
  const [reloadTick, setReloadTick] = useState(0);

  const retry = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setListState({ status: 'loading' });

    void apiClient
      .request<{ data?: unknown }>({
        url: 'workbenchShell:blueprintsList',
        method: 'get',
        skipNotify: true,
        signal: controller.signal,
        validateStatus: (status) => status === 404 || (status >= 200 && status < 300),
      })
      .then((res) => {
        if (!active || controller.signal.aborted) return;
        if (res.status === 404) {
          setListState({ status: 'ready', items: [] });
          return;
        }
        const raw = res.data?.data;
        const items = Array.isArray(raw) ? raw.filter(isBlueprintSummary) : [];
        setListState({ status: 'ready', items });
      })
      .catch((error) => {
        if (!active || controller.signal.aborted || isAbortError(error)) return;
        setListState({
          status: 'error',
          message: '系统蓝图清单加载失败，请检查网络连接后重试。',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiClient, reloadTick]);

  const summaries = listState.status === 'ready' ? listState.items : [];
  const activeId = requestedId ?? summaries[0]?.id ?? null;

  useEffect(() => {
    if (listState.status !== 'ready') return;
    if (!activeId) {
      setDetailState({ status: 'idle' });
      return;
    }

    const controller = new AbortController();
    let active = true;
    setDetailState({ status: 'loading', targetId: activeId });

    void apiClient
      .request<{ data?: unknown }>({
        url: 'workbenchShell:blueprintGet',
        method: 'get',
        params: { id: activeId },
        skipNotify: true,
        signal: controller.signal,
        validateStatus: (status) => status === 404 || (status >= 200 && status < 300),
      })
      .then((res) => {
        if (!active || controller.signal.aborted) return;
        if (res.status === 404) {
          setDetailState({ status: 'not_found', targetId: activeId });
          return;
        }
        const candidate = res.data?.data;
        if (!isBlueprintSpec(candidate)) {
          setDetailState({ status: 'not_found', targetId: activeId });
          return;
        }
        setDetailState({ status: 'ready', targetId: activeId, spec: candidate });
      })
      .catch((error) => {
        if (!active || controller.signal.aborted || isAbortError(error)) return;
        setDetailState({
          status: 'error',
          targetId: activeId,
          message: '工作台系统蓝图详情加载失败，请稍后重试。',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiClient, listState.status, activeId, reloadTick]);

  const handleSelectWorkbench = useCallback(
    (id: string) => {
      navigate(`/blueprint/${encodeURIComponent(id)}`);
    },
    [navigate],
  );

  return (
    <div className="sw-bp-page" data-sw-view="blueprint">
      {summaries.length > 1 && (
        <nav className="sw-bp-switcher-bar" aria-label="切换工作台蓝图">
          <span className="sw-bp-switcher-label">已注册工作台</span>
          <div className="sw-bp-switcher-group" role="group" aria-label="工作台蓝图列表">
            {summaries.map((item) => {
              const selected = item.id === activeId;
              const badgeText =
                item.needsEvidenceCount > 0
                  ? `待补证 ${item.needsEvidenceCount}`
                  : `${item.verifiedCount}/${item.leafCount}`;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="sw-bp-switcher-btn"
                  aria-pressed={selected}
                  data-bp-switch-id={item.id}
                  onClick={() => handleSelectWorkbench(item.id)}
                >
                  <span>{item.name}</span>
                  <span
                    className="sw-bp-switcher-badge"
                    data-tone={item.needsEvidenceCount > 0 ? 'warning' : 'normal'}
                  >
                    {badgeText}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {listState.status === 'loading' && (
        <div className="sw-bp-state-card" role="status" aria-busy="true">
          <h2 className="sw-bp-state-title">正在加载系统蓝图…</h2>
          <p className="sw-bp-state-desc">正在读取已注册工作台蓝图清单与验收状态汇总。</p>
        </div>
      )}

      {listState.status === 'error' && (
        <div className="sw-bp-state-card" role="alert">
          <h2 className="sw-bp-state-title">系统蓝图加载失败</h2>
          <p className="sw-bp-state-desc">{listState.message}</p>
          <button type="button" className="sw-bp-action-btn" onClick={retry}>
            重试
          </button>
        </div>
      )}

      {listState.status === 'ready' && summaries.length === 0 && !requestedId && (
        <div className="sw-bp-state-card" data-bp-empty="true">
          <h2 className="sw-bp-state-title">暂无已注册的系统蓝图</h2>
          <p className="sw-bp-state-desc">
            当前尚未有业务插件注册系统蓝图规范。业务工作台完成蓝图注册后，将自动在此展示业务全景、功能地图与系统架构。
          </p>
        </div>
      )}

      {listState.status === 'ready' && detailState.status === 'loading' && (
        <div className="sw-bp-state-card" role="status" aria-busy="true">
          <h2 className="sw-bp-state-title">正在加载工作台蓝图详情…</h2>
          <p className="sw-bp-state-desc">正在拉取所选工作台的业务全景与功能验收契约。</p>
        </div>
      )}

      {listState.status === 'ready' && detailState.status === 'not_found' && (
        <div className="sw-bp-state-card" data-bp-empty="true">
          <h2 className="sw-bp-state-title">
            {summaries.length === 0
              ? '暂无已注册的系统蓝图'
              : `未找到「${detailState.targetId}」的系统蓝图`}
          </h2>
          <p className="sw-bp-state-desc">
            {summaries.length === 0
              ? '当前尚未有业务插件注册系统蓝图规范，请待插件注册后再访问。'
              : '该工作台尚未注册系统蓝图或标识不存在，可切换至其他已注册工作台查看。'}
          </p>
          {summaries.length > 0 && (
            <button
              type="button"
              className="sw-bp-action-btn"
              onClick={() => handleSelectWorkbench(summaries[0]!.id)}
            >
              查看「{summaries[0]!.name}」蓝图
            </button>
          )}
        </div>
      )}

      {listState.status === 'ready' && detailState.status === 'error' && (
        <div className="sw-bp-state-card" role="alert">
          <h2 className="sw-bp-state-title">工作台蓝图加载失败</h2>
          <p className="sw-bp-state-desc">{detailState.message}</p>
          <button type="button" className="sw-bp-action-btn" onClick={retry}>
            重试
          </button>
        </div>
      )}

      {listState.status === 'ready' && detailState.status === 'ready' && (
        <SystemBlueprintView spec={detailState.spec} />
      )}
    </div>
  );
}
