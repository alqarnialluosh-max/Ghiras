import Link from "next/link";
import { redirect } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { KINDS, METHODS, templates } from "@/lib/center-staff-dev";
import { readFlash } from "@/lib/flash";
import { CENTER_ROLES, CENTER_ROLE_KEYS } from "@/lib/permissions";
import { retireTemplateAction, templateAction } from "../../../plan/actions";

const DONE: Record<string, string> = { template_saved: "أُضيف الهدف إلى خطة المسمى، ووصل للموظفات الحاليات بموعد يُحسب من اليوم.", template_retired: "أُوقف الهدف للموظفات الجدد؛ ما أُسند سابقاً يبقى." };

/** The plan per job title (the owner's), from the director to the worker. */
export default async function RolePlans({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm("center.staff.view");
  if (user.role !== "admin") redirect("/center/staff/development");
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const list = await templates(center.id);
  const back = "/center/staff/development/plans";
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/center/staff/development" className="text-muted hover:underline">← التطوير المهني</Link></p>
      <h1 className="text-3xl">خطط التطوير للمسميات</h1>
      <p className="mb-6 mt-1 text-muted">المدة بالأشهر من تاريخ التعيين. الإلزامي شرط للترخيص أو النظام ولا يُعفى منه.</p>
      {sp.done && DONE[sp.done] && <p role="status" className="alert alert-ok mb-6">{DONE[sp.done]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      <div className="space-y-6">
        {CENTER_ROLE_KEYS.map((role) => (
          <section key={role} className="panel p-5" aria-label={CENTER_ROLES[role].label}>
            <h2 className="mb-3 text-xl">{CENTER_ROLES[role].label}</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-muted"><tr className="border-b border-line text-right"><th className="p-2">الهدف</th><th className="p-2">النوع</th><th className="p-2">الجهة</th><th className="p-2">خلال</th><th className="p-2">الدليل</th><th className="p-2"></th></tr></thead>
                <tbody>
                  {list.filter((t) => t.role === role).map((t) => (
                    <tr key={t.id} className="border-b border-line last:border-0">
                      <td className="p-2">{t.title}{t.mandatory && <span className="chip chip-bad mr-1 text-xs">إلزامي</span>}</td>
                      <td className="p-2 text-muted">{KINDS[t.kind]} · {METHODS[t.method]}</td>
                      <td className="p-2 text-muted">{t.provider ?? "—"}</td>
                      <td className="p-2">{t.months === 0 ? "قبل البدء" : `${t.months} ${t.months <= 10 ? "أشهر" : "شهراً"}`}</td>
                      <td className="p-2 text-muted">{t.evidence}</td>
                      <td className="p-2"><form action={retireTemplateAction}><input type="hidden" name="template_id" value={t.id} /><input type="hidden" name="back" value={back} />
                        <button className="text-xs text-muted hover:underline" type="submit">إيقاف</button></form></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-lav-700">إضافة هدف لهذا المسمى</summary>
              <form action={templateAction} className="mt-3 grid gap-3 sm:grid-cols-3">
                <input type="hidden" name="role" value={role} /><input type="hidden" name="back" value={back} />
                <label className="text-sm sm:col-span-3">الهدف<input name="title" required maxLength={200} className="input mt-1" /></label>
                <label className="text-sm">النوع<select name="kind" className="input mt-1">{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label className="text-sm">الوسيلة<select name="method" className="input mt-1">{Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label className="text-sm">خلال (أشهر من التعيين)<input name="months" type="number" min={0} max={36} defaultValue={6} required className="input mt-1" /></label>
                <label className="text-sm">الجهة<input name="provider" maxLength={200} className="input mt-1" /></label>
                <label className="text-sm sm:col-span-2">الدليل المطلوب<input name="evidence" required maxLength={300} className="input mt-1" /></label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="mandatory" value="yes" />إلزامي</label>
                <button className="btn btn-primary btn-sm w-fit" type="submit">إضافة</button>
              </form>
            </details>
          </section>
        ))}
      </div>
    </>
  );
}
