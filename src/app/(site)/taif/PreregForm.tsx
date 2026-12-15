"use client";
import Link from "next/link";
import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/forms";
import { preregAction } from "./actions";

const PERIODS: [string, string, string][] = [
  ["morning", "الفترة الصباحية", "رعاية وأنشطة تنموية (3–6 سنوات)"],
  ["evening", "الفترة المسائية", "أنشطة مهارات بعد المدرسة"],
  ["both", "الفترتان", "يوم كامل في المركز"],
];

export function PreregForm() {
  const [state, action] = useActionState(preregAction, {});
  if (state.ok) return <p role="status" className="alert alert-ok text-lg">{state.ok}</p>;
  const v = (n: string) => state.values?.[n];
  const err = (n: string) => state.fieldErrors?.[n] ? <p className="text-sm text-bad">{state.fieldErrors[n]}</p> : null;
  return (
    <form action={action} className="space-y-5" noValidate>
      <FormMessage state={state} />
      {/* bots fill every field; people never see this one */}
      <div aria-hidden="true" className="hidden"><label>الموقع <input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="guardian_name" label="اسم ولي الأمر" required state={state} autoComplete="name" />
        <Field name="phone" label="الجوال" dir="ltr" inputMode="tel" required state={state} autoComplete="tel" placeholder="05XXXXXXXX" />
        <Field name="child_name" label="اسم الطفل" required state={state} />
        <Field name="birth_date" label="تاريخ ميلاد الطفل" type="date" dir="ltr" required state={state} />
      </div>
      <fieldset>
        <legend className="mb-2 font-medium">الجنس</legend>
        <div className="flex gap-3">
          {[["m", "ولد"], ["f", "بنت"]].map(([k, l]) => (
            <label key={k} className="flex cursor-pointer items-center gap-2 rounded-xl border-[1.5px] border-line px-4 py-2.5 has-[:checked]:border-lav-600 has-[:checked]:bg-lav-100/60">
              <input type="radio" name="gender" value={k} defaultChecked={v("gender") === k} className="accent-lav-700" required /> {l}
            </label>
          ))}
        </div>
        {err("gender")}
      </fieldset>
      <fieldset>
        <legend className="mb-2 font-medium">الفترة المطلوبة</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {PERIODS.map(([k, l, d]) => (
            <label key={k} className="cursor-pointer rounded-xl border-[1.5px] border-line p-3 has-[:checked]:border-lav-600 has-[:checked]:bg-lav-100/60">
              <span className="flex items-center gap-2 font-medium"><input type="radio" name="period" value={k} defaultChecked={v("period") === k} className="accent-lav-700" required /> {l}</span>
              <span className="mt-1 block text-sm text-muted">{d}</span>
            </label>
          ))}
        </div>
        {err("period")}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="email" label="البريد الإلكتروني (اختياري)" type="email" dir="ltr" state={state} autoComplete="email" />
        <Field name="district" label="الحي (اختياري)" state={state} placeholder="مثال: الحوية" />
      </div>
      <div className="field">
        <label htmlFor="f-notes">ملاحظات (اختياري)</label>
        <textarea id="f-notes" name="notes" rows={2} maxLength={300} className="input" defaultValue={v("notes") ?? ""} placeholder="أي شيء تودون أن نعرفه عن طفلكم" />
        {err("notes")}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="policies" className="mt-1 accent-lav-700" defaultChecked={v("policies") === "on"} required />
        <span>اطّلعت على <Link href="/policies" className="underline" target="_blank">سياسات المركز للتسجيل وأولياء الأمور</Link> وأوافق عليها.</span>
      </label>
      {err("policies")}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="consent" className="mt-1 accent-lav-700" defaultChecked={v("consent") === "on"} required />
        <span>أوافق على <Link href="/privacy" className="underline">سياسة الخصوصية</Link> والتواصل معي بخصوص التسجيل.</span>
      </label>
      {err("consent")}
      <SubmitButton pending="جارٍ الإرسال…" className="btn btn-primary w-full sm:w-auto">سجّل اهتمامك</SubmitButton>
      <p className="text-sm text-muted">لا يُلزمكم التسجيل المبدئي بشيء ولا يتطلب أي دفع. نتواصل معكم عند فتح التسجيل الرسمي ونعلن الرسوم.</p>
    </form>
  );
}
