import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { currentCenter, isUuid, listClasses } from "@/lib/center";
import { classWeek, earliestWeek, thisWeek, weekLabel, weekOf } from "@/lib/center-development";
import { realDate } from "@/lib/center-validation";
import { canCenter } from "@/lib/permissions";
import { addDaysKey } from "@/lib/time";
import { WeeklyForm } from "../development/WeeklyForm";

export default async function WeeklyPage({ searchParams }: { searchParams: Promise<{ week?: string; class?: string; done?: string }> }) {
  const user = await requireCenterPerm("center.development");
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const current = thisWeek();
  const earliest = earliestWeek(user);
  const asked = realDate("x").safeParse(sp.week ?? "");
  const week = asked.success && weekOf(asked.data) === asked.data && asked.data <= current && asked.data >= earliest ? asked.data : current;
  const classId = isUuid(sp.class) ? sp.class : undefined;
  const [rows, classes] = await Promise.all([classWeek(user, center, week, classId), canCenter(user, "center.children.all") ? listClasses(center.id) : Promise.resolve([])]);
  const q = (o: Record<string, string | undefined>) =>
    `/center/weekly?${new URLSearchParams(Object.entries({ week, class: classId, ...o }).filter((e): e is [string, string] => !!e[1]))}`;
  const done = rows.filter((r) => r.report).length;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">التقرير الأسبوعي</h1>
          <p className="mt-1 text-muted">{weekLabel(week)} (الأحد – الخميس) · كُتب {done} من {rows.length}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {week > earliest && <Link href={q({ week: addDaysKey(week, -7) })} className="btn btn-ghost btn-sm">الأسبوع السابق</Link>}
          {week < current && <Link href={q({ week: addDaysKey(week, 7) })} className="btn btn-ghost btn-sm">الأسبوع التالي</Link>}
        </div>
      </div>
      {sp.done === "weekly_saved" && <p role="status" className="alert alert-ok mb-6">حُفظ التقرير.</p>}
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      {classes.filter((k) => !k.archived_at).length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <Link href={q({ class: undefined })} className={`chip ${!classId ? "chip-lav" : "border border-line"}`}>كل الفصول</Link>
          {classes.filter((k) => !k.archived_at).map((k) => <Link key={k.id} href={q({ class: k.id })} className={`chip ${classId === k.id ? "chip-lav" : "border border-line"}`}>{k.name}</Link>)}
        </div>
      )}
      {rows.length === 0 ? <p className="panel p-8 text-center text-muted">لا يوجد أطفال في فصولك.</p> : (
        <div className="space-y-4">
          {rows.map((r) => (
            <article key={r.child_id} id={`c-${r.child_id}`} className="panel scroll-mt-24 p-5" aria-label={r.full_name}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p><Link href={`/center/children/${r.child_id}/growth`} className="font-medium hover:underline">{r.full_name}</Link>
                  <span className="text-sm text-muted"> · {r.class_name}</span></p>
                <span className={`chip ${r.days_present ? "chip-ok" : "border border-line"}`}>حضر {r.days_present} {r.days_present === 1 ? "يوماً" : r.days_present === 2 ? "يومين" : "أيام"} هذا الأسبوع</span>
              </div>
              <WeeklyForm childId={r.child_id} week={week} back={`${q({})}#c-${r.child_id}`} report={r.report} />
            </article>
          ))}
        </div>
      )}
    </>
  );
}
