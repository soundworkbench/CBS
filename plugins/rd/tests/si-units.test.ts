import { describe, expect, it } from 'vitest';
import { parseSiValue } from '../src/server/parametric-lib/si-unit-parser';

describe('Engineering units', () => {
  it('normalizes prefixes while preserving dimensions', () => {
    expect(parseSiValue('4.7kΩ', 'Ω')?.numeric_base_value).toBe(4700);
    expect(parseSiValue('2MiB', 'B')?.numeric_base_value).toBe(2097152);
    expect(parseSiValue('5V', 'Ω')).toBeNull();
    expect(parseSiValue('10%', 'V')).toBeNull();
  });
});
