import { standardInput } from './stdio-input';
import { open } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { outputDirectory, projectOutput } from './project-output';
import { cliProfile, type CliProfile, type CliMode, type Target } from './cli-profile';

export const CLI_HELP = `AIMuse — local music and sound design
  aimuse <command> [action] [--field value ...] [--json JSON | --file PATH | --stdin]
  aimuse --where                 Show the selected profile and mode without opening it
  aimuse --project DIR stream     Keep one agent, history and jobs for this project
  aimuse --personal stream        Work in the user's session
  aimuse tools                    List commands and their input fields
  aimuse schema <command>         Print the full input schema

  new [name] [--kind song|sfx]    Create and select a project
  list | open PATH | save [PATH] | project <action> | status
  inspect [tracks|clips|notes|events|devices|automation|sfx] [--clip-id ID]
  starter KIND | score | transform | apply | undo | redo
  export KIND DESTINATION        master, stems, sfx-batch, midi, dawproject or pack
  media <action> | plugin <action> | transport <action> | job <action>
  history <action> | trace | replay ID | restore ID | asset ID | presence <action>
  waveform ID | trim | retained ID | groove <action> | report <action> | help [topic]

  --project DIR                  Select a private profile by project root
  --personal                     Select the user's profile
  --profile DIR                  Select an explicit app user-data directory
  --live                         Require the selected running app (alone, the personal app)
  --standalone                   Use only the selected offline workspace
  --project-id ID                Target a specific open project
  --trust-output-folder DIR      Export only, including explicit replacement under DIR
  --trust-folder DIR             Permit reads and new writes under DIR (repeatable)
  --overwrite-path PATH          Also permit replacement of this exact destination
  --authority-policy FILE        Use policy roots and limits for all grants
  --audio                        Enable native playback for a session

Examples
  aimuse --live status
  aimuse --live inspect clips
  aimuse --live starter drums --at 0
  aimuse new "Glass Tide" --bpm 120
  aimuse starter chords --at 0
  aimuse inspect clips
  aimuse export master ./mix.wav --trust-folder .
  aimuse stream < edits.jsonl

A packaged executable takes --cli first. Source users can run npm run -s cli -- help.
Requests use {"command":"inspect tracks","args":{}}. The CLI selects the project
from the current directory and joins its running app when available. Use --live
for edits that must reach the open tab. The aliases session and commands still work.`;

export interface Launch extends CliProfile {
  where: boolean;
  trust: string[];
  overwrite: string[];
  policy?: string;
  outputFolder?: string;
  audio: boolean;
}
export interface Request { command: string; args: Record<string, unknown>; id?: string | number; wait?: boolean }

export const MAX_INPUT = 4 * 1024 * 1024;
export function parseJson(text: string): unknown {
  if (Buffer.byteLength(text) > MAX_INPUT) throw new Error('Input exceeds 4 MiB.');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('Expected valid JSON.'); }
  let count = 0;
  function check(item: unknown, depth: number) {
    if (!item || typeof item !== 'object') return;
    if (depth > 100) throw new Error('Input is nested too deeply.');
    const keys = Object.keys(item);
    count += keys.length;
    if (count > 1_000_000) throw new Error('Too many JSON elements.');
    for (const key of keys) check((item as Record<string, unknown>)[key], depth + 1);
  }
  check(value, 0);
  return value;
}

async function readPayload(file: string): Promise<unknown> {
  const source = file === '-' ? undefined : await open(file, 'r');
  try {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of source?.createReadStream({ autoClose: false }) ?? standardInput()) {
      bytes += chunk.length;
      if (bytes > MAX_INPUT) throw new Error('Input exceeds 4 MiB.');
      chunks.push(chunk);
    }
    return parseJson(Buffer.concat(chunks).toString('utf8'));
  } finally { await source?.close(); }
}

const booleans = new Set(['overwrite', 'force', 'includeCues', 'includeEditor', 'includeFileAudit', 'bypassed', 'loopEnabled']);
const numeric = new Set(['bpm', 'at', 'variants', 'sampleRate', 'previewAt', 'tick', 'startTick', 'endTick',
  'loopStartTick', 'loopEndTick', 'placeAtTick', 'value', 'expectedProjectRevision', 'expectedClipRevision',
  'expectedAssetRevision', 'sourceStartFrame', 'sourceEndFrame', 'thresholdDb', 'preRollMilliseconds', 'postRollMilliseconds', 'limit', 'offset', 'revision', 'sinceRevision', 'timeoutMs', 'transpose']);
const positional: Record<string, string[]> = {
  activate: ['projectId'], checkpoint: ['name'], branch: ['name'], compare: ['variantId'], merge: ['variantId'],
  'discard-branch': ['variantId'], pack: ['destination'], unpack: ['path', 'destination'],
  asset: ['assetId'], waveform: ['assetId'], retained: ['variantId'],
  groove: ['action'], report: ['action'], new: ['name'], open: ['path'], save: ['path'], starter: ['kind'], export: ['kind', 'destination'],
  inspect: ['view'], help: ['topic'], schema: ['name'], replay: ['transactionId'], restore: ['checkpointId'],
  project: ['action'], transport: ['action'], media: ['action'], plugin: ['action'], history: ['action'],
  presence: ['action'], job: ['action', 'jobId'],
};
export async function parseCli(input: string[]): Promise<{ launch: Launch; request: Request }> {
  let target: Target | undefined;
  let mode: CliMode | undefined;
  const flags: Omit<Launch, keyof CliProfile> = { where: false, trust: [], overwrite: [], audio: false };
  if (input.includes('-h') || input.includes('--help')) input = ['help'];
  const words: string[] = [];
  const args: Record<string, unknown> = Object.create(null);
  let payload: unknown;
  function field(key: string, value: unknown) {
    if (Object.hasOwn(args, key)) throw new Error('Duplicate argument ' + key);
    args[key] = value;
  }
  for (let i = 0; i < input.length; i++) {
    const arg = input[i];
    if (!arg.startsWith('--')) { words.push(arg); continue; }
    const equal = arg.indexOf('=');
    const flag = arg.slice(2, equal < 0 ? undefined : equal);
    const key = flag.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    const value = () => {
      const v = equal < 0 ? input[++i] : arg.slice(equal + 1);
      if (!v || (equal < 0 && v.startsWith('--'))) throw new Error('Missing value for --' + flag);
      return v;
    };
    switch (key) {
      case 'live': case 'standalone':
        if (mode || equal >= 0) throw new Error('Choose one of --live or --standalone without a value.');
        mode = key; break;
      case 'where':
        if (equal >= 0) throw new Error('Use --where without a value.');
        flags.where = true; break;
      case 'personal': case 'project': case 'profile': case 'userDataDir': {
        if (target) throw new Error('Choose one of --project, --personal or --profile.');
        if (key === 'personal') {
          if (equal >= 0) throw new Error('Use --personal without a value.');
          target = { scope: 'personal' };
        } else {
          const path = value();
          if (key === 'userDataDir' && !isAbsolute(path)) throw new Error('--user-data-dir needs an absolute path.');
          target = { scope: key === 'project' ? 'project' : 'profile', path };
        }
        break;
      }
      case 'trustOutputFolder':
        if (flags.outputFolder) throw new Error('Choose a single output folder.');
        flags.outputFolder = value(); break;
      case 'trustFolder': flags.trust.push(resolve(value())); break;
      case 'overwritePath': flags.overwrite.push(resolve(value())); break;
      case 'authorityPolicy': flags.policy = resolve(value()); break;
      case 'audio':
        if (equal >= 0) throw new Error('Use --audio without a value.');
        flags.audio = true; break;
      case 'json': case 'file': case 'stdin':
        if (key === 'stdin' && equal >= 0) throw new Error('Use --stdin without a value.');
        if (payload !== undefined) throw new Error('Choose a single input source.');
        payload = key === 'json' ? parseJson(value()) : await readPayload(key === 'file' ? value() : '-');
        break;
      default:
        if (booleans.has(key) && equal === -1 && !['true', 'false'].includes(input[i + 1])) field(key, true);
        else if (booleans.has(key) || numeric.has(key)) field(key, parseJson(value()));
        else field(key, value());
    }
  }
  const launch: Launch = { ...flags, ...await cliProfile(target, mode) };
  if (launch.live) {
    if (launch.policy || launch.trust.length || launch.overwrite.length || launch.audio) {
      throw new Error('Live commands use the running app’s audio and authority. Remove launch grants, policy and --audio.');
    }
  }
  if (launch.policy && (launch.trust.length || launch.overwrite.length)) throw new Error('Use either a policy or path grants.');
  if (launch.outputFolder) launch.outputFolder = outputDirectory(launch.outputFolder, launch.projectRoot);
  else if (launch.projectRoot && !launch.live && !launch.policy) launch.outputFolder = await projectOutput(launch.profile, launch.projectRoot);
  const verb = words.shift() ?? 'help';
  const command = verb === 'stream' ? 'session' : verb === 'tools' ? 'commands' : verb;
  if (command === 'project' && ['open', 'save', 'new'].includes(words[0])) {
    const action = words.shift()!;
    field('action', action);
    if (words.length) field(action === 'new' ? 'name' : 'path', words.shift());
  } else for (const key of Object.hasOwn(positional, command) ? positional[command] : []) if (words.length) field(key, words.shift());
  if (words.length) throw new Error('Unexpected positional argument. Use help for syntax.');
  if (payload !== undefined) {
    if (Array.isArray(payload) && ['score','apply'].includes(command)) field(command === 'score' ? 'score' : 'operations', payload);
    else if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      for (const [k, v] of Object.entries(payload)) field(k, v);
    } else throw new Error('Expected a JSON object, a score array or an array of operations.');
  }
  return { launch, request: { command, args } };
}
