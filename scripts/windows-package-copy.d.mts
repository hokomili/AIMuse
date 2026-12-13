export function windowsPackageCopy(host?: Pick<NodeJS.Process, 'cwd' | 'chdir'>): {
  enter(buildPath: string): void;
  restore(buildPath: string): void;
};
export function windowsInstallerVendor(workspace: string, output: string): string;
