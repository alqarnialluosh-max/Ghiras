import { MEALS, MOODS, openDev, type WeeklyRow } from "@/lib/center-development";
import { weeklyAction } from "./actions";

function Pills({ name, legend, options, value }: { name: string; legend: string; options: Record<string, string>; value: string | null }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-muted">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(options).map(([k, l]) => (
          <label key={k} className="cursor-pointer rounded-full border border-line px-3 py-1 text-sm has-[:checked]:border-lav-600 has-[:checked]:bg-lav-100">
            <input type="radio" name={name} value={k} defaultChecked={value === k} className="sr-only" />{l}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** One child's weekly report (every save is kept; the latest shows). */
export function WeeklyForm({ childId, week, back, report }: { childId: string; week: string; back: string; report: WeeklyRow | null }) {
  return (
    <form action={weeklyAction} className="grid gap-3">
      <input type="hidden" name="child_id" value={childId} /><input type="hidden" name="week" value={week} /><input type="hidden" name="back" value={back} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Pills name="mood" legend="مزاجه غالب الأسبوع" options={MOODS} value={report?.mood ?? null} />
        <Pills name="meals" legend="الأكل" options={MEALS} value={report?.meals ?? null} />
      </div>
      <label className="text-sm">ماذا تعلّم وشارك هذا الأسبوع؟
        <textarea name="activities" rows={2} className="input mt-1 text-sm" maxLength={500} defaultValue={report?.activities ?? ""} placeholder="مثال: حرف الباء، العدّ حتى عشرة، نشاط الزراعة" /></label>
      <label className="text-sm">كلمة للأهل
        <textarea name="note" rows={2} className="input mt-1 text-sm" maxLength={500} defaultValue={openDev(report?.note_enc ?? null) ?? ""} placeholder="مثال: صار يشارك أصدقاءه بلطف؛ نرجو تدريبه على كتابة اسمه في البيت" /></label>
      <div className="flex items-center gap-3">
        <button className="btn btn-primary btn-sm" type="submit">{report ? "تحديث التقرير" : "حفظ التقرير"}</button>
        {report && <span className="text-xs text-muted">آخر حفظ: {report.by_name}{report.versions > 1 ? ` · ${report.versions} نسخ محفوظة` : ""}</span>}
      </div>
    </form>
  );
}
