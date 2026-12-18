import {
  inferPackageDiscipline, matchesPackagePurpose,
  type DrawingPackage, type DrawingPackagesListResponse, type DrawingPurpose,
} from './types.js';

export interface ListDrawingPackagesFilter {
  product_code?: string;
  status?: string;
  stage_stamp?: string;
  discipline?: string;
  purpose?: string;
  craft_folder?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

// Keep only the requested page and facets while scanning ordered batches.
export function drawingPackagePage(filter: ListDrawingPackagesFilter) {
  const limit = Number.isSafeInteger(filter.limit) ? Math.min(200, Math.max(1, filter.limit!)) : 50;
  const offset = Number.isSafeInteger(filter.offset) ? Math.max(0, filter.offset!) : 0;
  const normalize = (value?: string) => value?.trim().toLowerCase() || 'all';
  const product = normalize(filter.product_code);
  const status = normalize(filter.status);
  const stamp = normalize(filter.stage_stamp);
  const discipline = normalize(filter.discipline);
  const purpose = normalize(filter.purpose) as DrawingPurpose;
  const folder = filter.craft_folder?.trim();
  const query = filter.q?.trim().toLowerCase();
  const groups = new Map<string, DrawingPackagesListResponse['productCounts'][number]>();
  const folders = new Set<string>();
  const items: DrawingPackage[] = [];
  let total = 0;
  const counters = {
    total: 0, draft: 0, in_signoff: 0, approved: 0, released: 0, superseded: 0, locked_count: 0,
  };

  function add(pkg: DrawingPackage) {
    counters.total++;
    counters[pkg.status]++;
    if (pkg.sign_before_download && pkg.status !== 'approved' && pkg.status !== 'released') {
      counters.locked_count++;
    }
    for (const name of pkg.craft_folders) folders.add(name);
    if (status !== 'all' && pkg.status !== status) return;
    if (stamp !== 'all' && pkg.stage_stamp !== stamp) return;
    if (discipline !== 'all' && inferPackageDiscipline(pkg) !== discipline) return;
    if (!matchesPackagePurpose(pkg, purpose)) return;
    if (folder && !pkg.craft_folders.includes(folder)) return;
    if (query && ![pkg.package_code, pkg.product_code, pkg.product_name, pkg.package_name,
      pkg.owner_name, ...pkg.craft_folders].some((text) => text.toLowerCase().includes(query))) return;

    // The rail must still offer other products when one model is selected.
    const key = pkg.product_code.toLowerCase();
    const group = groups.get(key) ?? { code: pkg.product_code, name: pkg.product_name, count: 0 };
    group.count++;
    groups.set(key, group);
    if (product !== 'all' && key !== product) return;
    if (total >= offset && items.length < limit) items.push(pkg);
    total++;
  }

  function result(): DrawingPackagesListResponse {
    return {
      items, total, limit, offset, counters,
      productCounts: [...groups.values()].sort((a, b) => a.code.localeCompare(b.code)),
      craftFolders: [...folders].sort((a, b) => a.localeCompare(b)),
    };
  }
  return { add, result };
}
