import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { LIST_MAX, listPrereg, openPrereg, PREREG_PERIODS, PREREG_STATUS } from "@/lib/center-prereg";
import { ageLabel } from "@/lib/center-children";
import { displayPhone } from "@/lib/phone";
import { riyadhDateKey } from "@/lib/time";
import { preregStatusAction } from "./actions";

const DONE: Record<string, [string, string]> = {
  status_contacted: ["alert-ok", "سُجّل أنه تم التواصل."], status_declined: ["alert-ok", "سُجّل أن الأسرة لم تُكمل."],
  status_new: ["alert-ok", "أُعيد الطلب إلى الجديدة."], err: ["alert-error", "تعذّر تحديث الطلب. حدّثي الصفحة."],
};
const CHIP: Record<string, string> = { new: "chip-warn", contacted: "chip-lav", enrolled: "chip-ok", declined: "border border-line" };

export default async function Registrations({ searchParams }: { searchParams: Promise<{ status?: string; done?: string }> }) {
  const user = await requireCenterPerm("center.children.manage");
  const sp = await searchParams;
  const all = await listPrereg(user, sp.status);
  const rows = all.slice(0, LIST_MAX);
  const today = riyadhDateKey(new Date());
  const tab = (st?: string, label?: string) => (
    <Link href={st ? `/center/registrations?status=${st}` : "/center/registrations"} className={`chip ${sp.status === st ? "chip-lav" : "border border-line"}`}>{label}</Link>
  );
  return (
    <>
      <div className="mb-6">
        <h1 className="text-3xl">التسجيلات المبدئية</h1>
        <p className="mt-1 text-muted">طلبات الأسر من صفحة المركز في الموقع (<Link href="/taif" className="underline">ghirasedu.site/taif</Link>). تواصلي معهم، ثم سجّلي الطفل من هنا ببياناته جاهزة.</p>
      </div>
      {sp.done && DONE[sp.done] && <p role="status" className={`alert ${DONE[sp.done][0]} mb-6`}>{DONE[sp.done][1]}</p>}
      {all.length > LIST_MAX && <p role="status" className="alert alert-error mb-6">تظهر أحدث {LIST_MAX} طلب. استخدمي التبويبات لتضييق القائمة.</p>}
      <div className="mb-4 flex flex-wrap gap-2">
        {tab(undefined, "الكل")}{Object.entries(PREREG_STATUS).map(([k, l]) => <span key={k}>{tab(k, l)}</span>)}
      </div>
      {rows.length === 0 ? <p className="panel p-8 text-center text-muted">لا توجد طلبات هنا.</p> : (
        <div className="space-y-3">
          {rows.map((r) => {
            const phone = openPrereg(r.phone_enc);
            return (
              <article key={r.id} className="panel p-5" aria-label={`طلب ${r.number}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{r.child_name} <span className="text-muted">#{r.number}</span></p>
                    <p className="text-sm text-muted">{r.gender === "f" ? "بنت" : "ولد"} · {ageLabel(r.birth_date, today)} · {PREREG_PERIODS[r.period]}{r.district ? ` · ${r.district}` : ""}</p>
                    <p className="mt-2 text-sm">ولي الأمر: {r.guardian_name} · <a href={`tel:+${phone}`} dir="ltr" className="underline">{displayPhone(phone)}</a>
                      {phone && <> · <a href={`https://wa.me/${phone}`} target="_blank" rel="noopener noreferrer" className="text-sky-700 underline">واتساب</a></>}
                      {r.email && <> · <span dir="ltr">{r.email}</span></>}</p>
                    {r.notes_enc && <p className="mt-1 text-sm">ملاحظات: {openPrereg(r.notes_enc)}</p>}
                    <p className="mt-1 text-xs text-muted">{r.created_at.toLocaleString("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</p>
                  </div>
                  <span className={`chip ${CHIP[r.status]}`}>{PREREG_STATUS[r.status]}</span>
                </div>
                {r.status === "enrolled" && r.child_id && <Link href={`/center/children/${r.child_id}`} className="btn btn-ghost btn-sm mt-3">ملف الطفل</Link>}
                {r.status !== "enrolled" && (
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    {r.status !== "declined" && <Link href={`/center/children?from=${r.id}`} className="btn btn-primary btn-sm">تسجيل في المركز</Link>}
                    <form action={preregStatusAction.bind(null, "contacted")} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={r.id} />
                      <label className="sr-only" htmlFor={`n-${r.id}`}>ملاحظة</label>
                      <input id={`n-${r.id}`} name="note" className="input h-9 w-56 text-sm" placeholder="ملاحظة (اختياري)" maxLength={300} />
                      <button className="btn btn-ghost btn-sm" type="submit">{r.status === "contacted" ? "إضافة ملاحظة" : "تم التواصل"}</button>
                      <button className="btn btn-ghost btn-sm text-bad" formAction={preregStatusAction.bind(null, r.status === "declined" ? "new" : "declined")} type="submit">
                        {r.status === "declined" ? "إعادته جديداً" : "لم تُكمل"}</button>
                    </form>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
