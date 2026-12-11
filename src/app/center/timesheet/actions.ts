"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireCenterPerm } from "@/lib/auth";
import { CenterError, currentCenter } from "@/lib/center";
import { correctShift } from "@/lib/center-staff-time";
import { cleanText, realDate } from "@/lib/center-validation";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Corrections by the administration — each needs a reason and is kept with who made it. */
export async function correctionAction(op: string, fd: FormData) {
  const user = await requireCenterPerm("center.attendance.staff");
  const center = await currentCenter(user);
  const back = `/center/timesheet?month=${encodeURIComponent(String(fd.get("month") ?? ""))}&staff=${encodeURIComponent(String(fd.get("staff") ?? ""))}`;
  const done = "fixed";
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    const reason = cleanText(3, 300, "x").safeParse(fd.get("reason") ?? "");
    if (!reason.success) throw new CenterError("اكتبي سبب التصحيح (3 أحرف على الأقل).", "reason");
    if (op === "add") {
      const p = z.object({ staff: z.string().uuid(), day: realDate("x"), in_time: time, out_time: time.or(z.literal("")) }).safeParse(Object.fromEntries(fd));
      if (!p.success) throw new CenterError("راجعي اليوم والأوقات.", "input");
      await correctShift(user, center, { op: "add", staffId: p.data.staff, day: p.data.day, inTime: p.data.in_time, outTime: p.data.out_time || null, reason: reason.data });
    } else if (op === "out") {
      const p = z.object({ shift: z.string().uuid(), out_time: time }).safeParse(Object.fromEntries(fd));
      if (!p.success) throw new CenterError("اختاري وقت الانصراف.", "input");
      await correctShift(user, center, { op: "out", shiftId: p.data.shift, outTime: p.data.out_time, reason: reason.data });
    } else if (op === "cancel") {
      const p = z.string().uuid().safeParse(fd.get("shift"));
      if (!p.success) throw new CenterError("دوام غير موجود.", "input");
      await correctShift(user, center, { op: "cancel", shiftId: p.data, reason: reason.data });
    } else throw new CenterError("إجراء غير معروف.", "input");
  } catch (e) {
    if (!(e instanceof CenterError)) throw e;
    redirect(`${back}&done=err&msg=${encodeURIComponent(e.message)}`);
  }
  revalidatePath("/center/timesheet");
  redirect(`${back}&done=${done}`);
}
