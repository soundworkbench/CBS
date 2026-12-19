export class QmsAccessError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'QmsAccessError';
    this.code = code;
    this.status = status;
  }
}

export function sanitizePlainText(input: string): string {
  return input.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

export function toPlainRow(row: unknown): Record<string, unknown> {
  if (!row || typeof row !== 'object') return {};
  const maybeModel = row as { toJSON?: () => Record<string, unknown>; get?: (opts?: { plain?: boolean }) => Record<string, unknown> };
  if (typeof maybeModel.toJSON === 'function') {
    const plain = maybeModel.toJSON();
    if (plain && typeof plain === 'object') return plain;
  }
  if (typeof maybeModel.get === 'function') {
    const plain = maybeModel.get({ plain: true });
    if (plain && typeof plain === 'object') return plain;
  }
  return row as Record<string, unknown>;
}

export function parseOptionalNumericId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /(?:\+?86[- ]?)?1[3-9]\d{9}\b/g;
const NATIONAL_ID_RE = /\b\d{17}[\dXx]\b/g;

export function redactPiiText(input: string): string {
  return sanitizePlainText(input)
    .replace(EMAIL_RE, '[已脱敏邮箱]')
    .replace(PHONE_RE, '[已脱敏号码]')
    .replace(NATIONAL_ID_RE, '[已脱敏证件]');
}

const NON_PII_CODE_KEYS = new Set([
  'partCode',
  'part_code',
  'lotNo',
  'lot_no',
  'ncrCode',
  'ncr_code',
  'capaCode',
  'capa_code',
  'scarCode',
  'scar_code',
  'supplierCode',
  'supplier_code',
  'sourceNcrCode',
  'source_ncr_code',
  'linkedEcnCode',
  'linked_ecn_code',
  'linkedCapaCode',
  'linked_capa_code',
]);

export function redactPiiPayload(
  payload: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(payload)) {
    if (typeof val === 'string') {
      out[key] = NON_PII_CODE_KEYS.has(key) ? sanitizePlainText(val) : redactPiiText(val);
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      out[key] = redactPiiPayload(val as Record<string, unknown>);
    } else if (Array.isArray(val)) {
      out[key] = val.map((item) =>
        typeof item === 'string'
          ? redactPiiText(item)
          : item && typeof item === 'object' && !Array.isArray(item)
            ? redactPiiPayload(item as Record<string, unknown>)
            : item,
      );
    } else {
      out[key] = val;
    }
  }
  return out;
}
