import "server-only";
import { cookies } from "next/headers";
import type { PoolClient } from "pg";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { CenterError, currentCenter, isUuid, myEmployment, type Center } from "./center";
import { isWorkday, periodAt, periodBounds, type Period } from "./center-attendance";
import { decrypt, encrypt, hmac, randomToken, safeEqual, sha256 } from "./crypto";
import { one, q, tx } from "./db";
import { enqueue, enqueueAdmin } from "./email";
import { absUrl } from "./email-templates";
import { env } from "./env";
import { canCenter, centerPermissionsOf, isCenterRole } from "./permissions";
import { userAgent } from "./request";
import { addDaysKey, riyadhDateKey, riyadhParts, riyadhToUtc, weekdayOfKey } from "./time";

/** Who may act on this employee's record: the owner, or someone whose permissions cover hers — never on her own. */
type Target = { user_id: string; staff_role: string; permissions: string[] | null };
export function oversees(actor: SessionUser, t: Target) {
  try { assertOversees(actor, t, "x"); return true; } catch { return false; }
}
function assertOversees(actor: SessionUser, t: Target, what: string) {
  if (actor.role === "admin") return;
  if (actor.id === t.user_id) throw new CenterError(`لا يمكنك ${what} لنفسك؛ يتولى ذلك غيرك.`, "self");
  if (t.staff_role === "center_manager") throw new CenterError(`${what} للمديرة يتولاها المالك.`, "owner_only");
  const theirs = isCenterRole(t.staff_role) ? centerPermissionsOf({ role: "staff", staff_role: t.staff_role, permissions: t.permissions }) : [];
  const mine = centerPermissionsOf(actor) as string[];
  // strictly wider: two people with the same permissions don't oversee each other
  if (!theirs.every((p) => mine.includes(p)) || mine.length <= theirs.length) throw new CenterError(`صلاحيات هذه الموظفة ليست أضيق من صلاحياتك؛ ${what} للمالك.`, "owner_only");
}

/** Arabic counting: 1 دقيقة · 2 دقيقتان · 3–10 دقائق · 11+ دقيقة (same for days). */
export function countLabel(n: number, one: string, two: string, few: string, many: string) {
  const a = Math.abs(n);
  return a === 1 ? one : a === 2 ? two : a >= 3 && a <= 10 ? `${n} ${few}` : `${n} ${many}`;
}
export const minutesAr = (n: number) => countLabel(n, "دقيقة واحدة", "دقيقتان", "دقائق", "دقيقة");
export const daysAr = (n: number) => countLabel(n, "يوم واحد", "يومان", "أيام", "يوماً");

// =================================================================== approved devices

export const DEVICE_COOKIE = "ghiras_dev";
export const AUTO_DEVICES = 2;          // main phone + laptop
const MAX_PENDING_DEVICES = 3;

export function deviceLabel(ua: string | null) {
  const u = ua ?? "";
  const os = /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows"
    : /Macintosh|Mac OS X/.test(u) ? "Mac" : /CrOS/.test(u) ? "Chromebook" : /Linux/.test(u) ? "Linux" : "جهاز";
  const br = /Edg\//.test(u) ? "Edge" : /SamsungBrowser/.test(u) ? "Samsung" : /OPR\//.test(u) ? "Opera" : /CriOS|Chrome\//.test(u) ? "Chrome"
    : /FxiOS|Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "متصفح";
  return `${os} · ${br}`;
}

/**
 * Centre staff log in only from an approved device. Runs at login after the password is verified (so strangers can't
 * file requests). The first two devices are approved on first use; any other device becomes a request to the administration.
 */
export async function deviceGate(userId: string, fullName: string): Promise<{ ok: true; deviceId: string } | { ok: false; message: string }> {
  const jar = await cookies();
  let raw = jar.get(DEVICE_COOKIE)?.value;
  if (!raw || !/^[A-Za-z0-9_-]{40,50}$/.test(raw)) {
    raw = randomToken(32);
    jar.set(DEVICE_COOKIE, raw, { httpOnly: true, secure: env.isProd, sameSite: "lax", path: "/", maxAge: 400 * 86400 });
  }
  const hash = sha256(raw);
  const label = deviceLabel(await userAgent());
  return tx(async (c) => {
    await c.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [userId]);   // one login decision at a time per person
    const { rows } = await c.query<{ id: string; status: string; number: string }>(
      `SELECT id, status, number::text FROM center_staff_devices WHERE user_id = $1 AND device_hash = $2`, [userId, hash]);
    const d = rows[0];
    if (d?.status === "approved") {
      await c.query(`UPDATE center_staff_devices SET last_seen_at = now() WHERE id = $1`, [d.id]);
      return { ok: true as const, deviceId: d.id };
    }
    if (d?.status === "pending") return { ok: false as const, message: `هذا الجهاز بانتظار اعتماد الإدارة (طلب رقم ${d.number}). ادخلي منه بعد الاعتماد، أو من جهازك المعتمد.` };
    if (d?.status === "rejected") return { ok: false as const, message: "رُفض طلب اعتماد هذا الجهاز. ادخلي من جهازك المعتمد أو تواصلي مع الإدارة." };
    if (d?.status === "revoked") return { ok: false as const, message: "أُوقف هذا الجهاز لحسابك. ادخلي من جهازك المعتمد أو تواصلي مع الإدارة." };
    const counts = await c.query<{ approved: number; pending: number }>(
      `SELECT count(*) FILTER (WHERE status = 'approved')::int AS approved,
              count(*) FILTER (WHERE status = 'pending' OR (status = 'rejected' AND decided_at > now() - interval '1 day'))::int AS pending
         FROM center_staff_devices WHERE user_id = $1`, [userId]);
    const { approved, pending } = counts.rows[0];
    // the first two devices ever used are taken as the main phone and laptop
    const everUsed = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM center_staff_devices WHERE user_id = $1`, [userId]);
    if (approved < AUTO_DEVICES && everUsed.rows[0].n < AUTO_DEVICES) {
      const ins = await c.query<{ id: string }>(
        `INSERT INTO center_staff_devices (user_id, device_hash, label, status, auto_approved, last_seen_at) VALUES ($1,$2,$3,'approved', true, now()) RETURNING id`,
        [userId, hash, label]);
      await audit("center.device.auto_approved", "user", userId, userId, { device: ins.rows[0].id, label }, c);
      return { ok: true as const, deviceId: ins.rows[0].id };
    }
    if (pending >= MAX_PENDING_DEVICES) return { ok: false as const, message: "لديك طلبات أجهزة كثيرة بانتظار الإدارة. ادخلي من جهازك المعتمد." };
    const ins = await c.query<{ id: string; number: string }>(
      `INSERT INTO center_staff_devices (user_id, device_hash, label, status) VALUES ($1,$2,$3,'pending') RETURNING id, number::text`, [userId, hash, label]);
    await enqueueAdmin(c, "center_request", { kind: "اعتماد جهاز", who: fullName, detail: label, link: absUrl("/center/requests") }, `center_device:${ins.rows[0].id}`);
    await audit("center.device.requested", "user", userId, userId, { device: ins.rows[0].id, label }, c);
    return { ok: false as const, message: `هذا جهاز جديد على حسابك، فأرسلنا طلب اعتماده للإدارة (رقم ${ins.rows[0].number}). ادخلي منه بعد الاعتماد، أو من جهازك المعتمد.` };
  });
}

export type DeviceRow = { id: string; number: string; user_id: string; full_name: string; label: string; status: string; auto_approved: boolean;
  requested_at: Date; decided_at: Date | null; decided_by_name: string | null; last_seen_at: Date | null; staff_role: string; permissions: string[] | null };

export async function listDevices(centerId: string, opts: { userId?: string; pending?: boolean } = {}) {
  const params: unknown[] = [centerId];
  let where = "";
  if (opts.userId) { params.push(opts.userId); where += ` AND d.user_id = $${params.length}`; }
  if (opts.pending) where += ` AND d.status = 'pending'`;
  return q<DeviceRow>(
    `SELECT d.id, d.number::text, d.user_id, u.full_name, d.label, d.status, d.auto_approved, d.requested_at, d.decided_at,
            du.full_name AS decided_by_name, d.last_seen_at, u.staff_role, u.permissions
       FROM center_staff_devices d JOIN users u ON u.id = d.user_id
       JOIN center_staff cs ON cs.user_id = d.user_id AND cs.center_id = $1 AND cs.ended_on IS NULL
       LEFT JOIN users du ON du.id = d.decided_by
      WHERE true ${where} ORDER BY d.status = 'pending' DESC, d.requested_at DESC LIMIT 200`, params);
}

export async function decideDevice(actor: SessionUser, centerId: string, deviceId: string, op: "approve" | "reject" | "revoke", note: string | null) {
  if (!canCenter(actor, "center.staff.manage")) throw new CenterError("اعتماد الأجهزة لمن يدير الموظفات.");
  if (!isUuid(deviceId)) throw new CenterError("طلب غير موجود.");
  return tx(async (c) => {
    const { rows } = await c.query<Target & { status: string; full_name: string; email: string; label: string }>(
      `SELECT d.status, d.user_id, d.label, u.staff_role, u.permissions, u.full_name, u.email FROM center_staff_devices d JOIN users u ON u.id = d.user_id
         JOIN center_staff cs ON cs.user_id = d.user_id AND cs.center_id = $2 AND cs.ended_on IS NULL
        WHERE d.id = $1 FOR UPDATE OF d`, [deviceId, centerId]);
    const d = rows[0];
    if (!d) throw new CenterError("طلب غير موجود.");
    assertOversees(actor, d, "اعتماد الأجهزة");
    const allowed = op === "approve" ? ["pending", "revoked"] : op === "reject" ? ["pending"] : ["approved"];
    if (!allowed.includes(d.status)) throw new CenterError("تغيّرت حالة هذا الجهاز. حدّثي الصفحة.", "stale");
    const status = op === "approve" ? "approved" : op === "reject" ? "rejected" : "revoked";
    await c.query(`UPDATE center_staff_devices SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1`,
      [deviceId, status, actor.id, note]);
    if (op === "revoke") await c.query(`UPDATE auth_sessions SET revoked_at = now() WHERE device_id = $1 AND revoked_at IS NULL`, [deviceId]);
    await audit(`center.device.${op}`, "user", d.user_id, actor.id, { device: deviceId }, c);
    if (op !== "revoke") {
      await enqueue(c, { to: d.email, template: "center_request_decision", dedupeKey: `center_device_decision:${deviceId}:${status}`, params: {
        name: d.full_name.split(" ")[0], kind: `اعتماد الجهاز (${d.label})`, decision: op === "approve" ? "اعتُمد" : "رُفض",
        note_enc: encrypt(note ?? "")!, link: absUrl("/login") } });
    }
  });
}

/** The session's device must still be approved (checked on every centre page). */
export async function sessionDeviceOk(user: SessionUser) {
  const r = await one(`SELECT 1 FROM auth_sessions s JOIN center_staff_devices d ON d.id = s.device_id
                        WHERE s.id = $1 AND d.user_id = $2 AND d.status = 'approved'`, [user.session_id, user.id]);
  return !!r;
}

// =================================================================== the reception's rotating code (proof of presence)

/**
 * A screen at the reception shows a QR code that changes every 30 seconds. Checking in or out needs it (with the zone),
 * so a faked phone location alone is not enough: she must stand in front of that screen. A code is accepted for one minute.
 */
const KIOSK_SLOT_MS = 30_000;
const kioskAt = (centerId: string, slot: number) => Buffer.from(hmac(`kiosk:${centerId}:${slot}`), "hex").toString("base64url").slice(0, 16);
export function kioskCode(centerId: string, at = Date.now()) {
  const slot = Math.floor(at / KIOSK_SLOT_MS);
  return { code: kioskAt(centerId, slot), expiresIn: (slot + 1) * KIOSK_SLOT_MS - at };
}
export function kioskCodeOk(centerId: string, code: string | null | undefined) {
  if (!code || !/^[A-Za-z0-9_-]{16}$/.test(code)) return false;
  const slot = Math.floor(Date.now() / KIOSK_SLOT_MS);
  return [slot, slot - 1].some((s) => safeEqual(kioskAt(centerId, s), code));
}
/** The code inside whatever the phone read: the full link (…/center/me?c=CODE) or the bare code. */
export function kioskCodeFrom(raw: string) {
  const s = raw.trim().slice(0, 300);
  return s.match(/[?&]c=([A-Za-z0-9_-]{16})(?:&|$)/)?.[1] ?? (/^[A-Za-z0-9_-]{16}$/.test(s) ? s : null);
}

// =================================================================== zone + self check-in

export const MAX_ACCURACY_M = 100;     // a reading vaguer than this isn't trusted
const ACCURACY_SLACK_M = 30;           // allowance for GPS drift at the edge of the zone
const GRACE_MIN = 10;                  // minutes after the shift start before it counts as late
const OPEN_LIMIT_MS = 16 * 3600_000;   // a shift is open for at most 16 hours

export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000, rad = (x: number) => (x * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
}

export type Position = { lat: number; lng: number; accuracy: number };
export function zoneCheck(center: Center, p: Position) {
  if (center.lat === null || center.lng === null) return { ok: false as const, code: "no_zone", message: "لم يُحدَّد موقع المركز بعد. تحدّده الإدارة من إعدادات المركز." };
  if (![p.lat, p.lng, p.accuracy].every(Number.isFinite) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180 || p.accuracy < 0)
    return { ok: false as const, code: "bad_position", message: "تعذّر قراءة موقعك. فعّلي الموقع الدقيق وحاولي مرة أخرى." };
  const distance = distanceM(Number(center.lat), Number(center.lng), p.lat, p.lng);
  if (p.accuracy > MAX_ACCURACY_M) return { ok: false as const, code: "inaccurate", distance, message: "دقة الموقع ضعيفة. فعّلي «الموقع الدقيق» واخرجي لمكان مفتوح لحظة ثم حاولي." };
  if (distance > center.radius_m + Math.min(p.accuracy, ACCURACY_SLACK_M))
    return { ok: false as const, code: "outside", distance, message: `أنتِ خارج نطاق المركز (على بعد ${distance} م تقريباً). سجّلي من داخل المركز.` };
  return { ok: true as const, distance };
}

export type ShiftRow = { id: string; day: string; check_in_at: Date; check_out_at: Date | null; late_min: number; source: string;
  cancelled: boolean; in_distance_m: number | null; out_distance_m: number | null };

/** Everything the employee's own page needs. */
export async function myAttendance(user: SessionUser) {
  const emp = await myEmployment(user.id);
  if (!emp) return null;
  const center = await currentCenter(user);
  if (!center) return null;
  const today = riyadhDateKey(new Date());
  const [shifts, forgotten] = await Promise.all([
    q<ShiftRow>(`SELECT id, to_char(day,'YYYY-MM-DD') AS day, check_in_at, check_out_at, late_min, source, cancelled_at IS NOT NULL AS cancelled,
                        in_distance_m, out_distance_m
                   FROM center_staff_shifts WHERE staff_id = $1 AND day >= $2 ORDER BY check_in_at DESC LIMIT 40`, [emp.id, addDaysKey(today, -30)]),
    q<{ day: string }>(`SELECT to_char(day,'YYYY-MM-DD') AS day FROM center_staff_shifts
                         WHERE staff_id = $1 AND day < $2 AND check_out_at IS NULL AND cancelled_at IS NULL ORDER BY day DESC LIMIT 5`, [emp.id, today]),
  ]);
  const cutoff = Date.now() - OPEN_LIMIT_MS;
  const open = shifts.find((s) => !s.check_out_at && !s.cancelled && s.check_in_at.getTime() > cutoff) ?? null;
  // her latest check-out in the last 12 hours (an evening shift's check-out may fall on the next date)
  const lastOut = open ? null : shifts.filter((s) => s.check_out_at && !s.cancelled && s.check_out_at.getTime() > Date.now() - 12 * 3600_000)
    .sort((x, y) => y.check_out_at!.getTime() - x.check_out_at!.getTime())[0] ?? null;
  return { emp, center, today, shifts, open, lastOut, forgotten: forgotten.filter((f) => !open || f.day !== open.day) };
}

function shiftStart(center: Center, staffShift: string, now: Date): { period: Period; start: number } {
  const p: Period = staffShift === "morning" ? "morning" : staffShift === "evening" ? "evening" : periodAt(center, now);
  return { period: p, start: periodBounds(center, p).start };
}

/**
 * Minutes late — only for the first check-in of her period on a working day, measured from the shift start or, when an
 * approved permission (استئذان) covers the start, from the end of that permission.
 */
async function lateFor(c: PoolClient, center: Center, emp: { id: string; shift: string }, day: string, now: Date) {
  if (!(await isWorkday(center, day))) return 0;
  const { period, start } = shiftStart(center, emp.shift, now);
  const earlier = await c.query<{ check_in_at: Date }>(
    `SELECT check_in_at FROM center_staff_shifts WHERE staff_id = $1 AND day = $2 AND cancelled_at IS NULL`, [emp.id, day]);
  if (earlier.rows.some((r) => periodAt(center, r.check_in_at) === period)) return 0;
  const perm = await c.query<{ from_time: string; to_time: string }>(
    `SELECT to_char(from_time,'HH24:MI') AS from_time, to_char(to_time,'HH24:MI') AS to_time FROM center_leave_requests
      WHERE staff_id = $1 AND kind = 'permission' AND status = 'approved' AND from_day = $2`, [emp.id, day]);
  let from = start;
  for (const p of perm.rows) if (minutesOf(p.from_time) <= start + GRACE_MIN && minutesOf(p.to_time) > from) from = minutesOf(p.to_time);
  const late = riyadhParts(now).minutes - from;
  return late > GRACE_MIN ? late : 0;
}

/**
 * Self check-in / check-out from inside the zone, on an approved device. The server's clock is the record.
 * `intent` is what her screen said: a stale screen (e.g. she checked in on her laptop) never flips her state silently.
 */
export async function punch(user: SessionUser, pos: Position, intent: "in" | "out", code: string | null): Promise<{ kind: "in" | "out"; at: Date; late_min: number; distance: number | null }> {
  const emp = await one<{ id: string; center_id: string; shift: string; user_id: string }>(
    `SELECT cs.id, cs.center_id, cs.shift, cs.user_id FROM center_staff cs JOIN centers c ON c.id = cs.center_id
      WHERE cs.user_id = $1 AND cs.ended_on IS NULL AND c.archived_at IS NULL`, [user.id]);
  if (!emp) throw new CenterError("لا يوجد عمل فعّال لك في مركز.");
  const center = await currentCenter(user);
  if (!center || center.id !== emp.center_id) throw new CenterError("لا يوجد عمل فعّال لك في مركز.");
  const dev = await one<{ device_id: string }>(
    `SELECT s.device_id FROM auth_sessions s JOIN center_staff_devices d ON d.id = s.device_id
      WHERE s.id = $1 AND d.user_id = $2 AND d.status = 'approved'`, [user.session_id, user.id]);
  if (!dev) throw new CenterError("سجّلي الحضور من جهازك المعتمد.", "device");
  if (!kioskCodeOk(center.id, code)) throw new CenterError("امسحي رمز «شاشة التحضير» في الاستقبال (يتغير كل 30 ثانية).", "code");
  const z = zoneCheck(center, pos);
  const flags: string[] = [];
  // the reception code proves presence; a vague GPS indoors or a centre without a set location is accepted and marked
  if (!z.ok && (z.code === "inaccurate" || z.code === "no_zone")) flags.push(z.code === "inaccurate" ? "gps_weak" : "no_zone");
  else if (!z.ok) throw new CenterError(z.message, z.code);
  const distance = z.ok ? z.distance : null;
  const now = new Date();
  const day = riyadhDateKey(now);
  const acc = Math.round(pos.accuracy);
  const fix = sha256(`${user.id}:${pos.lat.toFixed(5)},${pos.lng.toFixed(5)}`);
  return tx(async (c) => {
    await c.query(`SELECT 1 FROM center_staff WHERE id = $1 FOR UPDATE`, [emp.id]);   // one punch at a time
    // the open shift is the latest one of the last 16 hours, whatever its date (an evening shift may end after midnight)
    const { rows } = await c.query<{ id: string; check_in_at: Date }>(
      `SELECT id, check_in_at FROM center_staff_shifts WHERE staff_id = $1 AND check_out_at IS NULL AND cancelled_at IS NULL
          AND check_in_at > now() - interval '16 hours' ORDER BY check_in_at DESC LIMIT 1`, [emp.id]);
    const open = rows[0];
    if (intent === "out") {
      if (!open) throw new CenterError("لا يوجد حضور مفتوح لتسجيل انصرافه. حدّثي الصفحة.", "stale");
      if (now.getTime() - open.check_in_at.getTime() < 60_000) throw new CenterError("سجّلتِ حضورك قبل لحظات. سجّلي الانصراف عند خروجك.", "too_soon");
      await c.query(`UPDATE center_staff_shifts SET check_out_at = now(), out_distance_m = $2, out_accuracy_m = $3, out_device = $4,
                       flags = flags || $5::text[] WHERE id = $1`, [open.id, distance, acc, dev.device_id, flags.map((f) => `out_${f}`)]);
      await c.query(`INSERT INTO center_staff_shift_events (shift_id, kind, by_user) VALUES ($1,'check_out',$2)`, [open.id, user.id]);
      return { kind: "out" as const, at: now, late_min: 0, distance };
    }
    if (open) throw new CenterError("حضورك مسجّل مسبقاً. حدّثي الصفحة.", "stale");
    const justOut = await c.query(`SELECT 1 FROM center_staff_shifts WHERE staff_id = $1 AND cancelled_at IS NULL AND check_out_at > now() - interval '1 minute'`, [emp.id]);
    if (justOut.rows.length) throw new CenterError("سجّلتِ انصرافك قبل لحظات.", "too_soon");
    const late = await lateFor(c, center, emp, day, now);
    // odd-looking fixes are recorded for the administration to look at (a browser can be fed a fake position)
    if (pos.accuracy < 3) flags.push("precise");
    if (distance !== null && distance < 2) flags.push("centre_point");
    const prev = await c.query(`SELECT 1 FROM center_staff_shifts WHERE staff_id = $1 AND in_fix_hash = $2 LIMIT 1`, [emp.id, fix]);
    if (prev.rows.length) flags.push("same_fix");
    const ins = await c.query<{ id: string }>(
      `INSERT INTO center_staff_shifts (center_id, staff_id, day, check_in_at, late_min, in_distance_m, in_accuracy_m, in_device, source, flags, in_fix_hash)
       VALUES ($1,$2,$3, now(), $4, $5, $6, $7, 'self', $8, $9) RETURNING id`, [center.id, emp.id, day, late, distance, acc, dev.device_id, flags, fix]);
    await c.query(`INSERT INTO center_staff_shift_events (shift_id, kind, by_user) VALUES ($1,'check_in',$2)`, [ins.rows[0].id, user.id]);
    return { kind: "in" as const, at: now, late_min: late, distance };
  });
}

// =================================================================== corrections by the administration

async function staffTarget(c: PoolClient, centerId: string, staffId: string) {
  const { rows } = await c.query<Target & { id: string; shift: string; hired_on: string; ended_on: string | null; full_name: string }>(
    `SELECT cs.id, cs.user_id, cs.shift, to_char(cs.hired_on,'YYYY-MM-DD') AS hired_on, to_char(cs.ended_on,'YYYY-MM-DD') AS ended_on,
            u.staff_role, u.permissions, u.full_name
       FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE cs.id = $1 AND cs.center_id = $2 FOR UPDATE OF cs`, [staffId, centerId]);
  if (!rows[0]) throw new CenterError("الموظفة غير موجودة في هذا المركز.");
  return rows[0];
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Adds a shift the employee couldn't record (e.g. phone off), or closes a forgotten check-out, or cancels a wrong one. Always with a reason. */
export async function correctShift(actor: SessionUser, center: Center, d:
  | { op: "add"; staffId: string; day: string; inTime: string; outTime: string | null; reason: string }
  | { op: "out"; shiftId: string; outTime: string; reason: string }
  | { op: "cancel"; shiftId: string; reason: string }) {
  if (!canCenter(actor, "center.attendance.staff")) throw new CenterError("تصحيح الدوام لمن يتابع حضور الموظفات.");
  const today = riyadhDateKey(new Date());
  return tx(async (c) => {
    if (d.op === "add") {
      const t = await staffTarget(c, center.id, d.staffId);
      assertOversees(actor, t, "تصحيح الدوام");
      if (d.day > today) throw new CenterError("لا يُسجَّل دوام في المستقبل.");
      if (d.day < t.hired_on || (t.ended_on && d.day > t.ended_on)) throw new CenterError("اليوم خارج فترة عمل الموظفة.");
      const inAt = riyadhToUtc(d.day, minutesOf(d.inTime));
      let outAt = d.outTime ? riyadhToUtc(d.day, minutesOf(d.outTime)) : null;
      if (outAt && outAt <= inAt) outAt = new Date(outAt.getTime() + 86400_000);   // an evening shift ending after midnight
      if (inAt > new Date() || (outAt && outAt > new Date())) throw new CenterError("الوقت لم يأتِ بعد.");
      if (outAt && outAt.getTime() - inAt.getTime() > OPEN_LIMIT_MS) throw new CenterError("المدة أطول من 16 ساعة. تأكدي من الوقت.");
      // an open shift may run up to 16 hours: treat it so, or two shifts could cover the same hours
      const overlap = await c.query(
        `SELECT 1 FROM center_staff_shifts WHERE staff_id = $1 AND cancelled_at IS NULL
            AND tstzrange(check_in_at, COALESCE(check_out_at, check_in_at + interval '16 hours')) && tstzrange($2::timestamptz, COALESCE($3::timestamptz, $2::timestamptz + interval '16 hours'))`,
        [t.id, inAt, outAt]);
      if (overlap.rows.length) throw new CenterError("يتداخل مع دوام مسجّل لهذه الموظفة. صحّحي المسجّل أو ألغيه أولاً.", "overlap");
      const ins = await c.query<{ id: string }>(
        `INSERT INTO center_staff_shifts (center_id, staff_id, day, check_in_at, check_out_at, source) VALUES ($1,$2,$3,$4,$5,'correction') RETURNING id`,
        [center.id, t.id, d.day, inAt, outAt]).catch((e) => {
          if (String(e?.code) === "23505") throw new CenterError("لدى الموظفة دوام مفتوح في هذا اليوم. سجّلي انصرافه أولاً.", "overlap");
          throw e;
        });
      await c.query(`INSERT INTO center_staff_shift_events (shift_id, kind, by_user, after, note_enc) VALUES ($1,'correction_add',$2,$3,$4)`,
        [ins.rows[0].id, actor.id, JSON.stringify({ in: inAt, out: outAt }), encrypt(d.reason)]);
      await audit("center.shift.correction_add", "center_staff", t.id, actor.id, { day: d.day }, c);
      return;
    }
    if (!isUuid(d.shiftId)) throw new CenterError("دوام غير موجود.");
    const { rows } = await c.query<{ id: string; staff_id: string; day: string; check_in_at: Date; check_out_at: Date | null; cancelled: boolean }>(
      `SELECT id, staff_id, to_char(day,'YYYY-MM-DD') AS day, check_in_at, check_out_at, cancelled_at IS NOT NULL AS cancelled
         FROM center_staff_shifts WHERE id = $1 AND center_id = $2 FOR UPDATE`, [d.shiftId, center.id]);
    const s = rows[0];
    if (!s) throw new CenterError("دوام غير موجود.");
    if (s.cancelled) throw new CenterError("هذا الدوام ملغى.", "stale");
    const t = await staffTarget(c, center.id, s.staff_id);
    assertOversees(actor, t, "تصحيح الدوام");
    if (d.op === "out") {
      if (s.check_out_at) throw new CenterError("سُجّل انصرافها مسبقاً.", "stale");
      // the check-out may fall after midnight (evening shifts): take the first such time after the check-in
      let outAt = riyadhToUtc(s.day, minutesOf(d.outTime));
      if (outAt <= s.check_in_at) outAt = new Date(outAt.getTime() + 86400_000);
      if (outAt > new Date()) throw new CenterError("الوقت لم يأتِ بعد.");
      if (outAt.getTime() - s.check_in_at.getTime() > OPEN_LIMIT_MS) throw new CenterError("المدة أطول من 16 ساعة. تأكدي من الوقت.");
      const overlap = await c.query(
        `SELECT 1 FROM center_staff_shifts WHERE staff_id = $1 AND id <> $2 AND cancelled_at IS NULL
            AND tstzrange(check_in_at, COALESCE(check_out_at, check_in_at + interval '16 hours')) && tstzrange($3::timestamptz, $4::timestamptz)`,
        [s.staff_id, s.id, s.check_in_at, outAt]);
      if (overlap.rows.length) throw new CenterError("يتداخل هذا الانصراف مع دوام آخر مسجّل. صحّحي ذاك أولاً.", "overlap");
      await c.query(`UPDATE center_staff_shifts SET check_out_at = $2 WHERE id = $1`, [s.id, outAt]);
      await c.query(`INSERT INTO center_staff_shift_events (shift_id, kind, by_user, before, after, note_enc) VALUES ($1,'correction_out',$2,$3,$4,$5)`,
        [s.id, actor.id, JSON.stringify({ out: null }), JSON.stringify({ out: outAt }), encrypt(d.reason)]);
    } else {
      await c.query(`UPDATE center_staff_shifts SET cancelled_at = now(), cancelled_by = $2 WHERE id = $1`, [s.id, actor.id]);
      await c.query(`INSERT INTO center_staff_shift_events (shift_id, kind, by_user, note_enc) VALUES ($1,'cancel',$2,$3)`, [s.id, actor.id, encrypt(d.reason)]);
    }
    await audit(`center.shift.correction_${d.op}`, "center_staff", t.id, actor.id, { shift: s.id }, c);
  });
}

// =================================================================== leave and short permissions

export const LEAVE_KINDS: Record<string, string> = { annual: "إجازة اعتيادية", sick: "إجازة مرضية", emergency: "إجازة اضطرارية", unpaid: "إجازة بدون راتب", permission: "استئذان" };

export type LeaveInput = { kind: string; from_day: string; to_day: string; from_time: string | null; to_time: string | null; reason: string };

export async function requestLeave(user: SessionUser, d: LeaveInput) {
  const emp = await myEmployment(user.id);
  if (!emp) throw new CenterError("لا يوجد عمل فعّال لك في مركز.");
  if (!Object.hasOwn(LEAVE_KINDS, d.kind)) throw new CenterError("اختاري نوع الطلب.");
  const today = riyadhDateKey(new Date());
  // a sick leave can be filed after the fact (up to 30 days); everything else is asked for in advance or for today
  // sick leave can be filed after the fact (30 days), an emergency one within a week; everything else in advance or for today
  const earliest = d.kind === "sick" ? addDaysKey(today, -30) : d.kind === "emergency" ? addDaysKey(today, -7) : today;
  if (d.from_day < earliest) throw new CenterError(d.kind === "sick" ? "الإجازة المرضية تُرفع خلال 30 يوماً." : d.kind === "emergency" ? "الإجازة الاضطرارية تُرفع خلال أسبوع." : "لا يُطلب يوم مضى.");
  if (addDaysKey(d.from_day, 60) < d.to_day) throw new CenterError("الطلب الواحد 61 يوماً كحد أقصى. قسّميه على طلبين.");
  if (d.to_day > addDaysKey(today, 180)) throw new CenterError("الطلب خلال ستة أشهر قادمة.");
  if (d.to_day < d.from_day) throw new CenterError("تاريخ النهاية بعد تاريخ البداية.");
  if (d.kind === "permission" && (d.from_day !== d.to_day || !d.from_time || !d.to_time || d.to_time <= d.from_time)) throw new CenterError("الاستئذان في يوم واحد، ووقت النهاية بعد البداية.");
  return tx(async (c) => {
    await c.query(`SELECT 1 FROM center_staff WHERE id = $1 FOR UPDATE`, [emp.id]);
    const overlap = await c.query(
      `SELECT 1 FROM center_leave_requests WHERE staff_id = $1 AND status IN ('pending','approved')
          AND daterange(from_day, to_day, '[]') && daterange($2::date, $3::date, '[]')
          AND (kind <> 'permission' OR $4 <> 'permission' OR (from_time < $6::time AND to_time > $5::time))`,
      [emp.id, d.from_day, d.to_day, d.kind, d.from_time, d.to_time]);
    if (overlap.rows.length) throw new CenterError("لديك طلب آخر يتداخل مع هذه الفترة.", "overlap");
    const pending = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM center_leave_requests WHERE staff_id = $1 AND status = 'pending'`, [emp.id]);
    if (pending.rows[0].n >= 5) throw new CenterError("لديك خمسة طلبات بانتظار القرار.");
    const ins = await c.query<{ id: string; number: string }>(
      `INSERT INTO center_leave_requests (center_id, staff_id, kind, from_day, to_day, from_time, to_time, reason_enc, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, number::text`,
      [emp.center_id, emp.id, d.kind, d.from_day, d.to_day, d.kind === "permission" ? d.from_time : null, d.kind === "permission" ? d.to_time : null,
       encrypt(d.reason), user.id]);
    await enqueueAdmin(c, "center_request", { kind: LEAVE_KINDS[d.kind], who: user.full_name,
      detail: d.kind === "permission" ? `${d.from_day} من ${d.from_time} إلى ${d.to_time}` : d.from_day === d.to_day ? d.from_day : `${d.from_day} إلى ${d.to_day}`,
      link: absUrl("/center/requests") }, `center_leave:${ins.rows[0].id}`);
    return ins.rows[0].number;
  });
}

export async function cancelLeave(user: SessionUser, id: string) {
  if (!isUuid(id)) throw new CenterError("طلب غير موجود.");
  const emp = await myEmployment(user.id);
  if (!emp) throw new CenterError("طلب غير موجود.");
  const r = await one<{ id: string }>(`UPDATE center_leave_requests SET status = 'cancelled' WHERE id = $1 AND staff_id = $2 AND status = 'pending' RETURNING id`, [id, emp.id]);
  if (!r) throw new CenterError("لا يمكن إلغاء هذا الطلب (لعله قُرّر).", "stale");
}

export async function decideLeave(actor: SessionUser, centerId: string, id: string, approve: boolean, note: string | null) {
  if (!canCenter(actor, "center.leave.decide")) throw new CenterError("اعتماد الإجازات لمن يملك صلاحيتها.");
  if (!isUuid(id)) throw new CenterError("طلب غير موجود.");
  return tx(async (c) => {
    const { rows } = await c.query<Target & { status: string; kind: string; from_day: string; to_day: string; email: string; full_name: string; number: string }>(
      `SELECT l.status, l.kind, to_char(l.from_day,'YYYY-MM-DD') AS from_day, to_char(l.to_day,'YYYY-MM-DD') AS to_day, l.number::text,
              cs.user_id, u.staff_role, u.permissions, u.email, u.full_name
         FROM center_leave_requests l JOIN center_staff cs ON cs.id = l.staff_id JOIN users u ON u.id = cs.user_id
        WHERE l.id = $1 AND l.center_id = $2 FOR UPDATE OF l`, [id, centerId]);
    const l = rows[0];
    if (!l) throw new CenterError("طلب غير موجود.");
    assertOversees(actor, l, "اعتماد الطلب");
    if (l.status !== "pending") throw new CenterError("قُرّر هذا الطلب أو أُلغي. حدّثي الصفحة.", "stale");
    await c.query(`UPDATE center_leave_requests SET status = $2, decided_by = $3, decided_at = now(), decision_note_enc = $4 WHERE id = $1`,
      [id, approve ? "approved" : "rejected", actor.id, note ? encrypt(note) : null]);
    await audit(`center.leave.${approve ? "approve" : "reject"}`, "center_leave", id, actor.id, {}, c);
    await enqueue(c, { to: l.email, template: "center_request_decision", dedupeKey: `center_leave_decision:${id}`, params: {
      name: l.full_name.split(" ")[0], kind: `${LEAVE_KINDS[l.kind]} (طلب ${l.number})`, decision: approve ? "اعتُمد" : "رُفض",
      note_enc: encrypt(note ?? "")!, link: absUrl("/center/me") } });
  });
}

export type LeaveRow = { id: string; number: string; staff_id: string; full_name: string; kind: string; from_day: string; to_day: string;
  from_time: string | null; to_time: string | null; reason_enc: string; status: string; decided_by_name: string | null;
  decision_note_enc: string | null; created_at: Date; user_id: string; staff_role: string; permissions: string[] | null };

const LEAVE_COLS = `l.id, l.number::text, l.staff_id, u.full_name, l.kind, to_char(l.from_day,'YYYY-MM-DD') AS from_day, to_char(l.to_day,'YYYY-MM-DD') AS to_day,
  to_char(l.from_time,'HH24:MI') AS from_time, to_char(l.to_time,'HH24:MI') AS to_time, l.reason_enc, l.status, du.full_name AS decided_by_name,
  l.decision_note_enc, l.created_at, cs.user_id, u.staff_role, u.permissions`;

export async function listLeave(centerId: string, opts: { staffId?: string; pending?: boolean; limit?: number } = {}) {
  const params: unknown[] = [centerId];
  let where = "";
  if (opts.staffId) { params.push(opts.staffId); where += ` AND l.staff_id = $${params.length}`; }
  if (opts.pending) where += ` AND l.status = 'pending'`;
  return q<LeaveRow>(
    `SELECT ${LEAVE_COLS} FROM center_leave_requests l JOIN center_staff cs ON cs.id = l.staff_id JOIN users u ON u.id = cs.user_id
       LEFT JOIN users du ON du.id = l.decided_by
      WHERE l.center_id = $1 ${where} ORDER BY l.status = 'pending' DESC, l.created_at DESC LIMIT ${opts.limit ?? 100}`, params);
}

export const openText = (enc: string | null) => decrypt(enc);

// =================================================================== the monthly timesheet (feeds payroll)

export type TimesheetRow = {
  staff_id: string; user_id: string; full_name: string; job_title: string; staff_role: string; shift: string; contract_type: string;
  daily_hours: number; monthly_salary: number;
  expected_days: number; present_days: number; absent_days: number; leave_days: Record<string, number>; worked_min: number; expected_min: number;
  late_count: number; late_min: number; missing_out: number; corrections: number; permission_min: number; extra_days: number; flagged: number;
};
export type DayCell = { day: string; workday: boolean; holiday: string | null; shifts: { id: string; in: Date; out: Date | null; late: number; source: string; flags: string[] }[];
  leave: string | null; status: "present" | "absent" | "leave" | "off" | "future" | "partial" };

export function monthBounds(month: string) {
  const [y, m] = month.split("-").map(Number);
  const start = `${month}-01`;
  const end = riyadhDateKey(new Date(Date.UTC(y, m, 0, 12)));
  return { start, end };
}

/** Per employee for one month: expected vs worked, absences, lateness, missing check-outs, leave — and the day-by-day detail. */
export async function timesheet(center: Center, month: string, staffId?: string) {
  const { start, end } = monthBounds(month);
  const today = riyadhDateKey(new Date());
  const params: unknown[] = [center.id, start, end];
  if (staffId) params.push(staffId);
  const staff = await q<{ id: string; user_id: string; full_name: string; job_title: string; staff_role: string; shift: string; contract_type: string;
    daily_hours: string; monthly_salary: string; hired_on: string; ended_on: string | null }>(
    `SELECT cs.id, cs.user_id, u.full_name, cs.job_title, u.staff_role, cs.shift, cs.contract_type, cs.daily_hours, cs.monthly_salary,
            to_char(cs.hired_on,'YYYY-MM-DD') AS hired_on, to_char(cs.ended_on,'YYYY-MM-DD') AS ended_on
       FROM center_staff cs JOIN users u ON u.id = cs.user_id
      WHERE cs.center_id = $1 AND cs.hired_on <= $3 AND (cs.ended_on IS NULL OR cs.ended_on >= $2) ${staffId ? "AND cs.id = $4" : ""}
      ORDER BY u.full_name`, params);
  if (!staff.length) return { rows: [] as TimesheetRow[], days: new Map<string, DayCell[]>() };
  const ids = staff.map((s) => s.id);
  const [shifts, leaves, holidays, corrections] = await Promise.all([
    q<{ id: string; staff_id: string; day: string; check_in_at: Date; check_out_at: Date | null; late_min: number; source: string; flags: string[] }>(
      `SELECT id, staff_id, to_char(day,'YYYY-MM-DD') AS day, check_in_at, check_out_at, late_min, source, flags FROM center_staff_shifts
        WHERE staff_id = ANY($1) AND day BETWEEN $2 AND $3 AND cancelled_at IS NULL ORDER BY check_in_at`, [ids, start, end]),
    q<{ staff_id: string; kind: string; from_day: string; to_day: string; from_time: string | null; to_time: string | null }>(
      `SELECT staff_id, kind, to_char(from_day,'YYYY-MM-DD') AS from_day, to_char(to_day,'YYYY-MM-DD') AS to_day,
              to_char(from_time,'HH24:MI') AS from_time, to_char(to_time,'HH24:MI') AS to_time
         FROM center_leave_requests WHERE staff_id = ANY($1) AND status = 'approved' AND from_day <= $3 AND to_day >= $2`, [ids, start, end]),
    q<{ day: string; title: string }>(`SELECT to_char(day,'YYYY-MM-DD') AS day, title FROM center_holidays WHERE center_id = $1 AND cancelled_at IS NULL AND day BETWEEN $2 AND $3`,
      [center.id, start, end]),
    q<{ staff_id: string; n: number }>(
      `SELECT s.staff_id, count(*)::int AS n FROM center_staff_shift_events e JOIN center_staff_shifts s ON s.id = e.shift_id
        WHERE s.staff_id = ANY($1) AND s.day BETWEEN $2 AND $3 AND (e.kind LIKE 'correction%' OR e.kind = 'cancel') GROUP BY s.staff_id`, [ids, start, end]),
  ]);
  const hol = new Map(holidays.map((h) => [h.day, h.title]));
  const days: string[] = [];
  for (let d = start; d <= end; d = addDaysKey(d, 1)) days.push(d);

  const rows: TimesheetRow[] = [];
  const detail = new Map<string, DayCell[]>();
  const nowMin = riyadhParts(new Date()).minutes;
  for (const s of staff) {
    const mine = shifts.filter((x) => x.staff_id === s.id);
    const myLeave = leaves.filter((l) => l.staff_id === s.id);
    const hours = Number(s.daily_hours);
    // today only counts once her period is over (or she has come in): no "absent" at 7 in the morning
    const shiftEnd = toMinutes(s.shift === "morning" ? center.morning_end : center.evening_end);
    const leaveDays: Record<string, number> = {};
    let expected = 0, present = 0, absent = 0, extra = 0, permissionMin = 0;
    const cells: DayCell[] = [];
    for (const day of days) {
      const employed = day >= s.hired_on && (!s.ended_on || day <= s.ended_on);
      const workday = employed && center.workdays.includes(weekdayOfKey(day)) && !hol.has(day);
      const dayShifts = mine.filter((x) => x.day === day);
      const leave = myLeave.find((l) => l.kind !== "permission" && l.from_day <= day && l.to_day >= day) ?? null;
      const open = day < today || (day === today && (dayShifts.length > 0 || nowMin > shiftEnd));
      let status: DayCell["status"];
      if (!open) status = "future";
      else if (dayShifts.length) status = dayShifts.some((x) => !x.check_out_at) && day < today ? "partial" : "present";
      else if (!workday) status = "off";
      else if (leave) status = "leave";
      else status = "absent";
      if (workday && open) {
        if (leave && !dayShifts.length) leaveDays[leave.kind] = (leaveDays[leave.kind] ?? 0) + 1;
        else {
          expected++;
          // approved permissions shorten that day's expected hours (never below zero)
          const perm = myLeave.filter((l) => l.kind === "permission" && l.from_day === day)
            .reduce((a, p) => a + minutesOf(p.to_time!) - minutesOf(p.from_time!), 0);
          permissionMin += Math.min(perm, Math.round(hours * 60));
        }
      }
      if (dayShifts.length) { present++; if (!workday) extra++; }
      if (status === "absent") absent++;
      cells.push({ day, workday, holiday: hol.get(day) ?? null, leave: leave ? LEAVE_KINDS[leave.kind] : null, status,
        shifts: dayShifts.map((x) => ({ id: x.id, in: x.check_in_at, out: x.check_out_at, late: x.late_min, source: x.source, flags: x.flags })) });
    }
    const closed = mine.filter((x) => x.check_out_at);
    rows.push({
      staff_id: s.id, user_id: s.user_id, full_name: s.full_name, job_title: s.job_title, staff_role: s.staff_role, shift: s.shift,
      contract_type: s.contract_type, daily_hours: hours, monthly_salary: Number(s.monthly_salary),
      expected_days: expected, present_days: present, absent_days: absent, leave_days: leaveDays, extra_days: extra,
      worked_min: Math.round(closed.reduce((a, x) => a + (x.check_out_at!.getTime() - x.check_in_at.getTime()) / 60000, 0)),
      expected_min: Math.max(0, Math.round(expected * hours * 60) - permissionMin),
      late_count: new Set(mine.filter((x) => x.late_min > 0).map((x) => x.day)).size, late_min: mine.reduce((a, x) => a + x.late_min, 0),
      missing_out: mine.filter((x) => !x.check_out_at && x.day < today).length,
      corrections: corrections.find((x) => x.staff_id === s.id)?.n ?? 0, permission_min: permissionMin,
      flagged: mine.filter((x) => x.flags.length > 0).length,
    });
    detail.set(s.id, cells);
  }
  return { rows, days: detail };
}

export const hm = (min: number) => `${min < 0 ? "-" : ""}${Math.floor(Math.abs(min) / 60)}:${String(Math.abs(min) % 60).padStart(2, "0")}`;
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
