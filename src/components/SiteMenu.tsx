"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type L = { href: string; label: string; hint?: string };
const MENU: { label: string; items: L[] }[] = [
  { label: "مركز الطائف", items: [
    { href: "/taif", label: "عن المركز", hint: "الفترات والبرنامج والافتتاح" },
    { href: "/taif#register", label: "التسجيل المبدئي", hint: "احجز مقعد طفلك" },
    { href: "/policies", label: "السياسات والأنظمة", hint: "التسجيل والرسوم والخصوصية" },
  ] },
  { label: "التعليم عن بُعد", items: [
    { href: "/#remote", label: "المسارات", hint: "تقوية، متابعة، تحضير للاختبارات" },
    { href: "/#pricing", label: "الباقات", hint: "الأسعار والحصص" },
    { href: "/#faq", label: "الأسئلة الشائعة" },
    { href: "/teachers/join", label: "انضمي كمعلمة" },
  ] },
];

function Dropdown({ group }: { group: (typeof MENU)[number] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(true)} onMouseEnter={() => setOpen(true)}
        className="flex items-center gap-1 py-2 hover:text-lav-700">
        {group.label}
        <svg aria-hidden="true" viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`}><path d="M5 7.5 10 12.5 15 7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 w-72 rounded-2xl border border-line bg-white p-2 shadow-xl">
          {group.items.map((i) => (
            <Link key={i.href} href={i.href} onClick={() => setOpen(false)} className="block rounded-xl px-3 py-2.5 hover:bg-wash">
              <span className="block text-[.95rem] text-ink">{i.label}</span>
              {i.hint && <span className="block text-xs text-muted">{i.hint}</span>}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** The public site's menus: two dropdowns on wide screens, one fold-out list on phones. */
export function SiteMenu() {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => { setOpen(false); }, [path]);
  return (
    <>
      <nav aria-label="التنقل الرئيسي" className="hidden items-center gap-6 text-[.97rem] md:flex">
        {MENU.map((g) => <Dropdown key={g.label} group={g} />)}
      </nav>
      <div className="md:hidden">
        <button type="button" aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen((o) => !o)} className="btn btn-ghost btn-sm" aria-label="القائمة">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </button>
        {open && (
          <div id="site-menu" className="absolute inset-x-0 top-[72px] z-40 border-b border-line bg-white px-5 pb-5 shadow-lg">
            {MENU.map((g) => (
              <details key={g.label} className="border-b border-line py-2 last:border-0" open>
                <summary className="cursor-pointer py-2 font-medium">{g.label}</summary>
                <ul className="pb-2">
                  {g.items.map((i) => <li key={i.href}><Link href={i.href} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2 text-muted hover:bg-wash hover:text-ink">{i.label}</Link></li>)}
                </ul>
              </details>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
