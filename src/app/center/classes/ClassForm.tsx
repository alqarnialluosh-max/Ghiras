"use client";
import { useActionState } from "react";
import { saveClassAction } from "../actions";
import { Field, FieldErrorText, FormMessage, SubmitButton } from "@/components/forms";
import type { ClassRow } from "@/lib/center";

export function ClassForm({ centerId, teachers, k }: { centerId: string; teachers: { id: string; name: string }[]; k?: ClassRow }) {
  const [state, action] = useActionState(saveClassAction, {});
  const val = (n: string, d: string) => state.values?.[n] ?? d;
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      {k && <input type="hidden" name="id" value={k.id} />}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field name="name" label="اسم الفصل" required state={state} defaultValue={k?.name} />
        <div className="field">
          <label htmlFor={`p-${k?.id ?? "new"}`}>الفترة</label>
          <select key={val("period", k?.period ?? "morning")} id={`p-${k?.id ?? "new"}`} name="period" className="input" defaultValue={val("period", k?.period ?? "morning")}>
            <option value="morning">صباحي</option><option value="evening">مسائي</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor={`t-${k?.id ?? "new"}`}>المعلمة</label>
          <select key={val("teacher_id", k?.teacher_id ?? "")} id={`t-${k?.id ?? "new"}`} name="teacher_id" className="input" defaultValue={val("teacher_id", k?.teacher_id ?? "")}>
            <option value="">لم تُحدد</option>
            {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <FieldErrorText state={state} name="teacher_id" />
        </div>
        <Field name="age_from" label="من عمر" type="number" dir="ltr" required state={state} defaultValue={String(k?.age_from ?? 3)} />
        <Field name="age_to" label="إلى عمر" type="number" dir="ltr" required state={state} defaultValue={String(k?.age_to ?? 6)} />
        <Field name="capacity" label="السعة" type="number" dir="ltr" required state={state} defaultValue={String(k?.capacity ?? 20)} />
      </div>
      <SubmitButton className="btn btn-primary btn-sm" pending="جارٍ الحفظ...">{k ? "حفظ" : "إضافة الفصل"}</SubmitButton>
    </form>
  );
}
