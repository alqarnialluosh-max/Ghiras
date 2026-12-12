import Link from "next/link";
import { requireCenterPerm } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { currentCenter, isUuid, listClasses } from "@/lib/center";
import { classDay } from "@/lib/center-development";
import { realDate } from "@/lib/center-validation";
import { canCenter } from "@/lib/permissions";
import { addDaysKey, keyLabel, riyadhDateKey } from "@/lib/time";
import { DailyForm } from "../development/DailyForm";

export default async function DailyPage({ searchParams }: { searchParams: Promise<{ day?: string; class?: string; done?: string }> }) {
  const user = await requireCenterPerm("center.development");
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const today = riyadhDateKey(new Date());
  const admin = user.role === "admin" || canCenter(user, "center.development.publish");
  const asked = realDate("x").safeParse(sp.day ?? "");
  const earliest = addDaysKey(today, admin ? -30 : -2);
  const day = asked.success && asked.data <= today && asked.data >= earliest ? asked.data : today;
  const classId = isUuid(sp.class) ? sp.class : undefined;
  const [rows, classes] = await Promise.all([classDay(user, center, day, classId), canCenter(user, "center.children.all") ? listClasses(center.id) : Promise.resolve([])]);
  const q = (o: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ day, class: classId, ...o }).filter((e): e is [string, string] => !!e[1]));
    return `/center/daily?${p}`;
  };
  const done = rows.filter((r) => r.report).length;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">التقرير اليومي</h1>
          <p className="mt-1 text-muted">{keyLabel(day)} · كُتب {done} من {rows.length}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {day > earliest && <Link href={q({ day: addDaysKey(day, -1) })} className="btn btn-ghost btn-sm">اليوم السابق</Link>}
          {day < today && <Link href={q({ day: addDaysKey(day, 1) })} className="btn btn-ghost btn-sm">اليوم التالي</Link>}
        </div>
      </div>
      {sp.done === "daily_saved" && <p role="status" className="alert alert-ok mb-6">حُفظ التقرير.</p>}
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
                {r.present === true ? <span className="chip chip-ok">حاضر</span> : r.present === false ? <span className="chip chip-bad">غائب</span> : <span className="chip border border-line">لم يُسجَّل حضوره</span>}
              </div>
              <DailyForm childId={r.child_id} day={day} back={`${q({})}#c-${r.child_id}`} report={r.report} />
            </article>
          ))}
        </div>
      )}
    </>
  );
}
