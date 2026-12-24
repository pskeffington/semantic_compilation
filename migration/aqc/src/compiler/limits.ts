export class BudgetError extends Error {
  constructor(readonly dimension: string) {
    super("Compilation limit exceeded: " + dimension);
  }
}

export const POLICY = {
  inputBytes: 524288, outputBytes: 8388608, values: 200000,
  tasks: 200, edges: 4096, promptBytes: 2097152,
} as const;

// Count repeated references on every serialized occurrence.
export function checkBudget(root: unknown, maxBytes: number, maxValues: number = POLICY.values): void {
  let bytes = 0;
  let count = 0;
  function visit(value: unknown, depth: number) {
    if (++count > maxValues || depth > 64) throw new BudgetError("object count or depth");
    if (value !== null && typeof value === "object") {
      const array = Array.isArray(value);
      bytes += 2;
      let first = true;
      for (const [key, item] of Object.entries(value)) {
        if (!first) bytes++;
        first = false;
        if (!array) bytes += Buffer.byteLength(JSON.stringify(key)) + 1;
        visit(item, depth + 1);
      }
    } else {
      bytes += Buffer.byteLength(JSON.stringify(value) ?? "null");
    }
    if (bytes > maxBytes) throw new BudgetError("serialized bytes");
  }
  visit(root, 0);
}
