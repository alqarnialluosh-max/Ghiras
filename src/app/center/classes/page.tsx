import { Disclosure } from "@/components/Disclosure";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter, listClasses, listStaff } from "@/lib/center";
import { archiveClassAction } from "../actions";
import { ClassForm } from "./ClassForm";

export default async function ClassesPage({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm("center.classes");
  const { done } = await searchParams;
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">أنشئ المركز أولاً من الإعدادات.</p>;
  const [classes, staff] = await Promise.all([listClasses(center.id), listStaff(center.id)]);
  const teachers = staff.filter((s) => s.staff_role === "center_teacher" || s.staff_role === "center_manager")
    .map((s) => ({ id: s.id, name: s.full_name }));

  return (
    <>
      <h1 className="text-3xl">الفصول</h1>
      <p className="mb-8 mt-1 text-muted">كل فصل له فترة ومعلمة. المعلمة ترى أطفال فصلها فقط.</p>
      {done === "archived" && <p role="status" className="alert alert-ok mb-6">أُرشف الفصل. بياناته محفوظة.</p>}
      {done === "archive_has_children" && <p role="alert" className="alert alert-error mb-6">لا يُؤرشف فصل فيه أطفال. انقلهم إلى فصل آخر من ملف كل طفل أولاً.</p>}
      {done === "archive_error" && <p role="alert" className="alert alert-error mb-6">تعذّرت أرشفة الفصل. حدّث الصفحة وحاول مرة أخرى.</p>}
      <Disclosure summary="إضافة فصل" initialOpen={classes.length === 0}>
        <ClassForm centerId={center.id} teachers={teachers} />
      </Disclosure>
      {classes.length === 0 ? (
        <p className="panel p-8 text-center text-muted">لا توجد فصول بعد.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {classes.map((k) => (
            <li key={k.id} className="panel p-5">
              <p className="font-medium">{k.name} <span className="chip chip-sky ms-2">{k.period === "morning" ? "صباحي" : "مسائي"}</span></p>
              <p className="mt-1 text-sm text-muted">الأعمار {k.age_from}–{k.age_to} سنوات · السعة {k.capacity} · المعلمة: {k.teacher_name ?? "لم تُحدد"}</p>
              <details className="mt-3 border-t border-line pt-3">
                <summary className="cursor-pointer text-sm font-medium text-lav-700">تعديل</summary>
                <div className="mt-4 space-y-4">
                  <ClassForm centerId={center.id} teachers={teachers} k={k} />
                  <form action={archiveClassAction}>
                    <input type="hidden" name="id" value={k.id} />
                    <input type="hidden" name="center_id" value={center.id} />
                    <button className="btn btn-ghost btn-sm" type="submit">أرشفة الفصل</button>
                  </form>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
