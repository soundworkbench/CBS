import { useLayoutEffect } from 'react';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import productHubCss from './product-hub.css?raw';

const PRODUCT_HUB_STYLE_ID = 'swb-rd-product-hub-styles';

export function ensureProductHubStyles(): void {
  ensureKitRecordsStyles();
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(PRODUCT_HUB_STYLE_ID);
  if (existing) {
    if (existing.textContent !== productHubCss) existing.textContent = productHubCss;
    return;
  }
  const style = document.createElement('style');
  style.id = PRODUCT_HUB_STYLE_ID;
  style.textContent = productHubCss;
  document.head.appendChild(style);
}

export function useProductHubStyles(): void {
  useLayoutEffect(() => {
    ensureProductHubStyles();
  }, []);
}
