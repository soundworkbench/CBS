import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Input, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import type { TestProjectOption } from './TestPlansTab';
import type { TestMgmtApiClient, TestRequirementOption } from './testMgmtApi';

export interface TestCaseReqPickerProps {
  api: TestMgmtApiClient;
  projectOptions: TestProjectOption[];
  projectId: string;
  onProjectChange: (projectId: string) => void;
  selectedReqCodes: string[];
  onReqCodesChange: (codes: string[]) => void;
  disabled?: boolean;
}

export function TestCaseReqPicker({
  api,
  projectOptions,
  projectId,
  onProjectChange,
  selectedReqCodes,
  onReqCodesChange,
  disabled = false,
}: TestCaseReqPickerProps) {
  const [search, setSearch] = useState('');
  const [textInput, setTextInput] = useState(selectedReqCodes.join(', '));
  const [options, setOptions] = useState<TestRequirementOption[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setTextInput(selectedReqCodes.join(', '));
  }, [selectedReqCodes]);

  useEffect(() => {
    if (!projectId) {
      setOptions([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void api
        .searchProjectRequirements({ projectId, search: search.trim() || undefined })
        .then((items) => {
          if (!cancelled) setOptions(items);
        })
        .catch(() => {
          if (!cancelled) setOptions([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, search.trim() ? 180 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [api, projectId, search]);

  const selectedSet = useMemo(() => new Set(selectedReqCodes), [selectedReqCodes]);

  const toggleReq = (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    if (selectedSet.has(trimmed)) {
      onReqCodesChange(selectedReqCodes.filter((c) => c !== trimmed));
    } else {
      onReqCodesChange([...selectedReqCodes, trimmed]);
    }
  };

  const handleTextChange = (raw: string) => {
    setTextInput(raw);
    const tokens = raw
      .split(/[,，;；\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    onReqCodesChange([...new Set(tokens)]);
  };

  const projectChoices = useMemo(
    () => [
      { value: '', label: '不限项目' },
      ...projectOptions.map((p) => ({
        value: p.projectId,
        label: formatProjectDisplayName(p.projectId, p.projectName),
      })),
    ],
    [projectOptions],
  );

  return (
    <div className="rd-tm-form-stack" data-case-req-picker="true">
      <div className="rd-tm-field-grid-2">
        <div className="rd-tm-field">
          <label className="rd-tm-field-label" htmlFor="tm-case-project">
            所属项目
          </label>
          <RdSelect
            id="tm-case-project"
            aria-label="所属项目"
            value={projectId}
            disabled={disabled}
            onValueChange={(next) => {
              onProjectChange(next);
              setSearch('');
            }}
            options={projectChoices}
          />
        </div>

        <div className="rd-tm-field">
          <label className="rd-tm-field-label" htmlFor="tm-case-req-search">
            实时搜索项目需求
          </label>
          <Input
            id="tm-case-req-search"
            className="rd-tm-input"
            type="text"
            disabled={disabled || !projectId}
            placeholder={projectId ? '输入需求编号或标题…' : '请先选择所属项目'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {projectId && (
        <div className="rd-tm-req-list" data-req-search-results="true">
          {loading ? (
            <div className="rd-tm-cell-sub" style={{ padding: '4px 6px' }}>
              正在检索项目需求…
            </div>
          ) : options.length === 0 ? (
            <div className="rd-tm-cell-sub" style={{ padding: '4px 6px' }}>
              未找到匹配的项目需求
            </div>
          ) : (
            options.map((req) => {
              const active = selectedSet.has(req.reqCode);
              return (
                <button
                  key={String(req.id || req.reqCode)}
                  type="button"
                  className="rd-tm-req-option"
                  disabled={disabled}
                  data-selected={active ? 'true' : undefined}
                  data-pick-req={req.reqCode}
                  onClick={() => toggleReq(req.reqCode)}
                >
                  <span>
                    <span className="rd-tm-mono" style={{ marginRight: 6 }}>
                      {req.reqCode}
                    </span>
                    <span>{req.title}</span>
                  </span>
                  {active && <StatusPill tone="info">已选</StatusPill>}
                </button>
              );
            })
          )}
        </div>
      )}

      <div className="rd-tm-field">
        <label className="rd-tm-field-label" htmlFor="tm-case-req">
          关联需求编号
        </label>
        <Input
          id="tm-case-req"
          className="rd-tm-input"
          type="text"
          disabled={disabled}
          placeholder="多个需求用逗号分隔，如 REQ-001"
          value={textInput}
          onChange={(e) => handleTextChange(e.target.value)}
        />
      </div>

      {selectedReqCodes.length > 0 && (
        <div className="rd-tm-chip-list" data-selected-req-chips="true">
          {selectedReqCodes.map((code) => (
            <span key={code} className="rd-tm-chip">
              <span className="rd-tm-mono">{code}</span>
              {!disabled && (
                <button
                  type="button"
                  className="rd-tm-chip-btn"
                  aria-label={`移除需求 ${code}`}
                  onClick={() => toggleReq(code)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
