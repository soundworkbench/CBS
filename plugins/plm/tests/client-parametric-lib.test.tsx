// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BatchAutoParseResponse,
  CategoryTreeResponse,
  ParamTemplateRecord,
  ParametricSearchResponse,
} from '../src/shared/parametric-lib/index';
import {
  ParametricSearchPanel,
  PartParametricForm,
  type ParametricLibApiClient,
} from '../src/client/parametric-lib/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

function setNativeValue(
  element: HTMLInputElement,
  value: string,
) {
  act(() => {
    const proto = HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    descriptor?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function assertNoColoredBorderLeft(el: HTMLElement) {
  const all = el.querySelectorAll<HTMLElement>('*');
  for (const node of all) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle, 'DOM inline style must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

const RESISTOR_TEMPLATES: ParamTemplateRecord[] = [
  {
    id: 1,
    category_code: 'resistor_smd',
    category_name: '贴片电阻',
    parent_group: 'passive',
    param_key: 'resistance_ohm',
    param_label: '标称阻值',
    data_type: 'number_si',
    base_unit: 'Ω',
    display_units_json: ['Ω', 'kΩ', 'MΩ'],
    enum_options_json: [],
    is_required: true,
    sort_order: 10,
    lock_version: 1,
    created_at: '',
    updated_at: '',
  },
  {
    id: 2,
    category_code: 'resistor_smd',
    category_name: '贴片电阻',
    parent_group: 'passive',
    param_key: 'tolerance_pct',
    param_label: '阻值精度',
    data_type: 'number_si',
    base_unit: '%',
    display_units_json: ['%'],
    enum_options_json: [],
    is_required: false,
    sort_order: 20,
    lock_version: 1,
    created_at: '',
    updated_at: '',
  },
  {
    id: 3,
    category_code: 'resistor_smd',
    category_name: '贴片电阻',
    parent_group: 'passive',
    param_key: 'power_w',
    param_label: '额定功率',
    data_type: 'number_si',
    base_unit: 'W',
    display_units_json: ['mW', 'W'],
    enum_options_json: [],
    is_required: false,
    sort_order: 30,
    lock_version: 1,
    created_at: '',
    updated_at: '',
  },
  {
    id: 4,
    category_code: 'resistor_smd',
    category_name: '贴片电阻',
    parent_group: 'passive',
    param_key: 'package_case',
    param_label: '封装尺寸',
    data_type: 'enum',
    base_unit: '',
    display_units_json: [],
    enum_options_json: ['0402', '0603', '0805', '1206'],
    is_required: true,
    sort_order: 40,
    lock_version: 1,
    created_at: '',
    updated_at: '',
  },
];

const MEMS_MIC_TEMPLATES: ParamTemplateRecord[] = [
  {
    id: 11,
    category_code: 'mems_mic',
    category_name: 'MEMS 拾音器',
    parent_group: 'measurement_sensor',
    param_key: 'sensitivity_dbv',
    param_label: '灵敏度',
    data_type: 'number_si',
    base_unit: 'dBV',
    display_units_json: ['dBV'],
    enum_options_json: [],
    is_required: true,
    sort_order: 10,
    lock_version: 1,
    created_at: '',
    updated_at: '',
  },
  {
    id: 12,
    category_code: 'mems_mic',
    category_name: 'MEMS 拾音器',
    parent_group: 'measurement_sensor',
    param_key: 'snr_db',
    param_label: '信噪比 SNR',
    data_type: 'number_si',
    base_unit: 'dB',
    display_units_json: ['dB'],
    enum_options_json: [],
    is_required: true,
    sort_order: 20,
    lock_version: 1,
    created_at: '',
    updated_at: '',
  },
];

const TREE_FIXTURE: CategoryTreeResponse = {
  total_categories: 20,
  total_templates: 98,
  groups: [
    {
      parent_group: 'passive',
      group_label: '无源基础器件',
      categories: [
        {
          category_code: 'resistor_smd',
          category_name: '贴片电阻',
          parent_group: 'passive',
          template_count: 6,
          part_count: 142,
        },
        {
          category_code: 'capacitor_mlcc',
          category_name: '贴片电容/MLCC',
          parent_group: 'passive',
          template_count: 5,
          part_count: 218,
        },
      ],
    },
    {
      parent_group: 'semiconductor',
      group_label: '半导体与集成电路',
      categories: [{
        category_code: 'mcu_soc', category_name: 'MCU/DSP/FPGA',
        parent_group: 'semiconductor', template_count: 5, part_count: 0,
      }],
    },
    {
      parent_group: 'measurement_sensor',
      group_label: '测量与传感器件',
      categories: [
        {
          category_code: 'mems_mic',
          category_name: 'MEMS 拾音器',
          parent_group: 'measurement_sensor',
          template_count: 6,
          part_count: 18,
        },
      ],
    },
  ],
};

function createMockApi(): ParametricLibApiClient {
  const searchResponse: ParametricSearchResponse = {
    category_code: 'resistor_smd',
    templates: RESISTOR_TEMPLATES,
    rows: [
      {
        sap_code: 'ROH-R6M8',
        name: '贴片电阻-0805W8F6804T5E-厚声',
        rev: 'A.1',
        spec: '0805 6.8MΩ ±1% 1/8W',
        reuse_grade: '优选标准件',
        lifecycle: '已发布',
        category_code: 'resistor_smd',
        params: {
          resistance_ohm: {
            raw_display_value: '6.8MΩ',
            numeric_base_value: 6800000,
            unit: 'Ω',
            source: 'auto_parsed',
          },
          package_case: {
            raw_display_value: '0805',
            numeric_base_value: null,
            unit: '',
            source: 'auto_parsed',
          },
        },
      },
    ],
    total: 1,
    page: 1,
    pageSize: 30,
  };

  const batchResp: BatchAutoParseResponse = {
    mode: 'dry_run',
    scanned_count: 500,
    matched_parts_count: 412,
    unmatched_parts_count: 88,
    created_params_count: 1620,
    updated_params_count: 45,
    skipped_manual_count: 12,
    has_more: true,
    next_offset: 500,
    category_breakdown: { resistor_smd: 180, capacitor_mlcc: 232 },
    samples: [],
  };

  return {
    getCategoryTree: vi.fn().mockResolvedValue(TREE_FIXTURE),
    listTemplates: vi.fn().mockImplementation(async (cat: string) => ({
      category_code: cat,
      templates: cat === 'mems_mic' ? MEMS_MIC_TEMPLATES : RESISTOR_TEMPLATES,
    })),
    getPartParams: vi.fn().mockResolvedValue({
      sap_code: 'ROH-R6M8',
      part_name: '贴片电阻-0805W8F6804T5E-厚声',
      part_spec: null,
      reuse_grade: '优选标准件',
      lifecycle: '已发布',
      category_code: 'resistor_smd',
      templates: RESISTOR_TEMPLATES,
      params: [],
    }),
    savePartParams: vi.fn().mockImplementation(async (input) => ({
      sap_code: input.sap_code,
      category_code: input.category_code,
      saved_count: input.params.length,
      params: input.params.map((p: any, i: number) => ({
        id: i + 1,
        sap_code: input.sap_code,
        category_code: input.category_code,
        param_key: p.param_key,
        raw_display_value: p.raw_display_value,
        numeric_base_value: p.param_key === 'resistance_ohm' ? 6800000 : null,
        unit: p.unit ?? '',
        source: p.source ?? 'manual',
        confidence: 1,
        lock_version: 1,
        updated_by_name: '硬件工程师',
        created_at: '2026-12-10T05:00:00.000Z',
        updated_at: '2026-12-10T05:00:00.000Z',
      })),
    })),
    autoParsePart: vi.fn().mockResolvedValue({
      category_code: 'resistor_smd',
      category_name: '贴片电阻',
      mfr: '厚声 (UNI-ROYAL)',
      mpn: '0805W8F6804T5E',
      confidence: 0.985,
      params: [
        { param_key: 'package_case', raw_display_value: '0805', numeric_base_value: null, unit: '', confidence: 0.99 },
        { param_key: 'power_w', raw_display_value: '1/8W', numeric_base_value: 0.125, unit: 'W', confidence: 0.98 },
        { param_key: 'tolerance_pct', raw_display_value: '±1%', numeric_base_value: 1, unit: '%', confidence: 0.98 },
        { param_key: 'resistance_ohm', raw_display_value: '6.8MΩ', numeric_base_value: 6800000, unit: 'Ω', confidence: 0.99 },
      ],
      unparsed_tokens: [],
    }),
    searchParts: vi.fn().mockResolvedValue(searchResponse),
    batchAutoParse: vi.fn().mockResolvedValue(batchResp),
    lookupExternalCatalog: vi.fn().mockResolvedValue({
      mpn: '0805W8F6804T5E',
      provider: 'auto',
      external_configured: false,
      external_status: 'api_key_unconfigured',
      notice: '待配置 LCSC/DigiKey API Key 即可一键联网拉参',
      category_code: 'resistor_smd',
      mfr: '厚声 (UNI-ROYAL)',
      datasheet_url: null,
      params: [],
      local_parse: {
        category_code: 'resistor_smd',
        category_name: '贴片电阻',
        mfr: '厚声 (UNI-ROYAL)',
        mpn: '0805W8F6804T5E',
        confidence: 0.98,
        params: [],
        unparsed_tokens: [],
      },
    }),
  };
}

describe('Client Parametric Lib — PartParametricForm & ParametricSearchPanel', () => {
  const unclassified = {
    sap_code: 'TEST-MCU', part_name: 'STM32F103RCT6', part_spec: null,
    reuse_grade: null, lifecycle: null, category_code: null, templates: [], params: [],
  };

  it('keeps unclassified parts empty until selection and clears the template on deselection', async () => {
    const api = createMockApi();
    vi.mocked(api.getPartParams).mockResolvedValue(unclassified);
    await act(async () => {
      root.render(<PartParametricForm sapCode={unclassified.sap_code} api={api} />);
    });
    const select = container.querySelector<HTMLButtonElement>('[data-testid="select-part-category"]')!;
    const save = container.querySelector<HTMLButtonElement>('[data-testid="btn-save-part-params"]')!;
    expect(select.dataset.value).toBe('');
    expect(select.textContent).toContain('请选择器件分类（未归类）');
    expect(container.textContent).toContain('该物料尚未归类与建参，请先选择分类或点击一键自动识别');
    expect(save.disabled).toBe(true);
    expect(api.listTemplates).not.toHaveBeenCalled();
    expect(container.textContent).not.toMatch(/阻值|功率/);
    expect(container.querySelector('[data-testid^="param-field-"]')).toBeNull();

    await chooseOption(select, 'mems_mic');
    expect(save.disabled).toBe(false);
    expect(container.querySelector('[data-testid="param-field-sensitivity_dbv"]')).not.toBeNull();
    await chooseOption(select, '');
    expect(save.disabled).toBe(true);
    expect(container.querySelector('[data-testid^="param-field-"]')).toBeNull();
    expect(api.listTemplates).toHaveBeenCalledTimes(1);
    expect(api.listTemplates).toHaveBeenCalledWith('mems_mic');
  });

  it('shows the MCU draft without loading or saving a category until explicitly adopted', async () => {
    const api = createMockApi();
    vi.mocked(api.getPartParams).mockResolvedValue({
      ...unclassified, suggested_category_code: 'mcu_soc',
      draft_spec_status: 'external_draft', draft_spec_summary: 'STM32F103RCT6 · LQFP64',
    });
    vi.mocked(api.listTemplates).mockResolvedValue({
      category_code: 'mcu_soc',
      templates: [{
        ...RESISTOR_TEMPLATES[2]!, category_code: 'mcu_soc', category_name: 'MCU/DSP/FPGA',
        parent_group: 'semiconductor', param_key: 'clock_freq_hz', param_label: '最高主频',
        base_unit: 'Hz', display_units_json: ['MHz'],
      }],
    });
    await act(async () => {
      root.render(<PartParametricForm sapCode={unclassified.sap_code} api={api} />);
    });
    const select = container.querySelector<HTMLButtonElement>('[data-testid="select-part-category"]')!;
    expect(select.dataset.value).toBe('');
    expect(container.textContent).toContain('当前已有待核准规格草稿（建议分类：MCU/DSP/FPGA，规格摘要：STM32F103RCT6 · LQFP64），尚未正式落库参数');
    expect(container.textContent).not.toMatch(/阻值|功率|最高主频/);
    expect(container.querySelector('[data-testid="btn-save-part-params"]:disabled')).not.toBeNull();
    expect(api.listTemplates).not.toHaveBeenCalled();
    const adopt = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent === '采用建议分类');
    await act(async () => { adopt!.click(); });
    expect(select.dataset.value).toBe('mcu_soc');
    expect(api.listTemplates).toHaveBeenCalledTimes(1);
    expect(api.listTemplates).toHaveBeenCalledWith('mcu_soc');
    expect(container.textContent).toContain('最高主频');
    expect(container.textContent).not.toMatch(/阻值|功率|待核准规格草稿/);
    expect(api.savePartParams).not.toHaveBeenCalled();
  });

  it('loads a template only on a successful recognition from an empty selection', async () => {
    const api = createMockApi();
    vi.mocked(api.getPartParams).mockResolvedValue({ ...unclassified, part_name: '未知器件' });
    vi.mocked(api.autoParsePart).mockResolvedValueOnce({
      category_code: null, category_name: null, mfr: null, mpn: null,
      confidence: 0, params: [], unparsed_tokens: [],
    });
    await act(async () => {
      root.render(<PartParametricForm sapCode="TEST-PART" api={api} />);
    });
    const parse = container.querySelector<HTMLButtonElement>('[data-testid="btn-auto-parse-part"]')!;
    await act(async () => { parse.click(); });
    expect(api.listTemplates).not.toHaveBeenCalled();
    expect(container.textContent).toContain('尚未归类与建参');
    setNativeValue(container.querySelector<HTMLInputElement>('[data-testid="input-source-part-name"]')!, '贴片电阻 6.8MΩ');
    await act(async () => { parse.click(); });
    expect(api.listTemplates).toHaveBeenCalledTimes(1);
    expect(api.listTemplates).toHaveBeenCalledWith('resistor_smd');
    expect(container.textContent).toContain('标称阻值');
  });

  it('switches category templates dynamically, auto-parses 贴片电阻-0805W8F6804T5E-厚声, shows SI preview, and saves', async () => {
    const api = createMockApi();
    const onSaved = vi.fn();

    await act(async () => {
      root.render(
        <PartParametricForm
          sapCode="ROH-R6M8"
          partName="贴片电阻-0805W8F6804T5E-厚声"
          api={api}
          onSaved={onSaved}
        />,
      );
    });

    assertNoColoredBorderLeft(container);

    // Initially renders resistor fields
    expect(container.querySelector('[data-testid="param-field-resistance_ohm"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="param-field-sensitivity_dbv"]')).toBeNull();

    // Switch category to mems_mic -> dynamically renders MEMS acoustic fields
    const catSelect = container.querySelector(
      '[data-testid="select-part-category"]',
    ) as HTMLButtonElement;
    await chooseOption(catSelect, 'mems_mic');
    expect(api.listTemplates).toHaveBeenCalledWith('mems_mic');
    expect(container.querySelector('[data-testid="param-field-sensitivity_dbv"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="param-field-snr_db"]')).not.toBeNull();

    // Click one-click auto-parse -> switches back to resistor_smd & fills all 4 fields + SI preview
    const autoBtn = container.querySelector(
      '[data-testid="btn-auto-parse-part"]',
    ) as HTMLButtonElement;
    await act(async () => {
      autoBtn.click();
    });

    expect(api.autoParsePart).toHaveBeenCalledWith(
      expect.objectContaining({ name: '贴片电阻-0805W8F6804T5E-厚声' }),
    );
    const resInput = container.querySelector(
      '[data-testid="param-input-resistance_ohm"]',
    ) as HTMLInputElement;
    expect(resInput.value).toBe('6.8MΩ');

    const siPreview = container.querySelector('[data-testid="si-preview-resistance_ohm"]');
    expect(siPreview?.textContent).toContain('6800000 Ω');

    // Click Save
    const saveBtn = container.querySelector(
      '[data-testid="btn-save-part-params"]',
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });
    expect(api.savePartParams).toHaveBeenCalledWith(
      expect.objectContaining({
        sap_code: 'ROH-R6M8',
        category_code: 'resistor_smd',
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('renders PartsLink search panel, triggers range/enum search and batch auto-parse preview', async () => {
    const api = createMockApi();
    const onSelectPart = vi.fn();

    await act(async () => {
      root.render(<ParametricSearchPanel api={api} onSelectPart={onSelectPart} />);
    });

    assertNoColoredBorderLeft(container);

    // Category tree & initial hit rendered
    expect(container.querySelector('[data-testid="cat-node-resistor_smd"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="cat-node-mems_mic"]')).not.toBeNull();
    await waitFor(() => {
      expect(container.querySelector('[data-testid="search-hit-ROH-R6M8"]')).not.toBeNull();
    });

    // Fill range filter: resistance_ohm 10 ~ 100 kΩ + package_case=0805 + reuse_grade
    const minInput = container.querySelector(
      '[data-testid="filter-min-resistance_ohm"]',
    ) as HTMLInputElement;
    const maxInput = container.querySelector(
      '[data-testid="filter-max-resistance_ohm"]',
    ) as HTMLInputElement;
    const unitSelect = container.querySelector(
      '[data-testid="filter-unit-resistance_ohm"]',
    ) as HTMLButtonElement;
    const pkgSelect = container.querySelector(
      '[data-testid="filter-eq-package_case"]',
    ) as HTMLButtonElement;
    const gradeSelect = container.querySelector(
      '[data-testid="filter-reuse-grade"]',
    ) as HTMLButtonElement;

    setNativeValue(minInput, '10');
    setNativeValue(maxInput, '100');
    await chooseOption(unitSelect, 'kΩ');
    await chooseOption(pkgSelect, '0805');
    await chooseOption(gradeSelect, '优选标准件');

    const searchBtn = container.querySelector(
      '[data-testid="btn-run-parametric-search"]',
    ) as HTMLButtonElement;
    await act(async () => {
      searchBtn.click();
    });

    expect(api.searchParts).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category_code: 'resistor_smd',
        reuse_grade: '优选标准件',
        filters: expect.arrayContaining([
          expect.objectContaining({
            param_key: 'resistance_ohm',
            min: '10',
            max: '100',
            unit: 'kΩ',
          }),
          expect.objectContaining({
            param_key: 'package_case',
            equals: '0805',
          }),
        ]),
      }),
    );

    // Click row triggers onSelectPart
    const hitRow = await waitFor(() => {
      const el = container.querySelector('[data-testid="search-hit-ROH-R6M8"]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    });
    await act(async () => {
      hitRow.click();
    });
    await waitFor(() => {
      expect(onSelectPart).toHaveBeenCalledWith(expect.objectContaining({ sap_code: 'ROH-R6M8' }));
    });

    // Trigger batch dry-run preview
    const batchBtn = container.querySelector(
      '[data-testid="btn-batch-parse-dry-run"]',
    ) as HTMLButtonElement;
    await act(async () => {
      batchBtn.click();
    });
    expect(api.batchAutoParse).toHaveBeenCalledWith(expect.objectContaining({ mode: 'dry_run' }));
    expect(container.querySelector('[data-testid="batch-parse-summary"]')?.textContent).toContain(
      '跳过保护手工录入 12 项',
    );
  });

  it('preserves exact per-parameter source on external catalog lookup (never mislabels local params as external_catalog)', async () => {
    const api = createMockApi();
    (api.lookupExternalCatalog as ReturnType<typeof vi.fn>).mockResolvedValue({
      mpn: '0805W8F6804T5E',
      provider: 'lcsc',
      external_configured: true,
      external_status: 'fetched_specs',
      notice: '已从 LCSC 同步 1 项外部结构化规格参数',
      category_code: 'resistor_smd',
      mfr: 'UNI-ROYAL',
      datasheet_url: 'https://catalog-details.example.org/0805.pdf',
      params: [
        {
          param_key: 'resistance_ohm',
          raw_display_value: '6.8MΩ',
          numeric_base_value: 6800000,
          unit: 'Ω',
          confidence: 0.99,
          source: 'external_catalog',
        },
        {
          param_key: 'power_w',
          raw_display_value: '1/8W',
          numeric_base_value: 0.125,
          unit: 'W',
          confidence: 0.98,
          source: 'auto_parsed',
        },
      ],
      local_parse: {
        category_code: 'resistor_smd',
        category_name: '贴片电阻',
        mfr: '厚声 (UNI-ROYAL)',
        mpn: '0805W8F6804T5E',
        confidence: 0.98,
        params: [],
        unparsed_tokens: [],
      },
    });

    await act(async () => {
      root.render(
        <PartParametricForm
          sapCode="ROH-R6M8"
          partName="贴片电阻-0805W8F6804T5E-厚声"
          initialMpn="0805W8F6804T5E"
          api={api}
        />,
      );
    });

    const lookupBtn = container.querySelector(
      '[data-testid="btn-external-catalog-lookup"]',
    ) as HTMLButtonElement;
    await act(async () => {
      lookupBtn.click();
    });

    const saveBtn = container.querySelector(
      '[data-testid="btn-save-part-params"]',
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    expect(api.savePartParams).toHaveBeenCalledWith(
      expect.objectContaining({
        sap_code: 'ROH-R6M8',
        params: expect.arrayContaining([
          expect.objectContaining({ param_key: 'resistance_ohm', source: 'external_catalog' }),
          expect.objectContaining({ param_key: 'power_w', source: 'auto_parsed' }),
        ]),
      }),
    );
  });

  it('enforces zero antd imports, zero colored border-left styles, and < 550 lines per client TSX file', () => {
    const clientDir = path.resolve(__dirname, '../src/client/parametric-lib');
    const files = fs.readdirSync(clientDir).filter((f) => /\.(ts|tsx)$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(6);

    for (const f of files) {
      const text = fs.readFileSync(path.join(clientDir, f), 'utf8');
      expect(text, `${f} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(text, `${f} must not use borderLeft stripe`).not.toMatch(/borderLeft\s*:/);
      if (f.endsWith('.tsx')) {
        const lineCount = text.split(/\r?\n/).length;
        expect(lineCount, `${f} has ${lineCount} lines (must be < 550)`).toBeLessThan(550);
      }
    }
  });
});
