import Link from "next/link";
import { redirect } from "next/navigation";
import { PROPOSED_POLICIES } from "@/data/center-policies";
import { PolicyBody } from "@/components/PolicyBody";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { CATEGORIES, DEPARTMENTS, listPolicies } from "@/lib/center-policies";
import { readFlash } from "@/lib/flash";
import { addDaysKey, riyadhDateKey } from "@/lib/time";
import { adoptAction } from "../actions";

/** The founder's proposed set, from the consultants' reports: the owner reads, then adopts (that is his approval). */
export default async function Proposed({ searchParams }: { searchParams: Promise<{ done?: string; n?: string }> }) {
  const user = await requireCenterPerm();
  if (user.role !== "admin") redirect("/center/policies");
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const adopted = new Set((await listPolicies(center.id, { withArchived: true })).map((p) => p.code));
  const pending = PROPOSED_POLICIES.filter((p) => !adopted.has(p.code));
  const ready = pending.filter((p) => !p.needs_verification).length;
  const eff = addDaysKey(riyadhDateKey(new Date()), 7);
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/center/policies" className="text-muted hover:underline">← السياسات والأنظمة</Link></p>
      <h1 className="text-3xl">السياسات المقترحة</h1>
      <p className="mb-6 mt-1 max-w-3xl text-muted">أعدّها فريق المستشارين. اقرأ كل سياسة ثم اعتمدها؛ الاعتماد ينشرها بالإصدار 1.0 ويبدأ مهلة الإقرار. ما عليه «يحتاج تحققاً» يُراجع مع الجهة المختصة قبل اعتماده.</p>
      {sp.done === "adopted" && <p role="status" className="alert alert-ok mb-6">اعتُمدت ونُشرت {Number(sp.n) || 0} سياسة.</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      {pending.length === 0 ? <p className="panel p-8 text-center text-muted">اعتُمدت كل السياسات المقترحة.</p> : (
        <>
          {ready > 0 && (
            <form action={adoptAction} className="panel mb-6 flex flex-wrap items-end gap-3 p-5">
              <input type="hidden" name="code" value="all" />
              <label className="text-sm">تاريخ السريان<input type="date" name="effective_on" defaultValue={eff} required className="input mt-1 w-48" /></label>
              <button className="btn btn-primary" type="submit">اعتماد ونشر {ready} سياسة لا تحتاج تحققاً</button>
            </form>
          )}
          <ul className="space-y-3">
            {pending.map((p) => (
              <li key={p.code} className="panel p-5">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
                    <span><span className="font-medium">{p.title}</span><span className="block text-xs text-muted" dir="auto">{p.code} · {CATEGORIES[p.category]} · {DEPARTMENTS[p.department]}</span></span>
                    {p.needs_verification ? <span className="chip chip-warn">يحتاج تحققاً</span> : <span className="chip border border-line">جاهزة</span>}
                  </summary>
                  {p.needs_verification && <p className="alert alert-error mt-3 text-sm">قبل الاعتماد: {p.needs_verification}</p>}
                  <div className="mt-4 border-t border-line pt-4"><PolicyBody body={p.body} /></div>
                  <form action={adoptAction} className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
                    <input type="hidden" name="code" value={p.code} />
                    <label className="text-sm">تاريخ السريان<input type="date" name="effective_on" defaultValue={eff} required className="input mt-1 w-48" /></label>
                    <button className="btn btn-primary btn-sm" type="submit">اعتماد ونشر</button>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
