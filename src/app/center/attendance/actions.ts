"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireCenterPerm } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { CenterError, currentCenter } from "@/lib/center";
import { checkInOrPickup, checkOut, childFromScan, markAbsent, type ScanResult } from "@/lib/center-attendance";
import { cleanText, optClean, realDate } from "@/lib/center-validation";
import { one, tx } from "@/lib/db";
import { kickOutbox } from "@/lib/email";

export type StationReply = { ok: true; result: ScanResult } | { ok: true; done: string } | { ok: false; error: string; code?: string };
const uuid = z.string().uuid();

async function centre() {
  const user = await requireCenterPerm("center.attendance.children");
  const center = await currentCenter(user);
  if (!center) throw new CenterError("لا يوجد مركز.");
  return { user, center };
}
function fail(e: unknown): StationReply {
  if (e instanceof CenterError) return { ok: false, error: e.message, code: e.code };
  throw e;
}

/** A scan from the station: barcode scanner (typed text) or camera. Arrival is recorded; if already in, the pickup list returns. */
export async function scanAction(raw: string, method: "scanner" | "camera"): Promise<StationReply> {
  try {
    const { user, center } = await centre();
    if (typeof raw !== "string" || raw.length > 400 || (method !== "scanner" && method !== "camera")) throw new CenterError("قراءة غير صالحة.");
    const childId = await childFromScan(user, center, raw);
    const result = await checkInOrPickup(user, center, childId, method);
    revalidatePath("/center/attendance");
    return { ok: true, result };
  } catch (e) { return fail(e); }
}

export async function manualAction(childId: string): Promise<StationReply> {
  try {
    const { user, center } = await centre();
    if (!uuid.safeParse(childId).success) throw new CenterError("بيانات غير صحيحة.");
    const result = await checkInOrPickup(user, center, childId, "manual");
    revalidatePath("/center/attendance");
    return { ok: true, result };
  } catch (e) { return fail(e); }
}

export async function pickupAction(childId: string, contactId: string): Promise<StationReply> {
  try {
    const { user, center } = await centre();
    if (!uuid.safeParse(childId).success || !uuid.safeParse(contactId).success) throw new CenterError("بيانات غير صحيحة.");
    await checkOut(user, center, childId, { contactId });
    revalidatePath("/center/attendance");
    return { ok: true, done: "تم التسليم وسُجّل الانصراف." };
  } catch (e) { return fail(e); }
}

/** Administration only: hand-over authorised by the primary guardian on the phone (who received the child + note). */
export async function exceptionPickupAction(childId: string, receiver: string, note: string): Promise<StationReply> {
  try {
    const { user, center } = await centre();
    const p = z.object({ id: uuid, receiver: cleanText(3, 80, "اكتب اسم المستلم"), note: cleanText(5, 200, "اكتب كيف تم التأكد (من اتصل ومتى)") })
      .safeParse({ id: childId, receiver, note });
    if (!p.success) throw new CenterError(p.error.issues[0]?.message ?? "بيانات غير صحيحة.");
    await checkOut(user, center, p.data.id, { exception: `${p.data.receiver} — ${p.data.note}` });
    revalidatePath("/center/attendance");
    return { ok: true, done: "سُجّل التسليم الاستثنائي ويظهر للإدارة." };
  } catch (e) { return fail(e); }
}

export async function absentAction(childId: string, note: string): Promise<StationReply> {
  try {
    const { user, center } = await centre();
    const p = z.object({ id: uuid, note: optClean(200) }).safeParse({ id: childId, note });
    if (!p.success) throw new CenterError("بيانات غير صحيحة.");
    const outcome = await markAbsent(user, center, p.data.id, p.data.note);
    if (outcome === "emailed") await kickOutbox();
    revalidatePath("/center/attendance");
    return { ok: true, done: outcome === "emailed" ? "سُجّل الغياب وأُرسل إشعار لولي الأمر."
      : outcome === "no_email" ? "سُجّل الغياب. لا يوجد بريد لولي الأمر — اتصلي به."
      : "سُجّل الغياب. لا يوجد ولي أمر أساسي في ملف الطفل — أكملي الملف واتصلي بالأهل." };
  } catch (e) { return fail(e); }
}

// ------------------------------------------------------------------ holidays (centre settings)

export async function holidayAction(fd: FormData) {
  const user = await requireCenterPerm("center.settings");
  const center = await currentCenter(user);
  let done = "holiday_error";
  if (center) {
    const op = fd.get("op");
    if (op === "add") {
      const p = z.object({ day: realDate("تاريخ غير صحيح"), title: cleanText(2, 80, "اكتب اسم الإجازة") }).safeParse(Object.fromEntries(fd));
      if (p.success) {
        try {
          await tx(async (c) => {
            await c.query(`INSERT INTO center_holidays (center_id, day, title, created_by) VALUES ($1,$2,$3,$4)`, [center.id, p.data.day, p.data.title, user.id]);
            await audit("center.holiday.add", "center", center.id, user.id, { day: p.data.day }, c);
          });
          done = "holiday_added";
        } catch (e) { if (!(e instanceof Error && /duplicate|unique/i.test(e.message))) throw e; done = "holiday_dup"; }
      }
    } else if (op === "cancel" && uuid.safeParse(fd.get("id")).success) {
      const r = await one(`UPDATE center_holidays SET cancelled_at = now(), cancelled_by = $3 WHERE id = $1 AND center_id = $2 AND cancelled_at IS NULL RETURNING id`,
        [fd.get("id"), center.id, user.id]);
      if (r) { await audit("center.holiday.cancel", "center", center.id, user.id, { id: fd.get("id") }); done = "holiday_cancelled"; }
    }
  }
  revalidatePath("/center/attendance");
  redirect(`/center/attendance?done=${done}`);
}
