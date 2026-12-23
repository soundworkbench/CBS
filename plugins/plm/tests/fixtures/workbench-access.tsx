import React from 'react';
import { AccessControlProvider } from '../../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../../src/shared/access-control';

export function WithWorkbenchRole({
  role = 'rd_builder',
  children,
}: React.PropsWithChildren<{ role?: string }>) {
  const profile = { userId: '7', roles: [role], ...computeWorkbenchCapabilities([role]) };
  return <AccessControlProvider initialProfile={profile}>{children}</AccessControlProvider>;
}
