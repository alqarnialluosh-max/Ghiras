"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { hashPassword, requireCenterPerm } from "@/lib/auth";
import {
  addStaff, archiveClass, assertCenterAccess, CenterError, endEmployment, revealNationalId, saveCenter, saveClass,
  setStaffPermissions, updateStaff,
} from "@/lib/center";
import { randomToken } from "@/lib/crypto";
import { isUniqueViolation } from "@/lib/db";
import { kickOutbox } from "@/lib/email";
import { normalizeSaudiPhoneClientSafe } from "@/lib/phone";
import { addDaysKey, riyadhDateKey } from "@/lib/time";
import { sendTokenEmail } from "@/lib/email";
import { ALL_CENTER_PERMISSIONS, CENTER_ROLE_KEYS, type CenterPermission } from "@/lib/permissions";
import { fail, fieldErrorsOf, keepValues, type ActionState } from "@/lib/validation";

const uuid = z.string().uuid();
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "وقت غير صحيح");
const optText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);
const optPhone = z.string().trim().max(20).optional().transform((v) => v || null)
  .refine((v) => v === null || normalizeSaudiPhoneClientSafe(v) !== null, "رقم جوال سعودي غير صحيح، مثال: 05XXXXXXXX");
const optCoord = (min: number, max: number) => z.string().optional().transform((v) => (v ? asciiDigits(v).trim() : ""))
  .refine((v) => v === "" || /^-?\d{1,3}(\.\d{1,8})?$/.test(v), "إحداثية غير صحيحة").transform((v) => (v === "" ? null : Number(v)))
  .refine((v) => v === null || (v >= min && v <= max), "إحداثية غير صحيحة");
const tempPassword = () => `Gh${randomToken(9)}7`;

/** Arabic-Indic digits → ASCII. */
const asciiDigits = (v: string) => v.replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c)));
/** Names and titles: no invisible or direction-override characters, single spaces — so look-alike duplicates can't exist. */
const clean = (v: string) => v.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00AD]/g, "").replace(/[\s\u00A0]+/g, " ").trim();
const cleanText = (min: number, max: number, msg: string) => z.string().transform(clean).pipe(z.string().min(min, msg).max(max, "النص طويل جداً"));
/** Plain decimal only (no hex, exponents or blanks), Arabic digits allowed. */
const decimal = (msg: string) => z.union([z.string(), z.number()]).transform((v) => asciiDigits(String(v)).trim())
  .refine((v) => /^-?\d+(\.\d+)?$/.test(v), msg).transform(Number);
const integer = (msg: string) => z.union([z.string(), z.number()]).transform((v) => asciiDigits(String(v)).trim())
  .refine((v) => /^\d+$/.test(v), msg).transform(Number);

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** A real calendar date (rejects 2026-02-30) inside sane bounds; "today" is Riyadh's. */
const realDate = (msg: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg).refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= "2000-01-01";
}, msg);
const money = (msg: string) => decimal(msg);

// ------------------------------------------------------------------ centre settings

const centerSchema = z.object({
  name: cleanText(2, 120, "اكتب اسم المركز"),
  city: cleanText(2, 60, "اكتب المدينة"),
  address: z.string().optional().transform((v) => (v ? clean(v) : "") || null).refine((v) => v === null || v.length <= 300, "العنوان طويل جداً"),
  phone: z.string().trim().max(20).optional().transform((v) => (v ? v.replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))) : null))
    .refine((v) => v === null || /^\+?[0-9 ]{7,16}$/.test(v), "رقم هاتف غير صحيح"),
  lat: optCoord(-90, 90),
  lng: optCoord(-180, 180),
  radius_m: integer("رقم صحيح بالأمتار").pipe(z.number().min(30, "30 متراً على الأقل").max(1000, "1000 متر كحد أقصى")),
  morning_start: hhmm, morning_end: hhmm, evening_start: hhmm, evening_end: hhmm, absence_cutoff: hhmm,
  workdays: z.array(z.coerce.number().int().min(0).max(6)).min(1, "اختر يوم عمل واحداً على الأقل"),
}).superRefine((d, ctx) => {
  if ((d.lat === null) !== (d.lng === null)) ctx.addIssue({ code: "custom", path: ["lat"], message: "أدخل خط العرض والطول معاً" });
  if (toMin(d.morning_start) >= toMin(d.morning_end)) ctx.addIssue({ code: "custom", path: ["morning_end"], message: "نهاية الفترة بعد بدايتها" });
  if (toMin(d.evening_start) >= toMin(d.evening_end)) ctx.addIssue({ code: "custom", path: ["evening_end"], message: "نهاية الفترة بعد بدايتها" });
  if (toMin(d.morning_end) > toMin(d.evening_start)) ctx.addIssue({ code: "custom", path: ["evening_start"], message: "الفترة المسائية تبدأ بعد نهاية الصباحية" });
  const cut = toMin(d.absence_cutoff);
  if (cut < toMin(d.morning_start) || cut > toMin(d.morning_end)) ctx.addIssue({ code: "custom", path: ["absence_cutoff"], message: "وقت احتساب الغياب يكون داخل الفترة الصباحية" });
});

export async function saveCenterAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.settings");
  const values = { ...keepValues(fd), workdays: fd.getAll("workdays").map(String).join(",") };
  const parsed = centerSchema.safeParse({ ...Object.fromEntries(fd), workdays: fd.getAll("workdays") });
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  const rawId = fd.get("id");
  const id = rawId ? uuid.safeParse(rawId) : null;
  if (id && !id.success) return fail("بيانات غير صحيحة.");
  try {
    if (id) await assertCenterAccess(actor, id.data);
    await saveCenter(actor, id ? id.data : null, { ...parsed.data, workdays: [...new Set(parsed.data.workdays)].sort() });
  } catch (e) {
    if (e instanceof CenterError) return fail(e.message, undefined, values);
    throw e;
  }
  revalidatePath("/center", "layout");
  return { ok: id ? "حُفظت إعدادات المركز." : "أُنشئ المركز. أضف الموظفات والفصول الآن." };
}

// ------------------------------------------------------------------ staff

const staffCore = {
  staff_role: z.enum(CENTER_ROLE_KEYS as [string, ...string[]], { message: "اختر المستوى الوظيفي" }),
  job_title: cleanText(2, 80, "اكتب المسمى الوظيفي"),
  contract_type: z.enum(["flexible", "full_time", "part_time"], { message: "اختر نوع العقد" }),
  daily_hours: money("اكتب ساعات العمل").pipe(z.number().min(0.25, "ربع ساعة على الأقل").max(12, "12 ساعة كحد أقصى"))
    .transform((v) => Math.round(v * 4) / 4),
  monthly_salary: money("اكتب الراتب (0 إن لم يوجد)").pipe(z.number().min(0, "راتب غير صحيح").max(100000, "راتب غير صحيح"))
    .transform((v) => Math.round(v * 100) / 100),
  shift: z.enum(["morning", "evening", "both"], { message: "اختر الفترة" }),
  national_id: z.string().optional().transform((v) => (v ? asciiDigits(v).trim() : null) || null)
    .refine((v) => v === null || /^[12]\d{9}$/.test(v), "رقم الهوية أو الإقامة 10 أرقام يبدأ بـ1 أو 2"),
};
const addStaffSchema = z.object({
  ...staffCore,
  full_name: cleanText(2, 120, "اكتب الاسم الكامل"),
  email: z.string().trim().toLowerCase().email("البريد الإلكتروني غير صحيح").max(200),
  phone: optPhone,
  hired_on: realDate("اختر تاريخ مباشرة صحيحاً").refine((v) => v <= addDaysKey(riyadhDateKey(new Date()), 365), "تاريخ المباشرة بعيد جداً"),
});

async function centerFromForm(actor: Awaited<ReturnType<typeof requireCenterPerm>>, fd: FormData) {
  const c = uuid.safeParse(fd.get("center_id"));
  if (!c.success) throw new CenterError("بيانات غير صحيحة.");
  await assertCenterAccess(actor, c.data);
  return c.data;
}

export async function addStaffAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.staff.manage");
  const values = keepValues(fd, ["password", "national_id"]);
  const parsed = addStaffSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  const temp = tempPassword();
  let uid: string;
  try {
    const centerId = await centerFromForm(actor, fd);
    uid = await addStaff(actor, centerId, parsed.data as never, await hashPassword(temp));
  } catch (e) {
    if (e instanceof CenterError) return fail(e.message, undefined, values);
    if (isUniqueViolation(e)) return fail("لا يمكن استخدام هذا البريد. استخدمي بريداً آخر أو تواصلي مع المالك.", { email: "غير متاح" }, values);
    throw e;
  }
  await kickOutbox();
  revalidatePath("/center/staff");
  if (actor.role === "admin") {
    return { ok: `أُضيفت ${parsed.data.full_name}. كلمة المرور المؤقتة: ${temp} · سلّميها لها بشكل خاص، ولن تظهر مرة أخرى.` };
  }
  // Only the owner ever sees a password: anyone else's new colleague sets her own from a link sent to her email.
  const sent = await sendTokenEmail(uid, "reset");
  return { ok: sent.ok
    ? `أُضيفت ${parsed.data.full_name}، وأُرسل إلى بريدها رابط لتعيين كلمة المرور.`
    : `أُضيفت ${parsed.data.full_name}، لكن تعذّر إرسال رابط كلمة المرور. اطلبي من المالك إرساله.` };
}

export async function updateStaffAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.staff.manage");
  const id = uuid.safeParse(fd.get("id"));
  const parsed = z.object(staffCore).safeParse(Object.fromEntries(fd));
  const values = keepValues(fd, ["national_id"]);
  if (!id.success) return fail("بيانات غير صحيحة.");
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  try {
    const centerId = await centerFromForm(actor, fd);
    await updateStaff(actor, centerId, id.data, parsed.data as never);
  } catch (e) {
    if (e instanceof CenterError) return fail(e.message, undefined, values);
    throw e;
  }
  revalidatePath("/center/staff");
  return { ok: "حُفظت البيانات الوظيفية." };
}

export async function staffPermissionsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.staff.manage");
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return fail("بيانات غير صحيحة.");
  const perms = fd.get("custom") === "on"
    ? fd.getAll("perms").map(String).filter((p): p is CenterPermission => (ALL_CENTER_PERMISSIONS as string[]).includes(p))
    : null;
  try {
    const centerId = await centerFromForm(actor, fd);
    await setStaffPermissions(actor, centerId, id.data, perms ? [...new Set(perms)] : null);
  } catch (e) {
    if (e instanceof CenterError) return fail(e.message);
    throw e;
  }
  revalidatePath("/center/staff");
  return { ok: perms ? "حُفظت الصلاحيات المخصصة." : "عادت صلاحياتها إلى قالب مستواها الوظيفي." };
}

export async function endEmploymentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.staff.manage");
  const id = uuid.safeParse(fd.get("id"));
  const parsed = z.object({
    reason: cleanText(3, 300, "اكتب سبب انتهاء الخدمة"),
    // the account is suspended right away, so the last working day is today or earlier
    ended_on: realDate("اختر تاريخاً صحيحاً").refine((v) => v <= riyadhDateKey(new Date()), "آخر يوم عمل لا يكون في المستقبل"),
  }).safeParse(Object.fromEntries(fd));
  const values = keepValues(fd);
  if (!id.success) return fail("بيانات غير صحيحة.");
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  try {
    const centerId = await centerFromForm(actor, fd);
    await endEmployment(actor, centerId, id.data, parsed.data.reason, parsed.data.ended_on);
  } catch (e) {
    if (e instanceof CenterError) return fail(e.message, undefined, values);
    throw e;
  }
  revalidatePath("/center/staff");
  redirect("/center/staff?done=ended");
}

export async function revealIdAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.staff.manage");
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return fail("بيانات غير صحيحة.");
  try {
    const centerId = await centerFromForm(actor, fd);
    const v = await revealNationalId(actor, centerId, id.data);
    return v ? { ok: `رقم الهوية: ${v}` } : fail("لا يوجد رقم هوية محفوظ.");
  } catch (e) {
    if (e instanceof CenterError) return fail(e.message);
    throw e;
  }
}

// ------------------------------------------------------------------ classes

const classSchema = z.object({
  name: cleanText(2, 60, "اكتب اسم الفصل"),
  period: z.enum(["morning", "evening"], { message: "اختر الفترة" }),
  age_from: integer("عمر غير صحيح").pipe(z.number().min(0).max(14, "14 سنة كحد أقصى")),
  age_to: integer("عمر غير صحيح").pipe(z.number().min(0).max(14, "14 سنة كحد أقصى")),
  capacity: integer("رقم صحيح").pipe(z.number().min(1, "السعة 1 على الأقل").max(60, "60 كحد أقصى")),
  teacher_id: z.string().optional().transform((v) => v || null).refine((v) => v === null || uuid.safeParse(v).success, "اختيار غير صحيح"),
}).refine((d) => d.age_from <= d.age_to, { path: ["age_to"], message: "العمر الأكبر بعد الأصغر" });

export async function saveClassAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.classes");
  const values = keepValues(fd);
  const parsed = classSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  const rawId = fd.get("id");
  const id = rawId ? uuid.safeParse(rawId) : null;
  if (id && !id.success) return fail("بيانات غير صحيحة.");
  try {
    const centerId = await centerFromForm(actor, fd);
    await saveClass(actor, centerId, id ? id.data : null, parsed.data);
  } catch (e) {
    if (e instanceof CenterError) return fail(e.message, undefined, values);
    if (isUniqueViolation(e)) return fail("يوجد فصل بهذا الاسم.", { name: "الاسم مستخدم" }, values);
    throw e;
  }
  revalidatePath("/center/classes");
  return { ok: id ? "حُفظ الفصل." : `أُضيف فصل ${parsed.data.name}.` };
}

export async function archiveClassAction(fd: FormData) {
  const actor = await requireCenterPerm("center.classes");
  const id = uuid.safeParse(fd.get("id"));
  const c = uuid.safeParse(fd.get("center_id"));
  let done = "archived";
  try {
    if (!id.success || !c.success) throw new CenterError("بيانات غير صحيحة.");
    await assertCenterAccess(actor, c.data);
    await archiveClass(actor, c.data, id.data);
  } catch (e) {
    if (!(e instanceof CenterError)) throw e;
    done = "archive_error";
  }
  revalidatePath("/center/classes");
  redirect(`/center/classes?done=${done}`);
}
