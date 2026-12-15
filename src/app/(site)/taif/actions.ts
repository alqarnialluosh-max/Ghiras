"use server";
import { z } from "zod";
import { CenterError } from "@/lib/center";
import { submitPrereg } from "@/lib/center-prereg";
import { cleanText, optClean, optLines, realDate } from "@/lib/center-validation";
import { kickOutbox } from "@/lib/email";
import { rateLimit } from "@/lib/rate-limit";
import { ipHash } from "@/lib/request";
import { normalizeSaudiPhoneClientSafe } from "@/lib/phone";
import { riyadhDateKey } from "@/lib/time";
import type { ActionState } from "@/lib/validation";

// names: tatweel removed, and at least two real letters (not only marks or tatweel)
const name = (msg: string) => cleanText(2, 80, msg).transform((v) => v.replace(/\u0640/g, "").trim())
  .refine((v) => (v.match(/[\p{Lo}\p{Lu}\p{Ll}]/gu)?.length ?? 0) >= 2, msg);
const schema = z.object({
  guardian_name: name("اكتب اسم ولي الأمر"),
  phone: z.string().trim().refine((v) => normalizeSaudiPhoneClientSafe(v) !== null, "رقم جوال سعودي غير صحيح، مثال: 05XXXXXXXX"),
  email: z.string().trim().max(120).email("بريد غير صحيح").or(z.literal("")).optional(),
  child_name: name("اكتب اسم الطفل"),
  birth_date: realDate("اختر تاريخ الميلاد"),
  gender: z.enum(["m", "f"], { message: "اختر" }),
  period: z.enum(["morning", "evening", "both"], { message: "اختر الفترة" }),
  district: optClean(60),
  notes: optLines(300),
  consent: z.literal("on", { message: "يلزم الموافقة على سياسة الخصوصية" }),
  policies: z.literal("on", { message: "يلزم الاطلاع على سياسات التسجيل والموافقة عليها" }),
});

/** The public pre-registration form of the Taif centre. */
export async function preregAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const values = Object.fromEntries([...fd.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, String(v).slice(0, 400)]));
  const ip = await ipHash();
  if (!(await rateLimit(`prereg:${ip}`, 10, 3600))) return { error: "محاولات كثيرة. حاول بعد قليل، أو تواصل معنا عبر واتساب.", values };
  // and a site-wide ceiling, whatever the network (real families never come close)
  if (!(await rateLimit("prereg:all", 120, 3600))) return { error: "التسجيل المبدئي مزدحم الآن. حاول بعد قليل، أو تواصل معنا عبر واتساب.", values };
  if (fd.get("website")) return { ok: "وصلنا طلبك." };   // a bot filled the hidden field
  const p = schema.safeParse(Object.fromEntries(fd));
  if (!p.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of p.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
    return { error: "راجع الحقول المظللة.", fieldErrors, values };
  }
  const d = p.data;
  // ages: the centre is for young children (under 10); the morning programme from 3 to 6
  const today = riyadhDateKey(new Date());
  const yearsAgo = (n: number) => `${Number(today.slice(0, 4)) - n}${today.slice(4)}`;   // calendar years
  if (d.birth_date > yearsAgo(2) || d.birth_date <= yearsAgo(10))
    return { error: "المركز للأطفال من سنتين إلى ما دون العاشرة.", fieldErrors: { birth_date: "خارج الأعمار المتاحة" }, values };
  try {
    const r = await submitPrereg({ guardian_name: d.guardian_name, phone: d.phone, email: d.email || null, child_name: d.child_name,
      birth_date: d.birth_date, gender: d.gender, period: d.period, district: d.district, notes: d.notes }, ip);
    await kickOutbox();
    return { ok: r.duplicate ? `طلب ${d.child_name} مسجل لدينا مسبقاً. سنتواصل معكم عند فتح التسجيل.`
                            : `شكراً لكم! سُجّل طلب ${d.child_name} برقم ${r.number}، وسنتواصل معكم عند فتح التسجيل.` };
  } catch (e) {
    if (e instanceof CenterError) return { error: e.message, values };
    throw e;
  }
}
