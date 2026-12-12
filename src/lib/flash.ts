import "server-only";
import { cookies } from "next/headers";

/** The one-minute message a centre form left for the page it returned to (see center/development/actions.ts). */
export async function readFlash(): Promise<{ m: string | null; l: string | null }> {
  try {
    const v = JSON.parse((await cookies()).get("ghiras_flash")?.value ?? "{}");
    return { m: typeof v.m === "string" ? v.m.slice(0, 200) : null, l: typeof v.l === "string" && v.l.startsWith("http") ? v.l : null };
  } catch { return { m: null, l: null }; }
}
