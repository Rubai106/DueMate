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

  if (rows.length === 0) {
    return (
      <div>
        <p className="mt-3 text-sm text-vault-muted">No human-review cases waiting.</p>
        {msg && <p role={msg.ok ? "status" : "alert"} className="mt-2 text-sm">{msg.text}</p>}
      </div>
    );
  }

  return (
    <div>
      <ul className="mt-3 divide-y divide-hairline">
        {rows.map((e) => (
          <li key={e.id} className="py-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span><b>{e.shopName}</b> · {e.invoiceNumber} — {e.summary}</span>
              <span className={e.assignee ? "text-vault-muted" : "font-semibold text-[#a1261b]"}>
                {e.assignee ? `With ${displayUsername(e.assignee)}` : "Not assigned yet"}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="text-xs text-vault-muted">
                Assign to
                <select
                  aria-label={`Assign human-review case for ${e.shopName} ${e.invoiceNumber}`}
                  className={inputCls + " mt-1 w-auto"}
                  value={e.assignee}
                  disabled={busyId === e.id}
                  onChange={(ev) => void assign(e, ev.target.value)}
                >
                  <option value="" className="text-black">Unassigned — anyone can pick it up</option>
                  {staffNames.map((n) => (
                    <option key={n} value={n} className="text-black">{displayUsername(n)}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className={ghostBtn}
                disabled={busyId === e.id}
                onClick={() => void resolve(e)}
              >
                {busyId === e.id ? "Saving…" : "Mark resolved — close case"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {msg && <p role={msg.ok ? "status" : "alert"} className="mt-2 text-sm">{msg.text}</p>}
    </div>
  );
}
