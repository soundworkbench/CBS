import { expect, it } from 'vitest';
import { drawingWindow, sample } from './fixtures/engineering-sample';

it('shares a consistent drawing page across browser and service examples', () => {
  expect(sample).toMatchObject({
    fileCount: 4920, pageCount: 99, lastFile: 'VLT-4920', firstPageTail: 'VLT-4871',
    pageOne: '第 1 / 99 页', pageTwo: '第 2 / 99 页', countText: '4,920',
  });
  expect(drawingWindow(50, 50)).toMatchObject({ pageCount: 1, firstPageTail: 'VLT-1' });
  expect(drawingWindow(51, 50)).toMatchObject({ pageCount: 2, firstPageTail: 'VLT-2' });
  expect(() => drawingWindow(1, 0)).toThrow(RangeError);
  expect(() => drawingWindow(1.5, 1)).toThrow(RangeError);
});

it('keeps the two independent material and revision examples distinct', () => {
  expect([sample.lowerPart, sample.middlePart, sample.sensor]).toEqual(['7049999700', '7049999800', '7049999899']);
  expect([sample.oldPart, sample.replacement]).toEqual(['7004-OLD', '7004-NEW']);
  expect([sample.sourcePart, sample.alternatePart]).toEqual(['7004008936', '7004008937']);
  expect(sample.bomKey).toBe('5011001001|1000|1|01');
});
