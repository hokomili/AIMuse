// Tail length is a count of ticks. Require ordinary unsigned decimal notation.
export const tailValue = (value: string) => /^(0|[1-9][0-9]*)$/.test(value.trim()) && Number.isSafeInteger(Number(value.trim())) ? Number(value.trim()) : undefined;
