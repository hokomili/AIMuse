/**
 * These subjects intentionally use Win32 absolute-path fixtures, ACL/handle
 * semantics, or retained Windows coordinator state. The audible checkpoint
 * also needs its own explicit invocation and both of its sealed inputs.
 */
export const WINDOWS_SEALED_TESTS = [
  'tests/native/audio-teardown.checkpoint.test.ts',
  'tests/scripts/qa-evidence.test.mjs',
  'tests/scripts/qa-private-root-lease-contract.test.mjs',
  'tests/scripts/qa-private-root-node-api-execution-cwd.test.mjs',
  'tests/scripts/qa-private-root-node-api-provider.test.mjs',
  'tests/scripts/qa-private-root-node-api-rename-diagnostics.test.mjs',
  'tests/scripts/qa-private-root-node-api-replacement-identity-diagnostics.test.mjs',
  'tests/scripts/qa-session-faults.test.ts',
] as const;

export function platformTestExcludes(
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
  args: readonly string[] = process.argv,
): string[] {
  if (platform !== 'win32') return [...WINDOWS_SEALED_TESTS];
  const checkpoint = WINDOWS_SEALED_TESTS[0];
  const explicit = args.some(arg => arg.replaceAll('\\', '/') === checkpoint);
  return explicit && environment.AIMUSE_AUD02_RUN_ROOT && environment.AIMUSE_AUD02_AUDIO_EXE ? [] : [checkpoint];
}
