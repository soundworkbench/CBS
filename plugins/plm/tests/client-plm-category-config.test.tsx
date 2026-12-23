// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigCenter } from '../src/client/admin-config/ConfigCenter';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { CategoryTree } from '../src/client/parametric-lib/ParametricCategorySidebar';
import { PartParametricForm } from '../src/client/parametric-lib/PartParametricForm';
import type { ParametricLibApiClient } from '../src/client/parametric-lib/parametricLibApi';
import { defaults } from '../src/server/admin-config/runtime';
import type { CategoryTreeResponse, ParamTemplateRecord } from '../src/shared/parametric-lib/index';

afterEach(() => {
  cleanup();
  setAccessControlApiClient(null);
});

const SAMPLE_CATEGORIES = [
  {
    id: 1,
    code: 'electronics',
    name: '电子元器件',
    parent_code: null,
    node_kind: 'sap_group',
    sap_product_types_json: ['9005'],
    parse_rules_json: [],
    is_mechanical: false,
    is_enabled: true,
    sort_order: 10,
    lock_version: 1,
  },
  {
    id: 2,
    code: 'electronics_passive',
    name: '被动元件',
    parent_code: 'electronics',
    node_kind: 'subgroup',
    sap_product_types_json: [],
    parse_rules_json: [],
    is_mechanical: false,
    is_enabled: true,
    sort_order: 20,
    lock_version: 1,
  },
  {
    id: 3,
    code: 'resistor_smd',
    name: '贴片电阻',
    parent_code: 'electronics_passive',
    node_kind: 'leaf_category',
    sap_product_types_json: [],
    parse_rules_json: [{ pattern: '电阻|resistor', priority: 60 }],
    is_mechanical: false,
    is_enabled: true,
    sort_order: 30,
    lock_version: 2,
  },
  {
    id: 4,
    code: 'capacitor_mlcc',
    name: '贴片电容 MLCC',
    parent_code: 'electronics_passive',
    node_kind: 'leaf_category',
    sap_product_types_json: [],
    parse_rules_json: [{ pattern: '电容|mlcc', priority: 80 }],
    is_mechanical: false,
    is_enabled: false,
    sort_order: 40,
    lock_version: 3,
  },
];

const SAMPLE_TEMPLATES: ParamTemplateRecord[] = [
  {
    id: 11,
    category_code: 'resistor_smd',
    category_name: '贴片电阻',
    parent_group: 'electronics_passive',
    param_key: 'resistance',
    param_label: '阻值',
    data_type: 'number_si',
    base_unit: 'Ω',
    display_units_json: ['Ω', 'kΩ', 'MΩ'],
    enum_options_json: [],
    external_aliases_json: ['Resistance'],
    is_required: true,
    is_enabled: true,
    sort_order: 10,
    lock_version: 4,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  },
];

describe('PlmCategoryConfigPanel in ConfigCenter', () => {
  it('switches to the 4th tab 物料分类, loads the category tree, and edits/creates/reorders categories', async () => {
    const request = vi.fn(async (req: { url: string; method?: string; data?: any }) => {
      if (req.url === 'plmWorkbench:adminConfigList') {
        return { data: { settings: defaults(), versions: {}, counts: {}, history: [] } };
      }
      if (req.url === 'plmWorkbench:parametricCategoryList') {
        return { data: { categories: SAMPLE_CATEGORIES, templates: SAMPLE_TEMPLATES } };
      }
      if (req.url === 'plmWorkbench:parametricCategoryUpsert') {
        return { data: { ...req.data, lock_version: (req.data.expected_lock_version ?? 0) + 1 } };
      }
      if (req.url === 'plmWorkbench:parametricCategoryReorder') {
        return { data: { categories: SAMPLE_CATEGORIES } };
      }
      return { data: {} };
    });

    setAccessControlApiClient({ request } as any);
    render(<ConfigCenter />);

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      '台账列配置',
      '下拉字典',
      '变更回退',
      '物料分类',
      '研发治理',
      '策略矩阵',
    ]);

    fireEvent.click(screen.getByRole('tab', { name: '物料分类' }));
    const tree = await screen.findByTestId('rd-plm-cat-tree');
    expect(within(tree).getByText('电子元器件')).toBeTruthy();
    expect(within(tree).getByText('被动元件')).toBeTruthy();
    expect(within(tree).getByText('贴片电阻')).toBeTruthy();
    expect(within(tree).getByText('贴片电容 MLCC')).toBeTruthy();

    // Edit selected leaf category (resistor_smd is auto-selected as first leaf)
    const nameInput = screen.getByLabelText('分类中文名') as HTMLInputElement;
    expect(nameInput.value).toBe('贴片电阻');
    expect((screen.getByLabelText('分类编码') as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(nameInput, { target: { value: '贴片电阻 SMD' } });
    fireEvent.click(screen.getByRole('button', { name: /保存分类/ }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:parametricCategoryUpsert',
          method: 'POST',
          data: expect.objectContaining({
            code: 'resistor_smd',
            name: '贴片电阻 SMD',
            node_kind: 'leaf_category',
            parent_code: 'electronics_passive',
            expected_lock_version: 2,
          }),
        }),
      ),
    );

    // Reorder resistor_smd down (swaps with capacitor_mlcc)
    fireEvent.click(screen.getByLabelText('下移贴片电阻'));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:parametricCategoryReorder',
          method: 'POST',
          data: {
            items: [
              { code: 'resistor_smd', sort_order: 40, expected_lock_version: 2 },
              { code: 'capacitor_mlcc', sort_order: 30, expected_lock_version: 3 },
            ],
          },
        }),
      ),
    );

    // Create a new category
    fireEvent.click(screen.getByRole('button', { name: /新增分类/ }));
    const codeInput = screen.getByLabelText('分类编码') as HTMLInputElement;
    expect(codeInput.disabled).toBe(false);
    fireEvent.change(codeInput, { target: { value: 'resistor_array' } });
    fireEvent.change(screen.getByLabelText('分类中文名'), { target: { value: '排阻' } });
    fireEvent.click(screen.getByRole('button', { name: /创建分类/ }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:parametricCategoryUpsert',
          method: 'POST',
          data: expect.objectContaining({
            code: 'resistor_array',
            name: '排阻',
            node_kind: 'leaf_category',
            expected_lock_version: 0,
          }),
        }),
      ),
    );
  });

  it('adds and toggles parameter templates and runs parse rule trial preview', async () => {
    const request = vi.fn(async (req: { url: string; method?: string; data?: any }) => {
      if (req.url === 'plmWorkbench:adminConfigList') {
        return { data: { settings: defaults(), versions: {}, counts: {}, history: [] } };
      }
      if (req.url === 'plmWorkbench:parametricCategoryList') {
        return { data: { categories: SAMPLE_CATEGORIES, templates: SAMPLE_TEMPLATES } };
      }
      if (req.url === 'plmWorkbench:parametricTemplateUpsert') {
        return { data: { ...req.data, lock_version: (req.data.expected_lock_version ?? 0) + 1 } };
      }
      if (req.url === 'plmWorkbench:parametricParseRuleTest') {
        return { data: { matched: true } };
      }
      if (req.url === 'plmWorkbench:parametricPartAutoParse') {
        return {
          data: {
            category_code: 'resistor_smd',
            category_name: '贴片电阻',
            mfr: 'YAGEO',
            mpn: 'RC0603FR-0710KL',
            confidence: 0.95,
            params: [
              {
                param_key: 'resistance',
                raw_display_value: '10kΩ',
                numeric_base_value: 10000,
                unit: 'Ω',
                confidence: 0.95,
              },
            ],
            unparsed_tokens: [],
          },
        };
      }
      return { data: {} };
    });

    setAccessControlApiClient({ request } as any);
    render(<ConfigCenter />);
    fireEvent.click(await screen.findByRole('tab', { name: '物料分类' }));
    await screen.findByText('阻值');

    // Add a new parameter template
    fireEvent.click(screen.getByRole('button', { name: /新增参数/ }));
    fireEvent.change(screen.getByLabelText('参数键'), { target: { value: 'tolerance' } });
    fireEvent.change(screen.getByLabelText('参数名称'), { target: { value: '精度' } });
    fireEvent.change(screen.getByLabelText('基础单位'), { target: { value: '%' } });
    fireEvent.change(screen.getByLabelText('展示单位'), { target: { value: '%' } });
    fireEvent.click(screen.getByRole('button', { name: /保存参数/ }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:parametricTemplateUpsert',
          method: 'POST',
          data: expect.objectContaining({
            category_code: 'resistor_smd',
            param_key: 'tolerance',
            param_label: '精度',
            data_type: 'number_si',
            base_unit: '%',
            display_units_json: ['%'],
            expected_lock_version: 0,
          }),
        }),
      ),
    );

    // Soft-disable existing resistance template
    const tplSection = screen.getByLabelText('参数模板配置');
    expect(within(tplSection).getByRole('columnheader', { name: '单位' })).toBeTruthy();
    expect(within(tplSection).getByRole('columnheader', { name: '选项' })).toBeTruthy();
    fireEvent.click(within(tplSection).getByRole('button', { name: '停用' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:parametricTemplateUpsert',
          method: 'POST',
          data: {
            category_code: 'resistor_smd',
            param_key: 'resistance',
            is_enabled: false,
            expected_lock_version: 4,
          },
        }),
      ),
    );

    // Run parse rule test
    fireEvent.change(screen.getByLabelText('试跑料名文本'), {
      target: { value: '贴片电阻 10kΩ 0603 1% YAGEO' },
    });
    fireEvent.click(screen.getByRole('button', { name: /试跑识别/ }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:parametricParseRuleTest',
          method: 'POST',
          data: {
            text: '贴片电阻 10kΩ 0603 1% YAGEO',
            parse_rules_json: [{ pattern: '电阻|resistor', priority: 60 }],
          },
        }),
      ),
    );

    const resultBox = await screen.findByTestId('parse-rule-test-result');
    expect(resultBox.textContent).toContain('命中规则');
    expect(resultBox.textContent).toContain('贴片电阻');
    expect(resultBox.textContent).toContain('resistance: 10kΩ');
  });
});

describe('Dynamic category count without hardcoded 20', () => {
  it('renders PartParametricForm label from tree.total_categories without hardcoding 20', async () => {
    const mockTree: CategoryTreeResponse = {
      groups: [
        {
          parent_group: 'electronics_passive',
          group_label: '被动元件',
          categories: [
            {
              category_code: 'resistor_smd',
              category_name: '贴片电阻',
              parent_group: 'electronics_passive',
              template_count: 1,
              part_count: 5,
            },
          ],
        },
      ],
      total_categories: 24,
      total_templates: 80,
    };
    const api: ParametricLibApiClient = {
      getCategoryTree: vi.fn(async () => mockTree),
      listTemplates: vi.fn(async () => ({ category_code: 'resistor_smd', templates: SAMPLE_TEMPLATES })),
      getPartParams: vi.fn(async () => ({
        sap_code: '100001',
        part_name: '贴片电阻 10k',
        part_spec: '0603',
        reuse_grade: '优选',
        lifecycle: '已发布',
        category_code: 'resistor_smd',
        templates: SAMPLE_TEMPLATES,
        params: [],
      })),
      savePartParams: vi.fn(),
      autoParsePart: vi.fn(),
      searchParts: vi.fn(),
      batchAutoParse: vi.fn(),
      lookupExternalCatalog: vi.fn(),
    };

    render(<PartParametricForm sapCode="100001" api={api} />);
    expect(screen.queryByText(/20 类/)).toBeNull();
    expect(await screen.findByText('参数分类模板（24 类）')).toBeTruthy();
  });

  it('renders CategoryTree count dynamically and does not fall back to 20 when tree is null', () => {
    const { rerender } = render(
      <CategoryTree tree={null} loading={true} selectedCategory="" onSelectCategory={() => {}} />,
    );
    expect(screen.getByTestId('parametric-category-total').textContent).toBe('—');
    expect(screen.queryByText(/20 类/)).toBeNull();

    rerender(
      <CategoryTree
        tree={{
          groups: [
            {
              parent_group: 'custom_group',
              group_label: '定制大类',
              categories: [
                {
                  category_code: 'custom_leaf',
                  category_name: '定制细类',
                  parent_group: 'custom_group',
                  template_count: 2,
                  part_count: 3,
                },
              ],
            },
          ],
          total_categories: 27,
          total_templates: 10,
        }}
        loading={false}
        selectedCategory="custom_leaf"
        onSelectCategory={() => {}}
      />,
    );
    expect(screen.getByTestId('parametric-category-total').textContent).toBe('27 类');
    expect(screen.getByText('定制大类')).toBeTruthy();
    expect(screen.getByText('定制细类')).toBeTruthy();
  });
});
