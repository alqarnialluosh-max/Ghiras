import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { CASE_STATUS, myCases, pointsList } from "@/lib/center-accountability";
import { readFlash } from "@/lib/flash";
import { keyLabel } from "@/lib/time";

const DONE: Record<string, string> = { answered: "سُجّل ردّك.", received: "سُجّل استلامك للقرار.", appealed: "أُرسل تظلمك للمالك، ويُبت فيه خلال 15 يوماً." };

/** Her own record: notices she must answer, decisions, and the points she has earned. */
export default async function MyRecord({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm();
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const [cases, points] = await Promise.all([myCases(user, center), pointsList(user, center, { mine: true })]);
  const approved = points.filter((p) => p.status === "approved");
  const total = approved.reduce((s, p) => s + p.points, 0);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">سجلّي</h1>
          <p className="mt-1 text-muted">نقاط التقدير، وأي إشعار أو قرار يخصّك. لك حق الرد على أي إشعار قبل القرار، وحق التظلم من الجزاء.</p>
        </div>
        <Link href="/center/accountability/catalog" className="btn btn-ghost btn-sm">جدول المخالفات والمكافآت</Link>
      </div>
      {sp.done && DONE[sp.done] && <p role="status" className="alert alert-ok mb-6">{DONE[sp.done]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      <section className="panel mb-6 p-5" aria-labelledby="pts-h">
        <h2 id="pts-h" className="mb-2 text-xl">نقاط غِراس: <span className="font-display">{total}</span></h2>
        {approved.length === 0 ? <p className="text-muted">لا نقاط بعد.</p> : (
          <ul className="divide-y divide-line text-sm">{approved.map((p) => <li key={p.id} className="py-2"><b>+{p.points}</b> · {p.title} · {keyLabel(p.happened_on)}<span className="block text-muted">{p.note}</span></li>)}</ul>
        )}
      </section>
      <section className="panel p-5" aria-labelledby="cases-h">
        <h2 id="cases-h" className="mb-2 text-xl">الإشعارات والقرارات</h2>
        {cases.length === 0 ? <p className="text-muted">لا يوجد شيء. استمرّي.</p> : (
          <ul className="divide-y divide-line text-sm">
            {cases.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <Link href={`/center/accountability/${k.id}`} className="font-medium hover:underline">#{k.number} · {k.type_title}</Link>
                <span className={`chip ${k.status === "notified" ? "chip-warn" : "border border-line"}`}>{k.status === "notified" ? `بانتظار ردّك حتى ${keyLabel(k.response_due)}` : CASE_STATUS[k.status]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
