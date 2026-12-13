import { expect, it } from 'vitest';
import { installedUpdater, installerAction } from '../../src/main/windows-install';

it('keeps Windows maintenance separate from first run, CLI input and ordinary launch', () => {
  expect(installerAction('--squirrel-install')).toBe('--createShortcut');
  expect(installerAction('--squirrel-updated')).toBe('--createShortcut');
  expect(installerAction('--squirrel-uninstall')).toBe('--removeShortcut');
  expect(installerAction('--squirrel-obsolete')).toBe('exit');
  expect(installerAction('--squirrel-firstrun')).toBeUndefined();
  expect(installerAction('--cli')).toBeUndefined();
  expect(installerAction()).toBeUndefined();
});

it('resolves the updater only beside the installed version directory', () => {
  const local = 'C:\\Users\\Test Author\\AppData\\Local';
  const installed = local + '\\AIMuse\\app-0.1.0-rc4\\AIMuse.exe';
  expect(installedUpdater(installed, local)).toBe(local + '\\aimuse\\Update.exe');
  expect(installedUpdater(installed, undefined)).toBeUndefined();
  expect(installedUpdater(installed.replace('app-0.1.0-rc4', 'portable'), local)).toBeUndefined();
  expect(installedUpdater('D:\\Downloads\\app-0.1.0-rc4\\AIMuse.exe', local)).toBeUndefined();
});
