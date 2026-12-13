import React from 'react';
import { Layers } from 'lucide-react';
import type { CategoryTreeResponse } from '../../shared/parametric-lib/index';
import {
  BORDER_SUBTLE,
  CARD_STYLE,
  TEXT_MUTED,
  TEXT_PRIMARY,
} from './parametricLibStyles';

export interface CategoryTreeProps {
  tree: CategoryTreeResponse | null;
  loading: boolean;
  selectedCategory: string;
  onSelectCategory: (categoryCode: string) => void;
}

export const CategoryTree: React.FC<CategoryTreeProps> = ({
  tree,
  loading,
  selectedCategory,
  onSelectCategory,
}) => (
  <aside aria-label="参数分类"
    data-testid="parametric-category-tree"
    style={{
      ...CARD_STYLE,
      padding: 12,
      gap: 10,
      maxHeight: 720,
      overflowY: 'auto',
    }}
  >
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderBottom: BORDER_SUBTLE,
        paddingBottom: 8,
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
        <Layers size={14} /> 器件分类目录
      </span>
      <span style={{ fontSize: 11, color: TEXT_MUTED }}>{tree?.total_categories ?? 20} 类</span>
    </div>

    {loading && !tree ? (
      <div style={{ fontSize: 12, color: TEXT_MUTED }}>加载分类树…</div>
    ) : (
      tree?.groups.map((grp) => (
        <div key={grp.parent_group} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: TEXT_MUTED, padding: '2px 4px' }}>
            {grp.group_label}
          </div>
          {grp.categories.map((cat) => {
            const isSelected = cat.category_code === selectedCategory;
            return (
              <button
                key={cat.category_code}
                type="button"
                data-testid={`cat-node-${cat.category_code}`}
                onClick={() => onSelectCategory(cat.category_code)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                  textAlign: 'left',
                  padding: '6px 8px',
                  borderRadius: 7,
                  border: isSelected ? '1px solid var(--cs-text-heading)' : '1px solid transparent',
                  backgroundColor: isSelected ? 'var(--cs-text-heading)' : 'transparent',
                  color: isSelected ? 'var(--cs-on-brand)' : TEXT_PRIMARY,
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                <span>{cat.category_name}</span>
                <span style={{ fontSize: 11, opacity: isSelected ? 0.85 : 0.65 }}>
                  {cat.part_count}
                </span>
              </button>
            );
          })}
        </div>
      ))
    )}
  </aside>
);

export { CategoryTree as ParametricCategorySidebar };
