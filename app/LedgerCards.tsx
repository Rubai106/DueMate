"use client";
import { useRef, useState } from "react";

export interface LedgerCard {
  shopName: string;
  amount: number;
  pill: string;
  pillCls: string;
  meta: string;
  detail: string;
}

export default function LedgerCards({ cards }: { cards: LedgerCard[] }) {
  const [sel, setSel] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);

  function tilt(e: React.PointerEvent, i: number) {
    const el = refs.current[i];
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    el.style.transform = `perspective(900px) rotateY(${(x - 0.5) * 10}deg) rotateX(${(0.5 - y) * 10}deg)`;
    el.style.setProperty("--gx", `${x * 100}%`);
    el.style.setProperty("--gy", `${y * 100}%`);
  }
  function untilt(i: number) {
    const el = refs.current[i];
    if (el) el.style.transform = "";
  }

  return (
    <div>
      <div className="grid gap-4 text-left sm:grid-cols-2">
        {cards.map((c, i) => (
          <article
            key={c.shopName}
            ref={(el) => { refs.current[i] = el; }}
            onPointerMove={(e) => tilt(e, i)}
            onPointerLeave={() => untilt(i)}
            onClick={() => setSel(i)}
            className={`relative min-w-0 cursor-pointer overflow-hidden rounded-3xl border bg-navy-900/70 p-5 backdrop-blur-md transition-[border-color,box-shadow] duration-300 sm:p-6 ${
              sel === i
                ? "border-gold shadow-[0_24px_50px_-20px_rgba(217,164,65,0.35)]"
                : "border-white/12 hover:border-gold/50"
            }`}
            style={{ transformStyle: "preserve-3d" }}
          >
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  "radial-gradient(420px circle at var(--gx,50%) var(--gy,50%), rgba(255,255,255,0.10), transparent 45%)",
              }}
            />
            <h3 className="break-words font-display text-2xl font-black">{c.shopName}</h3>
            <div className="mt-2 font-display text-4xl font-black">
              ৳{c.amount.toLocaleString("en-IN")}
            </div>
            <span className={`mt-3 inline-block rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider ${c.pillCls}`}>
              {c.pill}
            </span>
            <p className="mt-3 break-words text-sm leading-relaxed text-white/55">{c.meta}</p>
          </article>
        ))}
      </div>
      <div className="mt-4 rounded-2xl border border-white/12 border-l-4 border-l-gold bg-navy-900/70 px-5 py-4 text-left backdrop-blur-md sm:px-6">
        <p className="break-words text-[15px] leading-relaxed text-white/70">{cards[sel]?.detail}</p>
      </div>
    </div>
  );
}
