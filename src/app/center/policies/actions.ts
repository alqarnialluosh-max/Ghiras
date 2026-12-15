"use server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireCenterPerm, requireCenterPermOpen } from "@/lib/auth";
import { CenterError, currentCenter } from "@/lib/center";
import { acknowledge, archivePolicy, createPolicy, newVersion, refuse } from "@/lib/center-policies";
import { cleanText, optLines, realDate } from "@/lib/center-validation";
import { ipHash, userAgent } from "@/lib/request";

const CODE = /^GH-(PUB|PAR|INT|ROL)-[A-Z]{2,4}-\d{3}$/;
async function flash(msg: string) {
  (await cookies()).set("ghiras_flash", JSON.stringify({ m: msg.slice(0, 200), l: null }),
    { httpOnly: true, sameSite: "strict", path: "/center", maxAge: 60, secure: process.env.NODE_ENV === "production" });
}
async function fail(to: string, e: unknown): Promise<never> {
  if (!(e instanceof CenterError)) throw e;
  await flash(e.message);
  redirect(`${to}${to.includes("?") ? "&" : "?"}done=err`);
}
const body = (v: FormDataEntryValue | null) => String(v ?? "").replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();

export async function ackAction(fd: FormData) {
  const user = await requireCenterPermOpen();
  const center = await currentCenter(user);
  const code = String(fd.get("code") ?? ""); const to = CODE.test(code) ? `/center/policies/${code}` : "/center/policies";
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    if (fd.get("confirm") !== "yes") throw new CenterError("أكّدي أنك قرأتِ السياسة وفهمتِها.");
    await acknowledge(user, center, String(fd.get("version_id") ?? ""), { ip: await ipHash(), ua: await userAgent() });
  } catch (e) { await fail(to, e); }
  revalidatePath("/center", "layout");
  redirect("/center/policies?done=acked");
}

export async function refuseAction(fd: FormData) {
  const user = await requireCenterPermOpen();
  const center = await currentCenter(user);
  const code = String(fd.get("code") ?? ""); const to = CODE.test(code) ? `/center/policies/${code}` : "/center/policies";
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    const reason = cleanText(10, 500, "x").safeParse(fd.get("reason") ?? "");
    if (!reason.success) throw new CenterError("اكتبي سبب عدم الإقرار (10 أحرف على الأقل).");
    await refuse(user, center, String(fd.get("version_id") ?? ""), reason.data);
  } catch (e) { await fail(to, e); }
  redirect(`${to}?done=refused`);
}

const Meta = z.object({
  title: z.string().trim().min(3).max(120), department: z.string().regex(/^[A-Z]{2,4}$/),
  owner_title: z.string().trim().min(2).max(60), effective_on: realDate("x"),
});

export async function createAction(fd: FormData) {
  const owner = await requireCenterPerm();
  const center = await currentCenter(owner);
  let code = "";
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    code = String(fd.get("code") ?? "").trim().toUpperCase();
    const m = Meta.safeParse(Object.fromEntries(fd));
    if (!m.success) throw new CenterError("راجع العنوان والقسم والمالك وتاريخ السريان.");
    const text = body(fd.get("body"));
    if (text.length < 20 || text.length > 60000) throw new CenterError("نص السياسة بين 20 و60000 حرف.");
    await createPolicy(owner, center, { code, ...m.data, roles: fd.getAll("roles").map(String), requires_ack: fd.get("requires_ack") === "yes", body: text });
  } catch (e) { await fail("/center/policies/new", e); }
  revalidatePath("/center", "layout");
  redirect(`/center/policies/${code}?done=created`);
}

export async function versionAction(fd: FormData) {
  const owner = await requireCenterPerm();
  const center = await currentCenter(owner);
  const code = String(fd.get("code") ?? "");
  if (!CODE.test(code)) redirect("/center/policies");
  let version = "";
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    const eff = realDate("x").safeParse(fd.get("effective_on"));
    const changes = optLines(500).safeParse(fd.get("changes") ?? "");
    const title = String(fd.get("title") ?? "").trim();
    if (!eff.success) throw new CenterError("تاريخ السريان غير صحيح.");
    if (!changes.success || !changes.data) throw new CenterError("اكتب ملخص التغييرات (500 حرف كحد أقصى).");
    if (title && (title.length < 3 || title.length > 120)) throw new CenterError("العنوان بين 3 و120 حرفاً.");
    const text = body(fd.get("body"));
    if (text.length < 20 || text.length > 60000) throw new CenterError("نص السياسة بين 20 و60000 حرف.");
    version = await newVersion(owner, center, code, { body: text, major: fd.get("major") === "yes", changes: changes.data, effective_on: eff.data, title: title || undefined });
  } catch (e) { await fail(`/center/policies/${code}/edit`, e); }
  revalidatePath("/center", "layout");
  redirect(`/center/policies/${code}?done=version&v=${version}`);
}

export async function archiveAction(fd: FormData) {
  const owner = await requireCenterPerm();
  const center = await currentCenter(owner);
  const code = String(fd.get("code") ?? "");
  try {
    if (!center || !CODE.test(code)) throw new CenterError("السياسة غير موجودة.");
    await archivePolicy(owner, center, code);
  } catch (e) { await fail(`/center/policies/${CODE.test(code) ? code : ""}`, e); }
  revalidatePath("/center", "layout");
  redirect("/center/policies?done=archived");
}

/** The owner adopts the founder's proposed policies (one, or all that need no further verification). */
export async function adoptAction(fd: FormData) {
  const owner = await requireCenterPerm();
  const center = await currentCenter(owner);
  const { PROPOSED_POLICIES } = await import("@/data/center-policies");
  const which = String(fd.get("code") ?? "");
  let n = 0;
  try {
    if (!center || owner.role !== "admin") throw new CenterError("اعتماد السياسات للمالك.");
    const eff = realDate("x").safeParse(fd.get("effective_on"));
    if (!eff.success) throw new CenterError("تاريخ السريان غير صحيح.");
    const list = which === "all" ? PROPOSED_POLICIES.filter((p) => !p.needs_verification) : PROPOSED_POLICIES.filter((p) => p.code === which);
    if (!list.length) throw new CenterError("السياسة غير موجودة.");
    for (const p of list) {
      try {
        await createPolicy(owner, center, { code: p.code, title: p.title, department: p.department, roles: p.roles, requires_ack: p.requires_ack,
          owner_title: p.owner_title, body: p.body, effective_on: eff.data });
        n++;
      } catch (e) {
        if (!(e instanceof CenterError) || !/يوجد سياسة بهذا الرمز/.test(e.message)) throw e;   // already adopted: skip
      }
    }
  } catch (e) { await fail("/center/policies/proposed", e); }
  revalidatePath("/center", "layout");
  redirect(`/center/policies/proposed?done=adopted&n=${n}`);
}
