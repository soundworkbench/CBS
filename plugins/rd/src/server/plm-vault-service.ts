/**
 * Thin compatibility facade re-exporting focused PLM Vault & Release Package modules under `./plm/`.
 * Preserves 100% API compatibility for `plugin.ts`, sibling services, and existing tests.
 */
export {
  createVaultStorageAdapter,
  getVaultRootDir,
  LocalVaultStorageAdapter,
  resolveSafeStoragePath,
  S3VaultStorageAdapter,
  type S3VaultStorageOptions,
  type VaultStorageAdapter,
} from './vault-storage-adapter';
export {
  MAX_VAULT_UPLOAD_BYTES,
  MAX_CHUNKED_VAULT_UPLOAD_BYTES,
  DEFAULT_VAULT_CHUNK_BYTES,
  MAX_VAULT_CHUNK_DECODED_BYTES,
  STALE_CHUNK_TTL_MS,
  SUPPORTED_3D_EXTENSIONS,
  ALLOWED_VAULT_EXTENSIONS,
  SAFE_EXTENSION_MIME,
  FORCE_ATTACHMENT_EXTENSIONS,
  mustForceAttachment,
  type BundledSampleStepSpec,
  SAMPLE_STEP_FILE_NAME,
  SAMPLE_STEP_MATERIALIZED_KEY,
  BUNDLED_SAMPLE_STEPS,
  resolveBundledSampleStep,
  is3dCadFileName,
  loadBundledSampleStepBuffer,
  ensureSampleStepMaterialized,
  parseVersionParts,
  nextMajorLetter,
  VaultUploadInputSchema,
  VaultUploadInitInputSchema,
  VaultUploadChunkInputSchema,
  VaultUploadCompleteInputSchema,
  VaultHistoryQuerySchema,
  VaultReleaseInputSchema,
  ReleasePkgCreateInputSchema,
  ReleasePkgFileDownloadQuerySchema,
  sanitizeVaultFileName,
} from './plm/vault-common';
export {
  type ListVaultFilesFilter,
  listVaultFiles,
  getVaultFileHistory,
  type VaultDownloadPayload,
  downloadVaultFile,
  transitionVaultFileLifecycle,
} from './plm/vault-version-service';
export {
  uploadVaultFile,
  pruneStaleChunkDirs,
  initVaultChunkedUpload,
  uploadVaultChunk,
  completeVaultChunkedUpload,
} from './plm/vault-upload-service';
export {
  type PdfWatermarkOptions,
  stampSupplierWatermarkPdf,
  type ListReleasePkgsFilter,
  listReleasePackages,
  createReleasePackage,
  downloadReleasePackage,
  type ReleasePkgFileDownloadPayload,
  downloadReleasePackageFile,
  revokeReleasePackage,
} from './plm/release-package-service';
