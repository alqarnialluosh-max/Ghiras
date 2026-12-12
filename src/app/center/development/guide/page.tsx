import { requireCenterPerm } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { currentCenter } from "@/lib/center";
import { listGuide } from "@/lib/center-development";
import { domainAction, retireAction, skillAction } from "../actions";

const DONE: Record<string, string> = { skill_guide_saved: "حُفظ دليل المهارات.", skill_retired: "أُوقفت المهارة؛ تقييماتها السابقة محفوظة." };

/** «منهج غِراس»: the skills the teachers assess, by domain and age. Retired skills keep their history. */
export default async function Guide({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm("center.development.publish");
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const { domains, skills } = await listGuide(center.id);
  const back = "/center/development/guide";
  return (
    <>
      <h1 className="text-3xl">دليل المهارات — منهج غِراس</h1>
      <p className="mb-6 mt-1 text-muted">المهارات التي تقيّمها المعلمات لكل طفل. تعديل الاسم يظهر في كل تقييمات المهارة (للتصحيح فقط)؛ لمهارة مختلفة أوقفي القديمة وأضيفي جديدة، فتبقى تقييمات القديمة باسمها.</p>
      {sp.done && DONE[sp.done] && <p role="status" className="alert alert-ok mb-6">{DONE[sp.done]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      <div className="space-y-5">
        {domains.map((d) => (
          <section key={d.id} className="panel p-5" aria-label={d.name}>
            <h2 className="mb-3 text-xl">{d.name}</h2>
            <ul className="divide-y divide-line">
              {skills.filter((s) => s.domain_id === d.id).map((s) => (
                <li key={s.id} className="py-2">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
                      <span>{s.name}</span><span className="text-xs text-muted">من {s.age_from} إلى {s.age_to} سنوات</span>
                    </summary>
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      <form action={skillAction} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="id" value={s.id} /><input type="hidden" name="domain_id" value={d.id} /><input type="hidden" name="back" value={back} />
                        <label className="text-sm">الاسم<input name="name" defaultValue={s.name} maxLength={120} className="input mt-1 h-9 w-64 text-sm" required /></label>
                        <label className="text-sm">من عمر<input name="age_from" type="number" min={0} max={12} defaultValue={s.age_from} className="input mt-1 h-9 w-20 text-sm" /></label>
                        <label className="text-sm">إلى<input name="age_to" type="number" min={0} max={12} defaultValue={s.age_to} className="input mt-1 h-9 w-20 text-sm" /></label>
                        <button className="btn btn-primary btn-sm" type="submit">حفظ</button>
                      </form>
                      <form action={retireAction}>
                        <input type="hidden" name="skill_id" value={s.id} /><input type="hidden" name="back" value={back} />
                        <button className="btn btn-ghost btn-sm" type="submit">إيقاف المهارة</button>
                      </form>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
            <form action={skillAction} className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
              <input type="hidden" name="domain_id" value={d.id} /><input type="hidden" name="back" value={back} />
              <label className="text-sm">مهارة جديدة<input name="name" maxLength={120} className="input mt-1 h-9 w-64 text-sm" required /></label>
              <label className="text-sm">من عمر<input name="age_from" type="number" min={0} max={12} defaultValue={3} className="input mt-1 h-9 w-20 text-sm" /></label>
              <label className="text-sm">إلى<input name="age_to" type="number" min={0} max={12} defaultValue={6} className="input mt-1 h-9 w-20 text-sm" /></label>
              <button className="btn btn-ghost btn-sm" type="submit">إضافة</button>
            </form>
          </section>
        ))}
        <form action={domainAction} className="panel flex flex-wrap items-end gap-2 p-5">
          <input type="hidden" name="back" value={back} />
          <label className="text-sm">مجال جديد<input name="name" maxLength={60} className="input mt-1 h-9 w-64 text-sm" required /></label>
          <button className="btn btn-ghost btn-sm" type="submit">إضافة المجال</button>
        </form>
      </div>
    </>
  );
}
