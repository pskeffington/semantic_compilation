import type { CoreSubmission } from "../adapters/aegismesh/index.js";
import { canonicalize } from "../canonical/jcs.js";

type Outcome = "pending_authorization" | "rejected" | "not_sent" | "unknown";
type Attempt = {
  key: string;
  number: number;
  outcome: Outcome | "intent";
};
type Reply = {status:number; proposal_id?:string; state?:string} | "not_sent";

// Synthetic transport only. A connection failure is never proof of non-delivery.
export async function submitFixture(
  proposal: CoreSubmission,
  send: (payload: string) => Promise<Reply>,
  journal: Attempt[],
  retryBudget: 0 | 1 = 0,
): Promise<Outcome> {
  const key = proposal.idempotency_key;
  const payload = canonicalize(proposal);
  const previous = journal.filter(a => a.key === key);
  const last = previous.at(-1);
  if (last && last.outcome !== "not_sent") return last.outcome === "intent" ? "unknown" : last.outcome;
  for (let number = previous.length + 1; number <= 1 + retryBudget; number++) {
    const attempt: Attempt = {key, number, outcome:"intent"};
    journal.push(attempt);
    try {
      const reply = await send(payload);
      if (reply === "not_sent") {
        attempt.outcome = "not_sent";
        continue;
      }
      if ([200,202].includes(reply.status) && reply.state === "pending_authorization" &&
          reply.proposal_id === proposal.workload.metadata.proposal_id) {
        return attempt.outcome = "pending_authorization";
      }
      if ([400,403,409,422].includes(reply.status)) return attempt.outcome = "rejected";
    } catch {
      // Record an ambiguous delivery below. Reconciliation is out of band.
    }
    return attempt.outcome = "unknown";
  }
  return "not_sent";
}
