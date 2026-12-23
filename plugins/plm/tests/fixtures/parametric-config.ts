import { CATEGORY_SEEDS, PARAM_TEMPLATE_SEEDS } from '../../src/server/parametric-lib/catalog-seed';

export function configCollection(name: string) {
  if (name === 'rd_plm_categories') return { model: { findAll: async () => CATEGORY_SEEDS } };
  if (name === 'rd_plm_param_templates') return { model: { findAll: async () => PARAM_TEMPLATE_SEEDS } };
}
