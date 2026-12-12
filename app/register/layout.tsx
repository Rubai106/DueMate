// v0.21.3 (R4): the register page is a client component, and Next
// ignores route segment config exported from client components — it
// stayed prerendered, so its inline scripts carried no CSP nonce and
// the strict script-src would block hydration. This server layout
// opts the segment into per-request rendering so the middleware nonce
// matches the scripts Next stamps.
export const dynamic = "force-dynamic";

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
