import { productPageSizes } from '../shared/landing-reads';

export { productPageSizes };
export type ProductView = keyof typeof productPageSizes;

export const productViews: { code: ProductView; label: string }[] = [
  { code: 'gallery', label: '画廊' },
  { code: 'grid', label: '表格' },
];
