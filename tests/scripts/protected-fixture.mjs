import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

// Called only on newly created fixture directories. chmod cannot remove
// inherited Windows access rules. Match the private real-run DACL instead.
export function protectFixtureDirectory(...paths) {
  if (process.platform !== 'win32') return;
  const command = [
    "$ErrorActionPreference = 'Stop'",
    '$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User',
    '$acl = [Security.AccessControl.DirectorySecurity]::new()',
    '$acl.SetOwner($sid)',
    '$acl.SetAccessRuleProtection($true, $false)',
    "$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))",
    'foreach ($path in (ConvertFrom-Json -InputObject $env:AIMUSE_TEST_DIRECTORIES)) { Set-Acl -LiteralPath $path -AclObject $acl }',
  ].join('; ');
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  execFileSync(shell, ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', command], {
    windowsHide: true, env: { ...process.env, AIMUSE_TEST_DIRECTORIES: JSON.stringify(paths) },
  });
}
