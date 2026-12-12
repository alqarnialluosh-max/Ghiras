import Link from "next/link";
import { Disclosure } from "@/components/Disclosure";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter, isUuid, listClasses } from "@/lib/center";
import { ageLabel, LIST_LIMIT, listChildren, PRINT_LIMIT, classesLabel } from "@/lib/center-children";
import { canCenter } from "@/lib/permissions";
import { riyadhDateKey } from "@/lib/time";
import { AddChildForm } from "./ChildForms";
import { getPrereg, openPrereg, PREREG_PERIODS } from "@/lib/center-prereg";

export default async function ChildrenPage({ searchParams }: { searchParams: Promise<{ q?: string; class?: string; left?: string; done?: string; from?: string }> }) {
  const user = await requireCenterPerm();
  const sp = await searchParams;
  const center = await currentCenter(user);
  if (!center) return <p className="alert alert-error">لا يوجد مركز بعد.</p>;
  const q = (sp.q ?? "").slice(0, 60).trim();
  const classId = isUuid(sp.class) ? sp.class : undefined;
  const [{ rows: children, truncated }, classes] = await Promise.all([
    listChildren(user, center.id, { q: q || undefined, classId, left: sp.left === "1" }),
    listClasses(center.id),
  ]);
  const manage = canCenter(user, "center.children.manage");
  const pre = manage && sp.from ? await getPrereg(user, sp.from) : null;
  const all = user.role === "admin" || canCenter(user, "center.children.all");
  const today = riyadhDateKey(new Date());
  const withBracelet = children.filter((c) => c.has_bracelet).map((c) => c.id);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl">الأطفال</h1>
          <p className="mt-1 text-muted">{all ? "كل أطفال المركز." : "أطفال فصلك فقط."} {children.length} {sp.left === "1" ? "منسحب" : "مسجل"}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {manage && sp.left !== "1" && classId && withBracelet.length > 0 && (
            <Link href={`/center/children/print?class=${classId}`} className="btn btn-ghost btn-sm">طباعة أسوار الفصل ({withBracelet.length})</Link>
          )}
          {manage && sp.left !== "1" && !classId && withBracelet.length > 0 && withBracelet.length <= PRINT_LIMIT && (
            <Link href={`/center/children/print?ids=${withBracelet.join(",")}`} className="btn btn-ghost btn-sm">طباعة الأسوار ({withBracelet.length})</Link>
          )}
          {all && <Link href={sp.left === "1" ? "/center/children" : "/center/children?left=1"} className="btn btn-ghost btn-sm">{sp.left === "1" ? "المسجلون حالياً" : "المنسحبون"}</Link>}
        </div>
      </div>

      {sp.done === "not_found" && <p role="alert" className="alert alert-error mb-6">الطفل غير موجود أو ليس ضمن صلاحياتك.</p>}
      {truncated && <p role="status" className="alert alert-error mb-6">تظهر أول {LIST_LIMIT} نتيجة فقط. ضيّق البحث بالاسم أو الفصل.</p>}
      {manage && !classId && withBracelet.length > PRINT_LIMIT && <p className="mb-6 text-sm text-muted">لطباعة الأسوار اختر فصلاً من القائمة أدناه.</p>}
      {manage && sp.left !== "1" && (
        <Disclosure summary={pre ? `تسجيل طفل من الطلب المبدئي #${pre.number}` : "تسجيل طفل"} initialOpen={!!pre}>
          {pre && <p className="mb-4 text-sm text-muted">بيانات الأسرة من التسجيل المبدئي ({PREREG_PERIODS[pre.period]}). اختاري الفصل وأكملي ما ينقص.</p>}
          <AddChildForm centerId={center.id} classes={classes.map((k) => ({ id: k.id, name: k.name, period: k.period }))} today={today}
            prefill={pre ? { prereg_id: pre.id, full_name: pre.child_name, birth_date: pre.birth_date, gender: pre.gender, g_full_name: pre.guardian_name,
              g_relation: "ولي الأمر", g_phone: "0" + (openPrereg(pre.phone_enc) ?? "").replace(/^966/, ""), g_email: pre.email ?? "",
              notes: openPrereg(pre.notes_enc) ?? "" } : undefined} />
        </Disclosure>
      )}

      <form className="mb-6 flex flex-wrap gap-3" role="search">
        <input name="q" defaultValue={q} placeholder="ابحث بالاسم" className="input max-w-xs" aria-label="بحث بالاسم" />
        {all && (
          <select name="class" defaultValue={classId ?? ""} className="input max-w-[12rem]" aria-label="الفصل">
            <option value="">كل الفصول</option>
            {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        )}
        {sp.left === "1" && <input type="hidden" name="left" value="1" />}
        <button className="btn btn-ghost btn-sm" type="submit">عرض</button>
      </form>

      {children.length === 0 ? (
        <p className="panel p-8 text-center text-muted">{all ? "لا يوجد أطفال بهذا البحث." : "لا يوجد أطفال في فصلك بعد."}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {children.map((c) => (
            <li key={c.id}>
              <Link href={`/center/children/${c.id}`} className="panel block p-4 hover:border-lav-300">
                <p className="font-medium">{c.full_name}
                  {!c.has_bracelet && !c.left_on && <span className="chip chip-warn ms-2">بدون سوار</span>}
                </p>
                <p className="mt-1 text-sm text-muted">
                  {ageLabel(c.birth_date, today)} · {classesLabel(c)}{c.primary_name ? ` · ولي الأمر: ${c.primary_name}` : ""}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
