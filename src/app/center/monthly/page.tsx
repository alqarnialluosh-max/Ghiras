import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter, isUuid, listClasses } from "@/lib/center";
import { monthLabel, monthlyList } from "@/lib/center-development";
import { canCenter } from "@/lib/permissions";
import { riyadhDateKey } from "@/lib/time";

const STATUS: Record<string, [string, string]> = {
  draft: ["مسودة", "border border-line"], ready: ["بانتظار الاعتماد", "chip-lav"], published: ["منشور", "chip-ok"],
};
function shift(month: string, by: number) {
  const [y, m] = month.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default async function Monthly({ searchParams }: { searchParams: Promise<{ month?: string; class?: string }> }) {
  const user = await requireCenterPerm("center.development");
  const sp = await searchParams;
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const thisMonth = riyadhDateKey(new Date()).slice(0, 7);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month ?? "") && sp.month! <= thisMonth && sp.month! >= "2024-01" ? sp.month! : thisMonth;
  const classId = isUuid(sp.class) ? sp.class : undefined;
  const [rows, classes] = await Promise.all([monthlyList(user, center, month, classId), canCenter(user, "center.children.all") ? listClasses(center.id) : Promise.resolve([])]);
  const count = (s: string | null) => rows.filter((r) => r.status === s).length;
  const q = (o: Record<string, string | undefined>) =>
    `/center/monthly?${new URLSearchParams(Object.entries({ month, class: classId, ...o }).filter((e): e is [string, string] => !!e[1]))}`;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">التقارير الشهرية — {monthLabel(month)}</h1>
          <p className="mt-1 text-muted">لم يُكتب {count(null)} · مسودة {count("draft")} · بانتظار الاعتماد {count("ready")} · منشور {count("published")}</p>
        </div>
        <div className="flex gap-2">
          <Link href={q({ month: shift(month, -1) })} className="btn btn-ghost btn-sm">الشهر السابق</Link>
          {month < thisMonth && <Link href={q({ month: shift(month, 1) })} className="btn btn-ghost btn-sm">الشهر التالي</Link>}
        </div>
      </div>
      {classes.filter((k) => !k.archived_at).length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <Link href={q({ class: undefined })} className={`chip ${!classId ? "chip-lav" : "border border-line"}`}>كل الفصول</Link>
          {classes.filter((k) => !k.archived_at).map((k) => <Link key={k.id} href={q({ class: k.id })} className={`chip ${classId === k.id ? "chip-lav" : "border border-line"}`}>{k.name}</Link>)}
        </div>
      )}
      {rows.length === 0 ? <p className="panel p-8 text-center text-muted">لا يوجد أطفال في فصولك لهذا الشهر.</p> : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted"><tr className="border-b border-line text-right"><th className="p-3">الطفل</th><th className="p-3">الفصل</th><th className="p-3">الحالة</th><th className="p-3">بريد ولي الأمر</th><th className="p-3"></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.child_id} className="border-b border-line last:border-0">
                  <td className="p-3">{r.full_name}</td>
                  <td className="p-3 text-muted">{r.class_name}</td>
                  <td className="p-3">{r.status ? <span className={`chip ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span> : <span className="text-muted">لم يُكتب</span>}
                    {r.status === "published" && r.emailed === false && <span className="mr-2 text-xs text-warn">لم يُرسل بالبريد</span>}</td>
                  <td className="p-3">{r.has_email ? "✓" : <span className="text-muted">لا يوجد</span>}</td>
                  <td className="p-3"><Link className="text-lav-700 hover:underline" href={`/center/children/${r.child_id}/growth?month=${month}#month-h`}>فتح</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
