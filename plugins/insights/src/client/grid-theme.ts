export const productPageSizes = { gallery: 20, grid: 50 } as const;
export type ProductView = keyof typeof productPageSizes;

export const productViews: { code: ProductView; label: string }[] = [
  { code: 'gallery', label: '画廊' },
  { code: 'grid', label: '表格' },
];
