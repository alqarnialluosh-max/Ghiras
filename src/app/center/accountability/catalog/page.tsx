import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { GROUPS, rewardTypes, RULES, violationTypes } from "@/lib/center-accountability";

/** The table every employee can read: violations with their escalating penalties, and the behaviours that earn points. */
export default async function Catalog() {
  const user = await requireCenterPerm();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const [types, rewards] = await Promise.all([violationTypes(center.id), rewardTypes(center.id)]);
  const groups = [...new Set(types.map((t) => t.grp))];
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/center/record" className="text-muted hover:underline">← سجلي</Link></p>
      <h1 className="text-3xl">جدول المخالفات والمكافآت</h1>
      <p className="mb-6 mt-1 max-w-3xl text-muted">يتدرّج الجزاء بتكرار المخالفة نفسها خلال {RULES.repeatDays} يوماً، ولا يتجاوز الحسم أجر {RULES.maxFineDays} أيام عن المخالفة ولا في الشهر. ما عليه «بانتظار المطابقة» يُطابق مع لائحة تنظيم العمل المعتمدة قبل تطبيقه.</p>
      {groups.map((g) => (
        <section key={g} className="panel mb-5 overflow-x-auto p-5" aria-label={GROUPS[g] ?? g}>
          <h2 className="mb-3 text-xl">{GROUPS[g] ?? g}</h2>
          <table className="w-full text-sm">
            <thead className="text-muted"><tr className="border-b border-line text-right"><th className="p-2">المخالفة</th><th className="p-2">أول مرة</th><th className="p-2">الثانية</th><th className="p-2">الثالثة</th><th className="p-2">الرابعة</th></tr></thead>
            <tbody>{types.filter((t) => t.grp === g).map((t) => (
              <tr key={t.id} className="border-b border-line align-top last:border-0">
                <td className="p-2"><span className="text-xs text-muted" dir="ltr">{t.code}</span> {t.title}{!t.verified && <span className="block text-xs text-warn">بانتظار المطابقة</span>}</td>
                {t.penalties.map((p, i) => <td key={i} className="p-2">{p.text}</td>)}
              </tr>))}
            </tbody>
          </table>
        </section>
      ))}
      <section className="panel p-5" aria-labelledby="rw-h">
        <h2 id="rw-h" className="mb-3 text-xl">نقاط غِراس</h2>
        <ul className="divide-y divide-line text-sm">
          {rewards.map((r) => <li key={r.id} className="py-2"><b>+{r.points}</b> · {r.title}<span className="block text-muted">{r.criteria} — الدليل: {r.evidence}</span></li>)}
        </ul>
      </section>
    </>
  );
}
