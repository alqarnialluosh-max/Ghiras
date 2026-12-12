"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCenterPerm } from "@/lib/auth";
import { CenterError } from "@/lib/center";
import { setPreregStatus } from "@/lib/center-prereg";
import { optClean } from "@/lib/center-validation";

export async function preregStatusAction(status: string, fd: FormData) {
  const user = await requireCenterPerm("center.children.manage");
  let done = `status_${status}`;
  try {
    if (status !== "contacted" && status !== "declined" && status !== "new") throw new CenterError("إجراء غير معروف.");
    const note = optClean(300).safeParse(fd.get("note") ?? "");
    if (!note.success) throw new CenterError("الملاحظة 300 حرف كحد أقصى.");
    await setPreregStatus(user, String(fd.get("id") ?? ""), status, note.data);
  } catch (e) { if (!(e instanceof CenterError)) throw e; done = "err"; }
  revalidatePath("/center/registrations");
  redirect(`/center/registrations?done=${done}`);
}
