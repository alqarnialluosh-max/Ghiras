import { requireCenterPerm } from "@/lib/auth";
import { kioskCodeFrom, LEAVE_KINDS, listDevices, listLeave, minutesAr, myAttendance, openText } from "@/lib/center-staff-time";
import { keyLabel, timeLabel } from "@/lib/time";
import { cancelLeaveAction } from "./actions";
import { LeaveForm } from "./LeaveForm";
import { Punch } from "./Punch";

const DONE: Record<string, [string, string]> = {
  leave_cancelled: ["alert-ok", "أُلغي الطلب."],
  leave_stale: ["alert-error", "لا يمكن إلغاء هذا الطلب، لعله قُرّر. حدّثي الصفحة."],
};
const STATUS: Record<string, [string, string]> = {
  pending: ["border border-line", "بانتظار القرار"], approved: ["chip-ok", "معتمد"], rejected: ["chip-bad", "مرفوض"], cancelled: ["border border-line", "ملغى"],
};
const DEVICE: Record<string, [string, string]> = {
  approved: ["chip-ok", "معتمد"], pending: ["chip-warn", "بانتظار الاعتماد"], rejected: ["chip-bad", "مرفوض"], revoked: ["chip-bad", "موقوف"],
};

export default async function MyAttendance({ searchParams }: { searchParams: Promise<{ done?: string; c?: string }> }) {
  const user = await requireCenterPerm();
  const sp = await searchParams;
  if (user.role === "admin") return <p className="panel p-8 text-center text-muted">هذه الصفحة للموظفات: تحضيرهن وطلباتهن. دوام الموظفات في «دوام الموظفات».</p>;
  const me = await myAttendance(user);
  if (!me) return <p className="alert alert-error">لا يوجد عمل فعّال لك في مركز.</p>;
  const [leave, devices] = await Promise.all([listLeave(me.center.id, { staffId: me.emp.id, limit: 20 }), listDevices(me.center.id, { userId: user.id })]);
  const zone = me.center.lat && me.center.lng ? { lat: Number(me.center.lat), lng: Number(me.center.lng), radius: me.center.radius_m } : null;
  const todays = me.shifts.filter((s) => s.day === me.today && !s.cancelled);

  return (
    <>
      <h1 className="mb-6 text-3xl">حضوري</h1>
      {sp.done && DONE[sp.done] && <p role="status" className={`alert ${DONE[sp.done][0]} mb-6`}>{DONE[sp.done][1]}</p>}

      <section className="panel mb-8 p-6" aria-labelledby="punch-h">
        <h2 id="punch-h" className="text-xl">{me.open ? `حاضرة منذ ${timeLabel(me.open.check_in_at)}` : "التحضير"}</h2>
        <p className="mt-1 text-sm text-muted">{me.center.name} · يُسجَّل الوقت من الخادم، ويُحفظ بُعدك عن المركز فقط لا موقعك.</p>
        {me.forgotten.length > 0 && (
          <p className="alert alert-error mt-4">لم تسجّلي انصرافك يوم {me.forgotten.map((f) => keyLabel(f.day)).join("، ")}. تواصلي مع الإدارة لتصحيحه.</p>
        )}
        <div className="mt-4"><Punch zone={zone} mode={me.open ? "open" : me.lastOut ? "done" : "none"} lastOut={me.lastOut?.check_out_at ? timeLabel(me.lastOut.check_out_at) : null}
          initialCode={sp.c ? kioskCodeFrom(sp.c) : null} /></div>
        {todays.length > 0 && (
          <ul className="mt-4 space-y-1 text-sm">
            {todays.map((s) => (
              <li key={s.id}>حضور {timeLabel(s.check_in_at)}{s.late_min > 0 ? ` (متأخرة ${minutesAr(s.late_min)})` : ""} · انصراف {s.check_out_at ? timeLabel(s.check_out_at) : "—"}</li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section className="panel p-6" aria-labelledby="leave-h">
          <h2 id="leave-h" className="text-xl">طلب إجازة أو استئذان</h2>
          <div className="mt-4"><LeaveForm today={me.today} /></div>
          {leave.length > 0 && (
            <ul className="mt-6 divide-y divide-line">
              {leave.map((l) => (
                <li key={l.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                  <div>
                    <p className="font-medium">{LEAVE_KINDS[l.kind]} <span className="text-muted">#{l.number}</span></p>
                    <p className="text-muted" dir="ltr">{l.kind === "permission" ? `${l.from_day} ${l.from_time}–${l.to_time}` : l.from_day === l.to_day ? l.from_day : `${l.from_day} → ${l.to_day}`}</p>
                    {l.decision_note_enc && <p className="mt-1">ملاحظة الإدارة: {openText(l.decision_note_enc)}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`chip ${STATUS[l.status][0]}`}>{STATUS[l.status][1]}</span>
                    {l.status === "pending" && (
                      <form action={cancelLeaveAction}><input type="hidden" name="id" value={l.id} /><button className="btn btn-ghost btn-sm" type="submit">إلغاء</button></form>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel p-6" aria-labelledby="dev-h">
          <h2 id="dev-h" className="text-xl">أجهزتي</h2>
          <p className="mt-1 text-sm text-muted">تدخلين من جهازين معتمدين (جوالك ولابتوبك). أي جهاز أو متصفح آخر يحتاج اعتماد الإدارة: ادخلي منه مرة ويُرفع الطلب تلقائياً.
            ادخلي دائماً من متصفحك المعتاد (Safari أو Chrome)، لا من داخل واتساب أو تطبيق البريد، فكل منها يُحسب جهازاً مستقلاً.</p>
          <ul className="mt-4 divide-y divide-line">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 py-3 text-sm">
                <span>{d.label} <span className="text-muted">#{d.number}</span>{d.last_seen_at && <span className="block text-xs text-muted">آخر دخول {d.last_seen_at.toLocaleDateString("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh" })}</span>}</span>
                <span className={`chip ${DEVICE[d.status][0]}`}>{DEVICE[d.status][1]}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
