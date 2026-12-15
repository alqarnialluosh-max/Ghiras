import Link from "next/link";
import { redirect } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { riyadhDateKey, addDaysKey } from "@/lib/time";
import { createAction } from "../actions";
import { FORMAT_HINT, MetaFields } from "../PolicyFields";

export default async function NewPolicy({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm();
  if (user.role !== "admin") redirect("/center/policies");
  const sp = await searchParams;
  const flash = await readFlash();
  return (
    <>
      <p className="mb-2 text-sm"><Link href="/center/policies" className="text-muted hover:underline">← السياسات والأنظمة</Link></p>
      <h1 className="mb-6 text-3xl">سياسة جديدة</h1>
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      <form action={createAction} className="panel space-y-5 p-6">
        <MetaFields />
        <label className="block text-sm">تاريخ السريان (يُفضّل بعد 7 أيام من النشر)
          <input type="date" name="effective_on" required defaultValue={addDaysKey(riyadhDateKey(new Date()), 7)} className="input mt-1 w-56" /></label>
        <label className="block text-sm">نص السياسة<span className="block text-xs text-muted">{FORMAT_HINT}</span>
          <textarea name="body" required rows={18} maxLength={60000} className="input mt-1 font-sans leading-7" /></label>
        <button className="btn btn-primary" type="submit">اعتماد ونشر الإصدار 1.0</button>
      </form>
    </>
  );
}
