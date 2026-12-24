#![forbid(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KernelError {
    DuplicateNode(String),
    SelfLoop(String),
    DanglingReference { from: String, to: String },
    DuplicateEdge { from: String, to: String },
    Cycle(Vec<String>),
}

impl KernelError {
    pub fn code(&self) -> &'static str {
        match self {
            KernelError::DuplicateNode(_) => "duplicate_node",
            KernelError::SelfLoop(_) => "self_loop",
            KernelError::DanglingReference { .. } => "dangling_reference",
            KernelError::DuplicateEdge { .. } => "duplicate_edge",
            KernelError::Cycle(_) => "cycle",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layering {
    pub order: Vec<String>,
    pub layers: Vec<Vec<String>>,
}

pub fn layered_topological_sort(
    nodes: &[String],
    edges: &[(String, String)],
) -> Result<Layering, KernelError> {
    let mut node_set = BTreeSet::new();
    for node in nodes {
        if !node_set.insert(node.clone()) {
            return Err(KernelError::DuplicateNode(node.clone()));
        }
    }
    let mut successors: BTreeMap<String, Vec<String>> =
        node_set.iter().map(|n| (n.clone(), Vec::new())).collect();
    let mut indegree: BTreeMap<String, usize> = node_set.iter().map(|n| (n.clone(), 0)).collect();
    let mut seen_edges = BTreeSet::new();
    for (from, to) in edges {
        if from == to {
            return Err(KernelError::SelfLoop(from.clone()));
        }
        if !node_set.contains(from) || !node_set.contains(to) {
            return Err(KernelError::DanglingReference {
                from: from.clone(),
                to: to.clone(),
            });
        }
        if !seen_edges.insert((from.clone(), to.clone())) {
            return Err(KernelError::DuplicateEdge {
                from: from.clone(),
                to: to.clone(),
            });
        }
        successors
            .get_mut(from)
            .expect("validated node")
            .push(to.clone());
        *indegree.get_mut(to).expect("validated node") += 1;
    }
    let mut order = Vec::with_capacity(node_set.len());
    let mut layers = Vec::new();
    let mut frontier: Vec<String> = indegree
        .iter()
        .filter(|(_, d)| **d == 0)
        .map(|(n, _)| n.clone())
        .collect();
    while !frontier.is_empty() {
        frontier.sort();
        let mut next = Vec::new();
        for node in &frontier {
            for successor in &successors[node] {
                let remaining = indegree.get_mut(successor).expect("validated node");
                *remaining -= 1;
                if *remaining == 0 {
                    next.push(successor.clone());
                }
            }
        }
        order.extend(frontier.iter().cloned());
        layers.push(std::mem::take(&mut frontier));
        frontier = next;
    }
    if order.len() != node_set.len() {
        let placed: BTreeSet<&String> = order.iter().collect();
        return Err(KernelError::Cycle(
            node_set
                .iter()
                .filter(|n| !placed.contains(n))
                .cloned()
                .collect(),
        ));
    }
    Ok(Layering { order, layers })
}

pub fn order_respects_edges(order: &[String], edges: &[(String, String)]) -> bool {
    let position: BTreeMap<&String, usize> =
        order.iter().enumerate().map(|(i, n)| (n, i)).collect();
    edges
        .iter()
        .all(|(from, to)| match (position.get(from), position.get(to)) {
            (Some(a), Some(b)) => a < b,
            _ => false,
        })
}

pub type KernelVector = (String, Vec<String>, Vec<(String, String)>, String);

pub fn parse_vector(line: &str) -> Option<KernelVector> {
    let parts: Vec<&str> = line.split('|').collect();
    if parts.len() < 4 || line.trim_start().starts_with('#') {
        return None;
    }
    let nodes = parts[1].split_whitespace().map(str::to_string).collect();
    let edges = parts[2]
        .split_whitespace()
        .filter_map(|e| {
            e.split_once('>')
                .map(|(a, b)| (a.to_string(), b.to_string()))
        })
        .collect();
    Some((parts[0].to_string(), nodes, edges, parts[3..].join("|")))
}

pub fn render(result: &Result<Layering, KernelError>) -> String {
    match result {
        Ok(layering) => format!(
            "ok:{}",
            layering
                .layers
                .iter()
                .map(|l| l.join(","))
                .collect::<Vec<_>>()
                .join("|")
        ),
        Err(error) => format!("err:{}", error.code()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_vectors_match() {
        let vectors = include_str!("../../../fixtures/kernel-vectors.txt");
        let mut count = 0;
        for line in vectors.lines().filter(|l| !l.trim().is_empty()) {
            let (name, nodes, edges, expected) = parse_vector(line).expect("vector parses");
            let result = layered_topological_sort(&nodes, &edges);
            assert_eq!(render(&result), expected, "vector {name}");
            if let Ok(layering) = &result {
                assert!(
                    order_respects_edges(&layering.order, &edges),
                    "vector {name}"
                );
            }
            count += 1;
        }
        assert!(count >= 10);
    }
}

#[cfg(kani)]
mod proofs {
    use super::*;

    #[kani::proof]
    #[kani::unwind(6)]
    fn sorted_order_respects_edges_for_small_graphs() {
        let names = ["a", "b", "c", "d"];
        let count: usize = kani::any();
        kani::assume(count <= 4);
        let nodes: Vec<String> = names[..count].iter().map(|s| s.to_string()).collect();
        let mut edges = Vec::new();
        for _ in 0..3 {
            let from: usize = kani::any();
            let to: usize = kani::any();
            kani::assume(from < count && to < count);
            if kani::any() {
                edges.push((nodes[from].clone(), nodes[to].clone()));
            }
        }
        if let Ok(layering) = layered_topological_sort(&nodes, &edges) {
            assert!(order_respects_edges(&layering.order, &edges));
            assert_eq!(layering.order.len(), nodes.len());
        }
    }
}
