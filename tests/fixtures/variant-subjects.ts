import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface Entry { index: number; title: string; root: string }

// Each original and written checkpoint must remain readable. Materialize
// the optional report and its hashes only when a caller requested evidence.
export async function recordVariantSubjects(root: string, paths: string[], title: string,
  evidenceRoot: string | undefined, labels: Entry[]) {
  const subjects = await Promise.all([...new Set(paths)].map(async path => {
    const data = await readFile(path);
    if (evidenceRoot) return { path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
  }));
  if (!evidenceRoot) return;
  await writeFile(join(root, 'subjects.json'), JSON.stringify({ noNativeStart: true, title, subjects }, null, 2) + '\n');
  labels.push({ index: labels.length, title, root });
  await writeFile(join(evidenceRoot, 'case-index.json'), JSON.stringify({ cases: labels }, null, 2) + '\n');
}
