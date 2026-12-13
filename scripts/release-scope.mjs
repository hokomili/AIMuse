import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

export const PRERELEASE_SCOPE = 'public-prerelease-rc4';
export const PRERELEASE_VERSION = '0.1.0-rc.4';
const PRERELEASE_CASES = ['RC4-studio-and-score', 'RC4-loop-and-variations', 'RC4-distribution-and-rollback'];
export const INTERNAL_RC_SCOPE = 'internal-agent-rc2';
export const INTERNAL_RC_PLATFORMS = ['darwin-arm64', 'win32-x64'];
export const INTERNAL_RC_EXCLUSIONS = ['full-v1', 'public-distribution', 'recording', 'physical-midi', 'third-party-hosting', 'compressed-codecs', 'pitch-preserving-stretch', 'broad-roadmap-expansion'];
export const INTERNAL_RC_CASES = ['automation-independent-verification', ...['A', 'B', 'C', 'D', 'E'].flatMap(group => [1, 2, 3].map(n => `RC-${group}-0${n}`)), 'RC-F-01', 'RC-F-02', 'credential-redaction-and-process-cleanup', 'post-stop-package-reverification'];
export const INTERNAL_RC_ARTIFACT_KINDS = { 'darwin-arm64': ['zip'], 'win32-x64': ['setup-exe', 'nupkg', 'releases', 'zip'] };

export function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, stableValue(child)]));
  return value;
}
export function stableStringify(value) { return JSON.stringify(stableValue(value)); }
export function selectionDigest(value) { return createHash('sha256').update(stableStringify(value)).digest('hex').toUpperCase(); }
export function releaseSchemaVersion(level) {
  if (![1, 2, 3].includes(level)) throw new Error('Formal release level must be 1, 2, or scoped 3.');
  return level === 3 ? 3 : 2;
}
export function contractFields(contract, name, level) {
  const fields = contract.schemaFields?.[level === 3 ? `${name}InternalRc` : name];
  if (!Array.isArray(fields)) throw new Error(`Missing formal ${name} schema for Level ${level}.`);
  return fields;
}
export function releaseStages(contract, level, scope) {
  releaseSchemaVersion(level);
  if (!Array.isArray(contract.stages?.base)) throw new Error('Missing formal base stages.');
  const stages = [...contract.stages.base, ...(level >= 2 ? contract.stages.level2 : []), ...(level === 3 ? contract.stages.internalRc : [])];
  if (level !== 3 || scope !== PRERELEASE_SCOPE) return stages;
  // The old contract required an additional witnessed renderer stage.
  // Refuse it here so its interrupted run cannot become a complete run by
  // dropping its final receipt. Historical runs retain their pinned tools.
  const { sourceScript, unitScript } = contract.prerelease;
  if (sourceScript !== 'verify:source' || unitScript !== 'test:unit:all' || 'rendererScript' in contract.prerelease ||
      stages[0]?.id !== 'verify-source' || stages.at(-1)?.id !== 'verify-package-after-release-artifacts' ||
      stages.some(stage => stage.id === 'verify-renderer' || stage.id === 'verify-tests')) {
    throw new Error('RC4 source, archive or unit gate changed.');
  }
  stages[0] = { ...stages[0], command: { type: 'npm-script', name: sourceScript } };
  stages.push({ id: 'verify-tests', command: { type: 'npm-script', name: unitScript }, packageSubjectRequired: true });
  return stages;
}
// Only non-secret Keychain references and the public certificate name may be
// declared. No password, token or private key belongs in a command receipt.
function distributionPolicy(platform, selection) {
  if (platform === 'win32') {
    if (selection?.mode !== 'unsigned-with-checksums') throw new Error('RC4 requires explicit unsigned Windows consent.');
    return { mode: 'unsigned-with-checksums' };
  }
  const { identity, profile, keychain } = selection ?? {};
  if (!/^Developer ID Application: [^\r\n]+ \([A-Z0-9]{10}\)$/u.test(identity ?? '') ||
      !/^[a-zA-Z0-9._-]{1,128}$/u.test(profile ?? '') || !/^\/[^\r\n\0]+\.keychain-db$/u.test(keychain ?? '')) {
    throw new Error('RC4 requires a Developer ID Application name, notary profile and absolute Keychain path.');
  }
  return { mode: 'developer-id-notarized', identity, profile, keychain };
}

export function distributionEnvironment(inputs, stageId) {
  const scope = inputs.scopeSelection;
  if (scope?.id !== PRERELEASE_SCOPE || scope.platform !== 'darwin') return {};
  const { identity, profile, keychain } = scope.distribution;
  if (stageId === 'package-artifact-once') {
    // Keep the isolated HOME for npm, Forge, plugins and application code.
    // Only Apple's Keychain clients drop that override for this one stage.
    const signingTools = join(inputs.paths.workspace, 'scripts', 'apple-signing');
    return {
      PATH: signingTools + ':' + inputs.executionEnvironment.PATH,
      AIMUSE_MACOS_SIGN_IDENTITY: identity, AIMUSE_NOTARY_PROFILE: profile, AIMUSE_NOTARY_KEYCHAIN: keychain,
    };
  }
  if (stageId.startsWith('verify-package-after-')) return {
    AIMUSE_REQUIRE_MACOS_SIGNED: '1', AIMUSE_REQUIRE_MACOS_NOTARIZED: '1', AIMUSE_MACOS_SIGN_IDENTITY: identity,
  };
  return {};
}

export function createScopeSelection({ scope, platform, architecture, distribution }, contract) {
  if (scope === PRERELEASE_SCOPE) {
    const spec = contract.prerelease;
    if (spec?.id !== scope || spec.version !== PRERELEASE_VERSION || spec.verdict !== 'PRERELEASE_PLATFORM_PASS' ||
        spec.globalRcPassFromSinglePlatform !== false || stableStringify(spec.additionalCaseIds) !== stableStringify(PRERELEASE_CASES)) {
      throw new Error('RC4 platform contract changed.');
    }
    const base = createScopeSelection({ scope: INTERNAL_RC_SCOPE, platform, architecture }, contract);
    const cleanup = INTERNAL_RC_CASES.slice(-2);
    const cases = base.requiredCaseIds.filter(id => !cleanup.includes(id));
    return {
      ...base, id: scope, releaseVersion: PRERELEASE_VERSION, distribution: distributionPolicy(platform, distribution),
      requiredCaseIds: [...cases, ...PRERELEASE_CASES, ...cleanup],
      excludedScope: base.excludedScope.filter(item => item !== 'public-distribution'),
    };
  }
  if (scope !== INTERNAL_RC_SCOPE || distribution !== undefined) throw new Error('Level 3 requires explicit --scope=internal-agent-rc2 or public-prerelease-rc4.');
  const platformKey = `${platform}-${architecture}`;
  if (!INTERNAL_RC_PLATFORMS.includes(platformKey)) throw new Error(`Unsupported internal RC platform: ${platformKey}`);
  if (contract.internalRc?.id !== INTERNAL_RC_SCOPE || contract.internalRc.schemaVersion !== 3 || contract.internalRc.verdict !== 'INTERNAL_RC_PLATFORM_PASS' || contract.internalRc.globalRcPassFromSinglePlatform !== false || contract.internalRc.fullV1AndPublicDistribution !== false || stableStringify(contract.internalRc.requiredPlatforms) !== stableStringify(INTERNAL_RC_PLATFORMS) || stableStringify(contract.certification?.['3']?.requiredCaseIds) !== stableStringify(INTERNAL_RC_CASES) || stableStringify(contract.certification?.['3']?.windowsAdditionalCaseIds) !== stableStringify(['RC-F-03']) || stableStringify(contract.internalRc.artifactKinds) !== stableStringify(INTERNAL_RC_ARTIFACT_KINDS)) throw new Error('Frozen internal RC contract cases/platforms/artifact kinds changed.');
  return { id: scope, version: 1, platform, architecture, platformKey, requiredPlatforms: [...INTERNAL_RC_PLATFORMS], requiredCaseIds: [...INTERNAL_RC_CASES, ...(platform === 'win32' ? ['RC-F-03'] : [])], requiredArtifactKinds: [...INTERNAL_RC_ARTIFACT_KINDS[platformKey]], excludedScope: [...INTERNAL_RC_EXCLUSIONS] };
}
export function assertScopeSelection(inputs, contract) {
  if (inputs.level !== 3) {
    if ('scopeSelection' in inputs) throw new Error('Levels 1/2 cannot carry a scoped Level 3 selection.');
    return;
  }
  const selected = inputs.scopeSelection;
  const expected = createScopeSelection({ scope: selected?.id, distribution: selected?.distribution, platform: inputs.toolchain?.platform, architecture: inputs.paths?.architecture }, contract);
  if (inputs.schemaVersion !== 3 || stableStringify(selected) !== stableStringify(expected) || inputs.toolchain.architecture !== expected.architecture) throw new Error('Scoped RC cases, platform or artifacts drifted.');
  const runRoot = resolve(inputs.paths.formalRunRoot);
  for (const [key, suffix] of [['packageContentManifest', ['package-content.json']], ['releaseArtifactsManifest', ['release-artifacts', 'manifest.json']]]) {
    if (inputs.paths[key] !== join(runRoot, ...suffix)) throw new Error(`Scoped RC declared path drifted: ${key}`);
  }
}
