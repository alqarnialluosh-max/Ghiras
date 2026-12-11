"use server";
import { CenterError } from "@/lib/center";
import { replyToNotice } from "@/lib/center-attendance";
import { optLines } from "@/lib/center-validation";
import { rateLimit } from "@/lib/rate-limit";
import { ipHash } from "@/lib/request";
import type { ActionState } from "@/lib/validation";

export async function replyAbsenceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  if (!(await rateLimit(`absence-post:${await ipHash()}`, 10, 600))) return { error: "محاولات كثيرة. حاول بعد قليل." };
  const token = String(fd.get("token") ?? "");
  const kind = String(fd.get("kind") ?? "");
  const text = optLines(300).safeParse(fd.get("text") ?? "");
  if (!text.success) return { error: "التفاصيل 300 حرف كحد أقصى." };
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return { error: "الرابط غير صالح." };
  try {
    await replyToNotice(token, kind, text.data);
  } catch (e) {
    if (e instanceof CenterError) return { error: e.message };
    throw e;
  }
  return { ok: "وصلنا ردك، شكراً لك." };
}
