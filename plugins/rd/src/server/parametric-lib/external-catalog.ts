import type {
  ExternalCatalogLookupInput,
  ExternalCatalogLookupResponse,
  ExternalCatalogProvider,
  ParsedPartParam,
} from '../../shared/parametric-lib/index';
import { ParametricLibError } from './errors';
import { parseSapPartText } from './sap-part-auto-parser';
import { parseSiValue } from './si-unit-parser';

/**
 * External electronic component catalog adapter (LCSC / DigiKey).
 * - Strictly enforces SSRF hostname allowlist (HTTPS-only, zero private IPs, zero redirects).
 * - Clearly distinguishes `not_found`, `metadata_only`, and `fetched_specs`.
 * - NEVER mislabels local-parsed parameters as `external_catalog`: every returned
 *   parameter carries its exact `source` (`'external_catalog'` vs `'auto_parsed'`).
 */

export const EXTERNAL_CATALOG_HOST_ALLOWLIST = new Set<string>([
  'catalog-c.example.org',
  'catalog-details.example.org',
  'catalog-a.example.org',
]);

const DEFAULT_ENDPOINTS: Record<'lcsc' | 'digikey', string> = {
  lcsc: 'https://catalog-details.example.org/ftps/wm/product/detail',
  digikey: 'https://catalog-a.example.org/products/v4/search/keyword',
};

const PRIVATE_IP_OR_LOCAL_RE =
  /^(?:localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|\[?fe80:.*)$/i;

interface RemoteSpecRule {
  matchName: RegExp;
  paramKey: string;
  baseUnit: string;
  isNumeric: boolean;
}

const REMOTE_SPEC_RULES: readonly RemoteSpecRule[] = [
  { matchName: /^resistance$/i, paramKey: 'resistance_ohm', baseUnit: 'Ω', isNumeric: true },
  { matchName: /^capacitance$/i, paramKey: 'capacitance_f', baseUnit: 'F', isNumeric: true },
  { matchName: /^inductance$/i, paramKey: 'inductance_h', baseUnit: 'H', isNumeric: true },
  { matchName: /^tolerance$/i, paramKey: 'tolerance_pct', baseUnit: '%', isNumeric: true },
  { matchName: /^power(?:\s*\(watts\)|\s*rating)?$/i, paramKey: 'power_w', baseUnit: 'W', isNumeric: true },
  { matchName: /^voltage(?:\s*-\s*rated|\s*rating)?$/i, paramKey: 'voltage_v', baseUnit: 'V', isNumeric: true },
  { matchName: /^frequency$/i, paramKey: 'frequency_hz', baseUnit: 'Hz', isNumeric: true },
  { matchName: /^package\s*\/\s*case$|^supplier device package$|^package$/i, paramKey: 'package_case', baseUnit: '', isNumeric: false },
  { matchName: /^temperature coefficient$|^dielectric$/i, paramKey: 'dielectric', baseUnit: '', isNumeric: false },
];

export function assertSafeExternalCatalogUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ParametricLibError('SSRF_BLOCKED', 400, '外部器件库接口地址格式非法，已拒绝请求');
  }

  if (parsed.protocol !== 'https:') {
    throw new ParametricLibError('SSRF_BLOCKED', 400, '外部器件库仅允许 HTTPS 协议访问');
  }
  if (parsed.username || parsed.password) {
    throw new ParametricLibError('SSRF_BLOCKED', 400, '外部器件库地址禁止内嵌认证凭据');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new ParametricLibError('SSRF_BLOCKED', 400, '外部器件库仅允许标准 443 端口');
  }

  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_IP_OR_LOCAL_RE.test(host) || !EXTERNAL_CATALOG_HOST_ALLOWLIST.has(host)) {
    throw new ParametricLibError(
      'SSRF_BLOCKED',
      400,
      `外部器件库域名「${host}」不在受控 SSRF 白名单内，已拦截`,
      { hostname: host, allowlist: Array.from(EXTERNAL_CATALOG_HOST_ALLOWLIST) },
    );
  }

  return parsed;
}

function tagLocalParams(params: readonly ParsedPartParam[]): ParsedPartParam[] {
  return params.map((p) => ({
    ...p,
    source: 'auto_parsed' as const,
  }));
}

function normalizePartIdentifier(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

function matchesRequestedPartIdentifier(
  candidates: ReadonlyArray<unknown>,
  requestedNorm: string,
): boolean {
  if (!requestedNorm) return false;
  for (const c of candidates) {
    const norm = normalizePartIdentifier(c);
    if (norm && norm === requestedNorm) return true;
  }
  return false;
}

function extractRemoteStructuredSpecs(
  provider: 'lcsc' | 'digikey',
  data: Record<string, any>,
  requestedMpn: string,
): {
  recordFound: boolean;
  mfr: string | null;
  datasheetUrl: string | null;
  remoteParams: ParsedPartParam[];
} {
  const remoteParams: ParsedPartParam[] = [];
  const requestedNorm = normalizePartIdentifier(requestedMpn);
  let recordFound = false;
  let mfr: string | null = null;
  let datasheetUrlRaw: string | null = null;
  let rawPairs: Array<{ name: string; value: string }> = [];

  if (provider === 'lcsc') {
    const rec = data?.result && typeof data.result === 'object' ? data.result : null;
    if (
      rec &&
      matchesRequestedPartIdentifier([rec.productModel, rec.productCode], requestedNorm)
    ) {
      recordFound = true;
      if (typeof rec.brandNameEn === 'string' && rec.brandNameEn.trim()) mfr = rec.brandNameEn.trim();
      if (typeof rec.pdfUrl === 'string' && rec.pdfUrl.trim()) datasheetUrlRaw = rec.pdfUrl.trim();
      if (Array.isArray(rec.paramVOList)) {
        rawPairs = rec.paramVOList
          .filter((x: any) => x && typeof x === 'object')
          .map((x: any) => ({
            name: String(x.paramNameEn ?? x.paramName ?? '').trim(),
            value: String(x.paramValueEn ?? x.paramValue ?? '').trim(),
          }));
      }
    }
  } else {
    const products = Array.isArray(data?.Products) ? data.Products : [];
    const matchedProduct = products.find((prod: any) => {
      if (!prod || typeof prod !== 'object') return false;
      const variationCodes = Array.isArray(prod.ProductVariations)
        ? prod.ProductVariations.map((v: any) => v?.DigiKeyProductNumber)
        : [];
      return matchesRequestedPartIdentifier(
        [
          prod.ManufacturerProductNumber,
          prod.ManufacturerPartNumber,
          prod.DigiKeyPartNumber,
          ...variationCodes,
        ],
        requestedNorm,
      );
    });
    if (matchedProduct && typeof matchedProduct === 'object') {
      recordFound = true;
      if (typeof matchedProduct.Manufacturer?.Name === 'string' && matchedProduct.Manufacturer.Name.trim()) {
        mfr = matchedProduct.Manufacturer.Name.trim();
      }
      if (typeof matchedProduct.DatasheetUrl === 'string' && matchedProduct.DatasheetUrl.trim()) {
        datasheetUrlRaw = matchedProduct.DatasheetUrl.trim();
      }
      if (Array.isArray(matchedProduct.Parameters)) {
        rawPairs = matchedProduct.Parameters
          .filter((x: any) => x && typeof x === 'object')
          .map((x: any) => ({
            name: String(x.ParameterText ?? x.Parameter ?? '').trim(),
            value: String(x.ValueText ?? x.Value ?? '').trim(),
          }));
      }
    }
  }

  for (const pair of rawPairs) {
    if (!pair.name || !pair.value) continue;
    for (const rule of REMOTE_SPEC_RULES) {
      if (!rule.matchName.test(pair.name)) continue;
      if (remoteParams.some((p) => p.param_key === rule.paramKey)) break;
      if (rule.isNumeric) {
        const parsed = parseSiValue(pair.value, rule.baseUnit);
        if (parsed) {
          remoteParams.push({
            param_key: rule.paramKey,
            raw_display_value: pair.value,
            numeric_base_value: parsed.numeric_base_value,
            unit: rule.baseUnit,
            confidence: 0.99,
            source: 'external_catalog',
          });
        }
      } else {
        remoteParams.push({
          param_key: rule.paramKey,
          raw_display_value: pair.value,
          numeric_base_value: null,
          unit: '',
          confidence: 0.99,
          source: 'external_catalog',
        });
      }
      break;
    }
  }

  const datasheetUrl =
    datasheetUrlRaw && /^https:\/\//i.test(datasheetUrlRaw) ? datasheetUrlRaw : null;

  return { recordFound, mfr, datasheetUrl, remoteParams };
}

function mergeRemoteAndLocalParams(
  remoteParams: readonly ParsedPartParam[],
  localParams: readonly ParsedPartParam[],
): ParsedPartParam[] {
  const merged = new Map<string, ParsedPartParam>();
  for (const lp of localParams) {
    merged.set(lp.param_key, { ...lp, source: 'auto_parsed' });
  }
  for (const rp of remoteParams) {
    merged.set(rp.param_key, { ...rp, source: 'external_catalog' });
  }
  return Array.from(merged.values());
}

export interface ExternalCatalogLookupOptions {
  registry?: import('../plm/category-registry').CategoryRegistry;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  overrideBaseUrl?: string;
}

export async function lookupExternalCatalogByMpn(
  input: ExternalCatalogLookupInput,
  options: ExternalCatalogLookupOptions = {},
): Promise<ExternalCatalogLookupResponse> {
  const mpn = String(input.mpn ?? '').trim();
  const partName = String(input.part_name ?? '').trim();
  if (!mpn && !partName) {
    throw new ParametricLibError('INVALID_INPUT', 400, '请提供有效的 MPN 制造商型号或物料名称');
  }
  if (mpn.length > 120 || partName.length > 300) {
    throw new ParametricLibError('INVALID_INPUT', 400, 'MPN 或物料名称超出长度限制');
  }

  const provider: ExternalCatalogProvider =
    input.provider === 'lcsc' || input.provider === 'digikey' ? input.provider : 'auto';
  const env = options.env ?? process.env;

  const localParse = parseSapPartText({
    name: partName || mpn,
    mpn: mpn || undefined,
  }, options.registry);
  const localTagged = tagLocalParams(localParse.params);

  if (options.overrideBaseUrl) {
    assertSafeExternalCatalogUrl(options.overrideBaseUrl);
  }

  const lcscKey = (env.LCSC_API_KEY ?? '').trim();
  const digikeyClientId = (env.DIGIKEY_CLIENT_ID ?? '').trim();
  const digikeyToken = (env.DIGIKEY_ACCESS_TOKEN ?? '').trim();

  const targetProvider: 'lcsc' | 'digikey' | null =
    provider === 'lcsc'
      ? lcscKey
        ? 'lcsc'
        : null
      : provider === 'digikey'
        ? digikeyClientId && digikeyToken
          ? 'digikey'
          : null
        : lcscKey
          ? 'lcsc'
          : digikeyClientId && digikeyToken
            ? 'digikey'
            : null;

  if (!targetProvider) {
    return {
      mpn: mpn || localParse.mpn || '',
      provider,
      external_configured: false,
      external_status: 'api_key_unconfigured',
      notice:
        '待配置 LCSC/DigiKey API Key 即可一键联网拉参（当前已返回本地确定性规则解析结果，未发起外部请求）',
      category_code: localParse.category_code,
      mfr: localParse.mfr,
      datasheet_url: null,
      params: localTagged,
      local_parse: { ...localParse, params: localTagged },
    };
  }

  const targetUrlStr =
    options.overrideBaseUrl ??
    (targetProvider === 'lcsc'
      ? `${DEFAULT_ENDPOINTS.lcsc}?productCode=${encodeURIComponent(mpn)}`
      : DEFAULT_ENDPOINTS.digikey);
  const safeUrl = assertSafeExternalCatalogUrl(targetUrlStr);

  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return {
      mpn: mpn || localParse.mpn || '',
      provider: targetProvider,
      external_configured: true,
      external_status: 'upstream_error',
      notice: '当前运行环境缺少 fetch 实现，已回退至本地确定性规则解析结果',
      category_code: localParse.category_code,
      mfr: localParse.mfr,
      datasheet_url: null,
      params: localTagged,
      local_parse: { ...localParse, params: localTagged },
    };
  }

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    let method: 'GET' | 'POST' = 'GET';
    let body: string | undefined;

    if (targetProvider === 'lcsc') {
      headers['X-LCSC-API-Key'] = lcscKey;
    } else {
      method = 'POST';
      headers['Content-Type'] = 'application/json';
      headers['X-DIGIKEY-Client-Id'] = digikeyClientId;
      headers.Authorization = `Bearer ${digikeyToken}`;
      body = JSON.stringify({ Keywords: mpn, Limit: 1 });
    }

    const res = await fetchFn(safeUrl.toString(), {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return {
        mpn: mpn || localParse.mpn || '',
        provider: targetProvider,
        external_configured: true,
        external_status: 'upstream_error',
        notice: `外部器件库 ${targetProvider.toUpperCase()} 返回 HTTP ${res.status}，已回退至本地规则解析结果`,
        category_code: localParse.category_code,
        mfr: localParse.mfr,
        datasheet_url: null,
        params: localTagged,
        local_parse: { ...localParse, params: localTagged },
      };
    }

    const data = (await res.json()) as Record<string, any>;
    const effectiveMpn = mpn || localParse.mpn || '';
    const extracted = extractRemoteStructuredSpecs(targetProvider, data, effectiveMpn);

    if (!extracted.recordFound) {
      return {
        mpn: effectiveMpn,
        provider: targetProvider,
        external_configured: true,
        external_status: 'not_found',
        notice: `外部器件库 ${targetProvider.toUpperCase()} 未检索到与 MPN 精确匹配的物料记录，以下参数保留为本地规则解析结果`,
        category_code: localParse.category_code,
        mfr: localParse.mfr,
        datasheet_url: null,
        params: localTagged,
        local_parse: { ...localParse, params: localTagged },
      };
    }

    if (extracted.remoteParams.length === 0) {
      return {
        mpn: mpn || localParse.mpn || '',
        provider: targetProvider,
        external_configured: true,
        external_status: 'metadata_only',
        notice: `外部器件库 ${targetProvider.toUpperCase()} 仅返回品牌/手册等基础元数据，未提供结构化规格参数，参数仍标记为本地规则解析`,
        category_code: localParse.category_code,
        mfr: extracted.mfr || localParse.mfr,
        datasheet_url: extracted.datasheetUrl,
        params: localTagged,
        local_parse: { ...localParse, params: localTagged },
      };
    }

    const mergedParams = mergeRemoteAndLocalParams(extracted.remoteParams, localTagged);
    return {
      mpn: mpn || localParse.mpn || '',
      provider: targetProvider,
      external_configured: true,
      external_status: 'fetched_specs',
      notice: `已从 ${targetProvider.toUpperCase()} 同步 ${extracted.remoteParams.length} 项外部结构化规格参数`,
      category_code: localParse.category_code,
      mfr: extracted.mfr || localParse.mfr,
      datasheet_url: extracted.datasheetUrl,
      params: mergedParams,
      local_parse: { ...localParse, params: localTagged },
    };
  } catch {
    return {
      mpn: mpn || localParse.mpn || '',
      provider: targetProvider,
      external_configured: true,
      external_status: 'upstream_error',
      notice: `外部器件库 ${targetProvider.toUpperCase()} 网络连接异常或超时，已安全回退至本地规则解析结果`,
      category_code: localParse.category_code,
      mfr: localParse.mfr,
      datasheet_url: null,
      params: localTagged,
      local_parse: { ...localParse, params: localTagged },
    };
  }
}
