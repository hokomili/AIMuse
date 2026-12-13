import { isAbsolute, relative, resolve } from 'node:path';

const PREFIX = '\0aimuse-node-only-core:';
const MARKER = 'AIMUSE_NODE_ONLY_CORE_MUST_BE_REMOVED';
const exportsByModule = new Map([['node:crypto', 'createHash'], ['node:util', 'isDeepStrictEqual']]);

/** Engine-only Core exports must be removed, never polyfilled into the renderer. */
export function rendererCoreBoundary(coreRoot = resolve('packages/core/src')) {
  return {
    name: 'aimuse-renderer-core-boundary',
    enforce: 'pre',
    apply: 'build',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('node:')) return;
      const path = relative(coreRoot, importer.split('?')[0]);
      if (path === '' || path === '..' || path.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(path)) return;
      if (!exportsByModule.has(source)) this.error(`Core browser build cannot import ${source}. Keep engine operations in Main.`);
      return { id: `${PREFIX}${source}`, moduleSideEffects: false };
    },
    load(id) {
      if (!id.startsWith(PREFIX)) return;
      const name = exportsByModule.get(id.slice(PREFIX.length));
      return `export function ${name}() { throw new Error('${MARKER}'); }`;
    },
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        const retained = Object.entries(chunk.modules).some(([id, module]) => id.startsWith(PREFIX) && module.renderedExports.length > 0);
        if (retained || chunk.code.includes(MARKER)) this.error('Node-only Core dependency remained in renderer. Keep engine operations in Main.');
      }
    },
  };
}
