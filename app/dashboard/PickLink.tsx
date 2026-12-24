"use client";
import Link, { useLinkStatus } from "next/link";
import type { AnchorHTMLAttributes, ReactNode } from "react";

/** A choice that only changes what this page shows (a group, a bill, a
 *  period). Still an ordinary link with an address, but the page stays where
 *  it is, and a thin line says the answer is on its way. */
export default function PickLink({ href, children, className = "", ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  return <Link href={href} scroll={false} prefetch={false} className={`relative ${className}`} {...rest}>{children}<Busy /></Link>;
}

function Busy() {
  const { pending } = useLinkStatus();
  return <span aria-hidden="true" className={`pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-vault-gold transition-opacity delay-100 ${pending ? "opacity-100" : "opacity-0"}`} />;
}
