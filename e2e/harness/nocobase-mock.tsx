import React, { createContext, useContext } from 'react';

export interface MockUserContextValue {
  loading: boolean;
  error: unknown;
  data?: { data?: { id: string; nickname: string; role: string } };
}

export const MockUserContext = createContext<MockUserContextValue>({
  loading: false,
  error: null,
  data: { data: { id: 'u-admin-1001', nickname: 'Alex Rivera', role: 'root' } },
});

export function useCurrentUserContext() {
  return useContext(MockUserContext);
}

export class Plugin {
  app: unknown;
  constructor(app: unknown) {
    this.app = app;
  }
  async load() {}
}
