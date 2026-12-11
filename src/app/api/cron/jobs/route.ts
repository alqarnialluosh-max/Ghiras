import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { sallaAppConfigured } from "@/lib/salla-api";
import { syncRecentOrders } from "@/lib/salla-orders";
import { retryPendingMeetings } from "@/lib/teams";
import { dispatchOutbox, emailConfigured, queueReminders } from "@/lib/email";
import { processOverdueRequests } from "@/lib/requests";
import { autoEscalateTickets } from "@/lib/tickets";
import { processRenewals } from "@/lib/renewals";
import { pruneRateLimits } from "@/lib/rate-limit";
import { runAutoAbsence } from "@/lib/center-attendance";

export const dynamic = "force-dynamic";

/** Background jobs: Salla order sync, Teams meeting retries, session reminders, email outbox. Called by instrumentation.ts over localhost. */
export async function POST(req: Request) {
  const key = req.headers.get("x-cron-key") ?? "";
  const expected = process.env.HASH_SECRET ?? "";
  if (!key || !expected || !safeEqual(key, expected)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const out: Record<string, unknown> = {};
  if (sallaAppConfigured() && process.env.SALLA_SYNC_DISABLED !== "true") out.salla = await syncRecentOrders().catch((e) => ({ error: String(e) }));
  out.meetings = await retryPendingMeetings().catch((e) => ({ error: String(e) }));
  out.requests = await processOverdueRequests().catch((e) => ({ error: String(e) }));
  out.tickets = await autoEscalateTickets().catch((e) => ({ error: String(e) }));
  out.renewals = await processRenewals().catch((e) => ({ error: String(e) }));
  out.rateLimitsPruned = await pruneRateLimits().catch((e) => ({ error: String(e) }));
  out.centerAbsence = await runAutoAbsence().catch((e) => ({ error: String(e) }));
  if (emailConfigured()) out.reminders = await queueReminders().catch((e) => ({ error: String(e) }));
  out.email = await dispatchOutbox(50).catch((e) => ({ error: String(e) }));
  return NextResponse.json(out);
}
