import { spawnSync } from 'node:child_process';
import { win32 as path } from 'node:path';

// Squirrel invokes the executable for maintenance and waits for it to exit.
// A first run, in contrast, is a normal interactive launch.
export function installerAction(flag?: string) {
  switch (flag) {
    case '--squirrel-install':
    case '--squirrel-updated': return '--createShortcut';
    case '--squirrel-uninstall': return '--removeShortcut';
    case '--squirrel-obsolete': return 'exit';
    default: return undefined;
  }
}

// Only the installed copy may delegate shortcut management to its updater.
// A portable copy must never execute a program from an arbitrary parent folder.
export function installedUpdater(executable: string, local: string | undefined) {
  if (!local || !path.isAbsolute(local)) return;
  const root = path.join(local, 'aimuse');
  const directory = path.dirname(executable);
  if (path.relative(root, path.dirname(directory)) !== '' ||
      !/^app-\d+\.\d+\.\d+(?:-[\w.-]+)?$/i.test(path.basename(directory)) ||
      path.basename(executable).toLowerCase() !== 'aimuse.exe') return;
  return path.join(root, 'Update.exe');
}

export function handleInstallerEvent(action: NonNullable<ReturnType<typeof installerAction>>): number {
  if (action === 'exit') return 0;
  const updater = installedUpdater(process.execPath, process.env.LOCALAPPDATA);
  if (!updater) return 0;
  const result = spawnSync(updater, [action, 'AIMuse.exe'], {
    stdio: 'ignore', windowsHide: true, timeout: 5000,
  });
  return result.status ?? 1;
}
