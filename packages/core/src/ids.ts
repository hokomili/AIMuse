export function createId(prefix: string): string {
  if (typeof globalThis.crypto?.randomUUID !== 'function') throw new Error('Cryptographic UUID generation is unavailable in this runtime.');
  return `${prefix}_${globalThis.crypto.randomUUID()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
