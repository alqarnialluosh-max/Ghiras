"use server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireCenterPerm } from "@/lib/auth";
import { CenterError, currentCenter } from "@/lib/center";
import { assessSkill, publishMonthly, reissueLink, resendLink, retireSkill, revokeLink, saveDaily, saveDomain, saveMonthly, saveSkill, showLink } from "@/lib/center-development";
import { cleanText, optClean, optLines, realDate } from "@/lib/center-validation";
import { kickOutbox } from "@/lib/email";

/**
 * Back to the page the form came from (only our own centre pages). Messages travel in a short-lived httpOnly cookie,
 * never in the URL (so a crafted link can't put words in the staff screens, and a report link never sits in history).
 */
async function back(fd: FormData, done: string, msg?: string, link?: string) {
  if (msg || link) {
    (await cookies()).set(FLASH, JSON.stringify({ m: msg?.slice(0, 200) ?? null, l: link ?? null }),
      { httpOnly: true, sameSite: "strict", path: "/center", maxAge: 60, secure: process.env.NODE_ENV === "production" });
  }
  const raw = String(fd.get("back") ?? "");
  const path = /^\/center\/[A-Za-z0-9/_?=&.#%-]*$/.test(raw) && !raw.includes("//") ? raw : "/center";
  const [base, anchor] = path.split("#");
  const sep = base.includes("?") ? "&" : "?";
  redirect(`${base}${sep}done=${done}${anchor ? `#${anchor}` : ""}`);
}
const FLASH = "ghiras_flash";
type Done = string | { done: string; link?: string };
async function run(fd: FormData, ok: string, fn: (center: NonNullable<Awaited<ReturnType<typeof currentCenter>>>) => Promise<Done | unknown>, ...perm: Parameters<typeof requireCenterPerm>) {
  const user = await requireCenterPerm(...perm);
  const center = await currentCenter(user);
  let err: string | null = null; let res: unknown;
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    res = await fn(center);
  } catch (e) {
    if (!(e instanceof CenterError)) throw e;
    err = e.message;
  }
  revalidatePath("/center", "layout");
  if (err) return back(fd, "err", err);
  if (typeof res === "string") return back(fd, res);
  if (res && typeof res === "object" && "done" in res) { const d = res as { done: string; link?: string }; return back(fd, d.done, undefined, d.link); }
  return back(fd, ok);
}
const opt = (v: FormDataEntryValue | null) => (v ? String(v) : null);

export async function dailyAction(fd: FormData) {
  const user = await requireCenterPerm("center.development");
  return run(fd, "daily_saved", async (center) => {
    const day = realDate("x").safeParse(fd.get("day")); const child = z.string().uuid().safeParse(fd.get("child_id"));
    const act = optClean(500).safeParse(fd.get("activities") ?? ""); const note = optLines(500).safeParse(fd.get("note") ?? "");
    if (!day.success || !child.success) throw new CenterError("طلب غير صالح.");
    if (!act.success || !note.success) throw new CenterError("النص طويل جداً (500 حرف كحد أقصى).");
    await saveDaily(user, center, child.data, day.data, { mood: opt(fd.get("mood")), meals: opt(fd.get("meals")), rest: opt(fd.get("rest")),
      activities: act.data, note: note.data });
  }, "center.development");
}

export async function assessAction(fd: FormData) {
  const user = await requireCenterPerm("center.development");
  return run(fd, "skill_saved", async (center) => {
    const child = z.string().uuid().safeParse(fd.get("child_id")); const skill = z.string().uuid().safeParse(fd.get("skill_id"));
    const note = optClean(300).safeParse(fd.get("note") ?? "");
    if (!child.success || !skill.success) throw new CenterError("طلب غير صالح.");
    if (!note.success) throw new CenterError("الملاحظة 300 حرف كحد أقصى.");
    const level = String(fd.get("level") ?? "");
    await assessSkill(user, center, child.data, skill.data, /^[1-4]$/.test(level) ? Number(level) : 0, note.data);
  }, "center.development");
}

export async function monthlyAction(ready: boolean, fd: FormData) {
  const user = await requireCenterPerm("center.development");
  return run(fd, ready ? "monthly_ready" : "monthly_saved", async (center) => {
    const child = z.string().uuid().safeParse(fd.get("child_id"));
    const comment = optLines(1500).safeParse(fd.get("comment") ?? "");   // line breaks kept
    if (!child.success) throw new CenterError("طلب غير صالح.");
    if (!comment.success || !comment.data || (comment.data.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 10)
      throw new CenterError("اكتبي تعليقاً عن الشهر (10 أحرف على الأقل، 1500 كحد أقصى).");
    await saveMonthly(user, center, child.data, String(fd.get("month") ?? ""), comment.data, ready);
  }, "center.development");
}

export async function publishAction(fd: FormData) {
  const user = await requireCenterPerm("center.development.publish");
  return run(fd, "published", async (center) => {
    const child = z.string().uuid().safeParse(fd.get("child_id"));
    if (!child.success) throw new CenterError("طلب غير صالح.");
    const emailed = await publishMonthly(user, center, child.data, String(fd.get("month") ?? ""), String(fd.get("v") ?? ""));
    await kickOutbox();
    return emailed ? "published" : "published_noemail";
  }, "center.development.publish");
}

/** The published report's link: show it (audited), email it again, revoke it, or issue a new one. */
export async function linkAction(op: "show" | "resend" | "revoke" | "reissue", fd: FormData) {
  const user = await requireCenterPerm("center.development.publish");
  return run(fd, "link_done", async (center) => {
    const child = z.string().uuid().safeParse(fd.get("child_id")); const month = String(fd.get("month") ?? "");
    if (!child.success) throw new CenterError("طلب غير صالح.");
    if (op === "show") return { done: "link_shown", link: await showLink(user, center, child.data, month) };
    if (op === "resend") { await resendLink(user, center, child.data, month); await kickOutbox(); return "link_resent"; }
    if (op === "revoke") {
      const reason = cleanText(3, 300, "x").safeParse(fd.get("reason") ?? "");
      if (!reason.success) throw new CenterError("اكتبي سبب إلغاء الرابط.");
      await revokeLink(user, center, child.data, month, reason.data); return "link_revoked";
    }
    const ok = await reissueLink(user, center, child.data, month); await kickOutbox();
    return ok ? "link_reissued" : "link_reissued_noemail";
  }, "center.development.publish");
}

export async function skillAction(fd: FormData) {
  const user = await requireCenterPerm("center.development.publish");
  return run(fd, "skill_guide_saved", async (center) => {
    const p = z.object({ domain_id: z.string().uuid(), id: z.string().uuid().or(z.literal("")).optional(),
      age_from: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().max(12)),
      age_to: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().max(12)) }).safeParse(Object.fromEntries(fd));
    const name = cleanText(2, 120, "x").safeParse(fd.get("name") ?? "");
    if (!p.success) throw new CenterError("راجعي المجال والأعمار.");
    if (!name.success) throw new CenterError("اكتبي اسم المهارة.");
    await saveSkill(user, center.id, { id: p.data.id || undefined, domain_id: p.data.domain_id, name: name.data, age_from: p.data.age_from, age_to: p.data.age_to });
  }, "center.development.publish");
}

export async function domainAction(fd: FormData) {
  const user = await requireCenterPerm("center.development.publish");
  return run(fd, "skill_guide_saved", async (center) => {
    const name = cleanText(2, 60, "x").safeParse(fd.get("name") ?? "");
    if (!name.success) throw new CenterError("اكتبي اسم المجال.");
    await saveDomain(user, center.id, name.data);
  }, "center.development.publish");
}

export async function retireAction(fd: FormData) {
  const user = await requireCenterPerm("center.development.publish");
  return run(fd, "skill_retired", async (center) => { await retireSkill(user, center.id, String(fd.get("skill_id") ?? "")); }, "center.development.publish");
}
