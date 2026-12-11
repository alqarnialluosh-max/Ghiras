import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter, isUuid } from "@/lib/center";
import { daysAr, hm, LEAVE_KINDS, minutesAr, monthBounds, timesheet, type DayCell } from "@/lib/center-staff-time";
import { canCenter } from "@/lib/permissions";
import { riyadhDateKey, timeLabel, weekdayOfKey } from "@/lib/time";
import { correctionAction } from "./actions";

const WD = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const CELL: Record<DayCell["status"], [string, string]> = {
  present: ["chip-ok", "حاضرة"], partial: ["chip-warn", "بلا انصراف"], absent: ["chip-bad", "غائبة"], leave: ["border border-line", "إجازة"],
  off: ["", "—"], future: ["", ""],
};
const shiftMonth = (m: string, by: number) => { const [y, mm] = m.split("-").map(Number); const d = new Date(Date.UTC(y, mm - 1 + by, 1)); return d.toISOString().slice(0, 7); };

export default async function Timesheet({ searchParams }: { searchParams: Promise<{ month?: string; staff?: string; done?: string; msg?: string }> }) {
  const user = await requireCenterPerm("center.attendance.staff");
  const sp = await searchParams;
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const thisMonth = riyadhDateKey(new Date()).slice(0, 7);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") && sp.month! <= thisMonth && sp.month! >= "2024-01" ? sp.month! : thisMonth;
  const staffId = isUuid(sp.staff) ? sp.staff : undefined;
  const { rows, days } = await timesheet(center, month, staffId);
  const one = staffId ? rows[0] : null;
  const seeSalary = canCenter(user, "center.finance.view");   // salaries are financial data, not attendance
  const FLAG: Record<string, string> = { precise: "دقة موقع غير طبيعية", centre_point: "نقطة المركز بالضبط", same_fix: "نفس إحداثيات سابقة",
    gps_weak: "موقع ضعيف (بالرمز)", no_zone: "بدون موقع للمركز", out_gps_weak: "انصراف بموقع ضعيف", out_no_zone: "انصراف بدون موقع" };
  const { start, end } = monthBounds(month);
  const link = (o: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ month, staff: staffId, ...o }).filter((e): e is [string, string] => !!e[1]));
    return `/center/timesheet?${p}`;
  };
  const leaveSummary = (r: (typeof rows)[number]) => Object.entries(r.leave_days).map(([k, n]) => `${LEAVE_KINDS[k]} ${n}`).join("، ");

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">{one ? `دوام ${one.full_name}` : "دوام الموظفات"}</h1>
          <p className="mt-1 text-muted" dir="ltr">{start} → {end}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={link({ month: shiftMonth(month, -1) })} className="btn btn-ghost btn-sm">الشهر السابق</Link>
          {month < thisMonth && <Link href={link({ month: shiftMonth(month, 1) })} className="btn btn-ghost btn-sm">الشهر التالي</Link>}
          {one && <Link href={link({ staff: undefined })} className="btn btn-ghost btn-sm">كل الموظفات</Link>}
          {!one && <a href={`/center/timesheet/export?month=${month}`} className="btn btn-primary btn-sm">تنزيل للرواتب (Excel)</a>}
        </div>
      </div>
      {sp.done === "fixed" && <p role="status" className="alert alert-ok mb-6">حُفظ التصحيح مع سببه.</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{sp.msg?.slice(0, 200) || "تعذّر حفظ التصحيح."}</p>}

      {!one && (rows.length === 0 ? <p className="panel p-8 text-center text-muted">لا توجد موظفات في هذا الشهر.</p> : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-wash text-muted"><tr>
              <th className="p-3 text-start">الموظفة</th><th className="p-3 text-start">الحضور</th><th className="p-3 text-start">الغياب</th>
              <th className="p-3 text-start">الإجازات</th><th className="p-3 text-start">الساعات (الفعلية / المطلوبة)</th><th className="p-3 text-start">التأخر</th>
              <th className="p-3 text-start">تنبيهات</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.staff_id} className="align-top">
                  <td className="p-3"><Link href={link({ staff: r.staff_id })} className="font-medium hover:underline">{r.full_name}</Link><p className="text-xs text-muted">{r.job_title}</p></td>
                  <td className="p-3">{r.present_days} / {daysAr(r.expected_days)}{r.extra_days > 0 && <p className="text-xs text-muted">منها {daysAr(r.extra_days)} خارج الدوام</p>}</td>
                  <td className="p-3">{r.absent_days ? <span className="text-bad">{daysAr(r.absent_days)}</span> : "—"}</td>
                  <td className="p-3">{leaveSummary(r) || "—"}{r.permission_min > 0 && <p className="text-xs text-muted">استئذان {hm(r.permission_min)}</p>}</td>
                  <td className="p-3" dir="ltr">{hm(r.worked_min)} / {hm(r.expected_min)}</td>
                  <td className="p-3">{r.late_count ? `${daysAr(r.late_count)} · ${minutesAr(r.late_min)}` : "—"}</td>
                  <td className="p-3">
                    {r.missing_out > 0 && <span className="chip chip-warn">انصراف غير مسجّل ×{r.missing_out}</span>}
                    {r.corrections > 0 && <span className="chip border border-line ms-1">تصحيحات ×{r.corrections}</span>}
                    {r.flagged > 0 && <span className="chip chip-bad ms-1">تحضير للمراجعة ×{r.flagged}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {one && (
        <>
          <div className={`mb-6 grid grid-cols-2 gap-3 ${seeSalary ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
            {([["الحضور", `${one.present_days}/${one.expected_days}`], ["الغياب", String(one.absent_days)], ["الساعات", hm(one.worked_min)], ["التأخر", minutesAr(one.late_min)],
               ...(seeSalary ? [["الراتب", `${one.monthly_salary} ر.س`]] : [])] as [string, string][]).map(([k, v]) => (
              <div key={k} className="panel p-3 text-center"><p className="text-sm text-muted">{k}</p><p className="font-display text-xl" dir="ltr">{v}</p></div>
            ))}
          </div>
          <div className="panel overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-wash text-muted"><tr><th className="p-3 text-start">اليوم</th><th className="p-3 text-start">الحالة</th><th className="p-3 text-start">الحضور والانصراف</th><th className="p-3 text-start">تصحيح</th></tr></thead>
              <tbody className="divide-y divide-line">
                {(days.get(one.staff_id) ?? []).filter((c) => c.status !== "future").map((c) => (
                  <tr key={c.day} className={`align-top ${c.workday ? "" : "bg-wash/40"}`}>
                    <td className="p-3"><span dir="ltr">{c.day}</span><p className="text-xs text-muted">{WD[weekdayOfKey(c.day)]}{c.holiday ? ` · ${c.holiday}` : ""}</p></td>
                    <td className="p-3">{CELL[c.status][1] && <span className={`chip ${CELL[c.status][0]}`}>{c.leave && c.status === "leave" ? c.leave : CELL[c.status][1]}</span>}</td>
                    <td className="p-3">
                      {c.shifts.map((s) => (
                        <div key={s.id} className="mb-2">
                          <span dir="ltr">{timeLabel(s.in)} → {s.out ? timeLabel(s.out) : "—"}</span>
                          {s.late > 0 && <span className="text-bad"> · متأخرة {minutesAr(s.late)}</span>}
                          {s.flags.map((f) => <span key={f} className="chip chip-bad ms-1">{FLAG[f] ?? f}</span>)}
                          {s.source === "correction" && <span className="chip border border-line ms-1">تصحيح إداري</span>}
                          <form action={correctionAction.bind(null, s.out ? "cancel" : "out")} className="mt-1 flex flex-wrap items-center gap-1">
                            <input type="hidden" name="month" value={month} /><input type="hidden" name="staff" value={one.staff_id} /><input type="hidden" name="shift" value={s.id} />
                            {!s.out && <><label className="sr-only" htmlFor={`o-${s.id}`}>وقت الانصراف</label><input id={`o-${s.id}`} name="out_time" type="time" dir="ltr" className="input h-8 w-28 text-xs" /></>}
                            <label className="sr-only" htmlFor={`r-${s.id}`}>السبب</label>
                            <input id={`r-${s.id}`} name="reason" className="input h-8 w-40 text-xs" placeholder="السبب" maxLength={300} />
                            {!s.out && <button className="btn btn-ghost btn-sm" type="submit">تسجيل الانصراف</button>}
                            <button className="btn btn-ghost btn-sm text-bad" formAction={correctionAction.bind(null, "cancel")} type="submit">إلغاء</button>
                          </form>
                        </div>
                      ))}
                    </td>
                    <td className="p-3">
                      {c.status !== "future" && (
                        <details><summary className="cursor-pointer text-sm text-muted">إضافة دوام</summary>
                          <form action={correctionAction.bind(null, "add")} className="mt-2 grid gap-1">
                            <input type="hidden" name="month" value={month} />
                            <input type="hidden" name="staff" value={one.staff_id} /><input type="hidden" name="day" value={c.day} />
                            <label className="text-xs">حضور <input name="in_time" type="time" dir="ltr" className="input h-8 text-xs" required /></label>
                            <label className="text-xs">انصراف <input name="out_time" type="time" dir="ltr" className="input h-8 text-xs" /></label>
                            <label className="text-xs">السبب <input name="reason" className="input h-8 text-xs" placeholder="مثال: تعطل جوالها" maxLength={300} required /></label>
                            <button className="btn btn-ghost btn-sm" type="submit">حفظ</button>
                          </form>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-sm text-muted">كل تصحيح يُحفظ بسببه واسم من أجراه، ولا يُحذف أي تسجيل.</p>
        </>
      )}
    </>
  );
}
