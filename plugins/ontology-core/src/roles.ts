// This role grants access to the component gallery only, never to ontology records.
export const DESIGN_SYSTEM_VIEWER = 'design_system_viewer';

export const ROLE = {
  admin: 'root',
  steward: 'ontology_steward',
  reviewer: 'ontology_reviewer',
  reader: 'ontology_reader',
  integration: 'ontology_integration',
} as const;

export const READ_ROLES = [ROLE.admin, ROLE.steward, ROLE.reviewer, ROLE.reader, ROLE.integration] as const;

export function canReadOntology(roles: readonly string[]) {
  return !roles.includes(DESIGN_SYSTEM_VIEWER) && READ_ROLES.some(role => roles.includes(role));
}
