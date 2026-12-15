"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export type NavLink = { href: string; label: string };
export type NavGroup = { label: string; items: NavLink[] };
export type NavItem = NavLink | NavGroup;
const isGroup = (i: NavItem): i is NavGroup => "items" in i;

/** The single most specific link that matches the current path (so "/center" isn't lit on "/center/children"). */
function activeHref(path: string, items: NavItem[]) {
  const all = items.flatMap((i) => (isGroup(i) ? i.items : [i]));
  return all.filter((l) => path === l.href || path.startsWith(l.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null;
}

function Item({ link, active, onGo }: { link: NavLink; active: boolean; onGo: () => void }) {
  return (
    <Link href={link.href} onClick={onGo} aria-current={active ? "page" : undefined}
      className={`block rounded-lg px-3 py-2 text-[.93rem] transition-colors ${active ? "bg-lav-100 font-medium text-lav-700" : "text-muted hover:bg-wash hover:text-ink"}`}>
      {link.label}
    </Link>
  );
}

function Group({ group, current, onGo }: { group: NavGroup; current: string | null; onGo: () => void }) {
  const holdsActive = group.items.some((l) => l.href === current);
  const [open, setOpen] = useState(holdsActive);
  useEffect(() => { if (holdsActive) setOpen(true); }, [holdsActive]);
  const id = `grp-${group.label.replace(/\s+/g, "-")}`;
  return (
    <li>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-[.93rem] font-medium transition-colors hover:bg-wash ${holdsActive ? "text-lav-700" : "text-ink"}`}>
        {group.label}
        <svg aria-hidden="true" viewBox="0 0 20 20" className={`h-4 w-4 text-muted transition-transform ${open ? "rotate-180" : ""}`}><path d="M5 7.5 10 12.5 15 7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <ul id={id} hidden={!open} className="mt-0.5 space-y-0.5 border-r-2 border-lav-100 pr-2 mr-3">
        {group.items.map((l) => <li key={l.href}><Item link={l} active={l.href === current} onGo={onGo} /></li>)}
      </ul>
    </li>
  );
}

function Tree({ items, current, onGo }: { items: NavItem[]; current: string | null; onGo: () => void }) {
  return (
    <ul className="space-y-0.5">
      {items.map((i) => isGroup(i)
        ? <Group key={i.label} group={i} current={current} onGo={onGo} />
        : <li key={i.href}><Item link={i} active={i.href === current} onGo={onGo} /></li>)}
    </ul>
  );
}

/** The dashboard's side menu: always visible on wide screens; a drawer behind a button on phones. Groups fold open and shut. */
export function SideNav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const current = activeHref(path, items);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => { setDrawer(false); }, [path]);
  useEffect(() => {
    if (!drawer) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawer(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [drawer]);
  const currentLabel = items.flatMap((i) => (isGroup(i) ? i.items : [i])).find((l) => l.href === current)?.label;
  return (
    <>
      <aside aria-label="القائمة الجانبية" className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-60 shrink-0 overflow-y-auto border-l border-line bg-white px-3 py-5 md:block print:hidden">
        <nav aria-label="أقسام اللوحة"><Tree items={items} current={current} onGo={() => {}} /></nav>
      </aside>
      <div className="sticky top-16 z-20 border-b border-line bg-white px-4 py-2 md:hidden print:hidden">
        <button type="button" onClick={() => setDrawer(true)} aria-expanded={drawer} aria-controls="side-drawer"
          className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          القائمة{currentLabel ? <span className="font-normal text-muted"> · {currentLabel}</span> : null}
        </button>
      </div>
      {drawer && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="القائمة">
          <button type="button" aria-label="إغلاق القائمة" className="absolute inset-0 bg-ink/30" onClick={() => setDrawer(false)} />
          <div id="side-drawer" className="absolute inset-y-0 right-0 w-72 max-w-[85vw] overflow-y-auto bg-white px-3 py-5 shadow-xl">
            <div className="mb-3 flex items-center justify-between px-2">
              <p className="font-medium">القائمة</p>
              <button type="button" onClick={() => setDrawer(false)} className="btn btn-ghost btn-sm">إغلاق</button>
            </div>
            <nav aria-label="أقسام اللوحة"><Tree items={items} current={current} onGo={() => setDrawer(false)} /></nav>
          </div>
        </div>
      )}
    </>
  );
}
