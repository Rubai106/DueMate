"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { inputCls, ghostBtn, displayUsername } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";

// Open human-review cases (escalations), with the two controls staff
// actually need on the case itself: assign/reassign and mark resolved
// (close). Both update the row IN PLACE the moment the server answers
// — the assignee label flips / the closed case leaves the list
// without waiting for a page refresh — then router.refresh() syncs
// the counts and every other surface. A failed assign rolls the row
// back to the previous assignee and says so.
export interface HumanReviewCase {
  id: number;
  shopName: string;
  invoiceNumber: string;
  summary: string;
  assignee: string;
}

export default function HumanReviewCases({ cases, staffNames }: {
  cases: HumanReviewCase[];
  staffNames: string[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState(cases);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Server truth wins whenever a refresh delivers new props (another
  // staff member assigned/closed a case, counts changed, …).
  useEffect(() => { setRows(cases); }, [cases]);

  async function assign(row: HumanReviewCase, nextAssignee: string) {
    if (nextAssignee === row.assignee) return;
    const prev = row.assignee;
    // In-place first: the select and the "With …" label move now.
    setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, assignee: nextAssignee } : r)));
    setBusyId(row.id);
    setMsg(null);
    try {
      const res = await fetch("/api/escalations/assign", {
        method: "POST",
        headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ escalationId: row.id, assignee: nextAssignee }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, assignee: prev } : r)));
        setMsg({ ok: false, text: data.error ?? "Assignment did not save — it is back where it was." });
        return;
      }
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, assignee: data.assignee ?? nextAssignee } : r)));
      setMsg({ ok: true, text: `${row.shopName} · ${row.invoiceNumber} — ${data.message ?? "Assignment saved."}` });
      router.refresh();
    } catch {
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, assignee: prev } : r)));
      setMsg({ ok: false, text: "No answer from the server — the assignment is back where it was. Try again." });
    } finally {
      setBusyId(null);
    }
  }

  async function resolve(row: HumanReviewCase) {
    setBusyId(row.id);
    setMsg(null);
    try {
      const res = await fetch("/api/escalations/resolve", {
        method: "POST",
        headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ escalationId: row.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ ok: false, text: data.error ?? "The case could not be closed." });
        return;
      }
      // Closed cases leave the waiting list in place.
      setRows((rs) => rs.filter((r) => r.id !== row.id));
      setMsg({ ok: true, text: `${row.shopName} · ${row.invoiceNumber} — ${data.message ?? "Human-review case closed."}` });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "No answer from the server. Refresh to check before trying again." });
    } finally {
      setBusyId(null);
    }
  }

  const result = msg && <p role={msg.ok ? "status" : "alert"} className={`mt-2 text-sm font-medium ${msg.ok ? "text-accent" : "text-[#b3261e]"}`}>{msg.text}</p>;
  if (rows.length === 0) {
    return (
      <div>
        <p className="text-sm text-vault-muted">No human-review cases waiting.</p>
        {result}
      </div>
    );
  }

  // v0.28.0: one line per case — what it is, who has it, close it.
  return (
    <div>
      <ul className="-my-1 divide-y divide-hairline">
        {rows.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
            <div className="min-w-0 flex-1 basis-64">
              <p><b className="font-semibold">{e.shopName}</b> · {e.invoiceNumber}</p>
              <p className="text-vault-muted [overflow-wrap:anywhere]">{e.summary}</p>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <select
                aria-label={`Assign human-review case for ${e.shopName} ${e.invoiceNumber}`}
                className={inputCls + " min-h-11 flex-1 sm:w-60 sm:flex-none" + (e.assignee ? "" : " font-semibold text-[#a1261b]")}
                value={e.assignee}
                disabled={busyId === e.id}
                onChange={(ev) => void assign(e, ev.target.value)}
              >
                <option value="" className="text-black">Not assigned yet — anyone can take it</option>
                {staffNames.map((n) => (
                  <option key={n} value={n} className="text-black">With {displayUsername(n)}</option>
                ))}
              </select>
              <button
                type="button"
                className={`${ghostBtn} min-h-11`}
                disabled={busyId === e.id}
                onClick={() => void resolve(e)}
              >
                {busyId === e.id ? "Saving…" : "Mark resolved — close case"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {result}
    </div>
  );
}
