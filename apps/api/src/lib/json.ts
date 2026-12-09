/** BigInt-safe JSON helpers. Amount fields are formatted explicitly ("25.00"); stray bigints become integer strings. */
export function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

export function safeStringify(value: unknown): string {
  return JSON.stringify(value, jsonReplacer);
}

/** Deep-convert to plain JSON values (bigint -> string, Date -> ISO). */
export function toJsonSafe<T = unknown>(value: unknown): T {
  return JSON.parse(safeStringify(value ?? null)) as T;
}
