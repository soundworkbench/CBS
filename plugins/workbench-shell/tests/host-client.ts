import { createContext, useContext } from 'react';
import type { HostProfile } from '../src/client/viewer';

export class Plugin {}
const fixtureUser = () => ({ id: 1, roles: ['viewer', 'limited', 'root'].map(name => ({ name })) });
export const hostProfile = createContext<HostProfile>({
  data: { data: fixtureUser() },
  async refreshAsync() { this.data = { data: fixtureUser() }; },
});
export function useCurrentUserContext() { return useContext(hostProfile); }
