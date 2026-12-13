import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// A draft starts afresh when the observed project or variant is replaced under the same id only because its React key,
// draftKey(name), holds both identities; nothing above the drafts is keyed. The browser tests exercise that through a
// few editors, so this requires every draft the dialog mounts to pass draftKey, each under a name of its own.
const dialog = readFileSync(fileURLToPath(new URL('../../src/renderer/VariantsDialog.tsx', import.meta.url)), 'utf8');

it('keys every draft the Variants dialog mounts with draftKey under a name of its own', () => {
  const mounts = [...dialog.matchAll(/<([A-Z]\w*Draft)\b(.{0,120})/g)], names: string[] = [];
  expect(mounts.length).toBeGreaterThan(150);
  for (const [, tag, rest] of mounts) {
    const key = /^ key=\{draftKey\(('[a-z0-9-]+'|editor\.action\.replace\(\/\^edit-\/, ''\))\)\}/.exec(rest);
    expect(key, tag + rest).not.toBeNull();
    names.push(key![1]);
  }
  expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
});
