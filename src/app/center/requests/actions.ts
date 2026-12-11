"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { CenterError, currentCenter } from "@/lib/center";
import { decideDevice, decideLeave } from "@/lib/center-staff-time";
import { optClean } from "@/lib/center-validation";
import { kickOutbox } from "@/lib/email";

const note = (fd: FormData) => optClean(300).parse(fd.get("note") ?? "");

export async function decideLeaveAction(op: string, fd: FormData) {
  const user = await requireCenterPerm("center.leave.decide");
  const center = await currentCenter(user);
  let done = op === "approve" ? "leave_approved" : "leave_rejected";
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    if (op !== "approve" && op !== "reject") throw new CenterError("إجراء غير معروف.");
    await decideLeave(user, center.id, String(fd.get("id") ?? ""), op === "approve", note(fd));
    await kickOutbox();
  } catch (e) { if (!(e instanceof CenterError)) throw e; done = `err&msg=${encodeURIComponent(e.message)}`; }
  revalidatePath("/center/requests");
  redirect(`/center/requests?done=${done}`);
}

export async function decideDeviceAction(op: string, fd: FormData) {
  const user = await requireCenterPerm("center.staff.manage");
  const center = await currentCenter(user);
  let done = `device_${op}`;
  try {
    if (!center) throw new CenterError("لا يوجد مركز.");
    if (op !== "approve" && op !== "reject" && op !== "revoke") throw new CenterError("إجراء غير معروف.");
    await decideDevice(user, center.id, String(fd.get("id") ?? ""), op, note(fd));
    await kickOutbox();
  } catch (e) { if (!(e instanceof CenterError)) throw e; done = `err&msg=${encodeURIComponent(e.message)}`; }
  revalidatePath("/center/requests");
  redirect(`/center/requests?done=${done}`);
}
