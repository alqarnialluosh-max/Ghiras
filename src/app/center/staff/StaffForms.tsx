"use client";
import { useActionState, useState } from "react";
import { addStaffAction, endEmploymentAction, revealIdAction, staffPermissionsAction, updateStaffAction } from "../actions";
import { Field, FieldErrorText, FormMessage, SubmitButton } from "@/components/forms";
import { ALL_CENTER_PERMISSIONS, CENTER_PERMISSIONS, CENTER_ROLES, CENTER_ROLE_KEYS, type CenterRole } from "@/lib/permissions";
import type { ActionState } from "@/lib/validation";
import type { StaffRow } from "@/lib/center";

function Select({ name, label, options, value, state }: { name: string; label: string; options: [string, string][]; value?: string; state: ActionState }) {
  return (
    <div className="field">
      <label htmlFor={`s-${name}`}>{label}</label>
      <select key={state.values?.[name] ?? value} id={`s-${name}`} name={name} className="input" defaultValue={state.values?.[name] ?? value}>
        {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <FieldErrorText state={state} name={name} />
    </div>
  );
}

const CONTRACTS: [string, string][] = [["flexible", "عقد مرن"], ["part_time", "دوام جزئي"], ["full_time", "دوام كامل"]];
const SHIFTS: [string, string][] = [["morning", "الصباحية"], ["evening", "المسائية"], ["both", "الفترتان"]];

function LevelPicker({ value, levels, state }: { value: CenterRole; levels: CenterRole[]; state: ActionState }) {
  const keys = CENTER_ROLE_KEYS.filter((k) => levels.includes(k));
  const chosen = (state.values?.staff_role as CenterRole) ?? (keys.includes(value) ? value : keys[0]);
  return (
    <fieldset>
      <legend className="mb-2 font-medium">المستوى الوظيفي</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {keys.map((r) => (
          <label key={r} className="flex cursor-pointer gap-3 rounded-xl border-[1.5px] border-line bg-white p-3 has-[:checked]:border-lav-600 has-[:checked]:bg-lav-100/60">
            <input type="radio" name="staff_role" value={r} defaultChecked={chosen === r} className="mt-1 accent-lav-700" />
            <span><span className="block font-medium">{CENTER_ROLES[r].label}</span><span className="block text-sm text-muted">{CENTER_ROLES[r].hint}</span></span>
          </label>
        ))}
      </div>
      <FieldErrorText state={state} name="staff_role" />
    </fieldset>
  );
}

function JobFields({ state, s }: { state: ActionState; s?: StaffRow }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field name="job_title" label="المسمى الوظيفي" required state={state} defaultValue={s?.job_title} />
      <Select name="contract_type" label="نوع العقد" options={CONTRACTS} value={s?.contract_type ?? "flexible"} state={state} />
      <Select name="shift" label="الفترة" options={SHIFTS} value={s?.shift ?? "morning"} state={state} />
      <Field name="daily_hours" label="ساعات العمل اليومية" type="number" dir="ltr" required state={state} defaultValue={s ? String(Number(s.daily_hours)) : "4"} />
      <Field name="monthly_salary" label="الراتب الشهري (ريال)" type="number" dir="ltr" required state={state} defaultValue={s ? String(Number(s.monthly_salary)) : "2000"} />
      <Field name="national_id" label={s?.has_national_id ? "تغيير رقم الهوية (اختياري)" : "رقم الهوية/الإقامة (اختياري)"} dir="ltr" inputMode="numeric" state={state}
        hint="يُحفظ مشفّراً" />
    </div>
  );
}

export function AddCenterStaffForm({ centerId, owner, levels, today }: { centerId: string; owner: boolean; levels: CenterRole[]; today: string }) {
  const [state, action] = useActionState(addStaffAction, {});
  return (
    <form action={action} className="space-y-5" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      <div className="grid gap-4 sm:grid-cols-4">
        <Field name="full_name" label="الاسم الكامل" required state={state} />
        <Field name="email" label="البريد (للدخول)" type="email" dir="ltr" required state={state} />
        <Field name="phone" label="الجوال (اختياري)" dir="ltr" inputMode="tel" state={state} />
        <Field name="hired_on" label="تاريخ المباشرة" type="date" dir="ltr" required state={state} defaultValue={today} />
      </div>
      {!owner && <p className="text-sm text-muted">يصل الموظفة رابط على بريدها لتعيين كلمة المرور.</p>}
      <LevelPicker value="center_teacher" levels={levels} state={state} />
      <JobFields state={state} />
      <SubmitButton className="btn btn-primary" pending="جارٍ الإضافة...">إضافة الموظفة</SubmitButton>
    </form>
  );
}

export function EditCenterStaffForm({ centerId, s, levels }: { centerId: string; s: StaffRow; levels: CenterRole[] }) {
  const [state, action] = useActionState(updateStaffAction, {});
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      <input type="hidden" name="id" value={s.id} />
      <LevelPicker value={s.staff_role} levels={levels} state={state} />
      <JobFields state={state} s={s} />
      <SubmitButton className="btn btn-primary btn-sm" pending="جارٍ الحفظ...">حفظ البيانات الوظيفية</SubmitButton>
    </form>
  );
}

export function PermissionsForm({ centerId, id, level, custom: initial }: { centerId: string; id: string; level: CenterRole; custom: string[] | null }) {
  const [state, action] = useActionState(staffPermissionsAction, {});
  const [custom, setCustom] = useState(initial !== null);
  const [perms, setPerms] = useState<string[]>(initial ?? [...CENTER_ROLES[level].perms]);
  return (
    <form action={action} className="space-y-3 rounded-xl bg-wash p-4">
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      <input type="hidden" name="id" value={id} />
      <p className="font-medium">الصلاحيات</p>
      <label className="flex items-center gap-2 text-[.95rem]">
        <input type="checkbox" name="custom" checked={custom} className="accent-lav-700"
          onChange={(e) => { setCustom(e.target.checked); if (!e.target.checked) setPerms([...CENTER_ROLES[level].perms]); }} />
        تخصيص صلاحياتها بدل قالب «{CENTER_ROLES[level].label}»
      </label>
      <fieldset disabled={!custom} className="grid gap-2 sm:grid-cols-2 disabled:opacity-70">
        <legend className="sr-only">قائمة الصلاحيات</legend>
        {ALL_CENTER_PERMISSIONS.map((p) => (
          <label key={p} className="flex items-start gap-2 text-[.93rem]">
            <input type="checkbox" name="perms" value={p} checked={perms.includes(p)} className="mt-1 accent-lav-700"
              onChange={(e) => setPerms((x) => (e.target.checked ? [...x, p] : x.filter((y) => y !== p)))} />
            {CENTER_PERMISSIONS[p]}
          </label>
        ))}
      </fieldset>
      <SubmitButton className="btn btn-primary btn-sm" pending="جارٍ الحفظ...">حفظ الصلاحيات</SubmitButton>
    </form>
  );
}

export function RevealIdForm({ centerId, id }: { centerId: string; id: string }) {
  const [state, action] = useActionState(revealIdAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="center_id" value={centerId} />
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="btn btn-ghost btn-sm" pending="...">عرض رقم الهوية</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

export function EndEmploymentForm({ centerId, id, today }: { centerId: string; id: string; today: string }) {
  const [state, action] = useActionState(endEmploymentAction, {});
  return (
    <form action={action} className="space-y-3 rounded-xl border border-[#f0c9cd] p-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="center_id" value={centerId} />
      <input type="hidden" name="id" value={id} />
      <p className="font-medium text-bad">إنهاء الخدمة</p>
      <p className="text-sm text-muted">يُوقف حسابها ويُسجَّل خروجها فوراً. كل سجلاتها تبقى محفوظة، ولا يمكن التراجع.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field name="ended_on" label="آخر يوم عمل" type="date" dir="ltr" required state={state} defaultValue={today} />
        <div className="sm:col-span-2"><Field name="reason" label="السبب" required state={state} /></div>
      </div>
      <SubmitButton className="btn btn-sm bg-bad text-white" pending="...">إنهاء الخدمة</SubmitButton>
    </form>
  );
}
