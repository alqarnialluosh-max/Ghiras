import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { teamProgress } from "@/lib/center-staff-dev";
import { keyLabel } from "@/lib/time";

/** Everyone's development plan at a glance: progress, what waits for verification, what's late. */
export default async function TeamDevelopment() {
  const user = await requireCenterPerm("center.staff.view");
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const rows = await teamProgress(user, center);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">التطوير المهني</h1>
          <p className="mt-1 text-muted">لكل مسمى أهداف مهنية وإدارية بموعد نهائي، من المديرة حتى العاملة.</p>
        </div>
        {user.role === "admin" && <Link href="/center/staff/development/plans" className="btn btn-ghost btn-sm">خطط المسميات</Link>}
      </div>
      {rows.length === 0 ? <p className="panel p-8 text-center text-muted">لا توجد موظفات بعد.</p> : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted"><tr className="border-b border-line text-right">
              <th className="p-3">الموظفة</th><th className="p-3">التقدم</th><th className="p-3">بانتظار التحقق</th><th className="p-3">متأخر</th><th className="p-3">إلزامي مفتوح</th><th className="p-3">أقرب موعد</th><th className="p-3"></th>
            </tr></thead>
            <tbody>
              {rows.map((r) => {
                const pct = r.total ? Math.round((r.achieved / r.total) * 100) : 0;
                return (
                  <tr key={r.staff_id} className="border-b border-line last:border-0">
                    <td className="p-3"><span className="font-medium">{r.full_name}</span><span className="block text-xs text-muted">{r.role}</span></td>
                    <td className="p-3"><span className="font-display text-lg">{pct}%</span><span className="text-xs text-muted"> ({r.achieved}/{r.total})</span></td>
                    <td className="p-3">{r.submitted || "—"}</td>
                    <td className={`p-3 ${r.overdue ? "font-medium text-bad" : ""}`}>{r.overdue || "—"}</td>
                    <td className={`p-3 ${r.mandatory_open ? "text-warn" : ""}`}>{r.mandatory_open || "—"}</td>
                    <td className="p-3">{r.next_due ? keyLabel(r.next_due) : "—"}</td>
                    <td className="p-3">{r.mine ? <Link href="/center/plan" className="text-lav-700 hover:underline">خطتي</Link>
                      : r.canOpen ? <Link href={`/center/staff/${r.staff_id}/plan`} className="text-lav-700 hover:underline">فتح</Link> : <span className="text-xs text-muted">للمالك</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
