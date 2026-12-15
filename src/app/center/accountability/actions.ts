"use server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireCenterPerm, requireCenterPermOpen } from "@/lib/auth";
import { CenterError, currentCenter } from "@/lib/center";
import { answerCase, appealCase, decideAppeal, decideCase, decidePoints, openCase, proposePoints, receiveDecision, recordRefusedReceipt, setRelated, withdrawCase } from "@/lib/center-accountability";
import { cleanText, optClean, optLines, realDate } from "@/lib/center-validation";
import type { Penalty } from "@/data/types";

const SAFE = /^\/center\/(record|accountability(\/[0-9a-f-]{36})?)$/;
type Ctx = { center: NonNullable<Awaited<ReturnType<typeof currentCenter>>>; user: Awaited<ReturnType<typeof requireCenterPerm>> };
async function run(fd: FormData, done: string, fn: (x: Ctx) => Promise<unknown>, ...perm: Parameters<typeof requireCenterPerm>) {
  return runAs(await requireCenterPerm(...perm), fd, done, fn);
}
/** Her answer, receipt and appeal stay open even while she owes a policy acknowledgement: her right of defence. */
async function runOpen(fd: FormData, done: string, fn: (x: Ctx) => Promise<unknown>) {
  return runAs(await requireCenterPermOpen(), fd, done, fn);
}
async function runAs(user: Ctx["user"], fd: FormData, done: string, fn: (x: Ctx) => Promise<unknown>) {
  const center = await currentCenter(user);
  const back = String(fd.get("back") ?? "");
  let err: string | null = null;
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    await fn({ center, user });
  } catch (e) {
    if (!(e instanceof CenterError)) throw e;
    err = e.message;
  }
  if (err) (await cookies()).set("ghiras_flash", JSON.stringify({ m: err.slice(0, 200), l: null }),
    { httpOnly: true, sameSite: "strict", path: "/center", maxAge: 60, secure: process.env.NODE_ENV === "production" });
  revalidatePath("/center", "layout");
  redirect(`${SAFE.test(back) ? back : "/center/record"}?done=${err ? "err" : done}`);
}
const text = (min: number, max: number, v: FormDataEntryValue | null, msg: string) => {
  const r = optLines(max).safeParse(v ?? "");
  if (!r.success || !r.data || (r.data.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < min) throw new CenterError(msg);
  return r.data;
};

export async function openCaseAction(fd: FormData) {
  return run(fd, "opened", async ({ center, user }) => {
    const inc = realDate("x").safeParse(fd.get("incident_on")); const det = realDate("x").safeParse(fd.get("detected_on"));
    if (!inc.success || !det.success) throw new CenterError("تاريخا الواقعة والاكتشاف مطلوبان.");
    await openCase(user, center, { staffId: String(fd.get("staff_id") ?? ""), typeId: String(fd.get("type_id") ?? ""), incident_on: inc.data, detected_on: det.data,
      details: text(15, 2000, fd.get("details"), "اكتب الواقعة بدقة: ماذا حدث ومتى وأين والدليل (15 حرفاً على الأقل).") });
  }, "center.accountability");
}
export async function answerAction(fd: FormData) {
  return runOpen(fd, "answered", async ({ center, user }) => {
    await answerCase(user, center, String(fd.get("case_id") ?? ""), text(5, 2000, fd.get("answer"), "اكتبي ردّك (5 أحرف على الأقل)."));
  });
}
export async function decideCaseAction(fd: FormData) {
  return run(fd, "decided", async ({ center, user }) => {
    const decision = fd.get("decision") === "no_violation" ? "no_violation" : "penalty";
    const days = fd.get("days") ? Number(fd.get("days")) : undefined;
    await decideCase(user, center, String(fd.get("case_id") ?? ""), { decision, kind: (fd.get("kind") || undefined) as Penalty["kind"] | undefined, days,
      reason: text(10, 2000, fd.get("reason"), "اكتب أسباب القرار (10 أحرف على الأقل).") });
  }, "center.accountability");
}
export async function withdrawAction(fd: FormData) {
  return run(fd, "withdrawn", async ({ center, user }) => { await withdrawCase(user, center, String(fd.get("case_id") ?? "")); }, "center.accountability");
}
export async function receiptAction(fd: FormData) {
  return runOpen(fd, "received", async ({ center, user }) => { await receiveDecision(user, center, String(fd.get("case_id") ?? "")); });
}
export async function refusedReceiptAction(fd: FormData) {
  return run(fd, "receipt_refused", async ({ center, user }) => { await recordRefusedReceipt(user, center, String(fd.get("case_id") ?? "")); }, "center.accountability");
}
export async function appealAction(fd: FormData) {
  return runOpen(fd, "appealed", async ({ center, user }) => {
    await appealCase(user, center, String(fd.get("case_id") ?? ""), text(10, 2000, fd.get("appeal"), "اكتبي أسباب تظلمك (10 أحرف على الأقل)."));
  });
}
export async function appealDecisionAction(fd: FormData) {
  return run(fd, "appeal_decided", async ({ center, user }) => {
    const result = String(fd.get("result")) as "upheld" | "changed" | "cancelled";
    if (!["upheld", "changed", "cancelled"].includes(result)) throw new CenterError("اختر نتيجة التظلم.");
    await decideAppeal(user, center, String(fd.get("case_id") ?? ""), { result, kind: (fd.get("kind") || undefined) as Penalty["kind"] | undefined,
      days: fd.get("days") ? Number(fd.get("days")) : undefined, reason: text(10, 2000, fd.get("reason"), "اكتب أسباب البت في التظلم.") });
  });
}
export async function proposePointsAction(fd: FormData) {
  return run(fd, "points_proposed", async ({ center, user }) => {
    const day = realDate("x").safeParse(fd.get("happened_on"));
    const note = cleanText(3, 500, "x").safeParse(fd.get("note") ?? "");
    if (!day.success || !note.success) throw new CenterError("اكتب التاريخ وما الذي فعلته (3 أحرف على الأقل).");
    await proposePoints(user, center, { staffId: String(fd.get("staff_id") ?? ""), typeId: String(fd.get("type_id") ?? ""), happened_on: day.data, note: note.data });
  }, "center.accountability");
}
export async function decidePointsAction(approve: boolean, fd: FormData) {
  return run(fd, approve ? "points_approved" : "points_rejected", async ({ center, user }) => {
    const note = optClean(300).safeParse(fd.get("note") ?? "");
    await decidePoints(user, center, String(fd.get("points_id") ?? ""), approve, note.success ? note.data : null);
  }, "center.accountability");
}
export async function relatedAction(fd: FormData) {
  return run(fd, "related_saved", async ({ center, user }) => {
    await setRelated(user, center, String(fd.get("staff_id") ?? ""), fd.get("related") === "yes");
  });
}
