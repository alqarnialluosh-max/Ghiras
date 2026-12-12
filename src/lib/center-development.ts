import "server-only";
import type { PoolClient } from "pg";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { CenterError, isUuid, myEmployment, type Center } from "./center";
import { getChild, type ChildRow } from "./center-children";
import { decrypt, encrypt, randomToken, sha256 } from "./crypto";
import { one, q, tx } from "./db";
import { enqueue } from "./email";
import { absUrl } from "./email-templates";
import { canCenter } from "./permissions";
import { addDaysKey, keyLabel, riyadhDateKey } from "./time";

// ------------------------------------------------------------------ the Ghiras skills guide

/** The default "منهج غِراس" guide a centre starts with; the administration can add, rename or retire skills. */
const DEFAULT_GUIDE: [string, [string, number, number][]][] = [
  ["اللغة والتواصل", [["يعبّر عن نفسه بجمل كاملة", 3, 6], ["يتعرّف على الحروف وأصواتها", 4, 6], ["يستمع إلى قصة ويجيب عن أسئلتها", 3, 6], ["يكتب اسمه", 4, 6]]],
  ["الرياضيات والتفكير", [["يعدّ حتى عشرة", 3, 5], ["يعدّ حتى عشرين ويقارن الأعداد", 5, 6], ["يتعرّف على الأشكال والألوان", 3, 5], ["يصنّف الأشياء ويرتّبها", 3, 6], ["يحلّ ألغازاً وأحاجي بسيطة", 4, 6]]],
  ["المهارات الحركية", [["يمسك القلم بطريقة صحيحة", 3, 6], ["يقصّ بالمقص على خط", 4, 6], ["يلوّن داخل الحدود", 3, 6], ["يقفز ويتوازن", 3, 6]]],
  ["المهارات الاجتماعية والعاطفية", [["يشارك أقرانه وينتظر دوره", 3, 6], ["يعبّر عن مشاعره بالكلمات", 3, 6], ["يتبع تعليمات الفصل", 3, 6], ["يحلّ الخلاف بهدوء", 4, 6]]],
  ["القيم والعادات", [["يستخدم كلمات اللطف (من فضلك، شكراً)", 3, 6], ["يحافظ على نظافته", 3, 6], ["يحفظ أذكار اليوم وسوراً قصيرة", 3, 6], ["يرتّب أغراضه بعد اللعب", 3, 6]]],
  ["الاستقلالية", [["يأكل بنفسه", 2, 5], ["يلبس حذاءه ومعطفه بنفسه", 3, 6], ["يستخدم دورة المياه بنفسه", 2, 5]]],
];

export const LEVELS: Record<number, string> = { 1: "بدأ", 2: "يتقدّم", 3: "متمكّن", 4: "متميّز" };
export const MOODS: Record<string, string> = { happy: "سعيد", calm: "هادئ", tired: "متعب", upset: "منزعج" };
export const MEALS: Record<string, string> = { all: "يأكل جيداً", some: "يأكل بعض وجبته", none: "يأكل قليلاً" };
/** Older daily reports only (the weekly report doesn't ask about rest). */
export const RESTS: Record<string, string> = { slept: "نام", rested: "ارتاح", none: "لم يرتح" };

/** The centre's guide (filled with the default guide the first time). */
export async function ensureGuide(centerId: string) {
  const has = await one(`SELECT 1 FROM center_skill_domains WHERE center_id = $1 LIMIT 1`, [centerId]);
  if (has) return;
  await tx(async (c) => {
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('guide:' || $1))`, [centerId]);
    const again = await c.query(`SELECT 1 FROM center_skill_domains WHERE center_id = $1 LIMIT 1`, [centerId]);
    if (again.rows.length) return;
    for (const [i, [domain, skills]] of DEFAULT_GUIDE.entries()) {
      const d = await c.query<{ id: string }>(`INSERT INTO center_skill_domains (center_id, name, sort) VALUES ($1,$2,$3) RETURNING id`, [centerId, domain, i]);
      for (const [j, [name, from, to]] of skills.entries())
        await c.query(`INSERT INTO center_skills (center_id, domain_id, name, age_from, age_to, sort) VALUES ($1,$2,$3,$4,$5,$6)`, [centerId, d.rows[0].id, name, from, to, j]);
    }
  });
}

export type Skill = { id: string; domain_id: string; domain: string; name: string; age_from: number; age_to: number; archived: boolean };
export async function listGuide(centerId: string, withArchived = false) {
  await ensureGuide(centerId);
  const domains = await q<{ id: string; name: string; archived: boolean }>(
    `SELECT id, name, archived_at IS NOT NULL AS archived FROM center_skill_domains WHERE center_id = $1 ${withArchived ? "" : "AND archived_at IS NULL"} ORDER BY sort, name`, [centerId]);
  const skills = await q<Skill>(
    `SELECT s.id, s.domain_id, d.name AS domain, s.name, s.age_from, s.age_to, s.archived_at IS NOT NULL AS archived
       FROM center_skills s JOIN center_skill_domains d ON d.id = s.domain_id
      WHERE s.center_id = $1 ${withArchived ? "" : "AND s.archived_at IS NULL AND d.archived_at IS NULL"} ORDER BY d.sort, s.sort, s.name`, [centerId]);
  return { domains, skills };
}

export async function saveSkill(actor: SessionUser, centerId: string, d: { id?: string; domain_id: string; name: string; age_from: number; age_to: number }) {
  if (!canCenter(actor, "center.development.publish")) throw new CenterError("دليل المهارات للإدارة.");
  if (!isUuid(d.domain_id) || (d.id && !isUuid(d.id))) throw new CenterError("مجال غير موجود.");
  if (d.age_to < d.age_from) throw new CenterError("العمر «إلى» بعد العمر «من».");
  return tx(async (c) => {
    const dom = await c.query(`SELECT 1 FROM center_skill_domains WHERE id = $1 AND center_id = $2 AND archived_at IS NULL`, [d.domain_id, centerId]);
    if (!dom.rows.length) throw new CenterError("مجال غير موجود.");
    try {
      if (d.id) {
        const r = await c.query(`UPDATE center_skills SET name = $3, age_from = $4, age_to = $5, domain_id = $6 WHERE id = $1 AND center_id = $2 AND archived_at IS NULL RETURNING id`,
          [d.id, centerId, d.name, d.age_from, d.age_to, d.domain_id]);
        if (!r.rows.length) throw new CenterError("المهارة غير موجودة.");
      } else {
        await c.query(`INSERT INTO center_skills (center_id, domain_id, name, age_from, age_to, sort, created_by)
                       VALUES ($1,$2,$3,$4,$5, (SELECT COALESCE(max(sort),0)+1 FROM center_skills WHERE domain_id = $2), $6)`,
          [centerId, d.domain_id, d.name, d.age_from, d.age_to, actor.id]);
      }
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new CenterError("توجد مهارة بهذا الاسم في المجال.");
      throw e;
    }
    await audit(d.id ? "center.skill.update" : "center.skill.create", "center", centerId, actor.id, { skill: d.id ?? null, name: d.name }, c);
  });
}

export async function saveDomain(actor: SessionUser, centerId: string, name: string) {
  if (!canCenter(actor, "center.development.publish")) throw new CenterError("دليل المهارات للإدارة.");
  try {
    await q(`INSERT INTO center_skill_domains (center_id, name, sort) VALUES ($1,$2,(SELECT COALESCE(max(sort),0)+1 FROM center_skill_domains WHERE center_id = $1))`, [centerId, name]);
    await audit("center.skill_domain.create", "center", centerId, actor.id, { name });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new CenterError("يوجد مجال بهذا الاسم.");
    throw e;
  }
}

/** Retired skills keep their history; they just stop being offered. */
export async function retireSkill(actor: SessionUser, centerId: string, skillId: string) {
  if (!canCenter(actor, "center.development.publish")) throw new CenterError("دليل المهارات للإدارة.");
  if (!isUuid(skillId)) throw new CenterError("المهارة غير موجودة.");
  const r = await one(`UPDATE center_skills SET archived_at = now() WHERE id = $1 AND center_id = $2 AND archived_at IS NULL RETURNING id`, [skillId, centerId]);
  if (!r) throw new CenterError("المهارة غير موجودة.");
  await audit("center.skill.retire", "center", centerId, actor.id, { skill: skillId });
}

// ------------------------------------------------------------------ who may write about a child

/** The child in her scope (her class, or all children for the administration), active, for development records. */
async function writableChild(actor: SessionUser, centerId: string, childId: string) {
  if (!canCenter(actor, "center.development")) throw new CenterError("التقارير والمهارات لمعلمة الفصل والإدارة.");
  const child = await getChild(actor, centerId, childId);
  if (!child) throw new CenterError("هذا الطفل ليس ضمن صلاحياتك.", "scope");
  if (child.left_on) throw new CenterError("انسحب هذا الطفل من المركز.", "left");
  return child;
}
const isAdministration = (actor: SessionUser) => actor.role === "admin" || canCenter(actor, "center.development.publish");

// ------------------------------------------------------------------ skills of a child

export type ChildSkill = Skill & { level: number | null; assessed_on: string | null; by_name: string | null; note_enc: string | null };

export async function childSkills(actor: SessionUser, centerId: string, childId: string) {
  const child = await getChild(actor, centerId, childId);
  if (!child) return null;
  const { domains, skills } = await listGuide(centerId);
  const latest = await q<{ skill_id: string; level: number; assessed_on: string; by_name: string; note_enc: string | null }>(
    `SELECT DISTINCT ON (a.skill_id) a.skill_id, a.level, to_char(a.assessed_on,'YYYY-MM-DD') AS assessed_on, u.full_name AS by_name, a.note_enc
       FROM center_skill_assessments a JOIN users u ON u.id = a.by_user
      WHERE a.child_id = $1 ORDER BY a.skill_id, a.assessed_on DESC, a.id DESC`, [childId]);
  const by = new Map(latest.map((l) => [l.skill_id, l]));
  return { child, domains, skills: skills.map((s) => ({ ...s, level: by.get(s.id)?.level ?? null, assessed_on: by.get(s.id)?.assessed_on ?? null,
    by_name: by.get(s.id)?.by_name ?? null, note_enc: by.get(s.id)?.note_enc ?? null })) as ChildSkill[] };
}

export async function assessSkill(actor: SessionUser, center: Center, childId: string, skillId: string, level: number, note: string | null) {
  if (!Number.isInteger(level) || level < 1 || level > 4) throw new CenterError("اختاري المستوى.");
  if (!isUuid(skillId)) throw new CenterError("المهارة غير موجودة.");
  await writableChild(actor, center.id, childId);
  return tx(async (c) => {
    const s = await c.query(`SELECT 1 FROM center_skills s JOIN center_skill_domains d ON d.id = s.domain_id
                              WHERE s.id = $1 AND s.center_id = $2 AND s.archived_at IS NULL AND d.archived_at IS NULL`, [skillId, center.id]);
    if (!s.rows.length) throw new CenterError("المهارة غير موجودة.");
    await c.query(`INSERT INTO center_skill_assessments (center_id, child_id, skill_id, level, assessed_on, note_enc, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [center.id, childId, skillId, level, riyadhDateKey(new Date()), note ? encrypt(note) : null, actor.id]);
  });
}

// ------------------------------------------------------------------ weekly reports (Sunday–Thursday)

export type WeeklyInput = { mood: string | null; meals: string | null; activities: string | null; note: string | null };
export type WeeklyRow = { child_id: string; week: string; mood: string | null; meals: string | null; rest: string | null; activities: string | null;
  note_enc: string | null; by_name: string; created_at: Date; versions: number };

/** The Sunday a date's week starts on (the centre's week is Sunday–Thursday). */
export function weekOf(dateKey: string) {
  return addDaysKey(dateKey, -new Date(`${dateKey}T12:00:00Z`).getUTCDay());
}
export const thisWeek = () => weekOf(riyadhDateKey(new Date()));
/** How far back a report can be written: the teacher this week and last week; the administration eight weeks. */
export function earliestWeek(actor: SessionUser) { return addDaysKey(thisWeek(), isAdministration(actor) ? -7 * 8 : -7); }
export function weekLabel(week: string) { return `أسبوع ${keyLabel(week)}`; }

/** One report per child per week; every save is a new version (the latest shows). */
export async function saveWeekly(actor: SessionUser, center: Center, childId: string, week: string, d: WeeklyInput) {
  const child = await writableChild(actor, center.id, childId);
  if (weekOf(week) !== week) throw new CenterError("الأسبوع غير صحيح.");
  if (week > thisWeek()) throw new CenterError("لا يُكتب تقرير لأسبوع لم يأتِ.");
  if (week < earliestWeek(actor)) throw new CenterError(isAdministration(actor) ? "التقرير خلال ثمانية أسابيع." : "يُكتب التقرير لهذا الأسبوع والأسبوع الماضي.");
  if (addDaysKey(week, 6) < child.enrolled_on) throw new CenterError("الأسبوع قبل تسجيل الطفل.");
  if ((d.mood && !Object.hasOwn(MOODS, d.mood)) || (d.meals && !Object.hasOwn(MEALS, d.meals))) throw new CenterError("اختيار غير صحيح.");
  if (!d.mood && !d.meals && !d.activities && !d.note) throw new CenterError("اكتبي شيئاً في التقرير.");
  await q(`INSERT INTO center_weekly_reports (center_id, child_id, week_start, mood, meals, activities, note_enc, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [center.id, childId, week, d.mood, d.meals, d.activities, d.note ? encrypt(d.note) : null, actor.id]);
}

const WEEKLY_COLS = `DISTINCT ON (r.child_id, r.week_start) r.child_id, to_char(r.week_start,'YYYY-MM-DD') AS week, r.mood, r.meals, r.rest, r.activities, r.note_enc,
  u.full_name AS by_name, r.created_at, (count(*) OVER (PARTITION BY r.child_id, r.week_start))::int AS versions`;

export async function weeklyHistory(actor: SessionUser, centerId: string, childId: string, weeks = 8) {
  if (!(await getChild(actor, centerId, childId))) return [];
  return q<WeeklyRow>(
    `SELECT ${WEEKLY_COLS} FROM center_weekly_reports r JOIN users u ON u.id = r.by_user
      WHERE r.child_id = $1 AND r.week_start >= $2 ORDER BY r.child_id, r.week_start DESC, r.id DESC`, [childId, addDaysKey(thisWeek(), -7 * weeks)]);
}

/** The class sheet for a week: her children (or all, for the administration), days present that week, and their report so far. */
export async function classWeek(actor: SessionUser, center: Center, week: string, classId?: string) {
  if (!canCenter(actor, "center.development")) return [];
  const all = actor.role === "admin" || canCenter(actor, "center.children.all");
  const params: unknown[] = [center.id, week, addDaysKey(week, 6)];
  let scope = "";
  if (!all) {
    const emp = await myEmployment(actor.id);
    if (!emp || emp.center_id !== center.id) return [];
    params.push(emp.id); scope = `AND cc.teacher_id = $${params.length}`;
  }
  if (classId && isUuid(classId)) { params.push(classId); scope += ` AND cc.class_id = $${params.length}`; }
  const kids = await q<{ child_id: string; full_name: string; class_name: string; days_present: number }>(
    `SELECT DISTINCT ON (ch.full_name, ch.id) ch.id AS child_id, ch.full_name, k.name AS class_name,
            (SELECT count(DISTINCT a.day) FROM center_attendance a WHERE a.child_id = ch.id AND a.day BETWEEN $2 AND $3 AND a.status = 'present')::int AS days_present
       FROM center_children ch JOIN center_child_classes cc ON cc.child_id = ch.id AND cc.archived_at IS NULL
       JOIN center_classes k ON k.id = cc.class_id
      WHERE ch.center_id = $1 AND ch.left_on IS NULL AND ch.enrolled_on <= $3 ${scope}
      ORDER BY ch.full_name, ch.id, (k.period = 'evening')`, params);
  if (!kids.length) return [];
  const reports = await q<WeeklyRow>(
    `SELECT ${WEEKLY_COLS} FROM center_weekly_reports r JOIN users u ON u.id = r.by_user
      WHERE r.child_id = ANY($1) AND r.week_start = $2 ORDER BY r.child_id, r.week_start, r.id DESC`, [kids.map((k) => k.child_id), week]);
  const by = new Map(reports.map((r) => [r.child_id, r]));
  return kids.map((k) => ({ ...k, report: by.get(k.child_id) ?? null }));
}

// ------------------------------------------------------------------ monthly reports

export function monthStart(month: string) { return `${month}-01`; }
function monthEnd(month: string) {
  const [y, m] = month.split("-").map(Number);
  return riyadhDateKey(new Date(Date.UTC(y, m, 0, 12)));
}

export type MonthSummary = {
  attendance: { present: number; absent: number; late: number };
  skills: { domain: string; name: string; level: number; before: number | null }[];
  days_reported: number;                         // weeks with a report (name kept for published snapshots)
  notes: { day: string; note_enc: string }[];    // day = the week's Sunday
};

/** What the month looked like: attendance, the skills assessed this month (with the level before), the teacher's notes to the family. */
export async function monthSummary(centerId: string, childId: string, month: string): Promise<MonthSummary> {
  const from = monthStart(month), to = monthEnd(month);
  const [att, skills, daily] = await Promise.all([
    one<{ present: number; absent: number; late: number }>(
      `SELECT count(DISTINCT day) FILTER (WHERE status = 'present')::int AS present,
              count(DISTINCT day) FILTER (WHERE status = 'absent' AND day NOT IN (SELECT day FROM center_attendance x WHERE x.child_id = $1 AND x.status = 'present'))::int AS absent,
              count(DISTINCT day) FILTER (WHERE late)::int AS late
         FROM center_attendance WHERE child_id = $1 AND center_id = $4 AND day BETWEEN $2 AND $3`, [childId, from, to, centerId]),
    q<{ domain: string; name: string; level: number; before: number | null }>(
      `SELECT d.name AS domain, s.name, m.level,
              COALESCE((SELECT b.level FROM center_skill_assessments b WHERE b.child_id = $1 AND b.skill_id = s.id AND b.assessed_on < $2
                ORDER BY b.assessed_on DESC, b.id DESC LIMIT 1),
               (SELECT f.level FROM center_skill_assessments f WHERE f.child_id = $1 AND f.skill_id = s.id AND f.assessed_on BETWEEN $2 AND $3
                ORDER BY f.assessed_on, f.id LIMIT 1)) AS before
         FROM (SELECT DISTINCT ON (skill_id) skill_id, level FROM center_skill_assessments
                WHERE child_id = $1 AND assessed_on BETWEEN $2 AND $3 ORDER BY skill_id, assessed_on DESC, id DESC) m
         JOIN center_skills s ON s.id = m.skill_id JOIN center_skill_domains d ON d.id = s.domain_id
        ORDER BY d.sort, s.sort`, [childId, from, to]),
    q<{ day: string; note_enc: string | null }>(
      `SELECT DISTINCT ON (week_start) to_char(week_start,'YYYY-MM-DD') AS day, note_enc FROM center_weekly_reports
        WHERE child_id = $1 AND week_start BETWEEN $2 AND $3 ORDER BY week_start, id DESC`, [childId, from, to]),
  ]);
  return { attendance: att ?? { present: 0, absent: 0, late: 0 }, skills, days_reported: daily.length,
    notes: daily.filter((d): d is { day: string; note_enc: string } => !!d.note_enc) };
}

export type MonthlyRow = { id: string; status: string; comment_enc: string | null; published_at: Date | null; emailed: boolean | null; updated_at: Date; revoked: boolean; v: string };
export async function getMonthly(childId: string, month: string) {
  return one<MonthlyRow>(`SELECT id, status, comment_enc, published_at, emailed, updated_at, token_revoked_at IS NOT NULL AS revoked, to_char(updated_at,'YYYYMMDDHH24MISSUS') AS v FROM center_monthly_reports WHERE child_id = $1 AND month = $2`,
    [childId, monthStart(month)]);
}

const currentMonth = () => riyadhDateKey(new Date()).slice(0, 7);
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The months a report can be written for: from the child's enrolment month to this month. */
export function firstMonth(child: Pick<ChildRow, "enrolled_on">) { const e = child.enrolled_on.slice(0, 7); return e > "2024-01" ? e : "2024-01"; }
export function validMonth(child: Pick<ChildRow, "enrolled_on">, month: string | undefined): month is string {
  return !!month && MONTH_RE.test(month) && month >= firstMonth(child) && month <= currentMonth();
}
/** A month is published once it's over — or in its last three days, so families get it on time. */
export function publishable(month: string) {
  return month < currentMonth() || (month === currentMonth() && riyadhDateKey(new Date()) >= addDaysKey(monthEnd(month), -2));
}
/** The teacher writes for active children; the administration may still finish the month a child left in. */
export function monthOpenFor(actor: SessionUser, child: Pick<ChildRow, "left_on">, month: string) {
  if (!child.left_on) return true;
  return isAdministration(actor) && monthStart(month) < child.left_on;
}
async function monthlyChild(actor: SessionUser, centerId: string, childId: string, month: string) {
  if (!canCenter(actor, "center.development")) throw new CenterError("التقارير والمهارات لمعلمة الفصل والإدارة.");
  const child = await getChild(actor, centerId, childId);
  if (!child) throw new CenterError("هذا الطفل ليس ضمن صلاحياتك.", "scope");
  if (!validMonth(child, month)) throw new CenterError("الشهر غير صحيح (من شهر التسجيل حتى الشهر الحالي).");
  if (!monthOpenFor(actor, child, month)) throw new CenterError("انسحب هذا الطفل من المركز.", "left");
  return child;
}

/** The teacher's comment for the month; "ready" sends it to the administration for publishing. A published report can't change. */
export async function saveMonthly(actor: SessionUser, center: Center, childId: string, month: string, comment: string, ready: boolean) {
  await monthlyChild(actor, center.id, childId, month);
  return tx(async (c) => {
    const locked = await c.query<{ left_on: string | null }>(`SELECT to_char(left_on,'YYYY-MM-DD') AS left_on FROM center_children WHERE id = $1 FOR UPDATE`, [childId]);
    if (!monthOpenFor(actor, { left_on: locked.rows[0]?.left_on ?? null }, month)) throw new CenterError("انسحب هذا الطفل من المركز.", "left");
    const { rows } = await c.query<{ id: string; status: string }>(`SELECT id, status FROM center_monthly_reports WHERE child_id = $1 AND month = $2 FOR UPDATE`, [childId, monthStart(month)]);
    if (rows[0]?.status === "published") throw new CenterError("نُشر تقرير هذا الشهر ولا يُعدَّل.", "published");
    const status = ready ? "ready" : "draft";
    if (rows[0]) {
      await c.query(`UPDATE center_monthly_reports SET comment_enc = $2, status = $3, ready_by = CASE WHEN $3 = 'ready' THEN $4::uuid ELSE NULL END WHERE id = $1`,
        [rows[0].id, encrypt(comment), status, actor.id]);
    } else {
      await c.query(`INSERT INTO center_monthly_reports (center_id, child_id, month, comment_enc, status, ready_by, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [center.id, childId, monthStart(month), encrypt(comment), status, ready ? actor.id : null, actor.id]);
    }
  });
}

/**
 * The administration publishes: the figures are frozen, the family gets a private link by email.
 * Returns whether the guardian was emailed.
 */
export async function publishMonthly(actor: SessionUser, center: Center, childId: string, month: string, seenVersion: string) {
  if (!canCenter(actor, "center.development.publish")) throw new CenterError("نشر التقارير الشهرية للإدارة.");
  const child = await monthlyChild(actor, center.id, childId, month);
  if (!publishable(month)) throw new CenterError("يُنشر تقرير الشهر في أيامه الثلاثة الأخيرة أو بعد انتهائه.", "early");
  const summary = await monthSummary(center.id, childId, month);
  return tx(async (c) => {
    const { rows } = await c.query<{ id: string; status: string; comment_enc: string | null; v: string }>(
      `SELECT id, status, comment_enc, to_char(updated_at,'YYYYMMDDHH24MISSUS') AS v FROM center_monthly_reports WHERE child_id = $1 AND month = $2 FOR UPDATE`, [childId, monthStart(month)]);
    const r = rows[0];
    if (!r || !r.comment_enc) throw new CenterError("اكتبي تعليق المعلمة على الشهر أولاً.", "no_comment");
    if (r.status === "published") throw new CenterError("نُشر تقرير هذا الشهر مسبقاً.", "published");
    if (r.status !== "ready") throw new CenterError("التقرير مسودة؛ يُنشر بعد أن تُرسله المعلمة للإدارة.", "draft");
    if (r.v !== seenVersion) throw new CenterError("عُدّل التقرير بعد فتحك للصفحة؛ راجعيه ثم انشريه.", "stale");
    const token = randomToken(16);
    await c.query(`UPDATE center_monthly_reports SET status = 'published', published_by = $2, published_at = now(), snapshot = $3, token_hash = $4, token_enc = $5 WHERE id = $1`,
      [r.id, actor.id, JSON.stringify(summary), sha256(token), encrypt(token)]);
    const emailed = await sendLink(c, center, childId, month, r.id, child.full_name, token, "publish");
    await c.query(`UPDATE center_monthly_reports SET emailed = $2 WHERE id = $1`, [r.id, emailed]);
    await audit("center.monthly.publish", "center_child", childId, actor.id, { month }, c);
    return emailed;
  });
}

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
export function monthLabel(month: string) { const [y, m] = month.split("-").map(Number); return `${MONTHS[m - 1]} ${y}`; }

/** The month's list for the administration / teacher: her children (or all) and where their report stands. */
export async function monthlyList(actor: SessionUser, center: Center, month: string, classId?: string) {
  if (!canCenter(actor, "center.development")) return [];
  const all = actor.role === "admin" || canCenter(actor, "center.children.all");
  const params: unknown[] = [center.id, monthStart(month), monthEnd(month)];
  let scope = "";
  if (!all) {
    const emp = await myEmployment(actor.id);
    if (!emp || emp.center_id !== center.id) return [];
    params.push(emp.id); scope = `AND cc.teacher_id = $${params.length} AND cc.archived_at IS NULL AND ch.left_on IS NULL`;
  }
  if (classId && isUuid(classId)) { params.push(classId); scope += ` AND cc.class_id = $${params.length}`; }
  return q<{ child_id: string; full_name: string; class_name: string; status: string | null; emailed: boolean | null; has_email: boolean }>(
    `SELECT DISTINCT ON (ch.full_name, ch.id) ch.id AS child_id, ch.full_name, k.name AS class_name, m.status, m.emailed,
            EXISTS (SELECT 1 FROM center_child_contacts g WHERE g.child_id = ch.id AND g.is_primary AND g.removed_at IS NULL AND g.email IS NOT NULL) AS has_email
       FROM center_children ch JOIN center_child_classes cc ON cc.child_id = ch.id JOIN center_classes k ON k.id = cc.class_id
       LEFT JOIN center_monthly_reports m ON m.child_id = ch.id AND m.month = $2
      WHERE ch.center_id = $1 AND ch.enrolled_on <= $3 AND (ch.left_on IS NULL OR ch.left_on > $2) ${scope}
      ORDER BY ch.full_name, ch.id, (k.period = 'evening')`, params);
}

// ------------------------------------------------------------------ the family's view (private link)

export async function reportByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  return one<{ child: string; center: string; month: string; comment_enc: string; snapshot: MonthSummary; published_at: Date }>(
    `SELECT split_part(ch.full_name, ' ', 1) AS child, c.name AS center, to_char(m.month,'YYYY-MM') AS month, m.comment_enc, m.snapshot, m.published_at
       FROM center_monthly_reports m JOIN center_children ch ON ch.id = m.child_id JOIN centers c ON c.id = m.center_id
      WHERE m.token_hash = $1 AND m.status = 'published' AND m.token_revoked_at IS NULL AND m.published_at > now() - interval '400 days'`, [sha256(token)]);
}

// ------------------------------------------------------------------ the family's link, after publishing (administration, audited)

async function publishedFor(c: PoolClient, actor: SessionUser, center: Center, childId: string, month: string) {
  if (!canCenter(actor, "center.development.publish")) throw new CenterError("روابط التقارير للإدارة.");
  if (!isUuid(childId) || !MONTH_RE.test(month)) throw new CenterError("طلب غير صالح.");
  const { rows } = await c.query<{ id: string; token_enc: string; token_revoked_at: Date | null; emailed: boolean | null; child: string }>(
    `SELECT m.id, m.token_enc, m.token_revoked_at, m.emailed, ch.full_name AS child FROM center_monthly_reports m JOIN center_children ch ON ch.id = m.child_id
      WHERE m.child_id = $1 AND m.month = $2 AND m.center_id = $3 AND m.status = 'published' FOR UPDATE OF m`, [childId, monthStart(month), center.id]);
  if (!rows[0]) throw new CenterError("لا يوجد تقرير منشور لهذا الشهر.");
  return rows[0];
}
async function sendLink(c: PoolClient, center: Center, childId: string, month: string, reportId: string, childName: string, token: string, key: string) {
  const { rows: g } = await c.query<{ full_name: string; email: string | null }>(
    `SELECT full_name, email FROM center_child_contacts WHERE child_id = $1 AND is_primary AND removed_at IS NULL`, [childId]);
  if (!g[0]?.email) return false;
  await enqueue(c, { to: g[0].email, template: "center_monthly", dedupeKey: `center_monthly:${reportId}:${key}`, params: {
    name: g[0].full_name.split(" ")[0], child: childName.split(" ")[0], month: monthLabel(month), center: center.name,
    link_enc: encrypt(absUrl(`/report/${token}`))! } });
  return true;
}
const minuteKey = () => new Date().toISOString().slice(0, 16);

/** The link itself, to send another way (WhatsApp, in person). Every look is recorded. */
export async function showLink(actor: SessionUser, center: Center, childId: string, month: string) {
  return tx(async (c) => {
    const r = await publishedFor(c, actor, center, childId, month);
    if (r.token_revoked_at) throw new CenterError("أُلغي رابط هذا التقرير؛ أصدري رابطاً جديداً.");
    await c.query(`INSERT INTO center_monthly_report_events (report_id, kind, by_user) VALUES ($1,'link_shown',$2)`, [r.id, actor.id]);
    return absUrl(`/report/${decrypt(r.token_enc)}`);
  });
}

/** Email the link again to the current primary guardian (e.g. an email added after publishing). */
export async function resendLink(actor: SessionUser, center: Center, childId: string, month: string) {
  return tx(async (c) => {
    const r = await publishedFor(c, actor, center, childId, month);
    if (r.token_revoked_at) throw new CenterError("أُلغي رابط هذا التقرير؛ أصدري رابطاً جديداً.");
    const n = await c.query(`SELECT count(*)::int AS n FROM center_monthly_report_events WHERE report_id = $1 AND kind IN ('resent','reissued')`, [r.id]);
    if (n.rows[0].n >= 5) throw new CenterError("أُعيد إرسال هذا التقرير مرات كثيرة.");
    const ok = await sendLink(c, center, childId, month, r.id, r.child, decrypt(r.token_enc)!, minuteKey());
    if (!ok) throw new CenterError("لا يوجد بريد لولي الأمر الأساسي. أضيفيه في ملف الطفل ثم أعيدي الإرسال.");
    if (r.emailed !== true) await c.query(`UPDATE center_monthly_reports SET emailed = true WHERE id = $1`, [r.id]);
    await c.query(`INSERT INTO center_monthly_report_events (report_id, kind, by_user) VALUES ($1,'resent',$2)`, [r.id, actor.id]);
  });
}

/** Stop a leaked link (or after a change of guardian). The report stays; a new link can be issued. */
export async function revokeLink(actor: SessionUser, center: Center, childId: string, month: string, reason: string) {
  return tx(async (c) => {
    const r = await publishedFor(c, actor, center, childId, month);
    if (r.token_revoked_at) throw new CenterError("الرابط ملغى مسبقاً.");
    await c.query(`UPDATE center_monthly_reports SET token_revoked_at = now() WHERE id = $1`, [r.id]);
    await c.query(`INSERT INTO center_monthly_report_events (report_id, kind, by_user, detail) VALUES ($1,'revoked',$2,$3)`, [r.id, actor.id, reason]);
    await audit("center.monthly.link_revoke", "center_child", childId, actor.id, { month }, c);
  });
}

/** A new link replacing a revoked one; emailed to the current primary guardian if there's an email. */
export async function reissueLink(actor: SessionUser, center: Center, childId: string, month: string) {
  return tx(async (c) => {
    const r = await publishedFor(c, actor, center, childId, month);
    if (!r.token_revoked_at) throw new CenterError("الرابط الحالي فعّال؛ ألغيه أولاً.");
    const token = randomToken(16);
    await c.query(`UPDATE center_monthly_reports SET token_hash = $2, token_enc = $3, token_revoked_at = NULL WHERE id = $1`, [r.id, sha256(token), encrypt(token)]);
    const ok = await sendLink(c, center, childId, month, r.id, r.child, token, minuteKey());
    if (ok && r.emailed !== true) await c.query(`UPDATE center_monthly_reports SET emailed = true WHERE id = $1`, [r.id]);
    await c.query(`INSERT INTO center_monthly_report_events (report_id, kind, by_user) VALUES ($1,'reissued',$2)`, [r.id, actor.id]);
    await audit("center.monthly.link_reissue", "center_child", childId, actor.id, { month, emailed: ok }, c);
    return ok;
  });
}

export async function linkState(reportId: string) {
  return one<{ revoked: boolean; events: number }>(
    `SELECT (m.token_revoked_at IS NOT NULL) AS revoked, (SELECT count(*)::int FROM center_monthly_report_events e WHERE e.report_id = m.id) AS events
       FROM center_monthly_reports m WHERE m.id = $1`, [reportId]);
}

export const openDev = (enc: string | null) => decrypt(enc);
export type { ChildRow, PoolClient };
