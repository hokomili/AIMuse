export function macDevelopmentOutput(home?: string): string;
export function packageOutput(options?: { workspace?: string; platform?: NodeJS.Platform; environment?: NodeJS.ProcessEnv; home?: string }): string;
export function assertMacDevelopmentTarget(options: { output: string; architecture?: string; hostArchitecture?: string; home?: string }): void;
export function assertMacMakeAllowed(environment?: NodeJS.ProcessEnv): void;
