# Formal semantics of the restricted task fragment

Status: candidate (work packages C03 and C04). Not integrated with the compiler, whose source is absent from the supplied material. Integration waits for M01 acceptance.

Evidence labels used below:

- **[Proof]**: argued in this document.
- **[Executed]**: checked by the named test in `tests/oracle/test_reference_oracle.py` or the named fixture in `tests/oracle/fixtures/cases.json`. Run records are in `qualification/execution-log.md`.
- **[Assumption]**: stated premise, listed in section 12.
- **[Non-claim]**: explicitly not asserted.

The reference oracle is standard-library Python. It shares no code with the TypeScript sources.

## 1. Fragment

The fragment F contains:

1. Arithmetic task specifications over the naturals, with operations PRIME, ISQRT and MOD (sections 2 to 5).
2. Expression trees over the same operations, lowered to task specifications (section 6).
3. Unary constraint systems over variables with explicit finite domains (section 7).
4. Trust labels on inputs, propagated along dependencies (section 8).
5. A canonical JSON subset (section 9).
6. A fail-closed compile gate (section 10).

Excluded: natural-language parsing, relations between variables, multiplication, unbounded domains, non-integer numbers, and any claim about the TypeScript compiler [Non-claim].

## 2. Domains and operations

Let N = {0, 1, 2, ...}. Integers in specifications satisfy 0 <= n <= 2^53 - 1. Larger values are rejected, never truncated [Assumption A2].

- PRIME(n) holds iff n >= 2 and no d with 2 <= d <= sqrt(n) divides n. PRIME(0) and PRIME(1) are false [Assumption A4].
- ISQRT(n) = max { r in N : r^2 <= n }.
- MOD(a, m) = a - m * floor(a / m) for m >= 1. It is undefined when m = 0 (DOMAIN_ERROR). The result is the Euclidean remainder for natural operands [Assumption A3].

Operation types: PRIME: N -> Bool; ISQRT: N -> N; MOD: N x N -> N.

## 3. Specifications

A specification S = (I, T) consists of:

- I, a finite map from identifiers to pairs (v, lambda) with v in N and lambda in {trusted, untrusted}.
- T, a finite map from identifiers to pairs (op, args). Each argument is a literal n in N, a task reference ref(s), or an input reference in(i).

Identifiers match the pattern `[a-z][a-z0-9_]{0,31}`.

The dependency relation is D(S) = { (t, s) : ref(s) occurs in args(t) }, and the dependency graph is G(S) = (T, D(S)).

## 4. Structural validity

S is valid when all of the following hold. The oracle reports the first violation found by scanning inputs, then tasks in array order, then references, types, literal divisors and acyclicity, in that order.

- V1. Identifiers are well formed and unique, and input names likewise. Trust labels belong to {trusted, untrusted}.
- V2. Each op is supported and each arity matches (PRIME 1, ISQRT 1, MOD 2).
- V3. Each literal is in N and within the bound of section 2.
- V4. Each reference, task or input, resolves.
- V5. Typing: for every reference in position k of an operation, the output type of the referenced operation equals the input type required at position k. Every position requires Nat, so a reference to a PRIME task is a type error.
- V6. No literal MOD divisor equals 0.
- V7. G(S) is acyclic.

**Theorem 1 (decidability and cycle witnesses).** Validity is decidable in O((|T| + sum of argument counts) log |T|) time. When V7 fails, a cycle can be exhibited in polynomial time.

[Proof] V1 to V6 are finite scans with hash lookups. For V7 use Kahn's algorithm: repeatedly remove a task whose dependencies have all been removed.

- If every task is removed, the removal order is a topological order, so each dependency precedes its dependent and no cycle exists.
- If the process stops with a nonempty set U of unremoved tasks, each t in U has an unremoved dependency, because otherwise t would have been removed. Starting from any t in U and repeatedly moving to an unremoved dependency yields an infinite walk in the finite set U. Some vertex repeats, which closes a cycle.

The oracle's `cycle_witness` walks this way. QED.

[Executed] `DagPropertyTests.test_random_specifications_classify_cycles_and_witnesses`; `FixtureConformanceTests.test_reported_cycle_witnesses_are_genuine`; fixtures `dag_two_node_cycle_rejected` and `dag_self_loop_rejected`.

## 5. Evaluation

For a valid S, let pi be the order produced by Kahn's algorithm with a min-heap on identifiers. Values are defined by recursion along pi:

v(t) = OP(op(t), resolved arguments), where a literal n resolves to n, ref(s) resolves to v(s), and in(i) resolves to the value of input i.

**Theorem 2 (determinism).** If the recursion succeeds, the values do not depend on which topological order is used. The order pi is the lexicographically least topological order of G(S).

[Proof] By induction on the position of t in any topological order, v(t) depends only on values of its dependencies. Those occur earlier in every topological order, and by induction they agree. OP is a function. A min-heap at each step selects the least available identifier, which is the standard way to obtain the lexicographically least topological order. QED.

[Executed] `DagPropertyTests.test_evaluation_is_invariant_under_task_reordering`; `DagPropertyTests.test_acyclic_random_specifications_match_naive_evaluation`; the order is fixed by fixture `dag_prime_mod_sqrt_chain_accepted`.

Evaluation is partial. A MOD whose divisor evaluates to 0 yields DOMAIN_ERROR.

**Counterexample CE1 (structural validity does not imply evaluability).** Take S = { z: ISQRT(0), y: MOD(7, ref z) }. Conditions V1 to V7 all hold, because ISQRT(0) = 0 is a natural and no literal divisor is 0. Yet v(y) is undefined. The type system has no refinement "divisor >= 1", so this check is dynamic and must reject at evaluation.

[Executed] `dag_unevaluable_divisor_rejected`.

## 6. Expression fragment and preservation

Typed grammar:

- N ::= lit(n) | in(i) | ISQRT(N) | MOD(N, N)
- B ::= PRIME(N)
- Expressions are N, or B at the root only.

Direct denotation [[.]] maps lit(n) to n, in(i) to the value of input i, ISQRT and PRIME as in section 2, and MOD(a, b) to MOD([[a]], [[b]]). The denotation is undefined when a divisor denotes 0. Every subterm is evaluated, with no short-circuiting, so [[e]] is undefined exactly when some MOD node of e has a divisor denoting 0.

Lowering kappa: traverse e in post-order. Each operation node becomes one task, with identifiers e0, e1, ... in post-order. Literal and input leaves become arguments, not tasks. A child operation appears as a reference to its task. The root must be an operation node.

**Theorem 3 (preservation).** Let e be well typed, with an operation at the root, and with every literal divisor at least 1. Let kappa(e) = (T, r). Then kappa(e) is valid. Moreover [[e]] is defined if and only if evaluation of kappa(e) succeeds, and in that case the value of r equals [[e]]. If [[e]] is undefined, evaluation fails with DOMAIN_ERROR.

[Proof] Validity. A reference from task j points to a task with a smaller index, because of post-order, so G(kappa(e)) is acyclic (V7). Typing follows from the grammar (V5). Literal divisors are at least 1 by hypothesis (V6). Denotation. Induction on e. The task for a node receives as argument values exactly what the direct denotation computes for its children, because child tasks precede it and, by induction, carry the child denotations. The operation then applies identically. Failure. A MOD task has a zero divisor if and only if the corresponding MOD node has one. QED.

[Executed] `ExpressionPreservationTests.test_compilation_preserves_value_and_runtime_failure` runs 300 random typed expressions with runtime zero divisors. The test asserts that both the accepted and the rejected branch occur.

Note: a literal zero divisor is excluded by the hypothesis. Such an expression fails validation with DOMAIN_ERROR, and its direct denotation is undefined with the same code.

**Corollary (atomic decomposition).** A conjunction of ground atomic statements such as PRIME(104729), MOD(104729, 17) and ISQRT(323) compiles to independent root tasks. Their values equal the atomic denotations.

The three values are as follows.

- PRIME(104729) = true. Verified by execution, using trial division by odd divisors up to 323 and a sieve. The count of primes up to 104729 is 10000, which matches the classical fact that 104729 is the 10000th prime.
- 104729 mod 17 = 9, because 17 * 6160 = 104720 and 0 <= 9 < 17.
- isqrt(323) = 17, because 17^2 = 289 <= 323 < 324 = 18^2.

[Executed] `dag_prime_mod_sqrt_chain_accepted`; `ArithmeticTests.test_104729_is_prime_and_is_the_10000th_prime`; `ArithmeticTests.test_104729_modulo_17_is_9`; `ArithmeticTests.test_323_has_integer_square_root_17`.

## 7. Constraint fragment

Variables x in V have domains D_x = { lo, ..., hi } with lo <= hi and at most 10^6 values [Assumption A5]. Atomic predicates are EQ(c), NE(c), LE(c), GE(c) for c in N; PRIME; and MODEQ(m, r) with m >= 1 and 0 <= r < m. Every constraint names exactly one variable, and carries a mandatory flag that defaults to true.

Let F_x = { v in D_x : every mandatory constraint on x holds at v }. The solution set is Sol = { sigma : sigma(x) in F_x for all x }.

**Theorem 4 (exact satisfiability).** Sol is nonempty if and only if every F_x is nonempty. When this holds, the lexicographically least solution, ordered by variable identifier, is sigma*(x) = min F_x. Computing all F_x costs O(sum over x of |D_x| * |C_x|) predicate evaluations. PRIME costs O(sqrt(v)) division steps per value v.

[Proof] Each constraint is unary and mentions one variable. Hence Sol is the Cartesian product of the F_x. A product of sets is nonempty if and only if each factor is nonempty. The lexicographically least element of a product of nonempty sets is the tuple of the factors' minima. QED.

[Executed] `ConstraintPropertyTests.test_satisfiability_matches_product_enumeration` compares 300 random systems against brute-force enumeration of the full product, asserting that both satisfiable and unsatisfiable outcomes occur. The `constraints_*` fixtures cover the contradictions listed below.

Concrete contradictions:

- x in [104729, 104729] with MODEQ(17, 3). The value 104729 gives remainder 9, not 3, so F_x is empty.
- x in [104728, 104728] with PRIME. The value 104728 is even, so F_x is empty.
- x in [1, 10] with GE(20). F_x is empty.

A mandatory constraint that names an undeclared variable yields ABSTAIN with UNRESOLVED_MANDATORY. Advisory constraints are not enforced and are reported [Assumption A6].

## 8. Trust labels

The lattice is L = {trusted < untrusted}, with join equal to maximum. Literal arguments are trusted [Assumption A1]. For a task t, the taint tau(t) is the join over its arguments: a literal contributes trusted, in(i) contributes lambda(i), and ref(s) contributes tau(s).

**Proposition 5.** tau(t) = untrusted if and only if some input reachable from t through dependencies is untrusted. Raising any lambda(i) from trusted to untrusted can only raise taints, and never lowers one.

[Proof] Induction along pi. A reference argument is untrusted exactly when it reaches an untrusted input, by induction. Hence t is untrusted exactly when one of its arguments is an untrusted input or reaches one, which is the reachability condition. Monotonicity holds because join is monotone. QED.

[Executed] `DagPropertyTests.test_taints_equal_reachable_untrusted_inputs`, which also checks the flipped specification against reachability.

**Counterexample CE2 (conservatism is intended).** MOD(in(x), 1) is always 0, yet it is labelled untrusted when x is untrusted. Labels may over-restrict. Under-restriction does not occur, by Proposition 5. [Non-claim] Taint is a dependency over-approximation, not a measure of semantic influence.

## 9. Canonical serialization

The encoding C is implemented as follows.

- null, true and false are literal. Integers are decimal, with no leading zeros and no negative zero.
- Strings escape `"` and `\`. Code points U+0000 to U+001F are escaped as \b, \t, \n, \f, \r where those short forms exist, and otherwise as \u00xx in lowercase hex. All other code points appear literally in UTF-8. Unpaired surrogates are rejected.
- Arrays keep element order, with no spaces.
- Objects sort members by key in UTF-16BE code-unit order, as in RFC 8785 section 3.2.3, with no spaces.
- Floating-point values are rejected [Assumption A7]. The digest is the SHA-256 of the UTF-8 bytes of C(v).

**Theorem 6 (injectivity on the domain).** C is a well-defined function of the abstract value, and it is injective on the restricted domain. Therefore digest equality implies value equality, up to SHA-256 collisions.

[Proof] Well-definedness holds because member order depends only on the key set. For injectivity, C(v) is a JSON text, and standard decoding returns exactly v: escapes decode to the same code points, decimal integers decode exactly within the bound, and keys are unique. So v = decode(C(v)). If C(v) = C(w), then v = decode(C(v)) = decode(C(w)) = w. The collision clause is computational and is not proven. QED.

[Executed] `CanonicalTests.test_round_trip_is_identity_on_canonical_text` over 500 random values; `CanonicalTests.test_known_canonical_form_and_digest`; `CanonicalTests.test_member_order_and_whitespace_do_not_change_digest`; fixtures `canonical_*`.

**Counterexample CE3 (ordering rule matters).** For the members U+FFFD and U+1F600, code-point ordering places U+FFFD first. RFC 8785 places U+1F600 first, because its UTF-16 encoding D83D DE00 sorts before FFFD. The two rules yield different bytes and different digests.

[Executed] `canonical_utf16_member_order`. Mutant M01, which uses code-point ordering, is detected.

**Counterexample CE4 (default JSON parsing drops data).** Python's default loader turns `{"a":1,"a":2}` into `{"a": 2}` silently. The strict loader rejects duplicate members.

[Executed] `json_duplicate_members_rejected`; `CanonicalTests.test_duplicate_members_and_nan_are_rejected`. Mutant M06 is detected.

## 10. Compile gate contract

A request R = (candidates, context, constraints, ambiguities) passes through the following checks in order. The first failing check determines the result.

1. Request shape. Unknown members produce REJECT with INVALID_SPEC.
2. Context. Each segment has a well-formed, unique identifier, a trust label in L, and a role in {instruction, data}. An optional text must be a string. Violations produce REJECT. Untrusted instruction segments are quarantined: their identifiers are reported and their text is never read. Data segments are shape-checked and otherwise unused by this oracle.
3. Candidates. An empty list produces ABSTAIN with NO_PARSE.
4. Validity. Each candidate must satisfy section 4. The first violation produces REJECT with its code.
5. Parse ambiguity. Normal forms are computed with inputs and tasks sorted by identifier and canonicalized. If more than one distinct normal form remains, the result is ABSTAIN with AMBIGUOUS_PARSE.
6. Declared ambiguities. Any declared ambiguity with mandatory = true produces ABSTAIN with AMBIGUITY.
7. Constraints, if present. A mandatory constraint on an undeclared variable produces ABSTAIN with UNRESOLVED_MANDATORY. An unsatisfiable system produces REJECT with UNSATISFIABLE.
8. Evaluation of the unique candidate. A domain error produces REJECT with DOMAIN_ERROR.
9. ACCEPT with package P = { specification, constraint_system } and digest SHA-256 of C(P).

ABSTAIN means the compiler lacks information and makes no decision. REJECT means the input is provably invalid, unsatisfiable or unevaluable. ACCEPT is produced only at step 9.

**Theorem 7 (fail-closed gate).** (a) ACCEPT implies that steps 1 to 8 all succeeded. (b) P and its digest are functions of the candidates and constraints only, and they are invariant under any change to the text of quarantined segments. (c) The reported code is the code of the first failing step.

[Proof] Parts (a) and (c) follow from sequential control flow. For (b), P is built from the normal forms and the normal constraint system. Segment text and quarantined identifiers are not inputs to P. QED.

[Executed] `GateTests.test_untrusted_instruction_segments_never_change_package_digest` makes 120 randomized comparisons (2 candidates times 60 trials). `GateTests.test_package_verification_detects_mutation` shows that any change to P produces DIGEST_MISMATCH. The gate fixtures `gate_*` include `gate_parse_ambiguity_precedes_unsatisfiable`, which fixes the precedence of steps 5 and 7.

[Non-claim] Retention of mandatory trusted context, the "no silent mandatory-context loss" requirement of C05, is not modelled. The supplied material contains no context-ingestion code, so that part of C05 remains open.

## 11. Further counterexamples

**CE5 (natural-language parse ambiguity).** The phrase "the square root of 323, mod 5" admits two parses. One is MOD(ISQRT(323), 5) = 2. The other is ISQRT(MOD(323, 5)) = 1. A deterministic chooser over the text would select one without semantic justification. The gate therefore abstains whenever candidate parses differ. The fragment takes parses as supplied candidates, so it makes no claim of natural-language semantic preservation [Non-claim].

[Executed] `gate_ambiguous_parses_abstain`.

**CE6 (constraints outside the fragment).** A relation between two variables, such as x < y, is not expressible. The oracle rejects unknown predicates with UNSUPPORTED_PREDICATE and makes no claim about them.

[Executed] `constraints_unsupported_predicate_rejected`.

## 12. Assumptions

- A1. Literal arguments authored by the query are trusted.
- A2. Integers in specifications satisfy 0 <= n <= 2^53 - 1. Larger values are rejected with LIMIT_EXCEEDED.
- A3. MOD is the Euclidean remainder for natural operands with divisor at least 1.
- A4. PRIME(0) and PRIME(1) are false.
- A5. Constraint domains are explicit, nonempty, and at most 10^6 values.
- A6. Advisory constraints and advisory ambiguities never block acceptance, and they are reported.
- A7. Canonical serialization covers only the subset of section 9. RFC 8785 conformance beyond that subset is not claimed.
- A8. The oracle specifies this fragment. It does not establish conformance of any TypeScript implementation.

## 13. Evidence map

| Result | Executed evidence |
|---|---|
| Theorem 1 | `DagPropertyTests.test_random_specifications_classify_cycles_and_witnesses`; `FixtureConformanceTests.test_reported_cycle_witnesses_are_genuine`; `dag_*` fixtures |
| Theorem 2 | `DagPropertyTests.test_evaluation_is_invariant_under_task_reordering`; `DagPropertyTests.test_acyclic_random_specifications_match_naive_evaluation` |
| Theorem 3 | `ExpressionPreservationTests.test_compilation_preserves_value_and_runtime_failure` |
| Theorem 4 | `ConstraintPropertyTests.test_satisfiability_matches_product_enumeration`; `constraints_*` fixtures |
| Proposition 5 | `DagPropertyTests.test_taints_equal_reachable_untrusted_inputs` |
| Theorem 6 | `CanonicalTests.test_round_trip_is_identity_on_canonical_text`; `CanonicalTests.test_known_canonical_form_and_digest`; `canonical_*` fixtures |
| Theorem 7 | `GateTests.test_untrusted_instruction_segments_never_change_package_digest`; `GateTests.test_package_verification_detects_mutation`; `gate_*` fixtures |
| Arithmetic facts | `ArithmeticTests.*` |
| Oracle sensitivity | Ten injected defects, M01 to M10, each detected. Recorded in `qualification/execution-log.md`. |

## 14. Open items

- No proof is offered that the TypeScript implementation satisfies these results. Its source is absent.
- Context retention and the ingestion trust boundary (C05) remain open.
- Native macOS ARM64 and Linux qualification (G06) was not executed.
- Benchmarks and token-cost measurements were not executed.
