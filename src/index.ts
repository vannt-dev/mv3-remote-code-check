export {
  SCRIPT_CDN_HOSTS,
  findRemoteCode,
  locateRemoteCode,
  stripRemoteCode,
  type Located,
  type Rule,
  type StripOptions,
} from './patterns.ts';
export { locateDynamicCode } from './dynamic.ts';
export { detectObfuscation, type ObfuscationRule, type ObfuscationSign } from './obfuscation.ts';
export { locateUserDataRisks, type UserDataRisk, type UserDataRule } from './user-data.ts';
export { checkManifest, type ManifestFinding } from './manifest.ts';
export { checkManifestFiles, type FileFinding, type FileRule } from './files.ts';
export { type DataHost, type DataPlace, type DataReport } from './data-report.ts';
export { type PermissionRule } from './permissions.ts';
export { scanPath, scanFiles, findRemoteCodeInDir, type Finding, type ScanOptions, type ScanResult } from './scan.ts';
export { zipEntries, type PackageFile } from './zip.ts';
export { type NpmPackage } from './origin.ts';
export { KNOWN_SDKS, hintFor, type KnownSdk, type SdkHint } from './known-sdks.ts';
export { remoteCodeGuard, type RemoteCodeGuardOptions, type RemoteCodeGuardPlugin } from './vite.ts';
