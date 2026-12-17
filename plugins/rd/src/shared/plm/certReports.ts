import type { PlmComplianceCert } from './quality';

export const PLM_CERT_TYPES = [
  '防爆Ex', 'CE', 'FCC', '计量型式批准', 'EMC', 'RoHS', 'REACH', '厂商声明',
] as const;

export function safeReportLink(value?: string): boolean {
  if (!value || !/^https:\/\//i.test(value) || /[\x00-\x20\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password &&
      !Array.from(url.searchParams.keys()).some(key => /token|secret|password|signature|credential|api[_-]?key/i.test(key));
  } catch {
    return false;
  }
}

export function certMatchesQuery(cert: PlmComplianceCert, query: string) {
  return [cert.certNo, cert.certType, cert.material, cert.productName, cert.authority,
    cert.reportName, cert.reportSubtype, cert.objectCategory, cert.supplierOrClient, cert.sourceChannel]
    .join(' ').toLowerCase().includes(query);
}
