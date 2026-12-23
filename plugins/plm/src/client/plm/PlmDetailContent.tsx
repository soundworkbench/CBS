import type { ReactNode } from 'react';

export interface PlmDrawerPayload {
  swapKey: string;
  title: string;
  subtitle: string;
  headerAction?: ReactNode;
  body: ReactNode;
  footer?: ReactNode;
  width?: number;
}

export {
  PlmPartDetailContent,
  type PlmPartDetailProps,
} from './PlmPartDetailContent.js';

export {
  PlmPart3dCard,
  extract3dFormatTag,
  sortAttached3dFiles,
  isDrawer3dUploadStillCurrent,
  type PlmPart3dCardProps,
} from './PlmPart3dCard.js';

export {
  bumpMinorRev,
  PlmEcnDetailContent,
  PlmNewEcnFormContent,
  type PlmEcnDetailProps,
  type PlmNewEcnFormProps,
} from './PlmEcnDetailDrawers.js';
