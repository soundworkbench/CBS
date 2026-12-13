import type { TechStatus, TechTree } from '../src/shared/panels';

import organization from '../src/shared/default-organization.json';
const projection = organization.projection;
const merged: string[] = projection.merge;
type Technology = { id: string; name: string; domainId: string; historicalStatus?: string };
type Ontology = {
  generatedTechnologyDomains: { id: string; name: string }[];
  generatedWaistProTechs: Technology[];
  generatedSubTechnologies: { id: string; name: string; parentId: string }[];
  generatedWaistTechPlatforms: { id: string; name: string; technical_scope?: string }[];
  generatedTechProEdges: [string, string][];
};

const isStatus = (value: string | undefined): value is TechStatus =>
  value === '已成熟' || value === '需迭代' || value === '未掌握' || value === '规划方向';

export function projectTechTree(source: Ontology): TechTree {
  const names = new Map<string, string>();
  const domains = source.generatedTechnologyDomains.map(({ id, name }) => {
    const technologies = source.generatedWaistProTechs.filter((item) => item.domainId === id && !merged.slice(1).includes(item.id))
      .map((item) => {
        const ai = item.id === merged[0];
        const ids = ai ? merged : [item.id];
        const name = ai ? projection.name : item.name;
        ids.forEach((key) => names.set(key, name));
        return {
          id: item.id, name, statuses: [...new Set(source.generatedWaistProTechs.filter((tech) => ids.includes(tech.id))
            .map(({ historicalStatus }) => historicalStatus).filter(isStatus))],
          subtechnologies: source.generatedSubTechnologies.filter(({ parentId }) => ids.includes(parentId))
            .map(({ id, name }) => ({ id, name })),
        };
      });
    if (projection.domain && id === projection.domain) technologies.push({
      id: projection.plannedId, name: projection.plannedName, statuses: ['规划方向'], subtechnologies: [],
    });
    return { id, name, technologies };
  });
  const platforms = source.generatedWaistTechPlatforms.map(({ id, name, technical_scope: scope }) => ({
    id, name, scope, technologies: [...new Set(source.generatedTechProEdges.flatMap(([platform, technology]) => {
      const related = names.get(technology);
      return id === platform && related ? [related] : [];
    }))],
  }));
  return { domains, platforms };
}
