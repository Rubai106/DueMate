"use client";
import { useState } from "react";

export interface RoleTask { task: string; /** One answer per role: yes, no, or yes with a condition. */ can: (boolean | string)[] }

const Mark = ({ can }: { can: boolean | string }) => can === false
  ? <span className="text-vault-muted"><span aria-hidden="true">—</span><span className="sr-only">No</span></span>
  : <span className="inline-flex flex-col items-center gap-0.5"><span aria-hidden="true" className="grid h-6 w-6 place-items-center rounded-full bg-accent text-sm font-bold leading-none text-white">✓</span>{can === true ? <span className="sr-only">Yes</span> : <span className="text-[0.82rem] leading-tight text-vault-muted">{can}</span>}</span>;

/** Who may do what, as one grid. Choosing a role lights its column; on a phone
 *  only the chosen role's column is shown. */
// It opens on Staff: the owner may do everything, which says little.
export default function RoleGrid({ roles, tasks }: { roles: string[]; tasks: RoleTask[] }) {
  const [on, setOn] = useState(2);
  return (
    <div>
      <div role="group" aria-label="Choose a role" className="grid grid-cols-4 gap-1 rounded-xl bg-[#eef3f0] p-1 sm:hidden">
        {roles.map((r, k) => <button key={r} type="button" aria-pressed={on === k} onClick={() => setOn(k)} className={`min-h-11 rounded-lg px-1 text-[0.82rem] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on === k ? "bg-surface text-vault-gold shadow-sm" : "text-vault-muted"}`}>{r}</button>)}
      </div>
      <table className="w-full border-collapse sm:table-fixed text-[0.95rem] max-sm:mt-2">
        <thead className="max-sm:sr-only"><tr>
          <th scope="col" className="w-2/5 border-b border-hairline py-2 text-left"><span className="sr-only">Task</span></th>
          {roles.map((r, k) => <th key={r} scope="col" className={`border-b border-hairline p-1 !text-center ${k !== on ? "max-sm:hidden" : ""}`}>
            <button type="button" aria-pressed={on === k} onClick={() => setOn(k)} className={`min-h-11 w-full rounded-lg px-2 text-[0.95rem] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on === k ? "bg-accent-deep text-white" : "text-vault-ink hover:bg-[#eef3f0]"}`}>{r}</button></th>)}
        </tr></thead>
        <tbody>{tasks.map((t) => (
          <tr key={t.task} className="hover:bg-[#f7faf8]">
            <th scope="row" className="border-b border-hairline py-2.5 pr-3 text-left !align-middle font-medium">{t.task}</th>
            {t.can.map((c, k) => <td key={k} className={`border-b border-hairline px-1 py-2.5 !text-center !align-middle ${on === k ? "sm:bg-[#eef8f2]" : "max-sm:hidden"}`}><Mark can={c} /></td>)}
          </tr>))}</tbody>
      </table>
    </div>
  );
}
