import { useEffect, useState } from 'react';
import type { DrawingPackage, DrawingPackageDetailResponse, DrawingPackagesListResponse } from '../../../shared/drawing-pkg/types';
import type { PlmVaultFile } from '../../../shared/plm/vault';
import { requestAction } from '../../api/workbenchApi';
import { fetchAllPlmVaultFiles } from '../plmApi';

export type Domain = '全部' | '结构' | '硬件' | '固件' | '文档';
export const domains: Domain[] = ['全部', '结构', '硬件', '固件', '文档'];

export function domainOf(name: string, category = ''): Domain {
  if (/^(ecad_|gerber)/.test(category) || /\.(gbr|gtl|gbl|pcbdoc|schdoc|pcb|brd|dsn|drl|pho)$/i.test(name)) return '硬件';
  if (/(^|\/)(fw|firmware)\/|\.(bin|elf|hex|c|cpp|h|hpp|py|ini|cfg|json|yaml|yml)$/i.test(name)) return '固件';
  if (/^(doc_other|spec|cert|avl_report|bom_sheet)$/.test(category) || /\.(xlsx?|csv|docx?|txt|md|pptx?)$/i.test(name)) return '文档';
  return '结构';
}

export function spaceName(value?: string) {
  return value && !/^(product-)?main$/i.test(value.trim()) ? value : '产品空间';
}

export interface Directory { items: DrawingPackage[]; error?: string }

export function useDrawingDirectory(enabled: boolean, version?: number) {
  const [directory, setDirectory] = useState<Directory>({ items: [] });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const items: DrawingPackage[] = [];
      const seen = new Set<string>();
      while (!signal.aborted) {
        const { data } = await requestAction<DrawingPackagesListResponse>({
          action: 'drawingPkgList', params: { offset: items.length, limit: 200 }, signal,
        });
        if (!data.items?.length) break;
        for (const pkg of data.items) {
          if (!pkg.package_code || !pkg.product_code || seen.has(pkg.package_code) ||
              !Number.isSafeInteger(pkg.file_count) || pkg.file_count < 0) {
            throw new Error('图纸包目录数据不完整');
          }
          seen.add(pkg.package_code);
          items.push(pkg);
        }
        if (items.length >= data.total) break;
      }
      if (!signal.aborted) setDirectory({ items });
    }
    void load().catch(() => {
      if (!signal.aborted) setDirectory({ items: [], error: '图纸包目录暂不可用' });
    });
    return () => controller.abort();
  }, [enabled, version]);
  return directory;
}

export function directoryNodes(packages: DrawingPackage[], byPackage: boolean) {
  const nodes = new Map<string, { label: string; product: string; codes: string[]; count: number }>();
  for (const pkg of packages) {
    const key = byPackage ? pkg.package_code : pkg.product_code;
    const product = spaceName(pkg.product_name);
    const node = nodes.get(key) ?? {
      product, label: byPackage ? spaceName(pkg.package_name) : product, codes: [], count: 0,
    };
    node.codes.push(pkg.package_code);
    node.count += pkg.file_count;
    nodes.set(key, node);
  }
  return nodes;
}

export async function packageFiles(codes: string[], signal: AbortSignal) {
  const members = new Map<string, string>();
  const items: PlmVaultFile[] = [];
  // The vault search also matches notes and names. Intersect with authoritative membership.
  for (const code of codes) {
    if (signal.aborted) break;
    const { data } = await requestAction<DrawingPackageDetailResponse>({
      action: 'drawingPkgDetail', params: { package_code: code }, signal,
    });
    const ids = new Set(data.files.map(file => file.file_id));
    if (signal.aborted || !ids.size) continue;
    const result = await fetchAllPlmVaultFiles({ q: code });
    for (const file of result.items) {
      if (ids.has(file.fileId) && !members.has(file.fileId)) {
        items.push(file);
        members.set(file.fileId, code);
      }
    }
  }
  return { items, members };
}
