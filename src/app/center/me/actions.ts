"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireCenterPermOpen } from "@/lib/auth";
import { CenterError, currentCenter } from "@/lib/center";
import { cancelLeave, kioskCode, punch, requestLeave } from "@/lib/center-staff-time";
import { cleanText, realDate } from "@/lib/center-validation";
import { kickOutbox } from "@/lib/email";
import type { ActionState } from "@/lib/validation";

export type PunchReply = { ok: true; kind: "in" | "out"; at: string; late_min: number } | { ok: false; error: string; code?: string };

/** The check-in / check-out button. The position is checked again here; the server's clock is what's recorded. */
export async function punchAction(pos: { lat: number; lng: number; accuracy: number }, intent: "in" | "out", code: string): Promise<PunchReply> {
  const user = await requireCenterPermOpen();
  if (user.role === "admin") return { ok: false, error: "التحضير للموظفات." };
  const p = z.object({ lat: z.number().finite(), lng: z.number().finite(), accuracy: z.number().finite().nonnegative() }).safeParse(pos);
  if (!p.success) return { ok: false, error: "تعذّر قراءة موقعك. فعّلي الموقع وحاولي مرة أخرى.", code: "bad_position" };
  try {
    if (intent !== "in" && intent !== "out") return { ok: false, error: "حدّثي الصفحة وحاولي مرة أخرى." };
    const r = await punch(user, p.data, intent, typeof code === "string" ? code.slice(0, 40) : null);
    revalidatePath("/center/me");
    return { ok: true, kind: r.kind, at: r.at.toISOString(), late_min: r.late_min };
  } catch (e) {
    if (e instanceof CenterError) return { ok: false, error: e.message, code: e.code };
    throw e;
  }
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "اختاري الوقت");

export async function leaveAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireCenterPermOpen();
  const kind = String(fd.get("kind") ?? "");
  const isPermission = kind === "permission";
  const parsed = z.object({
    kind: z.enum(["annual", "sick", "emergency", "unpaid", "permission"], { message: "اختاري نوع الطلب" }),
    from_day: realDate("اختاري التاريخ"),
    to_day: isPermission ? z.string().optional() : realDate("اختاري تاريخ النهاية"),
    from_time: isPermission ? time : z.string().optional(),
    to_time: isPermission ? time : z.string().optional(),
    reason: cleanText(3, 300, "اكتبي السبب (3 أحرف على الأقل)"),
  }).safeParse(Object.fromEntries(fd));
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
    return { error: "راجعي الحقول المظللة.", fieldErrors };
  }
  const d = parsed.data;
  try {
    const n = await requestLeave(user, { kind: d.kind, from_day: d.from_day, to_day: isPermission ? d.from_day : d.to_day!, reason: d.reason,
      from_time: isPermission ? d.from_time! : null, to_time: isPermission ? d.to_time! : null });
    await kickOutbox();
    revalidatePath("/center/me");
    return { ok: `رُفع طلبك رقم ${n}. يصلك القرار بالبريد ويظهر هنا.` };
  } catch (e) {
    if (e instanceof CenterError) return { error: e.message };
    throw e;
  }
}

export async function cancelLeaveAction(fd: FormData) {
  const user = await requireCenterPermOpen();
  let done = "leave_cancelled";
  try { await cancelLeave(user, String(fd.get("id") ?? "")); } catch (e) { if (!(e instanceof CenterError)) throw e; done = "leave_stale"; }
  revalidatePath("/center/me");
  redirect(`/center/me?done=${done}`);
}

/** The reception screen's current code (refreshed by the screen every few seconds). */
export async function kioskCodeAction(): Promise<{ code: string; expiresIn: number } | null> {
  const user = await requireCenterPermOpen("center.attendance.children", "center.attendance.staff");
  const center = await currentCenter(user);
  return center ? kioskCode(center.id) : null;
}
