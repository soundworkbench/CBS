import React from 'react';
import { Alert, Button, EmptyState, Skeleton } from '@soundworkbench/workbench-kit';
import type { ReadPhase } from '../lib/read-recovery.js';

export function LoginScreen() {
  return <EmptyState title="请先登录" action={
    <a href="/signin" data-slot="button" data-variant="outline">登录后查看经营工作台</a>
  } />;
}

export function Loading({ message = '正在验证登录状态…' }: { message?: string }) {
  return <div role="status" aria-busy="true" aria-label={message}><Skeleton /><Skeleton /><Skeleton /></div>;
}

export function ReadStatus({ phase, retry, session }: {
  phase: ReadPhase; retry(): void; session?: boolean;
}) {
  if (phase === 'forbidden') return <Alert>无权查看此内容</Alert>;
  if (phase === 'canceled') return <Button variant="outline" onClick={retry}>重新加载</Button>;
  if (phase === 'failed') return <Alert variant="destructive" onRetry={retry} retryLabel={session ? '重新验证' : '重试'}>
    {session ? '无法验证登录状态，请检查网络连接。' : '数据读取失败，请检查网络连接后重试。'}
  </Alert>;
  return <Loading message={session ? undefined : '正在加载模块…'} />;
}
