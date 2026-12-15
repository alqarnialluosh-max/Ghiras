"use server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireCenterPerm } from "@/lib/auth";
import { CenterError, currentCenter } from "@/lib/center";
import { addGoal, decideGoal, retireTemplate, saveTemplate, submitEvidence } from "@/lib/center-staff-dev";
import { cleanText, optClean, optLines, realDate } from "@/lib/center-validation";

const SAFE = /^\/center\/(plan|staff\/development(\/plans)?|staff\/[0-9a-f-]{36}\/plan)$/;
async function go(back: string, done: string, err?: string): Promise<never> {
  if (err) (await cookies()).set("ghiras_flash", JSON.stringify({ m: err.slice(0, 200), l: null }),
    { httpOnly: true, sameSite: "strict", path: "/center", maxAge: 60, secure: process.env.NODE_ENV === "production" });
  redirect(`${SAFE.test(back) ? back : "/center/plan"}?done=${err ? "err" : done}`);
}
async function run(fd: FormData, done: string, fn: (center: NonNullable<Awaited<ReturnType<typeof currentCenter>>>, user: Awaited<ReturnType<typeof requireCenterPerm>>) => Promise<void>, ...perm: Parameters<typeof requireCenterPerm>) {
  const user = await requireCenterPerm(...perm);
  const center = await currentCenter(user);
  const back = String(fd.get("back") ?? "");
  let err: string | undefined;
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    await fn(center, user);
  } catch (e) {
    if (!(e instanceof CenterError)) throw e;
    err = e.message;
  }
  revalidatePath("/center", "layout");
  await go(back, done, err);
}

export async function evidenceAction(fd: FormData) {
  return run(fd, "submitted", async (center, user) => {
    const ev = optLines(1000).safeParse(fd.get("evidence") ?? "");
    if (!ev.success || !ev.data || ev.data.length < 5) throw new CenterError("اكتبي الدليل: اسم الدورة والجهة ورقم الشهادة أو رابطها (5 أحرف على الأقل).");
    await submitEvidence(user, center, String(fd.get("goal_id") ?? ""), ev.data);
  });
}

export async function decideAction(decision: "achieve" | "return" | "waive", fd: FormData) {
  return run(fd, decision === "achieve" ? "achieved" : decision === "return" ? "returned" : "waived", async (center, user) => {
    const note = optClean(500).safeParse(fd.get("note") ?? "");
    if (!note.success) throw new CenterError("الملاحظة 500 حرف كحد أقصى.");
    await decideGoal(user, center, String(fd.get("goal_id") ?? ""), decision, note.data);
  }, "center.staff.view");
}

export async function addGoalAction(fd: FormData) {
  return run(fd, "added", async (center, user) => {
    const title = cleanText(3, 200, "x").safeParse(fd.get("title") ?? "");
    const evidence = cleanText(3, 300, "x").safeParse(fd.get("evidence") ?? "");
    const provider = optClean(200).safeParse(fd.get("provider") ?? "");
    const due = realDate("x").safeParse(fd.get("due_on"));
    if (!title.success || !evidence.success || !provider.success || !due.success) throw new CenterError("راجع العنوان والدليل المطلوب والموعد.");
    await addGoal(user, center, String(fd.get("staff_id") ?? ""), { title: title.data, kind: String(fd.get("kind")), method: String(fd.get("method")),
      provider: provider.data, evidence: evidence.data, due_on: due.data });
  }, "center.staff.view");
}

export async function templateAction(fd: FormData) {
  return run(fd, "template_saved", async (center, user) => {
    const p = z.object({ months: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().max(36)) }).safeParse(Object.fromEntries(fd));
    const title = cleanText(3, 200, "x").safeParse(fd.get("title") ?? "");
    const evidence = cleanText(3, 300, "x").safeParse(fd.get("evidence") ?? "");
    const provider = optClean(200).safeParse(fd.get("provider") ?? "");
    if (!p.success || !title.success || !evidence.success || !provider.success) throw new CenterError("راجع العنوان والمدة والدليل المطلوب.");
    await saveTemplate(user, center, { role: String(fd.get("role")), title: title.data, kind: String(fd.get("kind")), method: String(fd.get("method")),
      provider: provider.data, months: p.data.months, evidence: evidence.data, mandatory: fd.get("mandatory") === "yes" });
  });
}

export async function retireTemplateAction(fd: FormData) {
  return run(fd, "template_retired", async (center, user) => { await retireTemplate(user, center, String(fd.get("template_id") ?? "")); });
}
