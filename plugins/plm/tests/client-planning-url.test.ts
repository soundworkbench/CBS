import { expect, it } from 'vitest';
import { feishuProjectUrl } from '../src/client/lib/ipd';

it('handles neutral configuration and an injected planning endpoint without leaking credentials', () => {
  expect(feishuProjectUrl('A/B')).toBe('https://planning.example.com/project/detail/A%2FB');
  const withUrl = (planningBaseUrl: string) => feishuProjectUrl('A/B', { endpoints: { planningBaseUrl } });
  expect(withUrl('https://plan.example.org/work/')).toBe('https://plan.example.org/work/project/detail/A%2FB');
  for (const invalid of ['', 'http://plan.example.org', 'https://plan.example.org/?a=b', 'invalid']) {
    expect(withUrl(invalid)).toBe(feishuProjectUrl('A/B'));
  }
});
