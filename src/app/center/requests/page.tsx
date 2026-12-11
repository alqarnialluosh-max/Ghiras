import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { LEAVE_KINDS, listDevices, listLeave, openText, oversees } from "@/lib/center-staff-time";
import { canCenter } from "@/lib/permissions";
import { decideDeviceAction, decideLeaveAction } from "./actions";

const DONE: Record<string, [string, string]> = {
  leave_approved: ["alert-ok", "اعتُمد الطلب وأُبلغت الموظفة."],
  leave_rejected: ["alert-ok", "رُفض الطلب وأُبلغت الموظفة."],
  device_approve: ["alert-ok", "اعتُمد الجهاز. تستطيع الدخول منه الآن."],
  device_reject: ["alert-ok", "رُفض طلب الجهاز."],
  device_revoke: ["alert-ok", "أُوقف الجهاز وخرجت جلساته المفتوحة."],
};
const STATUS: Record<string, [string, string]> = {
  pending: ["chip-warn", "بانتظار القرار"], approved: ["chip-ok", "معتمد"], rejected: ["chip-bad", "مرفوض"], cancelled: ["border border-line", "ملغى"], revoked: ["chip-bad", "موقوف"],
};

function Decide({ action, id, approve, reject }: { action: (op: string, fd: FormData) => Promise<void>; id: string; approve: string; reject: string }) {
  return (
    <form action={action.bind(null, "approve")} className="mt-3 flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="field min-w-[12rem] flex-1"><span className="sr-only">ملاحظة</span>
        <input name="note" className="input h-10 text-sm" placeholder="ملاحظة للموظفة (اختياري)" maxLength={300} /></label>
      <button className="btn btn-primary btn-sm" type="submit">{approve}</button>
      <button className="btn btn-ghost btn-sm text-bad" formAction={action.bind(null, "reject")} type="submit">{reject}</button>
    </form>
  );
}

export default async function Requests({ searchParams }: { searchParams: Promise<{ done?: string; msg?: string }> }) {
  const user = await requireCenterPerm("center.leave.decide", "center.staff.manage");
  const sp = await searchParams;
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const canLeave = canCenter(user, "center.leave.decide"), canDevices = canCenter(user, "center.staff.manage");
  const [leave, devices] = await Promise.all([canLeave ? listLeave(center.id, { limit: 60 }) : [], canDevices ? listDevices(center.id) : []]);
  const pendingLeave = leave.filter((l) => l.status === "pending"), pastLeave = leave.filter((l) => l.status !== "pending");
  const pendingDevices = devices.filter((d) => d.status === "pending"), otherDevices = devices.filter((d) => d.status !== "pending");
  const mine = (uid: string) => uid === user.id;
  // someone else's request that isn't hers to decide (a manager's, or wider permissions): no reason shown, the owner decides
  const mayDecide = (t: { user_id: string; staff_role: string; permissions: string[] | null }) => oversees(user, t);

  return (
    <>
      <h1 className="mb-6 text-3xl">الطلبات</h1>
      {sp.done && DONE[sp.done] && <p role="status" className={`alert ${DONE[sp.done][0]} mb-6`}>{DONE[sp.done][1]}</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{sp.msg?.slice(0, 200) || "تعذّر تنفيذ الإجراء."}</p>}

      {canLeave && (
        <section className="mb-10" aria-labelledby="l-h">
          <h2 id="l-h" className="mb-3 text-xl">الإجازات والاستئذان {pendingLeave.length > 0 && <span className="chip chip-warn ms-2">{pendingLeave.length} بانتظار القرار</span>}</h2>
          {pendingLeave.length === 0 && <p className="panel p-6 text-center text-muted">لا توجد طلبات بانتظار القرار.</p>}
          <div className="space-y-3">
            {pendingLeave.map((l) => (
              <article key={l.id} className="panel p-5" aria-label={`طلب ${l.number}`}>
                <p className="font-medium">{l.full_name} · {LEAVE_KINDS[l.kind]} <span className="text-muted">#{l.number}</span></p>
                <p className="text-sm text-muted" dir="ltr">{l.kind === "permission" ? `${l.from_day} ${l.from_time}–${l.to_time}` : l.from_day === l.to_day ? l.from_day : `${l.from_day} → ${l.to_day}`}</p>
                {mayDecide(l) && <p className="mt-2 text-sm">السبب: {openText(l.reason_enc)}</p>}
                {mine(l.user_id) ? <p className="mt-3 text-sm text-muted">طلبك أنتِ: يقرّره غيرك.</p>
                  : mayDecide(l) ? <Decide action={decideLeaveAction} id={l.id} approve="اعتماد" reject="رفض" />
                  : <p className="mt-3 text-sm text-muted">يقرّره المالك.</p>}
              </article>
            ))}
          </div>
          {pastLeave.length > 0 && (
            <details className="panel mt-4 p-5"><summary className="cursor-pointer font-medium">طلبات سابقة ({pastLeave.length})</summary>
              <ul className="mt-3 divide-y divide-line text-sm">
                {pastLeave.map((l) => (
                  <li key={l.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span>{l.full_name} · {LEAVE_KINDS[l.kind]} · <span dir="ltr">{l.from_day}{l.to_day !== l.from_day ? ` → ${l.to_day}` : ""}</span>{l.decided_by_name && <span className="text-muted"> · {l.decided_by_name}</span>}</span>
                    <span className={`chip ${STATUS[l.status][0]}`}>{STATUS[l.status][1]}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {canDevices && (
        <section aria-labelledby="d-h">
          <h2 id="d-h" className="mb-3 text-xl">أجهزة الموظفات {pendingDevices.length > 0 && <span className="chip chip-warn ms-2">{pendingDevices.length} بانتظار الاعتماد</span>}</h2>
          <p className="mb-3 text-sm text-muted">لكل موظفة جهازان يُعتمدان تلقائياً عند أول دخول. أي جهاز آخر يصل هنا طلباً. إيقاف جهاز يُخرج جلساته فوراً.</p>
          <div className="space-y-3">
            {pendingDevices.map((d) => (
              <article key={d.id} className="panel p-5" aria-label={`جهاز ${d.number}`}>
                <p className="font-medium">{d.full_name} · {d.label} <span className="text-muted">#{d.number}</span></p>
                <p className="text-sm text-muted">طُلب {d.requested_at.toLocaleString("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</p>
                {mine(d.user_id) ? <p className="mt-3 text-sm text-muted">جهازك أنتِ: يعتمده غيرك.</p>
                  : mayDecide(d) ? <Decide action={decideDeviceAction} id={d.id} approve="اعتماد الجهاز" reject="رفض" />
                  : <p className="mt-3 text-sm text-muted">يعتمده المالك.</p>}
              </article>
            ))}
          </div>
          {otherDevices.length > 0 && (
            <div className="panel mt-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-wash text-muted"><tr><th className="p-3 text-start">الموظفة</th><th className="p-3 text-start">الجهاز</th><th className="p-3 text-start">الحالة</th><th className="p-3 text-start">إجراء</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {otherDevices.map((d) => (
                    <tr key={d.id}>
                      <td className="p-3">{d.full_name}</td>
                      <td className="p-3">{d.label} <span className="text-muted">#{d.number}</span>{d.auto_approved && <span className="block text-xs text-muted">اعتُمد تلقائياً</span>}</td>
                      <td className="p-3"><span className={`chip ${STATUS[d.status][0]}`}>{STATUS[d.status][1]}</span></td>
                      <td className="p-3">{!mine(d.user_id) && mayDecide(d) && (d.status === "approved" || d.status === "revoked") && (
                        <form action={decideDeviceAction.bind(null, d.status === "approved" ? "revoke" : "approve")}><input type="hidden" name="id" value={d.id} />
                          <button className={`btn btn-ghost btn-sm ${d.status === "approved" ? "text-bad" : ""}`} type="submit">
                            {d.status === "approved" ? "إيقاف" : "إعادة اعتماد"}</button></form>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}
