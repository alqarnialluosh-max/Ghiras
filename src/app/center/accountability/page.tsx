import Link from "next/link";
import { redirect } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { CASE_STATUS, GROUPS, listCases, pointsList, rewardTypes, RULES, staffForAccountability, violationTypes } from "@/lib/center-accountability";
import { readFlash } from "@/lib/flash";
import { canCenter } from "@/lib/permissions";
import { addDaysKey, keyLabel, riyadhDateKey } from "@/lib/time";
import { decidePointsAction, openCaseAction, proposePointsAction, relatedAction } from "./actions";

const DONE: Record<string, string> = {
  opened: "أُرسل إشعار المخالفة للموظفة، ولها حق الرد خلال المهلة.", points_proposed: "اقتُرحت النقاط؛ يعتمدها شخص آخر.",
  points_approved: "اعتُمدت النقاط.", points_rejected: "رُفض الاقتراح.", related_saved: "حُفظ إفصاح القرابة.",
};

export default async function Accountability({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm();
  if (user.role !== "admin" && !canCenter(user, "center.accountability")) redirect("/center/record");
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const [staff, types, rewards, cases, points] = await Promise.all([staffForAccountability(user, center), violationTypes(center.id), rewardTypes(center.id),
    listCases(user, center), pointsList(user, center)]);
  const today = riyadhDateKey(new Date());
  const groups = [...new Set(types.map((t) => t.grp))];
  const back = "/center/accountability";
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">المساءلة والتقدير</h1>
          <p className="mt-1 max-w-2xl text-muted">الغاية تصحيح السلوك وتقدير التميز. المعيار واحد للجميع، والإجراء وفق نظام العمل: إشعار، ثم رد، ثم قرار مسبّب خلال {RULES.decideDays} يوماً من الاكتشاف، ثم حق التظلم.</p>
        </div>
        <Link href="/center/accountability/catalog" className="btn btn-ghost btn-sm">جدول المخالفات والمكافآت</Link>
      </div>
      {sp.done && DONE[sp.done] && <p role="status" className="alert alert-ok mb-6">{DONE[sp.done]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}

      <section className="panel mb-6 p-5" aria-labelledby="cases-h">
        <h2 id="cases-h" className="mb-3 text-xl">الحالات</h2>
        {cases.length === 0 ? <p className="text-muted">لا توجد حالات.</p> : (
          <ul className="divide-y divide-line text-sm">
            {cases.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span><Link href={`/center/accountability/${k.id}`} className="font-medium hover:underline">#{k.number} · {k.full_name}</Link>
                  <span className="text-muted"> · {k.type_title} · المرة {k.occurrence}</span></span>
                <span className={`chip ${k.status === "decided" ? "chip-ok" : k.status === "withdrawn" ? "border border-line" : "chip-warn"}`}>
                  {CASE_STATUS[k.status]}{k.appeal_enc && !k.appeal_result ? " · تظلّم مفتوح" : ""}{k.owner_only ? " · للمالك" : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {staff.length > 0 && (
        <details className="panel mb-6 p-5">
          <summary className="cursor-pointer text-lg font-medium">رصد مخالفة</summary>
          <form action={openCaseAction} className="mt-4 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="back" value={back} />
            <label className="text-sm">الموظفة<select name="staff_id" required className="input mt-1">{staff.map((s) => <option key={s.staff_id} value={s.staff_id}>{s.full_name} — {s.role}{s.ownerOnly ? " (يقرر المالك)" : ""}</option>)}</select></label>
            <label className="text-sm">المخالفة (من الجدول المعتمد)<select name="type_id" required className="input mt-1">
              {groups.map((g) => <optgroup key={g} label={GROUPS[g] ?? g}>{types.filter((t) => t.grp === g).map((t) => <option key={t.id} value={t.id}>{t.code} · {t.title}</option>)}</optgroup>)}</select></label>
            <label className="text-sm">تاريخ الواقعة<input type="date" name="incident_on" required max={today} min={addDaysKey(today, -60)} defaultValue={today} className="input mt-1" /></label>
            <label className="text-sm">تاريخ اكتشافها<input type="date" name="detected_on" required max={today} min={addDaysKey(today, -RULES.notifyDays)} defaultValue={today} className="input mt-1" /></label>
            <label className="text-sm sm:col-span-2">الواقعة والدليل<textarea name="details" rows={3} required maxLength={2000} className="input mt-1" placeholder="ماذا حدث، ومتى وأين، وما الدليل (سجل الحضور، شاهدة، كاميرا…)" /></label>
            <p className="text-xs text-muted sm:col-span-2">تصل الموظفة إشعاراً بالتهمة، ولها حق الرد خلال {RULES.answerDays} أيام قبل أي قرار. من ترصد لا تقرر جزاءً أشد من الإنذار.</p>
            <button className="btn btn-primary btn-sm w-fit" type="submit">إرسال الإشعار للموظفة</button>
          </form>
        </details>
      )}

      <section className="panel mb-6 p-5" aria-labelledby="pts-h">
        <h2 id="pts-h" className="mb-3 text-xl">نقاط غِراس</h2>
        {points.filter((p) => p.status === "proposed").length > 0 && (
          <ul className="mb-4 divide-y divide-line text-sm">
            {points.filter((p) => p.status === "proposed").map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span><b>{p.full_name}</b> · {p.title} (+{p.points}) · {keyLabel(p.happened_on)}<span className="block text-muted">{p.note} — اقترحتها {p.proposer}</span></span>
                {p.canDecide ? (
                  <form action={decidePointsAction.bind(null, true)} className="flex gap-2">
                    <input type="hidden" name="points_id" value={p.id} /><input type="hidden" name="back" value={back} />
                    <button className="btn btn-primary btn-sm" type="submit">اعتماد</button>
                    <button className="btn btn-ghost btn-sm" formAction={decidePointsAction.bind(null, false)} type="submit">رفض</button>
                  </form>
                ) : <span className="text-xs text-muted">يعتمدها شخص آخر</span>}
              </li>
            ))}
          </ul>
        )}
        {staff.length > 0 && (
          <form action={proposePointsAction} className="grid gap-3 sm:grid-cols-4">
            <input type="hidden" name="back" value={back} />
            <label className="text-sm">الموظفة<select name="staff_id" required className="input mt-1">{staff.map((s) => <option key={s.staff_id} value={s.staff_id}>{s.full_name}</option>)}</select></label>
            <label className="text-sm sm:col-span-2">السلوك<select name="type_id" required className="input mt-1">{rewards.map((r) => <option key={r.id} value={r.id}>{r.title} (+{r.points})</option>)}</select></label>
            <label className="text-sm">التاريخ<input type="date" name="happened_on" required max={today} defaultValue={today} className="input mt-1" /></label>
            <label className="text-sm sm:col-span-3">ما الذي فعلته؟<input name="note" required maxLength={500} className="input mt-1" /></label>
            <button className="btn btn-sky btn-sm w-fit self-end" type="submit">اقتراح النقاط</button>
          </form>
        )}
      </section>

      {user.role === "admin" && staff.length > 0 && (
        <details className="panel p-5">
          <summary className="cursor-pointer font-medium">الإفصاح عن القرابة (تضارب المصالح)</summary>
          <p className="mt-2 text-sm text-muted">الموظفة القريبة من المالك أو المديرة: يتولى المالك التحقيق والقرار في حالاتها.</p>
          <ul className="mt-3 divide-y divide-line text-sm">
            {staff.map((s) => (
              <li key={s.staff_id} className="flex items-center justify-between gap-2 py-2">
                <span>{s.full_name} — {s.role}</span>
                <form action={relatedAction}><input type="hidden" name="staff_id" value={s.staff_id} /><input type="hidden" name="back" value={back} />
                  <input type="hidden" name="related" value={s.related_to_owner ? "no" : "yes"} />
                  <button className="btn btn-ghost btn-sm" type="submit">{s.related_to_owner ? "قريبة ✓ (إلغاء)" : "تحديد كقريبة"}</button></form>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
