import organization from '../../../../org/default/organization.json';

// An assembler may supply this plugin's approved upstream hosts and wire field.
// Media aliases are accepted in mirror records only, never as sync destinations.
interface InsightsConfig {
  dataHost: string;
  mediaHost: string;
  relevanceField: string;
}

const config = (organization as { insights?: InsightsConfig }).insights;
export const dataHost = config?.dataHost ?? 'data.example.invalid';
export const mediaHost = config?.mediaHost ?? 'media.example.invalid';
export const relevanceField = config?.relevanceField ?? 'relevantToOrganization';
export const urnPrefix = 'urn:' + organization.organizationId + ':ins:';
