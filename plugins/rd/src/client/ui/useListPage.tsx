import React, { useState } from 'react';
import { WorkbenchPagination } from '@soundworkbench/workbench-kit/patterns';

export function useListPage<T>(items: T[], label: string, filterKey: string, pageSize = 20) {
  const [page, setPage] = useState({ filterKey, offset: 0 });
  const last = Math.max(0, Math.ceil(items.length / pageSize) - 1) * pageSize;
  const offset = page.filterKey === filterKey ? Math.min(page.offset, last) : 0;
  if (page.filterKey !== filterKey || page.offset !== offset) setPage({ filterKey, offset });
  const end = offset + pageSize;
  return {
    rows: items.slice(offset, end),
    pagination: items.length > pageSize ? (
      <WorkbenchPagination label={label} previous="上一页" next="下一页"
        offset={offset} nextOffset={end < items.length ? end : null} pageSize={pageSize}
        onChange={offset => setPage({ filterKey, offset })} />
    ) : null,
  };
}
