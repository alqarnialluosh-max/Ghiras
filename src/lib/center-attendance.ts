import "server-only";
import type { PoolClient } from "pg";
import { site } from "@/config/site";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { CenterError, currentCenter, isUuid, myEmployment, type Center } from "./center";
import { getChild, resolveBracelet } from "./center-children";
import { decrypt, encrypt, randomToken, sha256 } from "./crypto";
import { one, pool, q, tx } from "./db";
import { enqueue } from "./email";
import { canCenter } from "./permissions";
import { riyadhDateKey, riyadhParts, riyadhToUtc, weekdayOfKey } from "./time";

export type Period = "morning" | "evening";

// ------------------------------------------------------------------ reading a scan

/**
 * USB/Bluetooth scanners "type" the QR as a US keyboard. If the computer's layout is Arabic, the same keys arrive
 * as Arabic letters (https → "اففحس"). This maps them back to the Latin characters on those keys.
 * Two snags of the Arabic-101 layout: "لا/لإ/لأ/لآ" come from ONE key (b/T/G/B) but are also what g followed by h/Y/H/N
 * types — so both readings are tried; and Shift+L types a plain "/" (the "/" key itself gives ظ).
 */
const AR_KEYS: Record<string, string> = {
  "ض": "q", "ص": "w", "ث": "e", "ق": "r", "ف": "t", "غ": "y", "ع": "u", "ه": "i", "خ": "o", "ح": "p", "ج": "[", "د": "]",
  "ش": "a", "س": "s", "ي": "d", "ب": "f", "ل": "g", "ا": "h", "ت": "j", "ن": "k", "م": "l", "ك": ";", "ط": "'",
  "ئ": "z", "ء": "x", "ؤ": "c", "ر": "v", "ى": "n", "ة": "m", "و": ",", "ز": ".", "ظ": "/", "ذ": "`",
  "َ": "Q", "ً": "W", "ُ": "E", "ٌ": "R", "إ": "Y", "‘": "U", "÷": "I", "×": "O", "؛": "P",
  "ِ": "A", "ٍ": "S", "أ": "H", "ـ": "J", "،": "K", "ْ": "X", "آ": "N", "’": "M", "؟": "?",
  // Shift layer: these keys give Latin symbols in the Arabic layout
  "]": "D", "[": "F", "}": "C", "{": "V", "~": "Z", "/": "L",
  // some layouts type Arabic-Indic digits
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};
const AR_LAM_PAIRS: Record<string, string> = { "ا": "b", "إ": "T", "أ": "G", "آ": "B" };
const BRACELET_HOSTS = () => {
  const own = site.url.replace(/^https?:\/\//i, "").replace(/[/:].*$/, "").toLowerCase().replace(/^www\./, "");
  return [own, "www." + own, "ghirasedu.site", "www.ghirasedu.site"];
};
/** A bracelet link always points at our own site: whatever stands before "/k/" must be (scheme +) our host. */
function ownHost(prefix: string) {
  const h = prefix.replace(/^(?:https?:)?\/\//i, "").replace(/:\d{1,5}$/, "").toLowerCase();
  return BRACELET_HOSTS().includes(h);
}
const TOKEN = /^([A-Za-z0-9_-]{16,40})(?:[?#].*)?$/;
const MAX_READINGS = 64;

function tokenIn(text: string): string | null {
  const at = text.lastIndexOf("/k/");
  if (at < 0) return text.match(TOKEN)?.[1] ?? null;   // a bare token (some scanners are set to send only the code)
  return ownHost(text.slice(0, at)) ? text.slice(at + 3).match(TOKEN)?.[1] ?? null : null;
}

function arabicReadings(text: string): string[] {
  const ch = [...text];
  let outs = [""];
  for (let i = 0; i < ch.length; i++) {
    const one = AR_KEYS[ch[i]] ?? ch[i];
    const pair = ch[i] === "ل" ? AR_LAM_PAIRS[ch[i + 1]] : undefined;
    if (pair) {
      const two = one + (AR_KEYS[ch[i + 1]] ?? ch[i + 1]);
      outs = outs.length * 2 <= MAX_READINGS ? outs.flatMap((o) => [o + pair, o + two]) : outs.map((o) => o + pair);
      i++;
    } else outs = outs.map((o) => o + one);
  }
  return outs;
}

/** The possible bracelet tokens in whatever a scanner or camera produced (full URL, raw token, Arabic layout). Best guess first. */
export function tokenCandidates(raw: string): string[] {
  const s = raw.trim().slice(0, 400);
  const readings = /[\u0600-\u06FF‘’÷×]/.test(s) ? arabicReadings(s) : [s];
  const found = readings.map(tokenIn).filter((t): t is string => !!t);
  return [...new Set(found)].sort((a, b) => Number(b.length === 22) - Number(a.length === 22));   // issued tokens are 22 long
}
export const tokenFromScan = (raw: string) => tokenCandidates(raw)[0] ?? null;

// ------------------------------------------------------------------ days and periods

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export function nowMinutes(d = new Date()) { return riyadhParts(d).minutes; }

/** The period a moment belongs to: morning until halfway between the two periods, evening after. */
export function periodAt(center: Center, d = new Date()): Period {
  const split = (toMin(center.morning_end) + toMin(center.evening_start)) / 2;
  return nowMinutes(d) < split ? "morning" : "evening";
}

export function periodBounds(center: Center, period: Period) {
  return period === "morning"
    ? { start: toMin(center.morning_start), end: toMin(center.morning_end), cutoff: toMin(center.absence_cutoff) }
    : { start: toMin(center.evening_start), end: toMin(center.evening_end), cutoff: toMin(center.evening_cutoff) };
}

export async function isWorkday(center: Center, day: string) {
  if (!center.workdays.includes(weekdayOfKey(day))) return false;
  const h = await one(`SELECT 1 FROM center_holidays WHERE center_id = $1 AND day = $2 AND cancelled_at IS NULL`, [center.id, day]);
  return !h;
}

// ------------------------------------------------------------------ the day register

export type RegisterRow = {
  child_id: string; full_name: string; class_name: string; period: Period;
  att_id: string | null; status: "present" | "absent" | null; late: boolean; auto_absent: boolean;
  check_in_at: Date | null; check_out_at: Date | null; pickup_name: string | null; pickup_exception: boolean; pickup_exception_enc: string | null;
  has_notice: boolean; notice_emailed: boolean | null; reason_kind: string | null; reason_enc: string | null; replied_at: Date | null;
};

/**
 * One day/period: every record of that day (under the class the child was in that day) plus the children expected now
 * who have no record yet. A teacher sees her (non-archived) classes and never a child who has left.
 */
export async function dayRegister(user: SessionUser, center: Center, day: string, period: Period, classId?: string) {
  const all = user.role === "admin" || canCenter(user, "center.children.all");
  const params: unknown[] = [center.id, day, period];
  let scope = "";
  if (!all) {
    const emp = await myEmployment(user.id);
    if (!emp || emp.center_id !== center.id) return [];
    params.push(emp.id);
    // her classes' records, plus today's children moved into her class (their record stays under the old class)
    scope = `AND ch.left_on IS NULL AND ((k.teacher_id = $${params.length} AND k.archived_at IS NULL)
               OR ch.id IN (SELECT child_id FROM center_child_classes WHERE teacher_id = $${params.length} AND archived_at IS NULL))`;
  }
  if (classId && isUuid(classId)) { params.push(classId); scope += ` AND k.id = $${params.length}`; }
  return q<RegisterRow>(
    `WITH rec AS (SELECT id, child_id, class_id FROM center_attendance WHERE center_id = $1 AND day = $2 AND period = $3),
          rows AS (
            SELECT child_id, class_id, id AS att_id FROM rec
            UNION ALL
            SELECT ch.id, cc.class_id, NULL FROM center_children ch
              JOIN center_child_classes cc ON cc.child_id = ch.id AND cc.period = $3 AND cc.archived_at IS NULL
             WHERE ch.center_id = $1 AND ch.enrolled_on <= $2 AND (ch.left_on IS NULL OR ch.left_on > $2)
               AND NOT EXISTS (SELECT 1 FROM rec WHERE rec.child_id = ch.id))
     SELECT ch.id AS child_id, ch.full_name, k.name AS class_name, k.period,
            a.id AS att_id, a.status, COALESCE(a.late, false) AS late, COALESCE(a.auto_absent, false) AS auto_absent,
            a.check_in_at, a.check_out_at, g.full_name AS pickup_name, (a.pickup_exception_enc IS NOT NULL) AS pickup_exception, a.pickup_exception_enc,
            (n.id IS NOT NULL) AS has_notice, n.emailed AS notice_emailed, n.reason_kind, n.reason_enc, n.replied_at
       FROM rows x JOIN center_children ch ON ch.id = x.child_id JOIN center_classes k ON k.id = x.class_id
       LEFT JOIN center_attendance a ON a.id = x.att_id
       LEFT JOIN center_child_contacts g ON g.id = a.pickup_contact
       LEFT JOIN center_absence_notices n ON n.attendance_id = a.id
      WHERE true ${scope}
      ORDER BY k.name, ch.full_name`, params);
}

// ------------------------------------------------------------------ check in / out

type Method = "scanner" | "camera" | "manual";

/**
 * The child's class for the period running now — a child in both periods has one class in each — and locks the child row
 * so scans, cron and staff act one at a time. `period` forces a period (the cron knows which one it is closing).
 */
async function lockChildClass(c: PoolClient, childId: string, center: Center, period?: Period) {
  const { rows } = await c.query<{ left: boolean }>(`SELECT left_on IS NOT NULL AS left FROM center_children WHERE id = $1 FOR UPDATE`, [childId]);
  if (!rows[0] || rows[0].left) throw new CenterError("انسحب هذا الطفل من المركز.", "scope");   // a withdrawal may have committed meanwhile
  const k = await c.query<{ class_id: string; period: Period }>(
    `SELECT class_id, period FROM center_child_classes WHERE child_id = $1 AND archived_at IS NULL`, [childId]);
  if (!k.rows.length) throw new CenterError("الطفل غير مسجل في فصل فعّال. حدّدي فصله في ملفه أولاً.", "no_class");
  const want = period ?? (k.rows.length > 1 ? periodAt(center) : k.rows[0].period);
  const hit = k.rows.find((r) => r.period === want);
  if (!hit) {
    if (period) throw new CenterError("الطفل غير مسجل في هذه الفترة.", "no_class");
    return { classId: k.rows[0].class_id, period: k.rows[0].period };   // only one period: that's the child's period
  }
  return { classId: hit.class_id, period: hit.period };
}

async function event(c: PoolClient, attId: string, kind: string, method: string, by: string | null, note?: string | null) {
  await c.query(`INSERT INTO center_attendance_events (attendance_id, kind, method, by_user, note_enc) VALUES ($1,$2,$3,$4,$5)`,
    [attId, kind, method, by, note ? encrypt(note) : null]);
}

/** Today's open (checked-in, not yet handed over) record in any period — a class change mid-day must not hide it. */
async function openRecord(c: PoolClient, childId: string, day: string) {
  const { rows } = await c.query<{ id: string; check_in_at: Date }>(
    `SELECT id, check_in_at FROM center_attendance WHERE child_id = $1 AND day = $2 AND status = 'present' AND check_out_at IS NULL
      ORDER BY check_in_at DESC LIMIT 1 FOR UPDATE`, [childId, day]);
  return rows[0] ?? null;
}

export type ScanResult =
  | { kind: "checked_in"; child_id: string; name: string; late: boolean; alert: string | null }
  | { kind: "pickup"; child_id: string; name: string; since: Date; alert: string | null; contacts: { id: string; name: string; relation: string }[] }
  | { kind: "already_out"; child_id: string; name: string; at: Date; by: string | null };

/** Records arrival, or — if the child is already in — returns who may collect them. */
export async function checkInOrPickup(user: SessionUser, center: Center, childId: string, method: Method): Promise<ScanResult> {
  if (!canCenter(user, "center.attendance.children")) throw new CenterError("ليست لديك صلاحية تسجيل الحضور.");
  const child = await getChild(user, center.id, childId);
  if (!child || child.left_on) throw new CenterError("هذا الطفل ليس ضمن صلاحياتك أو انسحب.", "scope");
  const day = riyadhDateKey(new Date());
  if (child.enrolled_on > day) throw new CenterError("يبدأ تسجيل هذا الطفل في تاريخ لاحق.");
  const alert = await shortAlert(user, childId);
  const workday = await isWorkday(center, day);
  return tx(async (c) => {
    await c.query(`SELECT 1 FROM center_children WHERE id = $1 FOR UPDATE`, [childId]);
    const open = await openRecord(c, childId, day);
    if (open) {
      const contacts = await c.query<{ id: string; name: string; relation: string }>(
        `SELECT id, full_name AS name, relation FROM center_child_contacts WHERE child_id = $1 AND can_pickup AND removed_at IS NULL
          ORDER BY is_primary DESC, full_name`, [childId]);
      return { kind: "pickup", child_id: childId, name: child.full_name, since: open.check_in_at, alert, contacts: contacts.rows };
    }
    const { classId, period } = await lockChildClass(c, childId, center);
    const { rows } = await c.query<{ id: string; status: string; check_out_at: Date | null; out_by: string | null }>(
      `SELECT a.id, a.status, a.check_out_at, u.full_name AS out_by FROM center_attendance a
         LEFT JOIN users u ON u.id = a.check_out_by WHERE a.child_id = $1 AND a.day = $2 AND a.period = $3`, [childId, day, period]);
    const a = rows[0];
    if (a && a.status === "present") return { kind: "already_out", child_id: childId, name: child.full_name, at: a.check_out_at!, by: a.out_by };
    if (!workday) throw new CenterError("اليوم ليس يوم دوام في المركز (عطلة أو إجازة).", "closed");
    const b = periodBounds(center, period), now = nowMinutes();
    if (now > b.end) throw new CenterError(`انتهت ${period === "morning" ? "الفترة الصباحية" : "الفترة المسائية"} لهذا الطفل.`, "period_over");
    const late = now > b.cutoff;
    let attId: string;
    if (a) {   // was marked absent (auto or by hand) → arrived after all
      await c.query(`UPDATE center_attendance SET status = 'present', late = $4, check_in_at = now(), check_in_by = $2, check_in_method = $3 WHERE id = $1`,
        [a.id, user.id, method, late]);
      // the guardian no longer needs to explain an absence that didn't happen
      await c.query(`UPDATE email_outbox SET status = 'skipped', error = 'وصل الطفل بعد تسجيل غيابه' WHERE dedupe_key = $1 AND status = 'queued'`,
        [`center_absence:${a.id}`]);
      attId = a.id;
    } else {
      const ins = await c.query<{ id: string }>(
        `INSERT INTO center_attendance (center_id, child_id, class_id, day, period, status, late, check_in_at, check_in_by, check_in_method)
         VALUES ($1,$2,$3,$4,$5,'present',$6, now(), $7, $8) RETURNING id`, [center.id, childId, classId, day, period, late, user.id, method]);
      attId = ins.rows[0].id;
    }
    await event(c, attId, "check_in", method, user.id);
    return { kind: "checked_in", child_id: childId, name: child.full_name, late, alert };
  });
}

/** Hands the child over: to one of the child's allowed contacts, or (administration only) by the guardian's phone authorisation. */
export async function checkOut(user: SessionUser, center: Center, childId: string, by: { contactId: string } | { exception: string }) {
  if (!canCenter(user, "center.attendance.children")) throw new CenterError("ليست لديك صلاحية تسجيل الانصراف.");
  if ("exception" in by && !canCenter(user, "center.children.manage")) throw new CenterError("التسليم الاستثنائي للإدارة فقط.");
  // a child withdrawn today who is still in the building must still be handed over, so no left_on check here
  const child = await getChild(user, center.id, childId);
  if (!child) throw new CenterError("هذا الطفل ليس ضمن صلاحياتك.", "scope");
  const day = riyadhDateKey(new Date());
  return tx(async (c) => {
    await c.query(`SELECT 1 FROM center_children WHERE id = $1 FOR UPDATE`, [childId]);
    const a = await openRecord(c, childId, day);
    if (!a) throw new CenterError("لا يوجد حضور مفتوح لهذا الطفل اليوم (لم يحضر أو سُجّل انصرافه).");
    if ("contactId" in by) {
      const ok = await c.query(`SELECT 1 FROM center_child_contacts WHERE id = $1 AND child_id = $2 AND can_pickup AND removed_at IS NULL`, [by.contactId, childId]);
      if (!ok.rows.length) throw new CenterError("هذا الشخص غير مخوّل باستلام الطفل. لا تسلّميه، وتواصلي مع ولي الأمر.", "not_allowed");
      await c.query(`UPDATE center_attendance SET check_out_at = now(), check_out_by = $2, pickup_contact = $3 WHERE id = $1`, [a.id, user.id, by.contactId]);
      await event(c, a.id, "check_out", "manual", user.id);
    } else {
      await c.query(`UPDATE center_attendance SET check_out_at = now(), check_out_by = $2, pickup_exception_enc = $3 WHERE id = $1`,
        [a.id, user.id, encrypt(by.exception)]);
      await event(c, a.id, "check_out", "manual", user.id, `تسليم استثنائي: ${by.exception}`);
      await audit("center.attendance.pickup_exception", "center_child", childId, user.id, {}, c);
    }
  });
}

export type NoticeOutcome = "emailed" | "no_email" | "no_guardian";

/** Marks a child absent by hand (e.g. the guardian called) and notifies the primary guardian like an automatic absence. */
export async function markAbsent(user: SessionUser, center: Center, childId: string, note: string | null): Promise<NoticeOutcome> {
  if (!canCenter(user, "center.attendance.children")) throw new CenterError("ليست لديك صلاحية تسجيل الغياب.");
  const child = await getChild(user, center.id, childId);
  if (!child || child.left_on) throw new CenterError("هذا الطفل ليس ضمن صلاحياتك أو انسحب.", "scope");
  const day = riyadhDateKey(new Date());
  if (child.enrolled_on > day) throw new CenterError("يبدأ تسجيل هذا الطفل في تاريخ لاحق.");
  if (!(await isWorkday(center, day))) throw new CenterError("اليوم ليس يوم دوام في المركز (عطلة أو إجازة).", "closed");
  return tx(async (c) => {
    const { classId, period } = await lockChildClass(c, childId, center);
    const b = periodBounds(center, period), now = nowMinutes();
    // no "your child is absent" emails at dawn or after the period is over
    if (now < b.start - 60 || now > b.end) throw new CenterError("يُسجَّل الغياب خلال وقت الفترة فقط.", "out_of_hours");
    const ins = await c.query<{ id: string }>(
      `INSERT INTO center_attendance (center_id, child_id, class_id, day, period, status) VALUES ($1,$2,$3,$4,$5,'absent')
       ON CONFLICT (child_id, day, period) DO NOTHING RETURNING id`, [center.id, childId, classId, day, period]);
    if (!ins.rows[0]) throw new CenterError("حالته اليوم مسجلة مسبقاً.");
    await event(c, ins.rows[0].id, "marked_absent", "manual", user.id, note);
    return createNotice(c, center, ins.rows[0].id, childId, day);
  });
}

async function shortAlert(user: SessionUser, childId: string) {
  if (!canCenter(user, "center.health.alerts", "center.health.view")) return null;
  const r = await one<{ alerts_enc: string | null; withdrawn: boolean }>(
    `SELECT h.alerts_enc, EXISTS (SELECT 1 FROM center_health_withdrawals w WHERE w.child_id = h.child_id AND w.created_at >= h.created_at) AS withdrawn
       FROM center_child_health h WHERE h.child_id = $1 ORDER BY h.created_at DESC LIMIT 1`, [childId]);
  return r && !r.withdrawn ? decrypt(r.alerts_enc) : null;
}

/** Resolves a scan (scanner text, camera text or token) to a child of this centre visible to the person scanning. */
export async function childFromScan(user: SessionUser, center: Center, raw: string) {
  const tokens = tokenCandidates(raw);
  if (!tokens.length) throw new CenterError("لم يُقرأ الرمز. امسحي السوار مرة أخرى.", "unreadable");
  let b: Awaited<ReturnType<typeof resolveBracelet>> = null;
  for (const t of tokens) { b = await resolveBracelet(t); if (b) break; }
  if (!b || b.center_id !== center.id) throw new CenterError("هذا السوار لا يخص هذا المركز.", "unknown");
  if (b.revoked) throw new CenterError("هذا السوار موقوف. استخدمي السوار الجديد أو سجّلي يدوياً.", "revoked");
  await pool.query(`INSERT INTO center_scans (bracelet_id, scanned_by, outcome) VALUES ($1,$2,'staff')`, [b.id, user.id]);
  return b.child_id;
}

// ------------------------------------------------------------------ automatic absence + guardian notice

const NOTICE_DAYS = 7;

/** Creates the guardian's notice; the outcome tells staff whether they must call instead. */
async function createNotice(c: PoolClient, center: Center, attId: string, childId: string, day: string): Promise<NoticeOutcome> {
  const { rows } = await c.query<{ id: string; full_name: string; email: string | null; child: string }>(
    `SELECT g.id, g.full_name, g.email, ch.full_name AS child FROM center_child_contacts g JOIN center_children ch ON ch.id = g.child_id
      WHERE g.child_id = $1 AND g.is_primary AND g.removed_at IS NULL`, [childId]);
  const g = rows[0];
  if (!g) return "no_guardian";
  const token = randomToken(16);
  await c.query(
    `INSERT INTO center_absence_notices (attendance_id, contact_id, token_hash, emailed, expires_at)
     VALUES ($1,$2,$3,$4, now() + make_interval(days => $5)) ON CONFLICT (attendance_id) DO NOTHING`,
    [attId, g.id, sha256(token), !!g.email, NOTICE_DAYS]);
  if (g.email) {
    const { absUrl } = await import("./email-templates");
    await enqueue(c, { to: g.email, template: "center_absence", dedupeKey: `center_absence:${attId}`, params: {
      name: g.full_name.split(" ")[0], child: g.child.split(" ")[0], center: center.name, day,
      link_enc: encrypt(absUrl(`/absence/${token}`))!,   // the outbox is permanent: never keep a working link in clear
    } });
  }
  return g.email ? "emailed" : "no_email";
}

/** Every 15 minutes: after each period's cutoff on a workday, children with no record are marked absent and notified. */
export async function runAutoAbsence(now = new Date()) {
  const out = { centers: 0, absent: 0, errors: 0 };
  const centers = await q<{ id: string }>(`SELECT id FROM centers WHERE archived_at IS NULL`);
  const day = riyadhDateKey(now);
  const minute = nowMinutes(now);
  for (const { id } of centers) {
    try {
      const center = await one<Center>(
        `SELECT c.id, c.name, c.workdays, to_char(c.morning_start,'HH24:MI') AS morning_start, to_char(c.morning_end,'HH24:MI') AS morning_end,
                to_char(c.evening_start,'HH24:MI') AS evening_start, to_char(c.evening_end,'HH24:MI') AS evening_end,
                to_char(c.absence_cutoff,'HH24:MI') AS absence_cutoff, to_char(c.evening_cutoff,'HH24:MI') AS evening_cutoff
           FROM centers c WHERE c.id = $1`, [id]);
      if (!center || !(await isWorkday(center, day))) continue;
      out.centers++;
      for (const period of ["morning", "evening"] as Period[]) {
        const b = periodBounds(center, period);
        if (minute < b.cutoff || minute > b.end + 120) continue;   // only between the cutoff and a little after the period
        // children registered after the cutoff (e.g. enrolled this morning) are not "absent" on their first day
        const missing = await q<{ id: string }>(
          `SELECT ch.id FROM center_children ch JOIN center_child_classes cc ON cc.child_id = ch.id AND cc.period = $3 AND cc.archived_at IS NULL
            WHERE ch.center_id = $1 AND ch.enrolled_on <= $2 AND ch.left_on IS NULL AND ch.created_at < $4
              AND NOT EXISTS (SELECT 1 FROM center_attendance a WHERE a.child_id = ch.id AND a.day = $2 AND a.period = $3)`,
          [center.id, day, period, riyadhToUtc(day, b.cutoff)]);
        for (const ch of missing) {
          try {
            await tx(async (c) => {
              const cls = await lockChildClass(c, ch.id, center, period).catch(() => null);
              if (!cls) return;   // class or period changed meanwhile
              const ins = await c.query<{ id: string }>(
                `INSERT INTO center_attendance (center_id, child_id, class_id, day, period, status, auto_absent) VALUES ($1,$2,$3,$4,$5,'absent', true)
                 ON CONFLICT (child_id, day, period) DO NOTHING RETURNING id`, [center.id, ch.id, cls.classId, day, period]);
              if (!ins.rows[0]) return;   // a scan landed in the meantime
              await event(c, ins.rows[0].id, "auto_absent", "system", null);
              await createNotice(c, center, ins.rows[0].id, ch.id, day);
              out.absent++;
            });
          } catch (e) { out.errors++; console.error("auto-absence child", ch.id, e); }
        }
      }
    } catch (e) { out.errors++; console.error("auto-absence centre", id, e); }
  }
  return out;
}

// ------------------------------------------------------------------ the guardian's reply

export const REASONS: Record<string, string> = { sick: "مرض", travel: "سفر", family: "ظرف عائلي", appointment: "موعد", other: "سبب آخر" };

export async function noticeByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  return one<{ id: string; child: string; center: string; day: string; period: Period; replied: boolean; expired: boolean; arrived: boolean }>(
    `SELECT n.id, split_part(ch.full_name, ' ', 1) AS child, c.name AS center, to_char(a.day,'YYYY-MM-DD') AS day, a.period,
            n.replied_at IS NOT NULL AS replied, (n.expires_at < now() OR ch.left_on IS NOT NULL) AS expired, a.status = 'present' AS arrived
       FROM center_absence_notices n JOIN center_attendance a ON a.id = n.attendance_id
       JOIN center_children ch ON ch.id = a.child_id JOIN centers c ON c.id = a.center_id
      WHERE n.token_hash = $1`, [sha256(token)]);
}

export async function replyToNotice(token: string, kind: string, text: string | null) {
  if (!Object.hasOwn(REASONS, kind)) throw new CenterError("اختر سبب الغياب.");
  return tx(async (c) => {
    const { rows } = await c.query<{ id: string; attendance_id: string; replied_at: Date | null; expired: boolean; arrived: boolean }>(
      `SELECT n.id, n.attendance_id, n.replied_at, (n.expires_at < now() OR ch.left_on IS NOT NULL) AS expired, a.status = 'present' AS arrived
         FROM center_absence_notices n JOIN center_attendance a ON a.id = n.attendance_id JOIN center_children ch ON ch.id = a.child_id
        WHERE n.token_hash = $1 FOR UPDATE OF n, a`, [sha256(token)]);
    const n = rows[0];
    if (!n) throw new CenterError("الرابط غير صالح.");
    if (n.replied_at) throw new CenterError("وصلنا ردك مسبقاً. شكراً لك.");
    if (n.expired) throw new CenterError("انتهت صلاحية الرابط. تواصل مع المركز مباشرة.");
    if (n.arrived) throw new CenterError("سُجّل حضور طفلك بعد ذلك، فلا حاجة لذكر سبب.");
    await c.query(`UPDATE center_absence_notices SET reason_kind = $2, reason_enc = $3, replied_at = now() WHERE id = $1`, [n.id, kind, text ? encrypt(text) : null]);
    await event(c, n.attendance_id, "reason", "guardian", null, REASONS[kind]);
  });
}

export const decryptReason = (enc: string | null) => decrypt(enc);
export { currentCenter };

// ------------------------------------------------------------------ corrections by the administration

export type AttendanceFix = { childId: string; day: string; period: Period; status: "present" | "absent"; inTime: string | null; outTime: string | null; reason: string };

/**
 * The owner / management set a child's record for a day and period (e.g. a scan was missed, a wrong pickup button).
 * The old values and the reason are kept as an append-only event; nothing is deleted.
 */
export async function correctAttendance(actor: SessionUser, center: Center, d: AttendanceFix) {
  if (!canCenter(actor, "center.children.manage")) throw new CenterError("تصحيح الحضور للإدارة.");
  const today = riyadhDateKey(new Date());
  if (d.day > today) throw new CenterError("لا يُصحَّح يوم لم يأتِ بعد.");
  const child = await getChild(actor, center.id, d.childId);
  if (!child) throw new CenterError("الطفل غير موجود.", "scope");
  if (d.day < child.enrolled_on || (child.left_on && d.day >= child.left_on)) throw new CenterError("اليوم خارج فترة تسجيل الطفل.");
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  if (d.status === "present") {
    if (!d.inTime) throw new CenterError("اختاري وقت الحضور.");
    if (d.outTime && mins(d.outTime) <= mins(d.inTime)) throw new CenterError("وقت الانصراف بعد وقت الحضور.");
  }
  const inAt = d.status === "present" && d.inTime ? riyadhToUtc(d.day, mins(d.inTime)) : null;
  const outAt = d.status === "present" && d.outTime ? riyadhToUtc(d.day, mins(d.outTime)) : null;
  if ((inAt && inAt > new Date()) || (outAt && outAt > new Date())) throw new CenterError("الوقت لم يأتِ بعد.");
  const late = inAt ? mins(d.inTime!) > periodBounds(center, d.period).cutoff : false;
  return tx(async (c) => {
    await c.query(`SELECT 1 FROM center_children WHERE id = $1 FOR UPDATE`, [d.childId]);
    const { rows } = await c.query<{ id: string; status: string; check_in_at: Date | null; check_out_at: Date | null; class_id: string }>(
      `SELECT id, status, check_in_at, check_out_at, class_id FROM center_attendance WHERE child_id = $1 AND day = $2 AND period = $3 FOR UPDATE`,
      [d.childId, d.day, d.period]);
    const a = rows[0];
    const before = a ? { status: a.status, in: a.check_in_at, out: a.check_out_at } : null;
    const after = { status: d.status, in: inAt, out: outAt };
    // a check-out by correction has no contact button pressed: it says so instead
    const outNote = outAt ? encrypt(`سُجّل الانصراف بتصحيح إداري: ${d.reason}`) : null;
    let attId: string;
    if (a) {
      await c.query(
        `UPDATE center_attendance SET status = $2, late = $3, check_in_at = $4, check_in_by = CASE WHEN $4::timestamptz IS NULL THEN NULL ELSE $7::uuid END,
                check_in_method = CASE WHEN $4::timestamptz IS NULL THEN NULL ELSE 'correction' END,
                check_out_at = $5, check_out_by = CASE WHEN $5::timestamptz IS NULL THEN NULL ELSE $7::uuid END,
                pickup_contact = CASE WHEN $5::timestamptz IS NULL THEN NULL ELSE pickup_contact END,
                pickup_exception_enc = CASE WHEN $5::timestamptz IS NULL THEN NULL WHEN pickup_contact IS NULL THEN COALESCE(pickup_exception_enc, $6) ELSE pickup_exception_enc END
          WHERE id = $1`, [a.id, d.status, late, inAt, outAt, outNote, actor.id]);
      attId = a.id;
    } else {
      const { rows: k } = await c.query<{ class_id: string }>(
        `SELECT class_id FROM center_child_classes WHERE child_id = $1 AND period = $2 ORDER BY archived_at NULLS FIRST LIMIT 1`, [d.childId, d.period]);
      if (!k[0]) throw new CenterError("الطفل غير مسجل في هذه الفترة.");
      const ins = await c.query<{ id: string }>(
        `INSERT INTO center_attendance (center_id, child_id, class_id, day, period, status, late, check_in_at, check_in_by, check_in_method, check_out_at, check_out_by, pickup_exception_enc)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $8::timestamptz IS NULL THEN NULL ELSE $10::uuid END, CASE WHEN $8::timestamptz IS NULL THEN NULL ELSE 'correction' END,
                 $9, CASE WHEN $9::timestamptz IS NULL THEN NULL ELSE $10::uuid END, $11) RETURNING id`,
        [center.id, d.childId, k[0].class_id, d.day, d.period, d.status, late, inAt, outAt, actor.id, outNote]);
      attId = ins.rows[0].id;
    }
    await c.query(`INSERT INTO center_attendance_events (attendance_id, kind, method, by_user, note_enc, before, after) VALUES ($1,'correction','correction',$2,$3,$4,$5)`,
      [attId, actor.id, encrypt(d.reason), before ? JSON.stringify(before) : null, JSON.stringify(after)]);
    // an absence turned into presence: the guardian no longer needs to explain it
    if (d.status === "present") await c.query(`UPDATE email_outbox SET status = 'skipped', error = 'صُحّح الغياب إلى حضور' WHERE dedupe_key = $1 AND status = 'queued'`, [`center_absence:${attId}`]);
    await audit("center.attendance.correction", "center_child", d.childId, actor.id, { day: d.day, period: d.period }, c);
  });
}
