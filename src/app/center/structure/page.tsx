import { ORG } from "@/data/center-org";
import type { JobTitle } from "@/data/types";
import { requireCenterPerm } from "@/lib/auth";

/** The organisation: who reports to whom, headcount now and at ~100 children, each job's duties and licensing requirements. */
export default async function Structure() {
  await requireCenterPerm();
  const kids = (key: string | null) => ORG.filter((j) => j.reports_to === key);
  const Node = ({ j, depth }: { j: JobTitle; depth: number }) => (
    <li className={depth ? "mr-5 border-r-2 border-lav-100 pr-4" : ""}>
      <details className="panel my-2 p-4" open={depth < 1}>
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{j.title}</span>
          <span className="text-xs text-muted">عند الافتتاح {j.at_opening} · عند 100 طفل {j.at_100}</span>
        </summary>
        <p className="mt-2 text-sm">{j.summary}</p>
        <div className="mt-3 grid gap-4 text-sm md:grid-cols-3">
          <div><p className="mb-1 font-medium">المهام</p><ul className="list-disc space-y-1 pr-5">{j.duties.map((d, i) => <li key={i}>{d}</li>)}</ul></div>
          <div><p className="mb-1 font-medium">المؤهلات</p><ul className="list-disc space-y-1 pr-5">{j.qualifications.map((d, i) => <li key={i}>{d}</li>)}</ul></div>
          {j.licensing.length > 0 && <div><p className="mb-1 font-medium">اشتراطات الترخيص</p><ul className="list-disc space-y-1 pr-5">{j.licensing.map((d, i) => <li key={i}>{d}</li>)}</ul></div>}
        </div>
      </details>
      {kids(j.key).length > 0 && <ul>{kids(j.key).map((c) => <Node key={c.key} j={c} depth={depth + 1} />)}</ul>}
    </li>
  );
  const open = ORG.reduce((s, j) => s + (j.key === "owner" ? 0 : j.at_opening), 0);
  const at100 = ORG.reduce((s, j) => s + (j.key === "owner" ? 0 : j.at_100), 0);
  return (
    <>
      <h1 className="text-3xl">الهيكل التنظيمي</h1>
      <p className="mb-6 mt-1 text-muted">المركز يعتمد على الكيان لا على الأشخاص: لكل مسمى مهامه ومؤهلاته وخط إبلاغه. الطاقم عند الافتتاح {open}، وعند نحو 100 طفل {at100}.</p>
      <ul>{kids(null).map((j) => <Node key={j.key} j={j} depth={0} />)}</ul>
    </>
  );
}
