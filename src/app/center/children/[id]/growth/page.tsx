import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { currentCenter, isUuid } from "@/lib/center";
import { childSkills, firstMonth, thisWeek, weekLabel, weeklyHistory, getMonthly, LEVELS, MEALS, monthLabel, monthOpenFor, monthSummary, MOODS, openDev, publishable, RESTS, validMonth } from "@/lib/center-development";
import { canCenter } from "@/lib/permissions";
import { keyLabel, riyadhDateKey } from "@/lib/time";
import { assessAction, linkAction, monthlyAction, publishAction } from "../../../development/actions";
import { WeeklyForm } from "../../../development/WeeklyForm";

const DONE: Record<string, string> = {
  weekly_saved: "حُفظ التقرير الأسبوعي.", skill_saved: "حُفظ التقييم.", monthly_saved: "حُفظ تعليق الشهر (مسودة).",
  monthly_ready: "أُرسل تقرير الشهر للإدارة لاعتماده.", published: "نُشر التقرير الشهري وأُرسل الرابط لولي الأمر بالبريد.",
  published_noemail: "نُشر التقرير الشهري. لا يوجد بريد لولي الأمر: اعرضي الرابط وأرسليه له بطريقة أخرى.",
  link_resent: "أُعيد إرسال الرابط لولي الأمر.", link_revoked: "أُلغي الرابط؛ لم يعد يفتح التقرير.",
  link_reissued: "صدر رابط جديد وأُرسل لولي الأمر.", link_reissued_noemail: "صدر رابط جديد. لا يوجد بريد لولي الأمر: اعرضي الرابط وأرسليه له.",
};
const LEVEL_CHIP = ["", "border border-line", "chip-warn", "chip-lav", "chip-ok"];

export default async function Growth({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; month?: string }> }) {
  const user = await requireCenterPerm("center.development");
  const { id } = await params;
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center || !isUuid(id)) notFound();
  const data = await childSkills(user, center.id, id);
  if (!data) notFound();
  const { child, domains, skills } = data;
  const today = riyadhDateKey(new Date());
  const thisMonth = today.slice(0, 7);
  const month = validMonth(child, sp.month) ? sp.month : thisMonth < firstMonth(child) ? firstMonth(child) : thisMonth;
  const [history, monthly, summary] = await Promise.all([weeklyHistory(user, center.id, id, 8), getMonthly(id, month), monthSummary(center.id, id, month)]);
  const week = thisWeek();
  const current = history.find((h) => h.week === week) ?? null;
  const back = `/center/children/${id}/growth`;
  const canPublish = canCenter(user, "center.development.publish");
  const active = !child.left_on;
  const monthOpen = monthOpenFor(user, child, month);

  return (
    <>
      <p className="mb-2 text-sm"><Link href={`/center/children/${id}`} className="text-muted hover:underline">← ملف {child.full_name}</Link></p>
      <h1 className="mb-6 text-3xl">نمو {child.full_name} ومهاراته</h1>
      {sp.done && DONE[sp.done] && <p role="status" className="alert alert-ok mb-6">{DONE[sp.done]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}

      {active && (
        <section className="panel mb-8 p-5" aria-labelledby="week-h">
          <h2 id="week-h" className="mb-3 text-xl">تقرير هذا الأسبوع <span className="text-sm text-muted">({weekLabel(week)})</span></h2>
          <WeeklyForm childId={id} week={week} back={back} report={current} />
        </section>
      )}

      <section className="mb-8" aria-labelledby="skills-h">
        <h2 id="skills-h" className="mb-1 text-xl">المهارات</h2>
        <p className="mb-4 text-sm text-muted">كل تقييم يُحفظ بتاريخه، فيظهر تطوّر الطفل مع الوقت. المستويات: {Object.values(LEVELS).join(" ← ")}.</p>
        <div className="space-y-4">
          {domains.map((d) => (
            <div key={d.id} className="panel p-5">
              <h3 className="mb-3 text-lg">{d.name}</h3>
              <ul className="divide-y divide-line">
                {skills.filter((s) => s.domain_id === d.id).map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p>{s.name}</p>
                      <p className="text-xs text-muted">{s.level ? `آخر تقييم ${keyLabel(s.assessed_on!)} · ${s.by_name}` : "لم يُقيَّم بعد"}{s.note_enc ? ` · ${openDev(s.note_enc)}` : ""}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {s.level && <span className={`chip ${LEVEL_CHIP[s.level]}`}>{LEVELS[s.level]}</span>}
                      {active && (
                        <details className="relative">
                          <summary className="cursor-pointer text-sm text-lav-700">تقييم</summary>
                          <form action={assessAction} className="absolute left-0 z-10 mt-2 w-64 space-y-2 rounded-xl border border-line bg-white p-3 shadow-lg">
                            <input type="hidden" name="child_id" value={id} /><input type="hidden" name="skill_id" value={s.id} /><input type="hidden" name="back" value={back} />
                            <div className="grid grid-cols-2 gap-1.5">
                              {Object.entries(LEVELS).map(([k, l]) => (
                                <label key={k} className="cursor-pointer rounded-lg border border-line px-2 py-1 text-center text-sm has-[:checked]:border-lav-600 has-[:checked]:bg-lav-100">
                                  <input type="radio" name="level" value={k} className="sr-only" defaultChecked={String(s.level) === k} required />{l}
                                </label>
                              ))}
                            </div>
                            <input name="note" className="input h-9 text-sm" maxLength={300} placeholder="ملاحظة (اختياري)" aria-label="ملاحظة" />
                            <button className="btn btn-primary btn-sm w-full" type="submit">حفظ</button>
                          </form>
                        </details>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="panel mb-8 p-5" aria-labelledby="month-h">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="month-h" className="text-xl">التقرير الشهري — {monthLabel(month)}</h2>
          {monthly && <span className={`chip ${monthly.status === "published" ? "chip-ok" : monthly.status === "ready" ? "chip-lav" : "border border-line"}`}>
            {monthly.status === "published" ? "منشور" : monthly.status === "ready" ? "بانتظار اعتماد الإدارة" : "مسودة"}</span>}
        </div>
        <dl className="mb-4 grid grid-cols-3 gap-3 text-center sm:max-w-md">
          <div><dt className="text-xs text-muted">أيام الحضور</dt><dd className="font-display text-2xl">{summary.attendance.present}</dd></div>
          <div><dt className="text-xs text-muted">الغياب</dt><dd className="font-display text-2xl">{summary.attendance.absent}</dd></div>
          <div><dt className="text-xs text-muted">مهارات قُيّمت</dt><dd className="font-display text-2xl">{summary.skills.length}</dd></div>
        </dl>
        {monthly?.status === "published" ? (
          <>
            <p className="whitespace-pre-line text-sm">{openDev(monthly.comment_enc)}</p>
            <p className="mt-2 text-xs text-muted">{monthly.revoked ? "رابط الأهل ملغى." : monthly.emailed ? "أُرسل الرابط لولي الأمر بالبريد." : "لم يُرسل الرابط بالبريد (لا يوجد بريد لولي الأمر)."}</p>
            {canPublish && (
              <div className="mt-3 space-y-3">
                {sp.done === "link_shown" && flash.l && (
                  <p className="alert alert-ok text-sm">رابط التقرير (خاص بالأسرة، يظهر هذه المرة فقط):
                    <input readOnly value={flash.l} dir="ltr" aria-label="رابط التقرير" className="input mt-2 h-9 text-xs" /></p>
                )}
                <form action={linkAction.bind(null, monthly.revoked ? "reissue" : "show")} className="flex flex-wrap gap-2">
                  <input type="hidden" name="child_id" value={id} /><input type="hidden" name="month" value={month} />
                  <input type="hidden" name="back" value={`${back}?month=${month}#month-h`} />
                  {!monthly.revoked && <button className="btn btn-ghost btn-sm" type="submit">عرض رابط الأهل</button>}
                  {!monthly.revoked && <button className="btn btn-ghost btn-sm" formAction={linkAction.bind(null, "resend")} type="submit">إعادة الإرسال بالبريد</button>}
                  {monthly.revoked && <button className="btn btn-sky btn-sm" type="submit">إصدار رابط جديد</button>}
                </form>
                {!monthly.revoked && (
                  <details>
                    <summary className="cursor-pointer text-sm text-muted">إلغاء الرابط</summary>
                    <form action={linkAction.bind(null, "revoke")} className="mt-2 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="child_id" value={id} /><input type="hidden" name="month" value={month} />
                      <input type="hidden" name="back" value={`${back}?month=${month}#month-h`} />
                      <label className="text-sm">السبب<input name="reason" required maxLength={300} className="input mt-1 h-9 w-72 text-sm" placeholder="مثال: تغيّر ولي الأمر" /></label>
                      <button className="btn btn-ghost btn-sm" type="submit">إلغاء الرابط</button>
                    </form>
                  </details>
                )}
              </div>
            )}
          </>
        ) : monthOpen ? (
          <form action={monthlyAction.bind(null, false)} className="space-y-3">
            <input type="hidden" name="child_id" value={id} /><input type="hidden" name="month" value={month} /><input type="hidden" name="back" value={`${back}?month=${month}`} />
            <label className="block text-sm">كلمة المعلمة عن الشهر
              <textarea name="comment" rows={4} maxLength={1500} className="input mt-1" defaultValue={openDev(monthly?.comment_enc ?? null) ?? ""} placeholder="ما الذي تقدّم فيه، وما الذي نعمل عليه الشهر القادم، ونصيحة للأهل" /></label>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-ghost btn-sm" type="submit">حفظ مسودة</button>
              <button className="btn btn-primary btn-sm" formAction={monthlyAction.bind(null, true)} type="submit">إرسال للإدارة</button>
            </div>
          </form>
        ) : null}
        {canPublish && monthly?.status === "ready" && !publishable(month) && (
          <p className="mt-3 text-sm text-muted">يُنشر تقرير الشهر في أيامه الثلاثة الأخيرة أو بعد انتهائه.</p>
        )}
        {canPublish && monthly?.status === "ready" && publishable(month) && monthOpen && (
          <form action={publishAction} className="mt-3">
            <input type="hidden" name="v" value={monthly.v} /><input type="hidden" name="child_id" value={id} /><input type="hidden" name="month" value={month} /><input type="hidden" name="back" value={`${back}?month=${month}`} />
            <button className="btn btn-sky btn-sm" type="submit">نشر التقرير وإرساله لولي الأمر</button>
          </form>
        )}
      </section>

      <section aria-labelledby="hist-h">
        <h2 id="hist-h" className="mb-3 text-xl">آخر التقارير الأسبوعية</h2>
        {history.length === 0 ? <p className="panel p-6 text-center text-muted">لا توجد تقارير بعد.</p> : (
          <ul className="space-y-2">
            {history.map((h) => (
              <li key={h.week} className="panel p-4 text-sm">
                <p className="font-medium">{weekLabel(h.week)}</p>
                <p className="text-muted">{[h.mood && MOODS[h.mood], h.meals && MEALS[h.meals], h.rest && RESTS[h.rest]].filter(Boolean).join(" · ")}</p>
                {h.activities && <p className="mt-1 whitespace-pre-line">{h.activities}</p>}
                {h.note_enc && <p className="mt-1 whitespace-pre-line">للأهل: {openDev(h.note_enc)}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
