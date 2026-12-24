export type Edge = readonly [string, string];

export type KernelError =
  | { code: "duplicate_node"; node: string }
  | { code: "self_loop"; node: string }
  | { code: "dangling_reference"; from: string; to: string }
  | { code: "duplicate_edge"; from: string; to: string }
  | { code: "cycle"; nodes: string[] };

export type KernelResult = { ok: true; order: string[]; layers: string[][] } | { ok: false; error: KernelError };

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function layeredTopologicalSort(nodes: readonly string[], edges: readonly Edge[]): KernelResult {
  const nodeSet = new Set<string>();
  for (const node of nodes) {
    if (nodeSet.has(node)) return { ok: false, error: { code: "duplicate_node", node } };
    nodeSet.add(node);
  }
  const successors = new Map<string, Set<string>>();
  const indegree = new Map<string, number>();
  for (const node of nodeSet) {
    successors.set(node, new Set());
    indegree.set(node, 0);
  }
  for (const [from, to] of edges) {
    if (from === to) return { ok: false, error: { code: "self_loop", node: from } };
    if (!nodeSet.has(from) || !nodeSet.has(to)) return { ok: false, error: { code: "dangling_reference", from, to } };
    const targets = successors.get(from)!;
    if (targets.has(to)) return { ok: false, error: { code: "duplicate_edge", from, to } };
    targets.add(to);
    indegree.set(to, indegree.get(to)! + 1);
  }
  const order: string[] = [];
  const layers: string[][] = [];
  let frontier = [...nodeSet].filter((node) => indegree.get(node) === 0).sort(compare);
  while (frontier.length > 0) {
    layers.push(frontier);

    const next: string[] = [];
    for (const node of frontier) {
      order.push(node);
      for (const successor of successors.get(node)!) {
        const remaining = indegree.get(successor)! - 1;
        indegree.set(successor, remaining);
        if (remaining === 0) next.push(successor);
      }
    }
    frontier = next.sort(compare);
  }
  if (order.length !== nodeSet.size) {
    const placed = new Set(order);
    return { ok: false, error: { code: "cycle", nodes: [...nodeSet].filter((node) => !placed.has(node)).sort(compare) } };
  }
  return { ok: true, order, layers };
}

export function reachability(nodes: readonly string[], edges: readonly Edge[]): Map<string, Set<string>> {
  const successors = new Map<string, string[]>(nodes.map((node) => [node, []]));
  for (const [from, to] of edges) successors.get(from)?.push(to);
  const result = new Map<string, Set<string>>();
  for (const start of nodes) {
    const seen = new Set<string>();
    const stack = [...(successors.get(start) ?? [])];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (seen.has(node)) continue;
      seen.add(node);
      stack.push(...(successors.get(node) ?? []));
    }
    result.set(start, seen);
  }
  return result;
}

export function transitiveReduction(nodes: readonly string[], edges: readonly Edge[]): { kept: Edge[]; removed: Edge[] } {
  const kept: Edge[] = [];
  const removed: Edge[] = [];
  const sorted = layeredTopologicalSort(nodes, edges);
  if (!sorted.ok) throw new Error("Reduction requires a DAG: " + sorted.error.code);
  const outgoing = new Map<string, Edge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge[0]) ?? [];
    list.push(edge);
    outgoing.set(edge[0], list);
  }
  const redundant = new Set<Edge>();
  for (const direct of outgoing.values()) {
    if (direct.length < 2) continue;
    // Only paths of length >= 2 can replace a direct edge in a DAG.
    const indirect = new Set<string>();
    const stack: string[] = [];
    const expand = (id: string) => {
      for (const [, next] of outgoing.get(id) ?? []) {
        if (indirect.has(next)) continue;
        indirect.add(next);
        stack.push(next);
      }
    };
    for (const [, target] of direct) expand(target);
    while (stack.length) expand(stack.pop()!);
    for (const edge of direct) if (indirect.has(edge[1])) redundant.add(edge);
  }
  for (const edge of edges) (redundant.has(edge) ? removed : kept).push(edge);
  return { kept, removed };
}

export function orderRespectsEdges(order: readonly string[], edges: readonly Edge[]): boolean {
  const position = new Map(order.map((node, i) => [node, i]));
  return edges.every(([from, to]) => position.has(from) && position.has(to) && position.get(from)! < position.get(to)!);
}

export function layersArePartition(nodes: readonly string[], layers: readonly (readonly string[])[], edges: readonly Edge[]): boolean {
  const layerOf = new Map<string, number>();
  for (let i = 0; i < layers.length; i++) for (const node of layers[i]) {
    if (layerOf.has(node)) return false;
    layerOf.set(node, i);
  }
  if (layerOf.size !== nodes.length || !nodes.every((node) => layerOf.has(node))) return false;
  return edges.every(([from, to]) => layerOf.get(from)! < layerOf.get(to)!);
}
