export interface RefDesParseResult {
  raw: string;
  normalized: string;
  expandedTokens: string[];
  count: number;
  duplicates: string[];
  invalidTokens: string[];
  qtyMismatch: boolean;
  truncated: boolean;
  warning: string | null;
}

export const MAX_REFDES_INPUT_LENGTH = 4000;
export const MAX_REFDES_TOTAL_TOKENS = 2000;
export const MAX_REFDES_RANGE_SPAN = 500;

const SINGLE_NUM_TOKEN_RE = /^([A-Z]+)(\d+)$/;
const VALID_GENERIC_TOKEN_RE = /^[A-Z][A-Z0-9_./-]{0,31}$/;

function isDelimiterChar(ch: string): boolean {
  return (
    ch === ',' ||
    ch === '，' ||
    ch === ';' ||
    ch === '；' ||
    ch === '|' ||
    ch === '\n' ||
    ch === '\r' ||
    ch === '\t' ||
    ch === ' ' ||
    ch === '\u5105'
  );
}

function isRangeJoinChar(ch: string): boolean {
  return ch === '-' || ch === '~';
}

/**
 * Pure O(N) single-pass tokenizer for RefDes lists.
 * Zero backtracking regexes (immune to ReDoS on arbitrarily long whitespace runs).
 * Joins range expressions like "C10 - C15" or "R1 ~ 5" into single raw segments
 * while splitting normal whitespace/comma-separated tokens cleanly.
 */
function tokenizeRefDesLinear(input: string): string[] {
  const len = input.length;
  const rawTokens: string[] = [];
  let i = 0;

  while (i < len) {
    while (i < len && isDelimiterChar(input[i]!)) i += 1;
    if (i >= len) break;

    const start = i;
    while (i < len && !isDelimiterChar(input[i]!)) i += 1;
    const chunk = input.slice(start, i).toUpperCase();

    if (chunk === '-' || chunk === '~') {
      // Standalone range joiner between previous token and next token
      const prev = rawTokens.length > 0 ? rawTokens[rawTokens.length - 1]! : '';
      while (i < len && isDelimiterChar(input[i]!)) i += 1;
      if (i < len && prev) {
        const nextStart = i;
        while (i < len && !isDelimiterChar(input[i]!)) i += 1;
        const nextChunk = input.slice(nextStart, i).toUpperCase();
        rawTokens[rawTokens.length - 1] = `${prev}${chunk}${nextChunk}`;
      } else {
        rawTokens.push(chunk);
      }
      continue;
    }

    if (chunk.length > 1 && isRangeJoinChar(chunk[chunk.length - 1]!)) {
      // Trailing range joiner e.g. "C10-" followed by spaces and "C15"
      let look = i;
      while (look < len && (input[look] === ' ' || input[look] === '\t')) look += 1;
      if (look < len && !isDelimiterChar(input[look]!)) {
        const nextStart = look;
        while (look < len && !isDelimiterChar(input[look]!)) look += 1;
        const nextChunk = input.slice(nextStart, look).toUpperCase();
        rawTokens.push(`${chunk}${nextChunk}`);
        i = look;
        continue;
      }
    }

    if (chunk.length > 1 && isRangeJoinChar(chunk[0]!) && rawTokens.length > 0) {
      // Leading range joiner e.g. "C10" followed by spaces and "-C15"
      rawTokens[rawTokens.length - 1] = `${rawTokens[rawTokens.length - 1]!}${chunk}`;
      continue;
    }

    rawTokens.push(chunk);
  }

  return rawTokens;
}

function tryParseRangeSegment(
  part: string,
): { startPrefix: string; startNum: number; endPrefix: string; endNum: number } | null {
  let sepIdx = -1;
  for (let i = 1; i < part.length - 1; i++) {
    if (part[i] === '-' || part[i] === '~') {
      if (sepIdx !== -1) return null; // multiple hyphens -> not a simple numeric range
      sepIdx = i;
    }
  }
  if (sepIdx === -1) return null;

  const left = part.slice(0, sepIdx);
  const right = part.slice(sepIdx + 1);
  const leftMatch = SINGLE_NUM_TOKEN_RE.exec(left);
  if (!leftMatch) return null;

  const rightNumOnly = /^\d+$/.exec(right);
  const rightFull = rightNumOnly ? null : SINGLE_NUM_TOKEN_RE.exec(right);
  if (!rightNumOnly && !rightFull) return null;

  const startPrefix = leftMatch[1]!;
  const startNum = Number.parseInt(leftMatch[2]!, 10);
  const endPrefix = rightFull ? rightFull[1]! : startPrefix;
  const endNum = Number.parseInt(rightFull ? rightFull[2]! : right, 10);
  return { startPrefix, startNum, endPrefix, endNum };
}

function formatCompactGroup(prefix: string, numbers: number[]): string[] {
  if (numbers.length === 0) return [];
  const sorted = [...numbers].sort((a, b) => a - b);
  const out: string[] = [];
  let start = sorted[0]!;
  let prev = sorted[0]!;

  const flush = (s: number, e: number) => {
    const len = e - s + 1;
    if (len >= 3) {
      out.push(`${prefix}${s}-${prefix}${e}`);
    } else if (len === 2) {
      out.push(`${prefix}${s}`, `${prefix}${e}`);
    } else {
      out.push(`${prefix}${s}`);
    }
  };

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    if (cur === prev + 1) {
      prev = cur;
    } else {
      flush(start, prev);
      start = cur;
      prev = cur;
    }
  }
  flush(start, prev);
  return out;
}

/**
 * Linear-time O(N), ReDoS-safe & OOM-bounded RefDes parser, normalizer,
 * deduplicator, and quantity mismatch checker.
 */
export function parseAndNormalizeRefDes(
  rawInput: string | null | undefined,
  qty?: number,
): RefDesParseResult {
  const fullRaw = typeof rawInput === 'string' ? rawInput : '';
  let inputTruncated = false;
  let boundedRaw = fullRaw;
  if (boundedRaw.length > MAX_REFDES_INPUT_LENGTH) {
    boundedRaw = boundedRaw.slice(0, MAX_REFDES_INPUT_LENGTH);
    inputTruncated = true;
  }

  const trimmed = boundedRaw.trim();
  if (!trimmed) {
    return {
      raw: '',
      normalized: '',
      expandedTokens: [],
      count: 0,
      duplicates: [],
      invalidTokens: [],
      qtyMismatch: false,
      truncated: inputTruncated,
      warning: inputTruncated ? `位号文本超过 ${MAX_REFDES_INPUT_LENGTH} 字符上限，已截断` : null,
    };
  }

  const rawParts = tokenizeRefDesLinear(trimmed);

  const seen = new Set<string>();
  const duplicateSet = new Set<string>();
  const invalidSet = new Set<string>();
  const expandedTokens: string[] = [];

  const prefixOrder: string[] = [];
  const prefixNumbers = new Map<string, number[]>();
  const nonNumericTokens: string[] = [];
  let tokenLimitHit = false;

  const registerToken = (token: string): boolean => {
    if (seen.has(token)) {
      duplicateSet.add(token);
      return true;
    }
    if (expandedTokens.length >= MAX_REFDES_TOTAL_TOKENS) {
      tokenLimitHit = true;
      return false;
    }
    seen.add(token);
    expandedTokens.push(token);

    const numMatch = SINGLE_NUM_TOKEN_RE.exec(token);
    if (numMatch) {
      const prefix = numMatch[1]!;
      const num = Number.parseInt(numMatch[2]!, 10);
      if (!prefixNumbers.has(prefix)) {
        prefixOrder.push(prefix);
        prefixNumbers.set(prefix, []);
      }
      prefixNumbers.get(prefix)!.push(num);
    } else {
      nonNumericTokens.push(token);
    }
    return true;
  };

  for (const part of rawParts) {
    if (tokenLimitHit) break;

    const range = tryParseRangeSegment(part);
    if (range) {
      const { startPrefix, startNum, endPrefix, endNum } = range;
      if (
        endPrefix !== startPrefix ||
        !Number.isFinite(startNum) ||
        !Number.isFinite(endNum) ||
        endNum < startNum ||
        endNum - startNum > MAX_REFDES_RANGE_SPAN
      ) {
        invalidSet.add(part);
        continue;
      }

      for (let n = startNum; n <= endNum; n++) {
        if (!registerToken(`${startPrefix}${n}`)) {
          break;
        }
      }
      continue;
    }

    if (!VALID_GENERIC_TOKEN_RE.test(part)) {
      invalidSet.add(part);
      continue;
    }

    registerToken(part);
  }

  const compactParts: string[] = [];
  for (const prefix of prefixOrder) {
    const nums = prefixNumbers.get(prefix) ?? [];
    compactParts.push(...formatCompactGroup(prefix, nums));
  }
  compactParts.push(...nonNumericTokens);

  const duplicates = Array.from(duplicateSet);
  const invalidTokens = Array.from(invalidSet);
  const count = expandedTokens.length;
  const warnings: string[] = [];
  let qtyMismatch = false;

  if (inputTruncated) {
    warnings.push(`位号文本超过 ${MAX_REFDES_INPUT_LENGTH} 字符上限，已截断`);
  }
  if (tokenLimitHit) {
    warnings.push(`位号展开总数超过上限(${MAX_REFDES_TOTAL_TOKENS})，已截断`);
  }
  if (invalidTokens.length > 0) {
    warnings.push(`存在无效位号: ${invalidTokens.slice(0, 5).join(', ')}`);
  }
  if (duplicates.length > 0) {
    warnings.push(`存在重复位号已去重: ${duplicates.slice(0, 5).join(', ')}`);
  }
  if (qty !== undefined && Number.isFinite(qty) && count > 0) {
    const absQty = Math.abs(qty);
    if (Math.abs(count - absQty) > 1e-6) {
      qtyMismatch = true;
      warnings.push(`位号数量(${count})与用量(${qty})不一致`);
    }
  }

  return {
    raw: trimmed,
    normalized: compactParts.join(','),
    expandedTokens,
    count,
    duplicates,
    invalidTokens,
    qtyMismatch,
    truncated: inputTruncated || tokenLimitHit,
    warning: warnings.length > 0 ? warnings.join('；') : null,
  };
}
