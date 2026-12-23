import { catalogText, object, objects, publicDatasheetUrl } from '../../part-selector/projection';
import { parseSiValue } from '../../parametric-lib/si-unit-parser';
import { officialPhoto } from '../../plm-media/https';
import type { ProviderName } from './types';

type Row = Record<string, unknown>;
const text = (x: unknown) => catalogText(x, 255);
const identifier = (x: unknown) => typeof x === 'number' ? x : text(x) || null;
export function parameter(label: unknown, raw: unknown, id?: unknown, value?: unknown) {
  const parameterText = text(label), valueText = text(raw);
  const si = parseSiValue(valueText);
  return {
    parameterId: identifier(id), parameterText, valueId: identifier(value), valueText,
    unit: si?.base_unit || '', siBaseValue: si?.base_unit ? si.numeric_base_value : null,
  };
}
export type Parameter = ReturnType<typeof parameter>;
export type CatalogItem = {
  taxonomy_standard: 'digikey_v4' | 'gb_iso_mech' | 'whole_machine';
  cleansing_source: ProviderName | 'rule' | 'manual';
  category_path: string; provider_part_id: string; manufacturer: string; mpn: string;
  package_case: string; mounting_type: string; operating_temp: string; rohs_status: string;
  lifecycle_status: 'Active' | 'NRND' | 'Obsolete' | 'LastTimeBuy' | 'Unknown';
  datasheet_url: string | null; catalog_photo_url: string | null;
  parameters_json: Parameter[]; spec_normalized: string;
};

function lifecycle(raw: unknown): CatalogItem['lifecycle_status'] {
  switch (text(raw).toLowerCase().replace(/[ -]/g, '')) {
    case 'active': return 'Active';
    case 'nrnd': case 'notfornewdesigns': case 'notrecommendedfornewdesigns': return 'NRND';
    case 'lasttimebuy': return 'LastTimeBuy';
    case 'obsolete': case 'discontinued': case 'eol': return 'Obsolete';
    default: return 'Unknown';
  }
}
function path(category: unknown) {
  const result: string[] = [];
  let node = object(category);
  while (node.Name && result.length < 12) {
    result.push(text(node.Name));
    node = objects(node.ChildCategories)[0] ?? object(node.ChildCategory);
  }
  return result.join(' / ');
}
export function mapProduct(provider: ProviderName, row: Row): CatalogItem {
  const dk = provider === 'digikey_v4', mouser = provider === 'mouser';
  const parameters_json = (dk
    ? objects(row.Parameters).map(p => parameter(p.ParameterText, p.ValueText, p.ParameterId, p.ValueId))
    : mouser ? objects(row.ProductAttributes).map(p => parameter(p.AttributeName, p.AttributeValue))
    : objects(row.paramVOList ?? row.parameters).map(p => parameter(p.paramNameEn ?? p.paramName, p.paramValueEn ?? p.paramValue, p.paramId))
  ).filter(p => p.parameterText && p.valueText).slice(0, 160);
  const field = (label: string) => parameters_json.find(p => p.parameterText.toLowerCase() === label)?.valueText ?? '';
  const mpn = text(dk ? row.ManufacturerProductNumber : mouser ? row.ManufacturerPartNumber : row.productModel);
  const manufacturer = text(dk ? object(row.Manufacturer).Name : mouser ? row.Manufacturer : row.brandNameEn ?? row.brandName);
  const category_path = dk ? path(row.Category) : text(mouser ? row.Category : row.catalogNameEn ?? row.catalogName);
  const package_case = field('package / case') || text(row.PackageCase ?? row.encapStandard) || field('supplier device package');
  const provider_part_id = text(dk ? objects(row.ProductVariations)[0]?.DigiKeyProductNumber ?? row.DigiKeyProductNumber
    : mouser ? row.MouserPartNumber : row.productCode) || mpn;
  const concise = [mpn, package_case, ...parameters_json.filter(p => p.valueText !== package_case && p.valueText !== '-')
    .slice(0, 4).map(p => p.valueText)].filter(Boolean);
  return {
    taxonomy_standard: 'digikey_v4', cleansing_source: provider, mpn, manufacturer, category_path, package_case,
    provider_part_id, parameters_json, spec_normalized: concise.join(' · ').slice(0, 300),
    mounting_type: field('mounting type') || field('mounting style'), operating_temp: field('operating temperature'),
    rohs_status: text(object(row.Classifications).RohsStatus ?? object(row.Classifications).RoHSStatus ?? row.ROHSStatus ?? row.RoHSStatus ?? row.rohsStatus),
    lifecycle_status: lifecycle(object(row.ProductStatus).Status ?? row.LifecycleStatus ?? row.lifecycleStatus),
    datasheet_url: publicDatasheetUrl(row.DatasheetUrl ?? row.DataSheetUrl ?? row.pdfUrl ?? row.datasheetUrl),
    catalog_photo_url: officialPhoto(row.PhotoUrl ?? row.ImagePath ?? row.productImageUrl ?? row.productImage ?? row.imageUrl),
  };
}
