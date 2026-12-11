import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter, isUuid, listClasses } from "@/lib/center";
import { dayRegister, decryptReason, isWorkday, periodAt, REASONS, type Period } from "@/lib/center-attendance";
import { q } from "@/lib/db";
import { canCenter } from "@/lib/permissions";
import { realDate } from "@/lib/center-validation";
import { addDaysKey, hhmmLabel, riyadhDateKey, timeLabel } from "@/lib/time";
import { correctAttendanceAction, holidayAction } from "./actions";
import { RowActions, Station } from "./Station";

const DONE: Record<string, [string, string]> = {
  holiday_added: ["alert-ok", "أُضيفت الإجازة. لن يُحتسب غياب في ذلك اليوم."],
  holiday_cancelled: ["alert-ok", "أُلغيت الإجازة."],
  holiday_dup: ["alert-error", "يوجد إجازة مسجلة في هذا اليوم."],
  holiday_error: ["alert-error", "تعذّر حفظ الإجازة. تأكد من التاريخ والاسم."],
  fixed: ["alert-ok", "حُفظ التصحيح مع سببه، والسجل السابق محفوظ."],
};

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ day?: string; period?: string; class?: string; done?: string; msg?: string }> }) {
  const user = await requireCenterPerm("center.attendance.children");
  const sp = await searchParams;
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const today = riyadhDateKey(new Date());
  const asked = realDate("x").safeParse(sp.day ?? "");
  const day = asked.success && asked.data <= today && asked.data >= "2020-01-01" ? asked.data : today;
  const classes = await listClasses(center.id);
  const active = classes.filter((k) => !k.archived_at);
  const has = (p: Period) => active.some((k) => k.period === p);
  // default: the period running now, unless the centre only has classes in the other one
  const nowPeriod = periodAt(center);
  const period: Period = sp.period === "evening" || sp.period === "morning" ? sp.period
    : !has(nowPeriod) && has(nowPeriod === "morning" ? "evening" : "morning") ? (nowPeriod === "morning" ? "evening" : "morning") : nowPeriod;
  const classId = isUuid(sp.class) ? sp.class : undefined;
  const [rows, workday, holidays] = await Promise.all([
    dayRegister(user, center, day, period, classId), isWorkday(center, day),
    q<{ id: string; day: string; title: string }>(
      `SELECT id, to_char(day,'YYYY-MM-DD') AS day, title FROM center_holidays WHERE center_id = $1 AND cancelled_at IS NULL AND day >= $2 ORDER BY day LIMIT 30`,
      [center.id, addDaysKey(today, -7)]),
  ]);
  const isToday = day === today;
  const canException = canCenter(user, "center.children.manage");
  // the guardian's own words often concern health: only the administration / health-permitted staff read them
  const seeDetails = canException || canCenter(user, "center.health.view");
  const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
  const present = count((r) => r.status === "present"), absent = count((r) => r.status === "absent"), none = count((r) => !r.status);
  const late = count((r) => r.late), out = count((r) => !!r.check_out_at);
  const link = (o: Record<string, string | undefined>) => {
    const all: Record<string, string | undefined> = { day, period, class: classId, ...o };
    const p = new URLSearchParams(Object.entries(all).filter((e): e is [string, string] => !!e[1]));
    return `/center/attendance?${p}`;
  };

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">الحضور والانصراف</h1>
          <p className="mt-1 text-muted">{day}{isToday ? " (اليوم)" : ""} · {period === "morning" ? "الفترة الصباحية" : "الفترة المسائية"}{!workday && " · يوم إجازة"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={link({ period: "morning" })} className={`btn btn-sm ${period === "morning" ? "btn-primary" : "btn-ghost"}`}>الصباحية</Link>
          <Link href={link({ period: "evening" })} className={`btn btn-sm ${period === "evening" ? "btn-primary" : "btn-ghost"}`}>المسائية</Link>
          <Link href={link({ day: addDaysKey(day, -1) })} className="btn btn-ghost btn-sm">اليوم السابق</Link>
          {!isToday && <Link href={link({ day: addDaysKey(day, 1) })} className="btn btn-ghost btn-sm">اليوم التالي</Link>}
        </div>
      </div>
      {sp.done && DONE[sp.done] && <p role="status" className={`alert ${DONE[sp.done][0]} mb-6`}>{DONE[sp.done][1]}</p>}
      {sp.done === "fix_err" && <p role="alert" className="alert alert-error mb-6">{sp.msg?.slice(0, 200) || "تعذّر حفظ التصحيح."}</p>}

      {isToday && workday && (
        <div className="mb-8">
          <Station canException={canException}
            roster={rows.filter((r) => !r.check_out_at).map((r) => ({ id: r.child_id, name: r.full_name, status: r.status === "present" ? "حاضر" : r.status === "absent" ? "غائب" : null }))} />
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-6">
        {([["المتوقع", rows.length], ["حاضر", present], ["متأخر", late], ["انصرف", out], ["غائب", absent], ["لم يُسجَّل", none]] as const).map(([k, v]) => (
          <div key={k} className="panel p-3 text-center"><p className="text-sm text-muted">{k}</p><p className="font-display text-2xl">{v}</p></div>
        ))}
      </div>

      {classes.length > 1 && (canCenter(user, "center.children.all") || user.role === "admin") && (
        <div className="mb-4 flex flex-wrap gap-2">
          <Link href={link({ class: undefined })} className={`chip ${!classId ? "chip-lav" : "border border-line"}`}>كل الفصول</Link>
          {active.filter((k) => k.period === period).map((k) => (
            <Link key={k.id} href={link({ class: k.id })} className={`chip ${classId === k.id ? "chip-lav" : "border border-line"}`}>{k.name}</Link>
          ))}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="panel p-8 text-center text-muted">لا يوجد أطفال متوقعون في هذه الفترة.</p>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-[.95rem]">
            <thead className="bg-wash text-start text-sm text-muted">
              <tr><th className="p-3 text-start">الطفل</th><th className="p-3 text-start">الحالة</th><th className="p-3 text-start">الدخول / الخروج</th><th className="p-3 text-start">ولي الأمر</th>{(isToday || canException) && <th className="p-3 text-start">إجراء</th>}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => {
                const state = r.check_out_at ? "out" : r.status === "present" ? "present" : r.status === "absent" ? "absent" : "none";
                const reason = r.replied_at ? `${REASONS[r.reason_kind ?? "other"]}${seeDetails && r.reason_enc ? `: ${decryptReason(r.reason_enc)}` : ""}` : null;
                return (
                  <tr key={r.child_id} className="align-top">
                    <td className="p-3"><Link href={`/center/children/${r.child_id}`} className="font-medium hover:underline">{r.full_name}</Link><p className="text-xs text-muted">{r.class_name}</p></td>
                    <td className="p-3">
                      {r.status === "present" && <span className="chip chip-ok">{r.check_out_at ? "انصرف" : "حاضر"}</span>}
                      {r.late && <span className="chip chip-warn ms-1">متأخر</span>}
                      {r.status === "absent" && <span className="chip chip-bad">غائب{r.auto_absent ? " (تلقائي)" : ""}</span>}
                      {!r.status && <span className="chip border border-line">لم يُسجَّل</span>}
                    </td>
                    <td className="p-3 text-sm">
                      {r.check_in_at ? timeLabel(r.check_in_at) : "—"} / {r.check_out_at ? timeLabel(r.check_out_at) : "—"}
                      {r.check_out_at && <p className="text-xs text-muted">{r.pickup_exception
                        ? (canException ? `تسليم استثنائي: ${decryptReason(r.pickup_exception_enc)}` : "تسليم استثنائي")
                        : `استلمه: ${r.pickup_name}`}</p>}
                    </td>
                    <td className="p-3 text-sm">
                      {r.status === "absent" && (reason ? <span>السبب: {reason}</span>
                        : !r.has_notice ? <span className="text-bad">لا يوجد ولي أمر أساسي — أكملي الملف واتصلي بالأهل</span>
                        : r.notice_emailed === false ? <span className="text-bad">لا يوجد بريد — اتصلي بولي الأمر</span>
                        : <span className="text-muted">أُرسل إشعار، بانتظار الرد</span>)}
                    </td>
                    {(isToday || canException) && (
                      <td className="p-3">
                        {isToday && <RowActions childId={r.child_id} state={state} canException={canException} />}
                        {canException && (
                          <details className="mt-2"><summary className="cursor-pointer text-sm text-muted">تصحيح</summary>
                            <form action={correctAttendanceAction} className="mt-2 grid gap-1 text-xs">
                              <input type="hidden" name="child_id" value={r.child_id} /><input type="hidden" name="day" value={day} /><input type="hidden" name="period" value={period} />
                              <label>الحالة <select name="status" className="input h-8 text-xs" defaultValue={r.status ?? "present"}>
                                <option value="present">حاضر</option><option value="absent">غائب</option></select></label>
                              <label>الدخول <input name="in_time" type="time" dir="ltr" className="input h-8 text-xs" defaultValue={r.check_in_at ? hhmmLabel(r.check_in_at) : ""} /></label>
                              <label>الخروج <input name="out_time" type="time" dir="ltr" className="input h-8 text-xs" defaultValue={r.check_out_at ? hhmmLabel(r.check_out_at) : ""} /></label>
                              <label>السبب <input name="reason" className="input h-8 text-xs" maxLength={300} required placeholder="مثال: نسيت الاستقبال المسح" /></label>
                              <button className="btn btn-ghost btn-sm" type="submit">حفظ التصحيح</button>
                            </form>
                          </details>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canCenter(user, "center.settings") && (
        <section className="panel mt-8 p-5" aria-labelledby="hol-h">
          <h2 id="hol-h" className="text-lg">الإجازات الرسمية للمركز</h2>
          <p className="mt-1 text-sm text-muted">لا يُحتسب غياب ولا تُرسل إشعارات في هذه الأيام.</p>
          <ul className="mt-3 space-y-2">
            {holidays.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-2 text-sm">
                <span><span dir="ltr">{h.day}</span> · {h.title}</span>
                <form action={holidayAction}><input type="hidden" name="op" value="cancel" /><input type="hidden" name="id" value={h.id} />
                  <button className="btn btn-ghost btn-sm" type="submit">إلغاء</button></form>
              </li>
            ))}
          </ul>
          <form action={holidayAction} className="mt-3 flex flex-wrap items-end gap-2">
            <input type="hidden" name="op" value="add" />
            <label className="field"><span>التاريخ</span><input name="day" type="date" dir="ltr" className="input" required /></label>
            <label className="field"><span>المناسبة</span><input name="title" className="input" placeholder="مثال: إجازة اليوم الوطني" required /></label>
            <button className="btn btn-primary btn-sm" type="submit">إضافة إجازة</button>
          </form>
        </section>
      )}
    </>
  );
}
