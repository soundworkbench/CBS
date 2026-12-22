import type { BlueprintFeatureNode } from '@soundworkbench/workbench-kit/blueprint';
import { menus } from '../../shared/shell-domain';

type Feature = [nodeId: `crm.${string}.${string}`, title: string, expected: string];
type Scenario = [key: string, title: string, ...features: Feature[]];
type Module = [key: string, title: string, view: string, ...scenarios: Scenario[]];

export function domain(id: string, title: string, page: string, modules: Module[]): BlueprintFeatureNode {
  const path = menus.find(menu => menu.key === page)!.path;
  return {
    id, title, viewForm: '业务域', children: modules.map(([key, name, view, ...scenarios]) => ({
      id: id + '-' + key, title: name, viewForm: view, tabs: scenarios.map(([, label]) => label),
      children: scenarios.map(([slug, label, ...features]) => ({
        id: [id, key, slug].join('-'), title: label, viewForm: view,
        children: features.map(([nodeId, action, expected]): BlueprintFeatureNode => ({
          id: nodeId, title: action, summary: expected, viewForm: view, tabs: [label],
          status: 'planned', evidenceTier: 'L0', evidences: [], entryCoverage: { page: path },
          contract: {
            observableBehaviors: [expected],
            userEntrypoints: [path + ' → ' + name + ' → ' + label],
            preconditionsAndSteps: [
              '准备两条分属不同产品线的合成记录，仅授权其中一条。',
              '在「' + label + '」执行「' + action + '」，核对结果并刷新复查。',
              '切换为无该产品线授权的成员，再次访问并确认无法读取原记录。',
            ],
            knownPitfallsAndRedlines: ['禁止跨产品线汇总或复用旧身份结果。', '权限查询失败时禁止继续操作。'],
          },
          benchmarks: [
            { id: nodeId + '-view', era: 'gen3', product: '场景化销售工作区', summary: name + '通过 ' + view + ' 呈现' + action + '。' },
            { id: nodeId + '-scope', era: 'gen3', product: '多团队协作工作区', summary: '在授权范围内核验' + action + '，' + expected },
          ],
        })),
      })),
    })),
  };
}
