/**
 * Exact algebraic + Rolle's-Theorem polynomial IRR solver in x = 1 / (1 + r).
 *
 * Uses exact BigInt rational arithmetic for:
 * 1. Square-free decomposition P_sf(x) = P(x) / gcd(P(x), P'(x)) — converts ALL true multiple/tangent
 *    roots (e.g. -99.75%, -99.95%) into simple sign-change roots with zero tolerance guesswork.
 * 2. Exact IEEE-754 float64 BigInt sign evaluation — guarantees zero floating-point cancellation
 *    errors so strictly negative polynomials (e.g. P(x*) = -1e-14) NEVER produce false roots.
 * 3. Closed-form exact BigInt discriminant for degree 1 & 2, and recursive Rolle's-Theorem
 *    critical-point partitioning for degree >= 3.
 */

export type IrrSolveStatus =
  | 'ok'
  | 'invalid_input'
  | 'no_sign_change'
  | 'out_of_range'
  | 'no_real_root';

export interface IrrSolveResult {
  irrPct: number | null;
  status: IrrSolveStatus;
  rootsPct: number[];
}

function absBigInt(n: bigint): bigint {
  return n < 0n ? -n : n;
}

function gcdBigInt(aInit: bigint, bInit: bigint): bigint {
  let a = absBigInt(aInit);
  let b = absBigInt(bInit);
  while (b !== 0n) {
    const r = a % b;
    a = b;
    b = r;
  }
  return a;
}

function trimPolyBigInt(poly: readonly bigint[]): bigint[] {
  let end = poly.length;
  while (end > 1 && poly[end - 1] === 0n) end -= 1;
  return poly.slice(0, end);
}

function primitivePolyBigInt(raw: readonly bigint[]): bigint[] {
  const poly = trimPolyBigInt(raw);
  let content = 0n;
  for (const c of poly) {
    if (c !== 0n) {
      content = content === 0n ? absBigInt(c) : gcdBigInt(content, c);
      if (content === 1n) break;
    }
  }
  if (content === 0n) return [0n];
  const sign = poly[poly.length - 1]! < 0n ? -1n : 1n;
  const divisor = content * sign;
  return poly.map((c) => c / divisor);
}

function derivativePolyBigInt(poly: readonly bigint[]): bigint[] {
  if (poly.length <= 1) return [0n];
  const out: bigint[] = [];
  for (let t = 1; t < poly.length; t++) {
    out.push(BigInt(t) * poly[t]!);
  }
  return primitivePolyBigInt(out);
}

function pseudoRemainderBigInt(aInit: readonly bigint[], bInit: readonly bigint[]): bigint[] {
  let rem = trimPolyBigInt(aInit);
  const b = trimPolyBigInt(bInit);
  const degB = b.length - 1;
  if (degB === 0) return [0n];
  const lcB = b[degB]!;

  while (rem.length - 1 >= degB && !(rem.length === 1 && rem[0] === 0n)) {
    const degR = rem.length - 1;
    const shift = degR - degB;
    const lcR = rem[degR]!;
    const g = gcdBigInt(lcR, lcB);
    const mulR = lcB / g;
    const mulB = lcR / g;

    const next = rem.map((c) => c * mulR);
    for (let i = 0; i <= degB; i++) {
      next[i + shift] = next[i + shift]! - b[i]! * mulB;
    }
    rem = trimPolyBigInt(next);
  }
  return rem;
}

function polyGcdBigInt(aInit: readonly bigint[], bInit: readonly bigint[]): bigint[] {
  let a = primitivePolyBigInt(aInit);
  let b = primitivePolyBigInt(bInit);
  while (!(b.length === 1 && b[0] === 0n)) {
    const r = pseudoRemainderBigInt(a, b);
    a = b;
    b = r.length === 1 && r[0] === 0n ? [0n] : primitivePolyBigInt(r);
  }
  return a;
}

function polyDivExactBigInt(aInit: readonly bigint[], bInit: readonly bigint[]): bigint[] {
  const a = trimPolyBigInt(aInit);
  const b = trimPolyBigInt(bInit);
  const degA = a.length - 1;
  const degB = b.length - 1;
  if (degB === 0) return primitivePolyBigInt(a);

  const rem = [...a];
  const quot = new Array<bigint>(degA - degB + 1).fill(0n);
  const lcB = b[degB]!;

  for (let i = degA - degB; i >= 0; i--) {
    const coeff = rem[i + degB]!;
    if (coeff === 0n) continue;
    if (coeff % lcB !== 0n) {
      // Scale remainder so division stays integral when dividing by non-monic primitive GCD
      const g = gcdBigInt(coeff, lcB);
      const scale = lcB / g;
      for (let j = 0; j < rem.length; j++) rem[j] = rem[j]! * scale;
      for (let j = 0; j < quot.length; j++) quot[j] = quot[j]! * scale;
    }
    const q = rem[i + degB]! / lcB;
    quot[i] = q;
    for (let j = 0; j <= degB; j++) {
      rem[i + j] = rem[i + j]! - q * b[j]!;
    }
  }
  return primitivePolyBigInt(quot);
}

/**
 * Converts finite decimal JS numbers to an exact primitive integer polynomial in Z[x].
 */
function cashflowsToExactIntegerPoly(cashflows: readonly number[]): bigint[] {
  const parsed = cashflows.map((cf) => {
    const str = cf.toString().toLowerCase();
    const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(str);
    if (!match) return { digits: 0n, scale: 0 };
    const sign = match[1] === '-' ? -1n : 1n;
    const intPart = match[2] ?? '0';
    const fracPart = match[3] ?? '';
    const exp = match[4] ? Number.parseInt(match[4], 10) : 0;
    const digits = sign * BigInt(intPart + fracPart);
    const scale = fracPart.length - exp;
    return { digits, scale };
  });

  const maxScale = parsed.reduce((m, p) => Math.max(m, p.scale), 0);
  const ints = parsed.map((p) => {
    const diff = maxScale - p.scale;
    return diff >= 0 ? p.digits * 10n ** BigInt(diff) : p.digits / 10n ** BigInt(-diff);
  });
  return primitivePolyBigInt(ints);
}

const f64Buf = new Float64Array(1);
const u64Buf = new BigUint64Array(f64Buf.buffer);

/**
 * Evaluates exact sign (-1, 0, +1) of integer polynomial P(x) at any positive IEEE-754 double x
 * with ZERO floating-point rounding or cancellation error.
 */
function exactPolySignAtPositiveDouble(poly: readonly bigint[], x: number): -1 | 0 | 1 {
  f64Buf[0] = x;
  const bits = u64Buf[0]!;
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  const mantissa = rawExp === 0 ? frac : (1n << 52n) | frac;
  const exp = rawExp === 0 ? -1074 : rawExp - 1023 - 52;

  const deg = poly.length - 1;
  let val = 0n;
  if (exp >= 0) {
    const intX = mantissa << BigInt(exp);
    for (let t = deg; t >= 0; t--) {
      val = val * intX + poly[t]!;
    }
  } else {
    const k = BigInt(-exp);
    let mPow = 1n;
    for (let t = 0; t <= deg; t++) {
      const coeff = poly[t]!;
      if (coeff !== 0n) {
        val += (coeff * mPow) << (BigInt(deg - t) * k);
      }
      if (t < deg) mPow *= mantissa;
    }
  }
  return val > 0n ? 1 : val < 0n ? -1 : 0;
}

function bisectSquareFreePoly(
  poly: readonly bigint[],
  loInit: number,
  hiInit: number,
  signLoInit: -1 | 1,
): number {
  let lo = loInit;
  let hi = hiInit;
  let signLo = signLoInit;
  for (let iter = 0; iter < 120; iter++) {
    const mid = (lo + hi) / 2;
    if (mid === lo || mid === hi) break;
    const signMid = exactPolySignAtPositiveDouble(poly, mid);
    if (signMid === 0) return mid;
    if (signMid === signLo) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

function bigIntBitLength(n: bigint): number {
  const a = absBigInt(n);
  return a === 0n ? 0 : a.toString(2).length;
}

function bigIntRatioToNumber(num: bigint, den: bigint): number {
  if (den === 0n) return Number.NaN;
  const maxBits = Math.max(bigIntBitLength(num), bigIntBitLength(den));
  const shift = Math.max(0, maxBits - 500);
  const sNum = shift > 0 ? num >> BigInt(shift) : num;
  const sDen = shift > 0 ? den >> BigInt(shift) : den;
  return Number(sNum) / Number(sDen);
}

function bigIntSqrtApprox(n: bigint): number {
  if (n <= 0n) return 0;
  const bits = bigIntBitLength(n);
  if (bits <= 1000) return Math.sqrt(Number(n));
  const halfShift = Math.floor((bits - 500) / 2);
  const top = Number(n >> BigInt(halfShift * 2));
  return Math.sqrt(top) * 2 ** halfShift;
}

/**
 * Exact real root isolator for a SQUARE-FREE primitive integer polynomial on [minX, maxX].
 * Every real root of a square-free polynomial has multiplicity 1, so sign changes alone are
 * necessary and sufficient — zero tolerance heuristics!
 */
function findSquareFreeRootsInXRange(
  poly: readonly bigint[],
  minX: number,
  maxX: number,
): number[] {
  const deg = poly.length - 1;
  if (deg <= 0) return [];

  const inBounds = (x: number): boolean =>
    Number.isFinite(x) && x >= minX * (1 - 1e-12) && x <= maxX * (1 + 1e-12);

  const dedup = (xs: number[]): number[] => {
    const sorted = xs.filter(inBounds).sort((a, b) => a - b);
    const out: number[] = [];
    for (const x of sorted) {
      if (
        out.length === 0 ||
        Math.abs(x - out[out.length - 1]!) > Math.max(1e-12, Math.abs(x) * 1e-11)
      ) {
        out.push(x);
      }
    }
    return out;
  };

  if (deg === 1) {
    // Exact linear root: c0 + c1*x = 0 => x = -c0 / c1
    return dedup([bigIntRatioToNumber(-poly[0]!, poly[1]!)]);
  }

  if (deg === 2) {
    // Exact BigInt discriminant: b^2 - 4ac (zero floating-point cancellation!)
    const c = poly[0]!;
    const b = poly[1]!;
    const a = poly[2]!;
    const disc = b * b - 4n * a * c;
    if (disc < 0n) return [];
    if (disc === 0n) {
      return dedup([bigIntRatioToNumber(-b, 2n * a)]);
    }
    const maxBits = Math.max(bigIntBitLength(a), bigIntBitLength(b), bigIntBitLength(c));
    const shift = Math.max(0, maxBits - 400);
    const aNum = Number(shift > 0 ? a >> BigInt(shift) : a);
    const bNum = Number(shift > 0 ? b >> BigInt(shift) : b);
    const cNum = Number(shift > 0 ? c >> BigInt(shift) : c);
    const sqrtD = bigIntSqrtApprox(shift > 0 ? disc >> BigInt(shift * 2) : disc);
    const q = -0.5 * (bNum + (bNum >= 0 ? sqrtD : -sqrtD));
    const candidates =
      q !== 0 && Number.isFinite(q)
        ? [q / aNum, cNum / q]
        : [(-bNum - sqrtD) / (2 * aNum), (-bNum + sqrtD) / (2 * aNum)];
    return dedup(candidates);
  }

  // Degree >= 3: Rolle's Theorem on square-free derivative P'(x) partitions [minX, maxX] into monotonic intervals
  const deriv = derivativePolyBigInt(poly);
  const derivGcd = polyGcdBigInt(deriv, derivativePolyBigInt(deriv));
  const derivSf = derivGcd.length > 1 ? polyDivExactBigInt(deriv, derivGcd) : deriv;
  const criticalPoints = findSquareFreeRootsInXRange(derivSf, minX, maxX);

  const endpoints = [minX, ...criticalPoints, maxX];
  const signs = endpoints.map((pt) => exactPolySignAtPositiveDouble(poly, pt));
  const found: number[] = [];

  for (let i = 0; i < endpoints.length; i++) {
    if (signs[i] === 0) found.push(endpoints[i]!);
  }
  for (let i = 0; i < endpoints.length - 1; i++) {
    const sA = signs[i]!;
    const sB = signs[i + 1]!;
    if (sA !== 0 && sB !== 0 && sA !== sB) {
      found.push(bisectSquareFreePoly(poly, endpoints[i]!, endpoints[i + 1]!, sA));
    }
  }
  return dedup(found);
}

export function solvePolynomialIrr(
  cashflows: readonly number[],
  maxCashflowAbs: number,
  roundFn: (value: number, digits: number) => number,
): IrrSolveResult {
  if (cashflows.length < 2) {
    return { irrPct: null, status: 'invalid_input', rootsPct: [] };
  }
  let hasPositive = false;
  let hasNegative = false;
  for (const cf of cashflows) {
    if (!Number.isFinite(cf) || Math.abs(cf) > maxCashflowAbs) {
      return { irrPct: null, status: 'invalid_input', rootsPct: [] };
    }
    if (cf > 1e-12) hasPositive = true;
    if (cf < -1e-12) hasNegative = true;
  }
  if (!hasPositive || !hasNegative) {
    return { irrPct: null, status: 'no_sign_change', rootsPct: [] };
  }

  // Exact square-free reduction: P_sf = P / gcd(P, P') turns ALL true multiple roots into simple roots!
  const exactPoly = cashflowsToExactIntegerPoly(cashflows);
  if (exactPoly.length <= 1) {
    return { irrPct: null, status: 'no_real_root', rootsPct: [] };
  }
  const polyGcd = polyGcdBigInt(exactPoly, derivativePolyBigInt(exactPoly));
  const squareFreePoly =
    polyGcd.length > 1 ? polyDivExactBigInt(exactPoly, polyGcd) : exactPoly;

  // Supported range: r in [-99.9999%, +10000%] <=> x = 1/(1+r) in [1/101, 1e6]
  const MIN_X = 1 / 101;
  const MAX_X = 1e6;

  const xs = findSquareFreeRootsInXRange(squareFreePoly, MIN_X, MAX_X);
  if (xs.length > 0) {
    const rates = xs
      .map((x) => 1 / x - 1)
      .filter((r) => Number.isFinite(r) && r > -0.9999995 && r <= 100.0001);
    if (rates.length > 0) {
      rates.sort((a, b) => {
        const diff = Math.abs(a - 0.1) - Math.abs(b - 0.1);
        return Math.abs(diff) > 1e-9 ? diff : a - b;
      });
      const rootsPct = rates.map((r) => roundFn(r * 100, 2));
      return { irrPct: rootsPct[0]!, status: 'ok', rootsPct };
    }
  }

  const wideXs = [
    ...findSquareFreeRootsInXRange(squareFreePoly, 1e-9, MIN_X),
    ...findSquareFreeRootsInXRange(squareFreePoly, MAX_X, 1e9),
  ];
  if (wideXs.length > 0) {
    return { irrPct: null, status: 'out_of_range', rootsPct: [] };
  }
  return { irrPct: null, status: 'no_real_root', rootsPct: [] };
}
