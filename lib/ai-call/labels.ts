// Words for AI calls, shared by the server and the screens (no database here).
export type CallOutcome = "proposal" | "payment_reported" | "dispute" | "callback_requested" | "human_requested"
  | "contact_declined" | "wrong_person" | "unclear" | "no_response" | "hung_up";
/** The calling computer: ready, not running, or running but waiting for the
 *  test phone or for its own caller window. */
export type StationState = "ready" | "off" | "phone" | "caller";
/** The retailer's own protections: they take effect at once. */
export const PROTECTIVE = ["contact_declined", "dispute", "human_requested"] as const;
export interface Line { who: "ai" | "retailer"; text: string; silent?: boolean; alternatives?: string[] }
export interface AiCallView {
  id: number; invoiceId: number; shopId: number; shop: string; number: string; scheduledFor: string; status: string; note: string | null;
  events: { at: string; status: string }[]; lines: Line[]; outcome: CallOutcome | null; amount: number | null; date: string | null; words: string | null; problem: string | null;
  /** Set on a call that checks a cash entry: the entry, and what the shop says
   *  it gave (0: nothing, null: no clear amount). */
  cash: number | null; said: number | null; cashWrong: boolean;
  /** What the owner did with that cash meanwhile, and whether the bill is still open. */
  decided: "confirmed" | "rejected" | null; billOpen: boolean;
  applied: boolean; review: "open" | "applied" | "dismissed" | null; answered: boolean; cancelling: boolean; changed: boolean; seconds: number | null;
}
export const STATUS_LABEL: Record<string, string> = { scheduled: "Scheduled", calling: "Calling", ringing: "Ringing", connected: "Connected", completed: "Completed",
  no_answer: "No answer", busy: "Busy", declined: "Call rejected", unreachable: "Not reachable", failed: "Failed", cancelled: "Cancelled" };
export const isLive = (status: string) => ["scheduled", "calling", "ringing", "connected"].includes(status);
export const OUTCOME_LABEL: Record<CallOutcome, string> = { proposal: "New proposal awaiting review", payment_reported: "Payment reported, not verified", dispute: "Dispute raised",
  callback_requested: "Callback requested", human_requested: "Asked for a person", contact_declined: "Contact declined", wrong_person: "Wrong person answered",
  unclear: "No clear answer", no_response: "Nobody spoke", hung_up: "Hung up before the end" };
/** The result in words. On a cash check the same outcome says something else. */
export const callTitle = (c: Pick<AiCallView, "outcome" | "status" | "cash" | "said">): string =>
  c.cash !== null && c.outcome === "payment_reported" ? "Shop says the same amount"
  : c.cash !== null && c.outcome === "dispute" && c.said !== null ? "Shop says a different amount"
  : c.outcome ? OUTCOME_LABEL[c.outcome] : STATUS_LABEL[c.status] ?? c.status;
