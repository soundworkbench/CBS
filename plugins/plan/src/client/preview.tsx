import React from 'react';
import { createRoot } from 'react-dom/client';
import { PlanningWorkbenchView, type Location } from './Workbench';
import { planningDestination, planningPath } from '../shared/workbench';
import type { HostApiClient } from './api';

const api: HostApiClient = {
  async request({ url, method, params, data, signal }) {
    const query = new URLSearchParams(Object.entries(params ?? {}).map(([key, value]) => [key, String(value)]));
    const response = await fetch('/api/' + url + '?' + query, {
      method: method.toUpperCase(), signal,
      ...(method === 'post' && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    });
    const body = await response.json();
    if (!response.ok) throw { response: { status: response.status, data: body } };
    return { data: body };
  },
};

const location: Location = window.location;
const destination = planningDestination(location.pathname, location.search, location.hash);
if (location.pathname === '/') window.location.replace(planningPath);
else if (destination !== location.pathname + location.search + location.hash) window.location.replace(destination);
else createRoot(document.getElementById('app')!).render(<PlanningWorkbenchView client={api} location={location} />);
