import Link from "next/link";
import { redirect } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { ackMatrix, refusals } from "@/lib/center-policies";
import { canCenter } from "@/lib/permissions";
import { keyLabel } from "@/lib/time";

const CELL = { ack: ["✓", "text-ok"], pending: ["بانتظار", "text-muted"], overdue: ["متأخرة", "text-bad font-medium"], refused: ["لم تُقر", "text-warn font-medium"], na: ["—", "text-muted"] } as const;

/** Who acknowledged what (the legal record of awareness), and every refusal with its reason. */
export default async function Record() {
  const user = await requireCenterPerm();
  if (user.role !== "admin" && !canCenter(user, "center.staff.manage", "center.accountability")) redirect("/center/policies");
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const [{ policies, rows }, refused] = await Promise.all([ackMatrix(center), refusals(center)]);
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/center/policies" className="text-muted hover:underline">← السياسات والأنظمة</Link></p>
      <h1 className="mb-1 text-3xl">سجل الإقرارات</h1>
      <p className="mb-6 text-muted">الإقرار بآخر إصدار جوهري لكل سياسة إلزامية. السجل لا يُعدّل ولا يُحذف.</p>
      {policies.length === 0 || rows.length === 0 ? <p className="panel p-8 text-center text-muted">لا توجد سياسات إلزامية أو موظفات بعد.</p> : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line text-right">
              <th className="sticky right-0 bg-white p-3">الموظفة</th>
              {policies.map((p) => <th key={p.id} className="p-3 font-normal"><Link href={`/center/policies/${p.code}`} className="hover:underline" title={p.title}>{p.title}</Link><span className="block text-xs text-muted" dir="ltr">v{p.major_version}</span></th>)}
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.user_id} className="border-b border-line last:border-0">
                  <td className="sticky right-0 bg-white p-3"><span className="font-medium">{r.full_name}</span><span className="block text-xs text-muted">{r.role}</span></td>
                  {r.cells.map((c, i) => <td key={i} className={`p-3 text-center ${CELL[c.state][1]}`} title={"due" in c && c.due ? `المهلة ${keyLabel(c.due)}` : undefined}>{CELL[c.state][0]}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {refused.length > 0 && (
        <section className="panel mt-6 p-5" aria-labelledby="ref-h">
          <h2 id="ref-h" className="mb-2 text-xl">حالات عدم الإقرار</h2>
          <ul className="divide-y divide-line text-sm">
            {refused.map((r, i) => <li key={i} className="py-2"><b>{r.full_name}</b> · {r.title} <span dir="ltr">v{r.version}</span><p className="mt-1">{r.note}</p></li>)}
          </ul>
        </section>
      )}
    </>
  );
}
