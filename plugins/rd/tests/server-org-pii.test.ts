import { expect, it } from 'vitest';
import { loadOrgConfig } from '../src/server/org-config';
import { scanMeegleSyncPii, scanZeroPiiStrict } from '../src/server/pii-guard';

it('normalizes only trailing slashes on both configured base URLs', () => {
  const config = loadOrgConfig({
    RD_WORKBENCH_DEFAULT_HOST_URL: 'https://example.com/a//b///',
    RD_WORKBENCH_FEISHU_PROJECT_BASE_URL: 'https://example.org/project/',
  });
  expect(config.defaultHostUrl).toBe('https://example.com/a//b');
  expect(config.feishuProjectBaseUrl).toBe('https://example.org/project');
});

it.each([scanMeegleSyncPii, scanZeroPiiStrict])('retains email reporting paths for notes', (check) => {
  const notes = ['评审 @ 项目组', '联系 team+rd' + '@example.org 复核', '器件 5%'];
  expect(check({ notes })).toEqual([expect.objectContaining({ path: '$.notes[1]', kind: 'email_pattern' })]);
});
