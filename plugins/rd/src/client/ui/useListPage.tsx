import React, { useEffect, useState } from 'react';
import { WorkbenchPagination } from '@soundworkbench/workbench-kit/patterns';

export type ListPage = { filterKey: string; offset: number };

export function useListPage<T>(items: T[], label: string, filterKey: string, pageSize = 20,
  controlled?: { page?: ListPage; onChange: (page: ListPage) => void }) {
  const [localPage, setLocalPage] = useState({ filterKey, offset: 0 });
  const page = controlled?.page ?? localPage;
  const setPage = controlled?.onChange ?? setLocalPage;
  const last = Math.max(0, Math.ceil(items.length / pageSize) - 1) * pageSize;
  const offset = page.filterKey === filterKey ? Math.min(page.offset, last) : 0;
  useEffect(() => {
    if (page.filterKey !== filterKey || page.offset !== offset) setPage({ filterKey, offset });
  }, [page, filterKey, offset, setPage]);
  const end = offset + pageSize;
  return {
    rows: items.slice(offset, end),
    offset,
    pagination: items.length > pageSize ? (
      <WorkbenchPagination label={label} previous="上一页" next="下一页"
        offset={offset} nextOffset={end < items.length ? end : null} pageSize={pageSize}
        onChange={nextOffset => setPage({ filterKey, offset: nextOffset })} />
    ) : null,
  };
}
