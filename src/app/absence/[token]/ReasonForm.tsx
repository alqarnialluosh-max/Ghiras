"use client";
import { useActionState } from "react";
import { replyAbsenceAction } from "./actions";
import { FormMessage, SubmitButton } from "@/components/forms";

const KINDS: [string, string][] = [["sick", "مرض"], ["appointment", "موعد"], ["travel", "سفر"], ["family", "ظرف عائلي"], ["other", "سبب آخر"]];

export function ReasonForm({ token }: { token: string }) {
  const [state, action] = useActionState(replyAbsenceAction, {});
  if (state.ok) return <p role="status" className="alert alert-ok mt-6 text-center">{state.ok}</p>;
  return (
    <form action={action} className="mt-6 space-y-4">
      <FormMessage state={state} />
      <input type="hidden" name="token" value={token} />
      <fieldset>
        <legend className="mb-2 font-medium">سبب الغياب</legend>
        <div className="grid grid-cols-2 gap-2">
          {KINDS.map(([k, l]) => (
            <label key={k} className="flex cursor-pointer items-center gap-2 rounded-xl border-[1.5px] border-line p-3 has-[:checked]:border-lav-600 has-[:checked]:bg-lav-100/60">
              <input type="radio" name="kind" value={k} className="accent-lav-700" required /> {l}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor="r-text">تفاصيل (اختياري)</label>
        <textarea id="r-text" name="text" rows={3} maxLength={300} className="input" placeholder="مثال: حرارة خفيفة، نتوقع عودته غداً" />
      </div>
      <SubmitButton pending="جارٍ الإرسال...">إرسال</SubmitButton>
    </form>
  );
}
