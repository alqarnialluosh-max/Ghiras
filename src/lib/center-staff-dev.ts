import "server-only";
import { DEV_GOALS } from "@/data/center-development";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { CenterError, isUuid, type Center } from "./center";
import { oversees } from "./center-staff-time";
import { decrypt, encrypt } from "./crypto";
import { one, q, tx } from "./db";
import { canCenter, CENTER_ROLES, isCenterRole } from "./permissions";
import { addDaysKey, riyadhDateKey } from "./time";

export const KINDS = { professional: "مهني", administrative: "إداري" } as const;
export const METHODS = { course: "دورة", certificate: "شهادة", skill: "مهارة", task: "مهمة" } as const;
export const STATUS = { open: "قيد التنفيذ", submitted: "بانتظار التحقق", achieved: "تحقق", waived: "مُعفى" } as const;

/** A date `months` after `from` (same day of month, clamped to the month's end). */
export function addMonthsKey(from: string, months: number) {
  const [y, m, d] = from.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 1 + months, Math.min(d, last), 12));
  return t.toISOString().slice(0, 10);
}

/** The centre's development plans per job title, starting from the founder's proposed set the first time. */
export async function ensureDevTemplates(centerId: string) {
  if (await one(`SELECT 1 FROM center_dev_templates WHERE center_id = $1 LIMIT 1`, [centerId])) return;
  await tx(async (c) => {
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('devplan:' || $1))`, [centerId]);
    if ((await c.query(`SELECT 1 FROM center_dev_templates WHERE center_id = $1 LIMIT 1`, [centerId])).rows.length) return;
    for (const [i, g] of DEV_GOALS.entries())
      await c.query(`INSERT INTO center_dev_templates (center_id, role, title, kind, method, provider, months, evidence, mandatory, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [centerId, g.role, g.title, g.kind, g.method, g.provider, g.months, g.evidence, g.mandatory, i]);
  });
}

/**
 * Every active member of staff has her job title's goals, due `months` after she was hired
 * (or after the goal was adopted, for staff hired before it). Idempotent.
 */
export async function syncGoals(centerId: string) {
  await ensureDevTemplates(centerId);
  const missing = await q<{ staff_id: string; template_id: string; title: string; kind: string; method: string; provider: string | null; evidence: string; mandatory: boolean; due_from: string; months: number }>(
    `SELECT cs.id AS staff_id, t.id AS template_id, t.title, t.kind, t.method, t.provider, t.evidence, t.mandatory, t.months,
            to_char(GREATEST(cs.hired_on, (t.created_at AT TIME ZONE 'Asia/Riyadh')::date), 'YYYY-MM-DD') AS due_from
       FROM center_staff cs JOIN users u ON u.id = cs.user_id
       JOIN center_dev_templates t ON t.center_id = cs.center_id AND t.role = u.staff_role AND t.archived_at IS NULL
      WHERE cs.center_id = $1 AND cs.ended_on IS NULL
        AND NOT EXISTS (SELECT 1 FROM center_dev_goals g WHERE g.staff_id = cs.id AND g.template_id = t.id)`, [centerId]);
  for (const m of missing) {
    await tx(async (c) => {
      const r = await c.query<{ id: string }>(
        `INSERT INTO center_dev_goals (center_id, staff_id, template_id, title, kind, method, provider, evidence_hint, mandatory, due_on)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
        [centerId, m.staff_id, m.template_id, m.title, m.kind, m.method, m.provider, m.evidence, m.mandatory, addMonthsKey(m.due_from, m.months)]);
      if (r.rows[0]) await c.query(`INSERT INTO center_dev_goal_events (goal_id, kind) VALUES ($1, 'assigned')`, [r.rows[0].id]);
    });
  }
}

export type GoalRow = {
  id: string; staff_id: string; title: string; kind: keyof typeof KINDS; method: keyof typeof METHODS; provider: string | null; evidence_hint: string;
  mandatory: boolean; due_on: string; status: keyof typeof STATUS; evidence_enc: string | null; submitted_at: Date | null; decided_at: Date | null;
  decision_note: string | null; decided_name: string | null; overdue: boolean; returned: boolean;
};
const GOAL_COLS = `g.id, g.staff_id, g.title, g.kind, g.method, g.provider, g.evidence_hint, g.mandatory, to_char(g.due_on,'YYYY-MM-DD') AS due_on, g.status,
  g.evidence_enc, g.submitted_at, g.decided_at, g.decision_note, d.full_name AS decided_name,
  (g.status IN ('open', 'submitted') AND g.due_on < (now() AT TIME ZONE 'Asia/Riyadh')::date) AS overdue,
  EXISTS (SELECT 1 FROM center_dev_goal_events e WHERE e.goal_id = g.id AND e.kind = 'returned'
           AND e.id = (SELECT max(x.id) FROM center_dev_goal_events x WHERE x.goal_id = g.id)) AS returned`;

export async function goalsOf(staffId: string) {
  return q<GoalRow>(`SELECT ${GOAL_COLS} FROM center_dev_goals g LEFT JOIN users d ON d.id = g.decided_by
                      WHERE g.staff_id = $1 ORDER BY g.status IN ('achieved', 'waived'), g.mandatory DESC, g.due_on, g.title`, [staffId]);
}

type Emp = { staff_id: string; user_id: string; full_name: string; staff_role: string; permissions: string[] | null; job_title: string; hired_on: string };
async function employee(centerId: string, staffId: string) {
  if (!isUuid(staffId)) return null;
  return one<Emp>(
    `SELECT cs.id AS staff_id, u.id AS user_id, u.full_name, u.staff_role, u.permissions, cs.job_title, to_char(cs.hired_on,'YYYY-MM-DD') AS hired_on
       FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE cs.id = $1 AND cs.center_id = $2 AND cs.ended_on IS NULL`, [staffId, centerId]);
}
export async function myStaffId(user: SessionUser, centerId: string) {
  return (await one<{ id: string }>(`SELECT id FROM center_staff WHERE user_id = $1 AND center_id = $2 AND ended_on IS NULL`, [user.id, centerId]))?.id ?? null;
}

/** Her own plan. */
export async function myPlan(user: SessionUser, center: Center) {
  await syncGoals(center.id);
  const sid = await myStaffId(user, center.id);
  return sid ? goalsOf(sid) : [];
}

/** An employee's plan, for the owner or someone who oversees her (never her own through this door). */
export async function planFor(actor: SessionUser, center: Center, staffId: string) {
  const e = await employee(center.id, staffId);
  if (!e || !canCenter(actor, "center.staff.view") || !(actor.role === "admin" || oversees(actor, e))) return null;
  await syncGoals(center.id);
  return { employee: e, goals: await goalsOf(staffId), canDecide: actor.role === "admin" || oversees(actor, e) };
}

/** The whole team's progress (owner / manager). */
export async function teamProgress(actor: SessionUser, center: Center) {
  if (!canCenter(actor, "center.staff.view")) return [];
  await syncGoals(center.id);
  const rows = await q<Emp & { total: number; achieved: number; submitted: number; overdue: number; mandatory_open: number; next_due: string | null }>(
    `SELECT cs.id AS staff_id, u.id AS user_id, u.full_name, u.staff_role, u.permissions, cs.job_title, to_char(cs.hired_on,'YYYY-MM-DD') AS hired_on,
            count(g.id)::int AS total, count(g.id) FILTER (WHERE g.status = 'achieved')::int AS achieved,
            count(g.id) FILTER (WHERE g.status = 'submitted')::int AS submitted,
            count(g.id) FILTER (WHERE g.status IN ('open','submitted') AND g.due_on < (now() AT TIME ZONE 'Asia/Riyadh')::date)::int AS overdue,
            count(g.id) FILTER (WHERE g.mandatory AND g.status IN ('open','submitted'))::int AS mandatory_open,
            to_char(min(g.due_on) FILTER (WHERE g.status IN ('open','submitted')),'YYYY-MM-DD') AS next_due
       FROM center_staff cs JOIN users u ON u.id = cs.user_id LEFT JOIN center_dev_goals g ON g.staff_id = cs.id
      WHERE cs.center_id = $1 AND cs.ended_on IS NULL GROUP BY cs.id, u.id ORDER BY u.full_name`, [center.id]);
  return rows.map((r) => ({ ...r, role: isCenterRole(r.staff_role) ? CENTER_ROLES[r.staff_role].label : r.staff_role, mine: r.user_id === actor.id,
    canOpen: actor.role === "admin" || oversees(actor, r) }));
}

/** She submits what proves it (a certificate number, the course, a link, a short note). */
export async function submitEvidence(user: SessionUser, center: Center, goalId: string, evidence: string) {
  if (!isUuid(goalId)) throw new CenterError("الهدف غير موجود.");
  const sid = await myStaffId(user, center.id);
  return tx(async (c) => {
    const { rows } = await c.query<{ status: string }>(`SELECT status FROM center_dev_goals WHERE id = $1 AND staff_id = $2 FOR UPDATE`, [goalId, sid]);
    if (!rows[0]) throw new CenterError("الهدف غير موجود.");
    if (rows[0].status !== "open") throw new CenterError(rows[0].status === "submitted" ? "أرسلتِ الدليل وهو بانتظار التحقق." : "هذا الهدف مغلق.");
    await c.query(`UPDATE center_dev_goals SET status = 'submitted', evidence_enc = $2, submitted_at = now() WHERE id = $1`, [goalId, encrypt(evidence)]);
    await c.query(`INSERT INTO center_dev_goal_events (goal_id, kind, by_user) VALUES ($1, 'submitted', $2)`, [goalId, user.id]);
  });
}

/** Whoever oversees her: achieved, returned (with what's missing), or — for non-mandatory goals — waived with a reason. */
export async function decideGoal(actor: SessionUser, center: Center, goalId: string, decision: "achieve" | "return" | "waive", note: string | null) {
  if (!isUuid(goalId)) throw new CenterError("الهدف غير موجود.");
  return tx(async (c) => {
    const { rows } = await c.query<{ status: string; mandatory: boolean; staff_id: string }>(
      `SELECT status, mandatory, staff_id FROM center_dev_goals WHERE id = $1 AND center_id = $2 FOR UPDATE`, [goalId, center.id]);
    const g = rows[0];
    if (!g) throw new CenterError("الهدف غير موجود.");
    const e = await employee(center.id, g.staff_id);
    if (!e || !(actor.role === "admin" || oversees(actor, e))) throw new CenterError("التحقق من أهداف هذه الموظفة لمن يشرف عليها.", "scope");
    if (g.status === "achieved" || g.status === "waived") throw new CenterError("هذا الهدف مغلق.");
    if (decision === "achieve") {
      if (g.status !== "submitted" && actor.role !== "admin") throw new CenterError("لم تُرسل الموظفة دليلاً بعد.");
      await c.query(`UPDATE center_dev_goals SET status = 'achieved', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1`, [goalId, actor.id, note]);
    } else if (decision === "return") {
      if (g.status !== "submitted") throw new CenterError("لا يوجد دليل لإعادته.");
      if (!note) throw new CenterError("اكتب ما ينقص الدليل.");
      await c.query(`UPDATE center_dev_goals SET status = 'open' WHERE id = $1`, [goalId]);
    } else {
      if (g.mandatory) throw new CenterError("هذا هدف إلزامي للترخيص أو النظام؛ لا يُعفى منه.");
      if (!note) throw new CenterError("اكتب سبب الإعفاء.");
      await c.query(`UPDATE center_dev_goals SET status = 'waived', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1`, [goalId, actor.id, note]);
    }
    await c.query(`INSERT INTO center_dev_goal_events (goal_id, kind, by_user, note) VALUES ($1,$2,$3,$4)`,
      [goalId, decision === "achieve" ? "achieved" : decision === "return" ? "returned" : "waived", actor.id, note]);
    await audit(`center.devgoal.${decision}`, "center_staff", g.staff_id, actor.id, { goal: goalId }, c);
  });
}

/** A goal for one person (beyond her job title's plan). */
export async function addGoal(actor: SessionUser, center: Center, staffId: string, d: { title: string; kind: string; method: string; provider: string | null; evidence: string; due_on: string }) {
  const e = await employee(center.id, staffId);
  if (!e || !(actor.role === "admin" || oversees(actor, e))) throw new CenterError("إضافة الأهداف لمن يشرف على الموظفة.", "scope");
  if (!Object.hasOwn(KINDS, d.kind) || !Object.hasOwn(METHODS, d.method)) throw new CenterError("اختيار غير صحيح.");
  const today = riyadhDateKey(new Date());
  if (d.due_on <= today || d.due_on > addDaysKey(today, 3 * 366)) throw new CenterError("الموعد النهائي بعد اليوم وخلال ثلاث سنوات.");
  await tx(async (c) => {
    const r = await c.query<{ id: string }>(
      `INSERT INTO center_dev_goals (center_id, staff_id, title, kind, method, provider, evidence_hint, due_on, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [center.id, staffId, d.title, d.kind, d.method, d.provider, d.evidence, d.due_on, actor.id]);
    await c.query(`INSERT INTO center_dev_goal_events (goal_id, kind, by_user) VALUES ($1, 'assigned', $2)`, [r.rows[0].id, actor.id]);
  });
}

// ------------------------------------------------------------------ templates (the plan per job title)

export async function templates(centerId: string) {
  await ensureDevTemplates(centerId);
  return q<{ id: string; role: string; title: string; kind: keyof typeof KINDS; method: keyof typeof METHODS; provider: string | null; months: number; evidence: string; mandatory: boolean }>(
    `SELECT id, role, title, kind, method, provider, months, evidence, mandatory FROM center_dev_templates
      WHERE center_id = $1 AND archived_at IS NULL ORDER BY role, mandatory DESC, months, sort`, [centerId]);
}

/** The owner shapes each job title's plan; new goals reach current staff with a deadline counted from today. */
export async function saveTemplate(owner: SessionUser, center: Center, d: { role: string; title: string; kind: string; method: string; provider: string | null; months: number; evidence: string; mandatory: boolean }) {
  if (owner.role !== "admin") throw new CenterError("خطط التطوير للمسميات يعتمدها المالك.");
  if (!isCenterRole(d.role) || !Object.hasOwn(KINDS, d.kind) || !Object.hasOwn(METHODS, d.method)) throw new CenterError("اختيار غير صحيح.");
  try {
    await q(`INSERT INTO center_dev_templates (center_id, role, title, kind, method, provider, months, evidence, mandatory, created_by, sort)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, 1000)`, [center.id, d.role, d.title, d.kind, d.method, d.provider, d.months, d.evidence, d.mandatory, owner.id]);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new CenterError("يوجد هدف بهذا العنوان لهذا المسمى.");
    throw e;
  }
  await audit("center.devplan.add", "center", center.id, owner.id, { role: d.role, title: d.title });
}
/** Retired from the plan: no longer given to new staff; goals already given stay as they are. */
export async function retireTemplate(owner: SessionUser, center: Center, id: string) {
  if (owner.role !== "admin" || !isUuid(id)) throw new CenterError("خطط التطوير للمسميات يعتمدها المالك.");
  const r = await one(`UPDATE center_dev_templates SET archived_at = now() WHERE id = $1 AND center_id = $2 AND archived_at IS NULL RETURNING id`, [id, center.id]);
  if (!r) throw new CenterError("الهدف غير موجود.");
  await audit("center.devplan.retire", "center", center.id, owner.id, { template: id });
}

export const openEvidence = (enc: string | null) => decrypt(enc);
