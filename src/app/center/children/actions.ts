"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireCenterPerm, type SessionUser } from "@/lib/auth";
import { assertCenterAccess, CenterError } from "@/lib/center";
import {
  addChild, addContact, getChild, issueBracelet, makePrimary, removeContact, revokeBracelet, saveHealth, updateChild, withdrawChild,
  withdrawConsent, updateContact } from "@/lib/center-children";
import { asciiDigits, chars, cleanLines, cleanText, optLines, realDate } from "@/lib/center-validation";
import { normalizeSaudiPhoneClientSafe } from "@/lib/phone";
import { addDaysKey, riyadhDateKey } from "@/lib/time";
import { fail, fieldErrorsOf, keepValues, type ActionState } from "@/lib/validation";

const uuid = z.string().uuid();
const today = () => riyadhDateKey(new Date());
const optUuid = z.string().optional().transform((v) => v || null).refine((v) => v === null || uuid.safeParse(v).success, "اختيار غير صحيح");

const childFields = {
  full_name: cleanText(2, 120, "اكتب اسم الطفل الكامل"),
  // the centre serves children up to 14 years old
  birth_date: realDate("اختر تاريخ ميلاد صحيحاً").refine((v) => v >= addDaysKey(today(), -15 * 366) && v <= today(), "تاريخ الميلاد غير منطقي"),
  gender: z.enum(["m", "f"], { message: "اختر الجنس" }),
  morning_class: optUuid,
  evening_class: optUuid,
  national_id: z.string().optional().transform((v) => (v ? asciiDigits(v).trim() : "") || null)
    .refine((v) => v === null || /^[12]\d{9}$/.test(v), "رقم الهوية 10 أرقام يبدأ بـ1 أو 2"),
  notes: optLines(1000),
};
const contactFields = {
  g_full_name: cleanText(2, 120, "اكتب الاسم"),
  g_relation: cleanText(2, 40, "اكتب صلة القرابة"),
  g_phone: z.string().trim().refine((v) => normalizeSaudiPhoneClientSafe(v) !== null, "رقم جوال سعودي غير صحيح، مثال: 05XXXXXXXX"),
  g_email: z.string().trim().toLowerCase().max(200).optional().transform((v) => v || null)
    .refine((v) => v === null || z.string().email().safeParse(v).success, "بريد غير صحيح"),
};
/** The two period selects → the child's class (first) and, for children in both periods, the second class. */
const classesOf = (d: { morning_class: string | null; evening_class: string | null }) => ({
  class_id: d.morning_class ?? d.evening_class,
  class2_id: d.morning_class && d.evening_class ? d.evening_class : null,
});
const contactOf = (d: z.infer<z.ZodObject<typeof contactFields>>, fd: FormData) => ({
  full_name: d.g_full_name, relation: d.g_relation, phone: d.g_phone, email: d.g_email,
  is_guardian: fd.get("g_is_guardian") === "on", can_pickup: fd.get("g_can_pickup") === "on",
});

async function centerOf(actor: SessionUser, fd: FormData) {
  const c = uuid.safeParse(fd.get("center_id"));
  if (!c.success) throw new CenterError("بيانات غير صحيحة.");
  await assertCenterAccess(actor, c.data);
  return c.data;
}
/** The child must be visible to this person as well (teachers only see their classes). */
async function childOf(actor: SessionUser, centerId: string, fd: FormData) {
  const id = uuid.safeParse(fd.get("child_id"));
  if (!id.success) throw new CenterError("بيانات غير صحيحة.");
  const ch = await getChild(actor, centerId, id.data);
  if (!ch) throw new CenterError("الطفل غير موجود.", "not_found");
  return ch;
}
function handle(e: unknown, values?: Record<string, string>): ActionState {
  if (e instanceof CenterError) return fail(e.message, undefined, values);
  throw e;
}

// ------------------------------------------------------------------ child

export async function addChildAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.children.manage");
  const values = keepValues(fd, ["national_id"]);
  const parsed = z.object({
    ...childFields, ...contactFields,
    enrolled_on: realDate("اختر تاريخ تسجيل صحيحاً").refine((v) => v <= addDaysKey(today(), 90), "تاريخ التسجيل بعيد جداً"),
  }).refine((d) => d.enrolled_on >= d.birth_date, { path: ["enrolled_on"], message: "تاريخ التسجيل لا يكون قبل تاريخ الميلاد" })
    .safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  const d = parsed.data;
  let id: string;
  try {
    const centerId = await centerOf(actor, fd);
    const raw = fd.get("prereg_id");
    const prereg = raw ? uuid.safeParse(raw) : null;
    if (prereg && !prereg.success) throw new CenterError("الطلب المبدئي غير صالح. افتحي التسجيل من صفحة التسجيلات المبدئية.");
    id = await addChild(actor, centerId, { ...d, ...classesOf(d) }, { ...contactOf(d, fd), is_guardian: true, can_pickup: true }, prereg ? prereg.data! : null);
  } catch (e) { return handle(e, values); }
  revalidatePath("/center/children");
  redirect(`/center/children/${id}?done=created`);
}

export async function updateChildAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.children.manage");
  const values = keepValues(fd, ["national_id"]);
  const parsed = z.object(childFields).safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  try {
    const centerId = await centerOf(actor, fd);
    const ch = await childOf(actor, centerId, fd);
    await updateChild(actor, centerId, ch.id, { ...parsed.data, ...classesOf(parsed.data) });
    revalidatePath(`/center/children/${ch.id}`);
  } catch (e) { return handle(e, values); }
  return { ok: "حُفظت بيانات الطفل." };
}

export async function withdrawChildAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.children.manage");
  const values = keepValues(fd);
  const parsed = z.object({
    reason: cleanText(3, 300, "اكتب سبب الانسحاب"),
    left_on: realDate("اختر تاريخاً صحيحاً").refine((v) => v <= today(), "تاريخ الانسحاب لا يكون في المستقبل"),
  }).safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  let id: string;
  try {
    const centerId = await centerOf(actor, fd);
    const ch = await childOf(actor, centerId, fd);
    id = ch.id;
    await withdrawChild(actor, centerId, ch.id, parsed.data.left_on, parsed.data.reason);
  } catch (e) { return handle(e, values); }
  revalidatePath("/center/children");
  redirect(`/center/children/${id}?done=withdrawn`);
}

// ------------------------------------------------------------------ contacts

export async function addContactAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.children.manage");
  const values = keepValues(fd);
  const parsed = z.object(contactFields).safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  if (fd.get("g_is_guardian") !== "on" && fd.get("g_can_pickup") !== "on") return fail("اختر أنه ولي أمر أو مخوّل بالاستلام (أو الاثنين).", undefined, values);
  try {
    const centerId = await centerOf(actor, fd);
    const ch = await childOf(actor, centerId, fd);
    await addContact(actor, centerId, ch.id, contactOf(parsed.data, fd));
    revalidatePath(`/center/children/${ch.id}`);
  } catch (e) { return handle(e, values); }
  return { ok: `أُضيف ${parsed.data.g_full_name}.` };
}

export async function updateContactAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.children.manage");
  const values = keepValues(fd);
  const parsed = z.object(contactFields).safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  const contact = uuid.safeParse(fd.get("contact_id"));
  try {
    if (!contact.success) throw new CenterError("الشخص غير موجود.");
    const centerId = await centerOf(actor, fd);
    const ch = await childOf(actor, centerId, fd);
    await updateContact(actor, centerId, ch.id, contact.data, contactOf(parsed.data, fd));
    revalidatePath(`/center/children/${ch.id}`);
  } catch (e) { return handle(e, values); }
  return { ok: `حُفظت بيانات ${parsed.data.g_full_name}.` };
}

export async function contactOpAction(fd: FormData) {
  const actor = await requireCenterPerm("center.children.manage");
  const op = z.enum(["remove", "primary"]).safeParse(fd.get("op"));
  const contact = uuid.safeParse(fd.get("contact_id"));
  let childId = "";
  let done = "contact_error";
  try {
    if (!op.success || !contact.success) throw new CenterError("بيانات غير صحيحة.");
    const centerId = await centerOf(actor, fd);
    const ch = await childOf(actor, centerId, fd);
    childId = ch.id;
    if (op.data === "remove") await removeContact(actor, centerId, ch.id, contact.data);
    else await makePrimary(actor, centerId, ch.id, contact.data);
    done = op.data === "remove" ? "contact_removed" : "primary_set";
  } catch (e) {
    if (!(e instanceof CenterError)) throw e;
    done = `err_${e.code}`;
  }
  if (!childId) redirect("/center/children?done=not_found");
  revalidatePath(`/center/children/${childId}`);
  redirect(`/center/children/${childId}?done=${done}`);
}

// ------------------------------------------------------------------ health

const health = optLines(800);

export async function saveHealthAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const actor = await requireCenterPerm("center.health.view");
  const values = keepValues(fd);
  const parsed = z.object({
    alerts: z.string().optional().transform((v) => (v ? cleanLines(v).replace(/\n+/g, " ") : "") || null).refine((v) => v === null || chars(v) <= 200, "200 حرف كحد أقصى"),
    allergies: health, conditions: health, medications: health, doctor: health, emergency: health,
    blood_type: z.string().optional().transform((v) => v || null)
      .refine((v) => v === null || ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].includes(v), "فصيلة غير صحيحة"),
    consent_contact: uuid.or(z.literal("")).refine((v) => v !== "", "اختر ولي الأمر الذي وافق"),
    consent_method: z.enum(["paper", "in_person"], { message: "اختر طريقة الموافقة" }),   // "portal" only once the parent portal exists
    consent_ok: z.literal("on", { message: "لا تُحفظ البيانات الصحية بدون موافقة ولي الأمر" }),
  }).safeParse(Object.fromEntries(fd));
  if (!parsed.success) return fail("راجع الحقول المظللة.", fieldErrorsOf(parsed.error), values);
  try {
    const centerId = await centerOf(actor, fd);
    const ch = await childOf(actor, centerId, fd);
    const { consent_ok: _ok, ...d } = parsed.data;
    void _ok;
    await saveHealth(actor, centerId, ch.id, d as never);
    revalidatePath(`/center/children/${ch.id}`);
  } catch (e) { return handle(e, values); }
  return { ok: "حُفظ الملف الصحي (نسخة جديدة، والنسخ السابقة محفوظة)." };
}

// ------------------------------------------------------------------ bracelets

export async function braceletAction(fd: FormData) {
  const actor = await requireCenterPerm("center.children.manage");
  const op = z.enum(["issue", "revoke"]).safeParse(fd.get("op"));
  let childId = "";
  let done = "bracelet_error";
  try {
    if (!op.success) throw new CenterError("بيانات غير صحيحة.");
    const centerId = await centerOf(actor, fd);
    const ch = await childOf(actor, centerId, fd);
    childId = ch.id;
    if (op.data === "issue") await issueBracelet(actor, centerId, ch.id);
    else {
      const reason = cleanText(3, 200, "اكتب السبب").safeParse(fd.get("reason") ?? "");
      if (!reason.success) throw new CenterError("اكتب سبب إيقاف السوار.", "reason");
      await revokeBracelet(actor, centerId, ch.id, reason.data);
    }
    done = op.data === "issue" ? "bracelet_issued" : "bracelet_revoked";
  } catch (e) {
    if (!(e instanceof CenterError)) throw e;
    done = `err_${e.code}`;
  }
  if (!childId) redirect("/center/children?done=not_found");
  revalidatePath(`/center/children/${childId}`);
  redirect(`/center/children/${childId}?done=${done}`);
}

export async function withdrawConsentAction(fd: FormData) {
  const actor = await requireCenterPerm("center.health.view");
  const contact = uuid.safeParse(fd.get("contact_id"));
  let childId = "";
  let done = "consent_withdrawn";
  try {
    if (!contact.success) throw new CenterError("اختر ولي الأمر.", "not_guardian");
    const centerId = await centerOf(actor, fd);
    const ch = await childOf(actor, centerId, fd);
    childId = ch.id;
    await withdrawConsent(actor, centerId, ch.id, contact.data);
  } catch (e) {
    if (!(e instanceof CenterError)) throw e;
    done = `err_${e.code}`;
  }
  if (!childId) redirect("/center/children?done=not_found");
  revalidatePath(`/center/children/${childId}`);
  redirect(`/center/children/${childId}?done=${done}`);
}
