import { join, dirname } from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { runCli } from '../src/main/cli';

const sourceEntry = realpathSync(process.argv[1]);
const root = dirname(dirname(sourceEntry));
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const nativeDirectory = join(root, 'native', process.platform === 'win32' ? 'build' : `build-${process.platform}-${process.arch}`);
export const exitCode = await runCli(process.argv.slice(2), { sourceEntry, version, nativeDirectory });
