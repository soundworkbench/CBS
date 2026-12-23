// @vitest-environment jsdom
import { chooseOption, inspectOptions } from './rd-select';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FlowNodeAiPrereviewBox,
  inferAiPrereviewStageCode,
  resolveAiPrereviewStageCode,
} from '../src/client/components/FlowNodeAiPrereviewBox';

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ data: { projects: [], rows: [], total: 0 } }));
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe('P1-2: Exact AI Pre-Review Stage Mapping & Manual Selection Guard', () => {
  it('offers exactly the eight formal gates and prefers the actual node over a legacy code', async () => {
    render(<FlowNodeAiPrereviewBox projectCode="P-1" nodeKey="node_3_22" nodeCode="TR5" defaultExpanded />);
    const trigger = screen.getByTestId('ai-prereview-stage-select');
    expect(trigger.textContent).toContain('3.22 研发立项');
    const options = await inspectOptions(trigger);
    expect(options.map(o => [o.value, o.label])).toEqual([
      ['node_1_13', '1.13 市场立项（任务书评审）'],
      ['node_2_17', '2.17 方案立项（市场评审）'],
      ['node_3_10', '3.10 产品总设计方案评审'],
      ['node_3_22', '3.22 研发立项（计划决策评审）'],
      ['node_4_9', '4.9 详设方案评审'],
      ['node_4_17', '4.17 验证立项（研发决策评审）'],
      ['node_5_24', '5.24 研发交付评审'],
      ['node_6_15', '6.15 推广立项（发布决策评审）'],
    ]);
  });

  it('maps Feishu PDP TR3·DCP2 (研发评审) to PDCP and distinguishes pure TR3 detailed design', () => {
    expect(
      resolveAiPrereviewStageCode({
        nodeKey: 'sample_stage_1',
        nodeCode: 'TR3·DCP2',
        rawNodeName: '研发评审',
        nodeTitle: '研发',
        nodeStage: '计划',
      }),
    ).toEqual({ stageCode: 'PDCP', requiresManualSelection: false });

    expect(
      resolveAiPrereviewStageCode({
        nodeCode: 'TR3·DCP2',
        rawNodeName: '详细设计方案评审',
        nodeTitle: '详设',
        nodeStage: '开发',
      }),
    ).toEqual({ stageCode: 'TR3', requiresManualSelection: false });

    expect(
      resolveAiPrereviewStageCode({
        nodeKey: 'gate_tr3',
        nodeCode: 'TR3',
        rawNodeName: '详细设计方案评审',
        nodeStage: '开发',
      }),
    ).toEqual({ stageCode: 'TR3', requiresManualSelection: false });
  });

  it('maps Feishu DCP3 (simplified title 发布) and Native TR6·GA to GA without ever defaulting to TR5 or TR6', () => {
    expect(
      resolveAiPrereviewStageCode({
        nodeKey: 'sample_stage_4',
        nodeCode: 'DCP3',
        rawNodeName: '发布评审',
        nodeTitle: '发布',
        nodeStage: '发布',
      }),
    ).toEqual({ stageCode: 'GA', requiresManualSelection: false });

    expect(
      resolveAiPrereviewStageCode({
        nodeTitle: '发布',
        nodeStage: '发布',
      }),
    ).toEqual({ stageCode: 'GA', requiresManualSelection: false });

    expect(
      resolveAiPrereviewStageCode({
        nodeKey: 'gate_tr6',
        nodeCode: 'TR6·GA',
        rawNodeName: 'MP 发布评审',
        nodeStage: '发布',
      }),
    ).toEqual({ stageCode: 'GA', requiresManualSelection: false });
  });

  it('never silently maps TR5A -> TR5 or unsupported gates -> TR5; keeps strict token boundaries for TR4/TR4A/TR5/TR6', () => {
    const tr5a = resolveAiPrereviewStageCode({
      nodeKey: 'gate_tr5a',
      nodeCode: 'TR5A',
      rawNodeName: 'PVT 小批试产评审',
      nodeStage: '验证',
    });
    expect(tr5a.stageCode).toBeNull();
    expect(tr5a.requiresManualSelection).toBe(true);
    expect(inferAiPrereviewStageCode('TR5A', 'PVT 小批试产评审', '验证')).toBeNull();

    const dcp0 = resolveAiPrereviewStageCode({
      nodeKey: 'sample_stage_2',
      nodeCode: 'DCP0',
      rawNodeName: '任务书评审',
      nodeTitle: '任务书',
      nodeStage: '立项',
    });
    expect(dcp0.stageCode).toBeNull();
    expect(dcp0.requiresManualSelection).toBe(true);

    expect(inferAiPrereviewStageCode('TR1·DCP1', '市场', '概念', 'sample_stage_5', '市场评审')).toBe('CDCP');
    expect(inferAiPrereviewStageCode('TR2', '总设计', '计划', 'sample_stage_3', '产品总设计方案评审')).toBe('TR2');
    expect(inferAiPrereviewStageCode('TR4', 'EVT原型机', '开发', 'gate_tr4', 'EVT 原型机验证评审')).toBe('TR4');
    expect(inferAiPrereviewStageCode('TR4A', '验证', '开发', 'sample_stage_7', '验证评审')).toBe('TR4A');
    expect(inferAiPrereviewStageCode('TR5', 'DVT', '验证', 'sample_stage_0', 'DVT试产')).toBe('TR5');
    expect(inferAiPrereviewStageCode('TR6', 'PVT', '发布', 'sample_stage_8', 'PVT试产')).toBe('TR6');
  });

  it('requires manual TR3 vs TR4 selection when legacy Feishu node code TR4 conflicts with 详设方案评审', async () => {
    const conflict = resolveAiPrereviewStageCode({
      nodeKey: 'sample_stage_6',
      nodeCode: 'TR4',
      rawNodeName: '详设方案评审',
      nodeTitle: '详设',
      nodeStage: '开发',
    });
    expect(conflict.stageCode).toBeNull();
    expect(conflict.requiresManualSelection).toBe(true);
    expect(conflict.reason).toContain('TR3');
    expect(conflict.reason).toContain('TR4');
    expect(inferAiPrereviewStageCode('TR4', '详设', '开发', 'sample_stage_6', '详设方案评审')).toBeNull();

    const { container } = render(
      <FlowNodeAiPrereviewBox
        projectCode="MEEGLE-LEGACY-TR4"
        projectName="飞书老项目"
        nodeKey="sample_stage_6"
        nodeCode="TR4"
        rawNodeName="详设方案评审"
        nodeTitle="详设"
        nodeStage="开发"
      />,
    );
    expect(
      container.querySelector('[data-flow-node-ai-prereview="true"]')?.getAttribute('data-ai-prereview-stage'),
    ).toBe('manual_required');

    fireEvent.click(screen.getByRole('button', { name: /一键 AI 预评审/ }));
    expect(container.querySelector('[data-ai-prereview-manual-prompt="true"]')).toBeTruthy();
    expect(container.querySelector('[data-ai-prereview-awaiting-stage="true"]')).toBeTruthy();

    const select = screen.getByLabelText('手动选择目标预审阶段') as HTMLButtonElement;
    await chooseOption(select, 'node_4_9');
    expect(
      container.querySelector('[data-flow-node-ai-prereview="true"]')?.getAttribute('data-ai-prereview-stage'),
    ).toBe('node_4_9');
  });

  it('prompts for explicit manual stage selection in FlowNodeAiPrereviewBox on TR5A instead of auto-submitting TR5', async () => {
    const { container } = render(
      <FlowNodeAiPrereviewBox
        projectCode="NAT-TR5A-01"
        projectName="光学样机试产项目"
        nodeKey="gate_tr5a"
        nodeCode="TR5A"
        rawNodeName="PVT 小批试产评审"
        nodeStage="验证"
      />,
    );

    expect(
      container.querySelector('[data-flow-node-ai-prereview="true"]')?.getAttribute('data-ai-prereview-stage'),
    ).toBe('manual_required');

    fireEvent.click(screen.getByRole('button', { name: /一键 AI 预评审/ }));
    expect(container.querySelector('[data-ai-prereview-manual-prompt="true"]')).toBeTruthy();
    expect(container.querySelector('[data-ai-prereview-awaiting-stage="true"]')).toBeTruthy();

    const select = screen.getByLabelText('手动选择目标预审阶段') as HTMLButtonElement;
    await chooseOption(select, 'node_6_15');
    expect(
      container.querySelector('[data-flow-node-ai-prereview="true"]')?.getAttribute('data-ai-prereview-stage'),
    ).toBe('node_6_15');
  });
});
