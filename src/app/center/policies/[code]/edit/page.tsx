import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { currentCenter } from "@/lib/center";
import { getPolicy } from "@/lib/center-policies";
import { readFlash } from "@/lib/flash";
import { riyadhDateKey } from "@/lib/time";
import { versionAction } from "../../actions";
import { FORMAT_HINT } from "../../PolicyFields";

export default async function EditPolicy({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ done?: string }> }) {
  const user = await requireCenterPerm();
  if (user.role !== "admin") redirect("/center/policies");
  const { code } = await params;
  const sp = await searchParams;
  const flash = await readFlash();
  const center = await currentCenter(user);
  const p = center ? await getPolicy(center.id, code) : null;
  if (!p || p.archived) notFound();
  const cur = p.versions[0];
  return (
    <>
      <p className="mb-2 text-sm"><Link href={`/center/policies/${p.code}`} className="text-muted hover:underline">← {p.title}</Link></p>
      <h1 className="mb-1 text-3xl">إصدار جديد</h1>
      <p className="mb-6 text-muted" dir="auto">{p.code} · الحالي v{cur.version}. الإصدار السابق يبقى محفوظاً ومرجعاً لفترة سريانه.</p>
      {sp.done === "err" && <p role="alert" className="alert alert-error mb-6">{flash.m || "تعذّر الحفظ."}</p>}
      <form action={versionAction} className="panel space-y-5 p-6">
        <input type="hidden" name="code" value={p.code} />
        <label className="block text-sm">العنوان<input name="title" defaultValue={p.title} maxLength={120} className="input mt-1" /></label>
        <fieldset className="text-sm">
          <legend className="mb-1">نوع التغيير</legend>
          <label className="flex items-start gap-2"><input type="radio" name="major" value="yes" required className="mt-1.5" /><span><b>جوهري</b> (يغيّر حقاً أو التزاماً أو جزاءً): الإصدار {Number(cur.version.split(".")[0]) + 1}.0، وتُقر به الموظفات من جديد خلال 7 أيام.</span></label>
          <label className="mt-1 flex items-start gap-2"><input type="radio" name="major" value="no" className="mt-1.5" /><span><b>تحريري</b> (صياغة أو تصحيح): الإصدار {cur.version.split(".")[0]}.{Number(cur.version.split(".")[1]) + 1}، ويكفي الإشعار.</span></label>
        </fieldset>
        <label className="block text-sm">ملخص التغييرات<input name="changes" required maxLength={500} className="input mt-1" /></label>
        <label className="block text-sm">تاريخ السريان<input type="date" name="effective_on" required defaultValue={riyadhDateKey(new Date())} className="input mt-1 w-56" /></label>
        <label className="block text-sm">نص السياسة<span className="block text-xs text-muted">{FORMAT_HINT}</span>
          <textarea name="body" required rows={20} maxLength={60000} defaultValue={cur.body} className="input mt-1 leading-7" /></label>
        <button className="btn btn-primary" type="submit">اعتماد ونشر الإصدار</button>
      </form>
    </>
  );
}
