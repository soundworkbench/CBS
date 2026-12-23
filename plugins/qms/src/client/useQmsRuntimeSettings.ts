import { useEffect, useState } from 'react';
import { DEFAULT_QMS_RUNTIME_SETTINGS, type QmsRuntimeSettings } from '../shared/runtimeSettings';
import { fetchQmsRuntimeSettings } from './api';

function complete(data: QmsRuntimeSettings | undefined): data is QmsRuntimeSettings {
  return !!data && Array.isArray(data.productLines) && data.productLines.length > 0 &&
    !!data.rmaSla && !!data.scarVerification && !!data.inspectionRules;
}

/** Built-in defaults until the live settings arrive, and also when they cannot be read. */
export function useQmsRuntimeSettings(): QmsRuntimeSettings {
  const [settings, setSettings] = useState(DEFAULT_QMS_RUNTIME_SETTINGS);
  useEffect(() => {
    const controller = new AbortController();
    fetchQmsRuntimeSettings(controller.signal).then(data => {
      if (!controller.signal.aborted && complete(data)) setSettings(data);
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  return settings;
}
