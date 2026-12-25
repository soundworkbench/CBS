import { errorText } from '../api/feedback';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  computeWorkbenchCapabilities,
  DEFAULT_READONLY_CAPABILITIES,
  getStandardRoleLabel,
  type AccessProfileMeResponse,
  type PrimaryWorkbenchRole,
  type StandardWorkbenchRole,
  type WorkbenchCapabilities,
} from '../../shared/access-control/types';
import type { RdViewer } from '../../shared/shell-domain';
import { bumpRoleRevision, clearSwrCache } from '../api/routeCache';
import { useViewer } from '../viewer';
import {
  fetchAccessProfileMeApi,
  useAccessControlAuth,
} from './accessControlApi';

function normalizeRoleSignature(userId?: string | null, roles?: readonly string[] | null): string {
  const uid = userId != null ? String(userId).trim() : '';
  const sorted = Array.isArray(roles)
    ? [...new Set(roles.map((r) => String(r ?? '').trim()).filter(Boolean))].sort()
    : [];
  return `${uid}::${sorted.join(',')}`;
}

function hydrateProfileFromViewer(viewer?: RdViewer): AccessProfileMeResponse | null {
  if (!viewer || !viewer.viewerKey?.trim() || !Array.isArray(viewer.roles)) return null;
  const computed = computeWorkbenchCapabilities(viewer.roles, { rolesVerifiedFromDb: true });
  return {
    userId: viewer.viewerKey,
    roles: [...viewer.roles],
    standardRoles: computed.standardRoles,
    primaryRole: computed.primaryRole,
    primaryRoleLabel: computed.primaryRoleLabel,
    isAdmin: computed.isAdmin,
    capabilities: computed.capabilities,
  };
}

export interface WorkbenchCapabilitiesContextValue {
  displayName?: string;
  loading: boolean;
  loaded: boolean;
  error: string | null;
  userId: string | null;
  roles: string[];
  standardRoles: StandardWorkbenchRole[];
  primaryRole: PrimaryWorkbenchRole;
  primaryRoleLabel: string;
  isAdmin: boolean;
  accessAdminEnabled: boolean | null;
  capabilities: WorkbenchCapabilities;
  refresh: () => Promise<void>;
}

const FAIL_CLOSED_DEFAULT_VALUE: WorkbenchCapabilitiesContextValue = {
  loading: false,
  loaded: false,
  error: null,
  userId: null,
  roles: [],
  standardRoles: [],
  primaryRole: 'none',
  primaryRoleLabel: getStandardRoleLabel('none'),
  isAdmin: false,
  accessAdminEnabled: false,
  capabilities: { ...DEFAULT_READONLY_CAPABILITIES },
  refresh: async () => {},
};

const AccessControlContext = createContext<WorkbenchCapabilitiesContextValue>(
  FAIL_CLOSED_DEFAULT_VALUE,
);

const AccessControlMountedContext = createContext<boolean>(false);

export interface AccessControlProviderProps {
  apiClient?: APIClientLike | null;
  initialProfile?: AccessProfileMeResponse | null;
  skipInitialFetch?: boolean;
  children: React.ReactNode;
}

/**
 * Role-aware capability provider for the entire SoundWorkbench R&D Workbench.
 * Strictly fail-closed: before `accessProfileMe` resolves or on any auth/network error,
 * all 9 capability flags remain `false` (read-only mode).
 */
export const AccessControlProvider: React.FC<AccessControlProviderProps> = ({
  apiClient,
  initialProfile = null,
  skipInitialFetch = false,
  children,
}) => {
  useAccessControlAuth(apiClient);
  const viewer = useViewer();
  const viewerHydrated = useMemo(() => hydrateProfileFromViewer(viewer), [viewer]);
  const seedProfile = initialProfile ?? viewerHydrated;

  const [profile, setProfile] = useState<AccessProfileMeResponse | null>(seedProfile);
  const [profileResolved, setProfileResolved] = useState<boolean>(Boolean(initialProfile));
  const [loading, setLoading] = useState<boolean>(!seedProfile && !skipInitialFetch);
  const [loaded, setLoaded] = useState<boolean>(Boolean(seedProfile));
  const [error, setError] = useState<string | null>(null);
  const profileRef = useRef<AccessProfileMeResponse | null>(profile);
  profileRef.current = profile;

  const refresh = useCallback(async () => {
    const silent = Boolean(profileRef.current);
    if (!silent) setLoading(true);
    setError(null);
    try {
      const next = await fetchAccessProfileMeApi();
      const prev = profileRef.current;
      if (
        prev &&
        normalizeRoleSignature(prev.userId, prev.roles) !==
          normalizeRoleSignature(next.userId, next.roles)
      ) {
        bumpRoleRevision();
      }
      setProfile(next);
      setProfileResolved(true);
      setLoaded(true);
    } catch (err) {
      // Fail-closed: clear profile to read-only capabilities on any error
      setProfile(null);
      setProfileResolved(true);
      setLoaded(true);
      setError(errorText(err, '无法加载当前用户角色能力'));
      clearSwrCache();
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialProfile) {
      setProfile(initialProfile);
      setProfileResolved(true);
      setLoaded(true);
      setLoading(false);
      return;
    }
    if (viewerHydrated && !profileRef.current) {
      setProfile(viewerHydrated);
      setLoaded(true);
      setLoading(false);
    }
    if (!skipInitialFetch) {
      void refresh();
    }
  }, [initialProfile, viewerHydrated, skipInitialFetch, refresh]);

  const value = useMemo<WorkbenchCapabilitiesContextValue>(() => {
    if (!profile || loading) {
      return {
        loading,
        loaded,
        error,
        userId: null,
        roles: [],
        standardRoles: [],
        primaryRole: 'none',
        primaryRoleLabel: getStandardRoleLabel('none'),
        isAdmin: false,
        accessAdminEnabled: loading ? null : false,
        capabilities: { ...DEFAULT_READONLY_CAPABILITIES },
        refresh,
      };
    }

    const hasRoles = Array.isArray(profile.roles) && profile.roles.length > 0;
    const roleFallbackCapabilities = hasRoles
      ? computeWorkbenchCapabilities(profile.roles, { rolesVerifiedFromDb: true }).capabilities
      : DEFAULT_READONLY_CAPABILITIES;
    const explicitCapabilities = hasRoles
      ? Object.fromEntries(Object.entries(profile.capabilities ?? {}).filter(([, value]) => typeof value === 'boolean'))
      : {};

    return {
      loading,
      loaded,
      error,
      userId: profile.userId,
      displayName: profile.displayName,
      roles: hasRoles ? profile.roles : [],
      standardRoles: profile.standardRoles,
      primaryRole: profile.primaryRole,
      primaryRoleLabel: profile.primaryRoleLabel || getStandardRoleLabel(profile.primaryRole),
      isAdmin: Boolean(profile.isAdmin),
      accessAdminEnabled:
        typeof profile.accessAdminEnabled === 'boolean'
          ? profile.accessAdminEnabled
          : profileResolved
            ? true
            : null,
      capabilities: {
        ...DEFAULT_READONLY_CAPABILITIES,
        ...roleFallbackCapabilities,
        ...explicitCapabilities,
      },
      refresh,
    };
  }, [profile, profileResolved, loading, loaded, error, refresh]);

  return (
    <AccessControlMountedContext.Provider value={true}>
      <AccessControlContext.Provider value={value}>
        {children}
      </AccessControlContext.Provider>
    </AccessControlMountedContext.Provider>
  );
};

export function useHasAccessControlProvider(): boolean {
  return useContext(AccessControlMountedContext);
}

export function useAccessControlContext(): WorkbenchCapabilitiesContextValue {
  return useContext(AccessControlContext);
}

/**
 * Consumed by host workbench panels to hide or disable write/governance actions
 * based on server-verified DB roles. Always defaults fail-closed (all flags false).
 */
export function useWorkbenchCapabilities(): WorkbenchCapabilitiesContextValue {
  return useContext(AccessControlContext);
}

export function canConfigureGovernance({ capabilities, standardRoles, roles }: WorkbenchCapabilitiesContextValue) {
  return capabilities.canManageAccess === true || standardRoles.includes('rd_pmo') ||
    roles.some(role => /^(rd_)?pmo$/i.test(role.trim()));
}

export function useWorkbenchRoleAccess(allowedRoles: readonly string[]): boolean {
  const { roles } = useWorkbenchCapabilities();
  return roles.some((role) => allowedRoles.includes(role));
}
