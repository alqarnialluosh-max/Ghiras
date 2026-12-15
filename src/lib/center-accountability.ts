import "server-only";
import { REWARDS, VIOLATIONS } from "@/data/center-discipline";
import type { Penalty } from "@/data/types";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { CenterError, isUuid, type Center } from "./center";
import { oversees } from "./center-staff-time";
import { decrypt, encrypt } from "./crypto";
import { one, q, tx } from "./db";
import { canCenter, CENTER_ROLES, isCenterRole } from "./permissions";
import { addDaysKey, riyadhDateKey } from "./time";

/** Labour Law (as verified by the consultants): 30 days from discovery to notify and to decide; repeats count within 180 days;
 *  a fine is at most 5 days' wage per violation and 5 days' wage in a month; appeal within 30 days, decided within 15. */
export const RULES = { notifyDays: 30, decideDays: 30, repeatDays: 180, maxFineDays: 5, maxMonthFineDays: 5, appealDays: 30, appealDecideDays: 15, answerDays: 5, monthlyPointsCap: 40 };
export const PENALTY_KIND: Record<Penalty["kind"], string> = { note: "تنبيه كتابي", warning: "إنذار كتابي", fine: "حسم من الأجر", suspend: "إيقاف عن العمل", dismissal: "فصل" };
export const GROUPS: Record<string, string> = { attendance: "الحضور والدوام", conduct: "السلوك المهني", child_safety: "سلامة الطفل وحمايته", data: "البيانات والسرية", finance: "المالية", quality: "الجودة والإجراءات", safety: "السلامة العامة" };
/** How heavy a penalty is: a decision (or an appeal) never goes beyond what the approved table sets. */
const RANK: Record<Penalty["kind"], number> = { note: 1, warning: 2, fine: 3, suspend: 4, dismissal: 5 };
const isHundredths = (x: number) => Number.isFinite(x) && Math.abs(x * 100 - Math.round(x * 100)) < 1e-9;
function heavier(a: Penalty, b: Penalty) {
  if (RANK[a.kind] !== RANK[b.kind]) return RANK[a.kind] > RANK[b.kind];
  return (a.days ?? 0) > (b.days ?? 0);
}
function dayText(label: string, days: number) {
  if (days < 1) return `${label} ${Math.round(days * 100)}% من أجر يوم`;
  if (!Number.isInteger(days)) return `${label} أجر ${days} يوم`;
  return `${label} ${days} ${days === 1 ? "يوم" : days === 2 ? "يومان" : "أيام"}`;
}
export const CASE_STATUS = { notified: "بانتظار ردّها", responded: "ردّت — بانتظار القرار", decided: "صدر القرار", withdrawn: "سُحبت" } as const;

export async function ensureCatalog(centerId: string) {
  if (await one(`SELECT 1 FROM center_violation_types WHERE center_id = $1 LIMIT 1`, [centerId])) return;
  await tx(async (c) => {
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('catalog:' || $1))`, [centerId]);
    if ((await c.query(`SELECT 1 FROM center_violation_types WHERE center_id = $1 LIMIT 1`, [centerId])).rows.length) return;
    for (const v of VIOLATIONS)
      await c.query(`INSERT INTO center_violation_types (center_id, code, title, grp, penalties, verified) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [centerId, v.code, v.title, v.group, JSON.stringify(v.penalties), v.verified]);
    for (const r of REWARDS)
      await c.query(`INSERT INTO center_reward_types (center_id, code, title, points, criteria, evidence) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [centerId, r.code, r.title, r.points, r.criteria, r.evidence]);
  });
}
export async function violationTypes(centerId: string) {
  await ensureCatalog(centerId);
  return q<{ id: string; code: string; title: string; grp: string; penalties: Penalty[]; verified: boolean }>(
    `SELECT id, code, title, grp, penalties, verified FROM center_violation_types WHERE center_id = $1 AND archived_at IS NULL ORDER BY grp, code`, [centerId]);
}
export async function rewardTypes(centerId: string) {
  await ensureCatalog(centerId);
  return q<{ id: string; code: string; title: string; points: number; criteria: string; evidence: string }>(
    `SELECT id, code, title, points, criteria, evidence FROM center_reward_types WHERE center_id = $1 AND archived_at IS NULL ORDER BY points DESC, code`, [centerId]);
}

type Emp = { staff_id: string; user_id: string; full_name: string; staff_role: string; permissions: string[] | null; related_to_owner: boolean; monthly_salary: string };
async function employee(centerId: string, staffId: string) {
  if (!isUuid(staffId)) return null;
  return one<Emp>(
    `SELECT cs.id AS staff_id, u.id AS user_id, u.full_name, u.staff_role, u.permissions, cs.related_to_owner, cs.monthly_salary::text
       FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE cs.id = $1 AND cs.center_id = $2 AND cs.ended_on IS NULL`, [staffId, centerId]);
}
const ownerOnly = (e: Pick<Emp, "staff_role" | "related_to_owner">) => e.staff_role === "center_manager" || e.related_to_owner;
/** Reporting and deciding: the owner, or whoever oversees her — unless she's the director or the owner's relative. */
function mayAct(actor: SessionUser, e: Emp) {
  if (actor.role === "admin") return true;
  return canCenter(actor, "center.accountability") && !ownerOnly(e) && oversees(actor, e);
}

// ------------------------------------------------------------------ cases

/** Step 1: a written notice of what she is charged with, within 30 days of discovery. She has days to answer. */
export async function openCase(actor: SessionUser, center: Center, d: { staffId: string; typeId: string; incident_on: string; detected_on: string; details: string }) {
  const e = await employee(center.id, d.staffId);
  if (!e) throw new CenterError("الموظفة غير موجودة.");
  if (e.user_id === actor.id) throw new CenterError("لا تُسجَّل مخالفة على نفسك.");
  if (actor.role !== "admin" && !(canCenter(actor, "center.accountability") && oversees(actor, e))) throw new CenterError("رصد المخالفات لمن تشرف على الموظفة.", "scope");
  const today = riyadhDateKey(new Date());
  if (d.detected_on > today || d.incident_on > d.detected_on) throw new CenterError("تاريخ الواقعة قبل تاريخ اكتشافها، وكلاهما ليس في المستقبل.");
  if (d.detected_on < addDaysKey(today, -RULES.notifyDays)) throw new CenterError("مضى أكثر من 30 يوماً على اكتشاف المخالفة؛ لا يجوز الاتهام بها نظاماً.");
  if (!isUuid(d.typeId)) throw new CenterError("اختر المخالفة من الجدول.");
  // her days to answer must end before the 30-day window to decide does
  if (addDaysKey(d.detected_on, RULES.decideDays) < addDaysKey(today, RULES.answerDays + 1))
    throw new CenterError("لم يبقَ من مهلة الثلاثين يوماً ما يكفي لحق الرد قبل القرار؛ لا يمكن فتح الحالة الآن.");
  return tx(async (c) => {
    await c.query(`SELECT 1 FROM center_staff WHERE id = $1 FOR UPDATE`, [e.staff_id]);
    const t = await c.query<{ id: string }>(`SELECT id FROM center_violation_types WHERE id = $1 AND center_id = $2 AND archived_at IS NULL`, [d.typeId, center.id]);
    if (!t.rows[0]) throw new CenterError("اختر المخالفة من الجدول.");
    // a repeat: the same violation within the 180 days before this one — decided with a penalty, or still open
    const prev = await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM center_cases WHERE staff_id = $1 AND type_id = $2
         AND incident_on BETWEEN $4::date - $3::int AND $4::date
         AND (status IN ('notified','responded') OR (status = 'decided' AND decision = 'penalty' AND coalesce(appeal_result, '') <> 'cancelled'))`,
      [e.staff_id, d.typeId, RULES.repeatDays, d.incident_on]);
    const occurrence = Math.min(4, prev.rows[0].n + 1);
    const r = await c.query<{ id: string; number: string }>(
      `INSERT INTO center_cases (center_id, staff_id, type_id, occurrence, incident_on, detected_on, details_enc, reported_by, owner_only, response_due)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, number::text`,
      [center.id, e.staff_id, d.typeId, occurrence, d.incident_on, d.detected_on, encrypt(d.details), actor.id, ownerOnly(e), addDaysKey(today, RULES.answerDays)]);
    await c.query(`INSERT INTO center_case_events (case_id, kind, by_user) VALUES ($1, 'notified', $2)`, [r.rows[0].id, actor.id]);
    await audit("center.case.open", "center_staff", e.staff_id, actor.id, { case: r.rows[0].number }, c);
    return r.rows[0].id;
  });
}

export type CaseRow = {
  id: string; number: string; staff_id: string; full_name: string; type_code: string; type_title: string; grp: string; penalties: Penalty[]; occurrence: number;
  incident_on: string; detected_on: string; details_enc: string; reporter: string; reported_by: string; owner_only: boolean; status: keyof typeof CASE_STATUS;
  notified_at: Date; response_due: string; response_enc: string | null; responded_at: Date | null; decision: string | null; penalty: Penalty | null;
  fine_amount: string | null; reason_enc: string | null; decider: string | null; decided_at: Date | null; receipt: string | null; receipt_at: Date | null;
  appeal_enc: string | null; appeal_at: Date | null; appeal_result: string | null; appeal_reason_enc: string | null; appeal_penalty: Penalty | null; appeal_decided_at: Date | null; appeal_fine_amount: string | null;
  staff_user_id: string; staff_role: string; permissions: string[] | null; related_to_owner: boolean;
};
const CASE_COLS = `k.id, k.number::text, k.staff_id, u.full_name, t.code AS type_code, t.title AS type_title, t.grp, t.penalties, k.occurrence,
  to_char(k.incident_on,'YYYY-MM-DD') AS incident_on, to_char(k.detected_on,'YYYY-MM-DD') AS detected_on, k.details_enc, rp.full_name AS reporter, k.reported_by,
  k.owner_only, k.status, k.notified_at, to_char(k.response_due,'YYYY-MM-DD') AS response_due, k.response_enc, k.responded_at, k.decision, k.penalty,
  k.fine_amount::text, k.reason_enc, dc.full_name AS decider, k.decided_at, k.receipt, k.receipt_at, k.appeal_enc, k.appeal_at, k.appeal_result,
  k.appeal_reason_enc, k.appeal_penalty, k.appeal_decided_at, k.appeal_fine_amount::text, u.id AS staff_user_id, u.staff_role, u.permissions, cs.related_to_owner,
  cs.monthly_salary::text AS monthly_salary
  FROM center_cases k JOIN center_staff cs ON cs.id = k.staff_id JOIN users u ON u.id = cs.user_id
  JOIN center_violation_types t ON t.id = k.type_id JOIN users rp ON rp.id = k.reported_by LEFT JOIN users dc ON dc.id = k.decided_by`;

/** A case, to the people allowed to see it: the employee herself, the owner, and whoever may act on her record. */
export async function getCase(actor: SessionUser, center: Center, caseId: string) {
  if (!isUuid(caseId)) return null;
  const k = await one<CaseRow>(`SELECT ${CASE_COLS} WHERE k.id = $1 AND k.center_id = $2`, [caseId, center.id]);
  if (!k) return null;
  const self = k.staff_user_id === actor.id;
  const target = { staff_id: k.staff_id, user_id: k.staff_user_id, full_name: k.full_name, staff_role: k.staff_role, permissions: k.permissions, related_to_owner: k.related_to_owner, monthly_salary: "0" };
  const canSee = self || actor.role === "admin" || (canCenter(actor, "center.accountability") && oversees(actor, target) && (!k.owner_only || k.reported_by === actor.id));
  if (!canSee) return null;
  return { ...k, self, canDecide: !self && decidable(actor, k), proposed: k.penalties[k.occurrence - 1] };
}
function decidable(actor: SessionUser, k: CaseRow) {
  if (actor.role === "admin") return true;
  if (k.owner_only) return false;
  const target = { staff_id: k.staff_id, user_id: k.staff_user_id, full_name: k.full_name, staff_role: k.staff_role, permissions: k.permissions, related_to_owner: k.related_to_owner, monthly_salary: "0" };
  return mayAct(actor, target);
}

export async function listCases(actor: SessionUser, center: Center) {
  const rows = await q<CaseRow>(`SELECT ${CASE_COLS} WHERE k.center_id = $1 ORDER BY k.number DESC LIMIT 300`, [center.id]);
  return rows.filter((k) => k.staff_user_id !== actor.id && (actor.role === "admin" || (canCenter(actor, "center.accountability")
    && oversees(actor, { user_id: k.staff_user_id, staff_role: k.staff_role, permissions: k.permissions }) && (!k.owner_only || k.reported_by === actor.id))));
}
export async function myCases(user: SessionUser, center: Center) {
  return q<CaseRow>(`SELECT ${CASE_COLS} WHERE k.center_id = $1 AND u.id = $2 ORDER BY k.number DESC`, [center.id, user.id]);
}

/** Step 2: her written answer (once). */
export async function answerCase(user: SessionUser, center: Center, caseId: string, answer: string) {
  if (!isUuid(caseId)) throw new CenterError("الحالة غير موجودة.");
  return tx(async (c) => {
    const { rows } = await c.query<{ status: string; uid: string }>(
      `SELECT k.status, cs.user_id AS uid FROM center_cases k JOIN center_staff cs ON cs.id = k.staff_id WHERE k.id = $1 AND k.center_id = $2 FOR UPDATE OF k`, [caseId, center.id]);
    if (!rows[0] || rows[0].uid !== user.id) throw new CenterError("الحالة غير موجودة.");
    if (rows[0].status !== "notified") throw new CenterError("سبق تسجيل ردّك أو صدر القرار.");
    await c.query(`UPDATE center_cases SET response_enc = $2, responded_at = now(), status = 'responded' WHERE id = $1`, [caseId, encrypt(answer)]);
    await c.query(`INSERT INTO center_case_events (case_id, kind, by_user) VALUES ($1, 'responded', $2)`, [caseId, user.id]);
  });
}

/**
 * Step 3: a reasoned decision — after her answer or once her time to answer has passed — within 30 days of discovery.
 * Whoever reported it can't decide more than a warning; fines respect the 5-day limits (per violation and per month).
 */
export async function decideCase(actor: SessionUser, center: Center, caseId: string, d: { decision: "penalty" | "no_violation"; kind?: Penalty["kind"]; days?: number; reason: string }) {
  if (!isUuid(caseId)) throw new CenterError("الحالة غير موجودة.");
  return tx(async (c) => {
    const { rows } = await c.query<CaseRow & { monthly_salary: string }>(`SELECT ${CASE_COLS} WHERE k.id = $1 AND k.center_id = $2 FOR UPDATE OF k`, [caseId, center.id]);
    const k = rows[0];
    if (!k) throw new CenterError("الحالة غير موجودة.");
    if (k.staff_user_id === actor.id) throw new CenterError("لا تقرّر في حالة تخصّك.");
    if (!decidable(actor, k)) throw new CenterError(k.owner_only ? "هذه الحالة يقرر فيها المالك (المديرة أو قريبة طرف فيها)." : "القرار لمن تشرف على الموظفة.", "scope");
    if (k.status === "decided" || k.status === "withdrawn") throw new CenterError("صدر القرار في هذه الحالة.");
    const today = riyadhDateKey(new Date());
    if (k.status === "notified" && today <= k.response_due) throw new CenterError(`لها حق الرد حتى ${k.response_due}؛ يصدر القرار بعد ردّها أو بعد المهلة.`);
    if (today > addDaysKey(k.detected_on, RULES.decideDays)) throw new CenterError("مضى أكثر من 30 يوماً على اكتشاف المخالفة؛ لا يجوز توقيع جزاء نظاماً. اسحب الحالة.");
    await c.query(`SELECT 1 FROM center_staff WHERE id = $1 FOR UPDATE`, [k.staff_id]);   // her month's total can't be raced
    const table = k.penalties[k.occurrence - 1];
    const verified = (await c.query<{ v: boolean }>(`SELECT verified AS v FROM center_violation_types WHERE id = (SELECT type_id FROM center_cases WHERE id = $1)`, [caseId])).rows[0]?.v;
    let penalty: Penalty | null = null; let fine: number | null = null;
    if (d.decision === "penalty") {
      if (!d.kind || !Object.hasOwn(PENALTY_KIND, d.kind)) throw new CenterError("اختر الجزاء.");
      if (d.kind === "dismissal" && actor.role !== "admin") throw new CenterError("الفصل للمالك وحده.");
      if (d.kind === "suspend" && actor.role !== "admin") throw new CenterError("الإيقاف للمالك وحده.");
      if (k.reported_by === actor.id && actor.role !== "admin" && !["note", "warning"].includes(d.kind)) throw new CenterError("من رصدت المخالفة لا تقرر جزاءً أشد من الإنذار؛ يقرر غيرها.");
      if (d.kind === "fine" || d.kind === "suspend") {
        // a fine may be part of a day's wage (the ministry's model has 5%, 10%… of a day); a suspension is whole days
        const days = Number(d.days);
        const ok = d.kind === "suspend" ? Number.isInteger(days) && days >= 1 : days > 0 && isHundredths(days);
        if (!ok || days > RULES.maxFineDays) throw new CenterError(d.kind === "suspend" ? `أيام الإيقاف من 1 إلى ${RULES.maxFineDays}.` : `الحسم من 0.01 إلى ${RULES.maxFineDays} أيام (مثلاً 0.25 = ربع أجر يوم).`);
        // fines and suspensions together: at most 5 days' wage in a month
        const month = await c.query<{ n: number }>(
          `SELECT coalesce(sum((coalesce(appeal_penalty, penalty)->>'days')::numeric), 0)::float8 AS n FROM center_cases
            WHERE staff_id = $1 AND status = 'decided' AND coalesce(appeal_penalty, penalty)->>'kind' IN ('fine','suspend') AND coalesce(appeal_result,'') <> 'cancelled'
              AND date_trunc('month', decided_at AT TIME ZONE 'Asia/Riyadh') = date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')`, [k.staff_id]);
        if (month.rows[0].n + days > RULES.maxMonthFineDays) throw new CenterError(`لا تتجاوز الحسومات والإيقاف أجر ${RULES.maxMonthFineDays} أيام في الشهر (المسجّل هذا الشهر ${month.rows[0].n}).`);
        if (d.kind === "fine") fine = Math.round((Number(k.monthly_salary) / 30) * days * 100) / 100;
        penalty = { kind: d.kind, days, text: dayText(PENALTY_KIND[d.kind], days) };
      } else penalty = { kind: d.kind, text: PENALTY_KIND[d.kind] };
      // GH-INT-HR-004 (Labour Law art. 67): no heavier than the approved table for this occurrence;
      // a violation not yet matched to the ministry's model: notes and warnings only, unless the owner decides
      if (table && heavier(penalty, table)) throw new CenterError(`الجدول المعتمد لهذه المرة: ${table.text}. لا يُوقَّع جزاء أشد منه.`);
      if (!verified && actor.role !== "admin" && RANK[penalty.kind] > RANK.warning) throw new CenterError("هذه المخالفة لم تُطابق بعد مع لائحة تنظيم العمل المعتمدة؛ يقرر فيها المالك.");
      if (table && penalty.kind === table.kind && (penalty.days ?? 0) === (table.days ?? 0)) penalty = { ...penalty, text: table.text };
    }
    await c.query(`UPDATE center_cases SET status = 'decided', decision = $2, penalty = $3, fine_amount = $4, reason_enc = $5, decided_by = $6, decided_at = now() WHERE id = $1`,
      [caseId, d.decision, penalty ? JSON.stringify(penalty) : null, fine, encrypt(d.reason), actor.id]);
    await c.query(`INSERT INTO center_case_events (case_id, kind, by_user) VALUES ($1, 'decided', $2)`, [caseId, actor.id]);
    await audit("center.case.decide", "center_staff", k.staff_id, actor.id, { case: k.number, decision: d.decision, penalty: penalty?.kind ?? null }, c);
  });
}

/** Withdrawn before a decision (e.g. the 30 days passed, or the report was mistaken). Kept on record. */
export async function withdrawCase(actor: SessionUser, center: Center, caseId: string) {
  const k = await getCase(actor, center, caseId);
  if (!k || !k.canDecide) throw new CenterError("الحالة غير موجودة.");
  if (k.status === "decided" || k.status === "withdrawn") throw new CenterError("الحالة مغلقة.");
  await tx(async (c) => {
    const r = await c.query(`UPDATE center_cases SET status = 'withdrawn' WHERE id = $1 AND status IN ('notified','responded')`, [caseId]);
    if (r.rowCount) await c.query(`INSERT INTO center_case_events (case_id, kind, by_user) VALUES ($1, 'withdrawn', $2)`, [caseId, actor.id]);
  });
}

/** Step 4: she acknowledges receipt of the decision (acknowledging isn't agreeing), or her refusal to sign is recorded. */
export async function receiveDecision(user: SessionUser, center: Center, caseId: string) {
  if (!isUuid(caseId)) throw new CenterError("الحالة غير موجودة.");
  return tx(async (c) => {
    const { rows } = await c.query<{ status: string; receipt: string | null; uid: string }>(
      `SELECT k.status, k.receipt, cs.user_id AS uid FROM center_cases k JOIN center_staff cs ON cs.id = k.staff_id WHERE k.id = $1 AND k.center_id = $2 FOR UPDATE OF k`, [caseId, center.id]);
    if (!rows[0] || rows[0].uid !== user.id || rows[0].status !== "decided") throw new CenterError("لا يوجد قرار لاستلامه.");
    if (rows[0].receipt) return;
    await c.query(`UPDATE center_cases SET receipt = 'acknowledged', receipt_at = now() WHERE id = $1`, [caseId]);
    await c.query(`INSERT INTO center_case_events (case_id, kind, by_user) VALUES ($1, 'receipt', $2)`, [caseId, user.id]);
  });
}
export async function recordRefusedReceipt(actor: SessionUser, center: Center, caseId: string) {
  const k = await getCase(actor, center, caseId);
  if (!k || !k.canDecide || k.status !== "decided" || k.receipt) throw new CenterError("لا يمكن تسجيل ذلك.");
  if (riyadhDateKey(new Date()) < addDaysKey(riyadhDateKey(k.decided_at!), 3)) throw new CenterError("تُمنح الموظفة 3 أيام لتسجيل استلامها قبل تسجيل امتناعها.");
  await tx(async (c) => {
    const r = await c.query(`UPDATE center_cases SET receipt = 'refused', receipt_at = now() WHERE id = $1 AND receipt IS NULL`, [caseId]);
    if (r.rowCount) await c.query(`INSERT INTO center_case_events (case_id, kind, by_user) VALUES ($1, 'receipt_refused', $2)`, [caseId, actor.id]);
  });
}

/** Step 5: a written appeal to the owner within 30 days; the owner decides within 15. */
export async function appealCase(user: SessionUser, center: Center, caseId: string, text: string) {
  if (!isUuid(caseId)) throw new CenterError("الحالة غير موجودة.");
  return tx(async (c) => {
    const { rows } = await c.query<{ status: string; decision: string | null; decided_at: Date | null; appeal_enc: string | null; uid: string }>(
      `SELECT k.status, k.decision, k.decided_at, k.appeal_enc, cs.user_id AS uid FROM center_cases k JOIN center_staff cs ON cs.id = k.staff_id WHERE k.id = $1 AND k.center_id = $2 FOR UPDATE OF k`, [caseId, center.id]);
    const k = rows[0];
    if (!k || k.uid !== user.id || k.status !== "decided" || k.decision !== "penalty") throw new CenterError("لا يوجد جزاء للتظلم منه.");
    if (k.appeal_enc) throw new CenterError("قدّمتِ تظلماً على هذا القرار.");
    if (riyadhDateKey(new Date()) > addDaysKey(riyadhDateKey(k.decided_at!), RULES.appealDays)) throw new CenterError("مضت مدة التظلم (30 يوماً من إبلاغك بالقرار).");
    await c.query(`UPDATE center_cases SET appeal_enc = $2, appeal_at = now() WHERE id = $1`, [caseId, encrypt(text)]);
    await c.query(`INSERT INTO center_case_events (case_id, kind, by_user) VALUES ($1, 'appealed', $2)`, [caseId, user.id]);
  });
}
export async function decideAppeal(owner: SessionUser, center: Center, caseId: string, d: { result: "upheld" | "changed" | "cancelled"; kind?: Penalty["kind"]; days?: number; reason: string }) {
  if (owner.role !== "admin") throw new CenterError("التظلم يبت فيه المالك.");
  if (!isUuid(caseId)) throw new CenterError("الحالة غير موجودة.");
  return tx(async (c) => {
    const { rows } = await c.query<{ appeal_enc: string | null; appeal_result: string | null; penalty: Penalty | null; monthly_salary: string | null }>(
      `SELECT k.appeal_enc, k.appeal_result, k.penalty, cs.monthly_salary FROM center_cases k JOIN center_staff cs ON cs.id = k.staff_id
        WHERE k.id = $1 AND k.center_id = $2 FOR UPDATE OF k`, [caseId, center.id]);
    const k = rows[0];
    if (!k?.appeal_enc) throw new CenterError("لا يوجد تظلم.");
    if (k.appeal_result) throw new CenterError("بُتّ في التظلم.");
    let penalty: Penalty | null = null;
    if (d.result === "changed") {
      if (!d.kind || !["note", "warning", "fine"].includes(d.kind)) throw new CenterError("الجزاء البديل أخف: تنبيه أو إنذار أو حسم أقل.");
      if (d.kind === "fine") {
        const days = Number(d.days);
        if (!(days > 0) || !isHundredths(days) || days > RULES.maxFineDays) throw new CenterError("أيام الحسم البديل غير صحيحة.");
        penalty = { kind: "fine", days, text: dayText(PENALTY_KIND.fine, days) };
      } else penalty = { kind: d.kind, text: PENALTY_KIND[d.kind] };
      if (!k.penalty || !heavier(k.penalty, penalty)) throw new CenterError(`البديل يجب أن يكون أخف من «${k.penalty?.text ?? ""}».`);
    }
    // the wage deducted follows the appeal: cancelled or not a fine = nothing; a smaller fine = its own amount
    const appealFine = d.result === "upheld" ? null : penalty?.kind === "fine" ? Math.round((Number(k.monthly_salary ?? 0) / 30) * penalty.days! * 100) / 100 : 0;
    await c.query(`UPDATE center_cases SET appeal_result = $2, appeal_penalty = $3, appeal_reason_enc = $4, appeal_by = $5, appeal_decided_at = now(), appeal_fine_amount = $6 WHERE id = $1`,
      [caseId, d.result, penalty ? JSON.stringify(penalty) : null, encrypt(d.reason), owner.id, appealFine]);
    await c.query(`INSERT INTO center_case_events (case_id, kind, by_user) VALUES ($1, 'appeal_decided', $2)`, [caseId, owner.id]);
    await audit("center.case.appeal", "center", center.id, owner.id, { case: caseId, result: d.result }, c);
  });
}

// ------------------------------------------------------------------ Ghiras points

/** Proposed by one person, approved by another; capped per month. Points never erase violations, and violations never take points away. */
export async function proposePoints(actor: SessionUser, center: Center, d: { staffId: string; typeId: string; happened_on: string; note: string }) {
  const e = await employee(center.id, d.staffId);
  if (!e) throw new CenterError("الموظفة غير موجودة.");
  if (e.user_id === actor.id) throw new CenterError("لا تقترحين نقاطاً لنفسك.");
  if (ownerOnly(e)) throw new CenterError("تقدير المديرة والقريبات يكون في تقييم المالك، لا بنقاط يعتمدها غيره.");
  if (actor.role !== "admin" && !(canCenter(actor, "center.accountability") && oversees(actor, e))) throw new CenterError("اقتراح النقاط لمن تشرف على الموظفة.", "scope");
  const today = riyadhDateKey(new Date());
  if (d.happened_on > today || d.happened_on < addDaysKey(today, -60)) throw new CenterError("تاريخ السلوك خلال آخر 60 يوماً.");
  if (!isUuid(d.typeId)) throw new CenterError("اختر السلوك من القائمة.");
  const t = await one<{ points: number }>(`SELECT points FROM center_reward_types WHERE id = $1 AND center_id = $2 AND archived_at IS NULL`, [d.typeId, center.id]);
  if (!t) throw new CenterError("اختر السلوك من القائمة.");
  await q(`INSERT INTO center_points (center_id, staff_id, type_id, points, note, happened_on, proposed_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [center.id, e.staff_id, d.typeId, t.points, d.note, d.happened_on, actor.id]);
}
export async function decidePoints(actor: SessionUser, center: Center, pointsId: string, approve: boolean, note: string | null) {
  if (!isUuid(pointsId)) throw new CenterError("غير موجود.");
  return tx(async (c) => {
    const { rows } = await c.query<{ staff_id: string; points: number; status: string; proposed_by: string; happened_on: string }>(
      `SELECT staff_id, points, status, proposed_by, to_char(happened_on,'YYYY-MM') AS happened_on FROM center_points WHERE id = $1 AND center_id = $2 FOR UPDATE`, [pointsId, center.id]);
    const p = rows[0];
    if (!p || p.status !== "proposed") throw new CenterError("لا يوجد اقتراح بانتظار القرار.");
    if (p.proposed_by === actor.id) throw new CenterError("يعتمد النقاط شخص غير من اقترحها.");
    const e = await employee(center.id, p.staff_id);
    if (!e || e.user_id === actor.id || !(actor.role === "admin" || mayAct(actor, e))) throw new CenterError("الاعتماد لمن تشرف على الموظفة، أو للمالك.", "scope");
    if (approve) {
      await c.query(`SELECT 1 FROM center_staff WHERE id = $1 FOR UPDATE`, [p.staff_id]);   // the monthly cap can't be raced
      const month = await c.query<{ n: number }>(`SELECT coalesce(sum(points),0)::int AS n FROM center_points WHERE staff_id = $1 AND status = 'approved' AND to_char(happened_on,'YYYY-MM') = $2`, [p.staff_id, p.happened_on]);
      if (month.rows[0].n + p.points > RULES.monthlyPointsCap) throw new CenterError(`الحد الشهري ${RULES.monthlyPointsCap} نقطة للموظفة.`);
    }
    await c.query(`UPDATE center_points SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1`, [pointsId, approve ? "approved" : "rejected", actor.id, note]);
  });
}
export async function pointsList(actor: SessionUser, center: Center, opts: { mine?: boolean } = {}) {
  const rows = await q<{ id: string; staff_id: string; full_name: string; staff_user_id: string; staff_role: string; permissions: string[] | null; related_to_owner: boolean;
    title: string; points: number; note: string; happened_on: string; status: string; proposer: string; proposed_by: string; decider: string | null }>(
    `SELECT p.id, p.staff_id, u.full_name, u.id AS staff_user_id, u.staff_role, u.permissions, cs.related_to_owner, t.title, p.points, p.note,
            to_char(p.happened_on,'YYYY-MM-DD') AS happened_on, p.status, pu.full_name AS proposer, p.proposed_by, du.full_name AS decider
       FROM center_points p JOIN center_staff cs ON cs.id = p.staff_id JOIN users u ON u.id = cs.user_id JOIN center_reward_types t ON t.id = p.type_id
       JOIN users pu ON pu.id = p.proposed_by LEFT JOIN users du ON du.id = p.decided_by
      WHERE p.center_id = $1 ORDER BY p.created_at DESC LIMIT 300`, [center.id]);
  if (opts.mine) return rows.filter((r) => r.staff_user_id === actor.id).map((r) => ({ ...r, canDecide: false }));
  return rows.filter((r) => r.staff_user_id !== actor.id && (actor.role === "admin" || (canCenter(actor, "center.accountability")
    && oversees(actor, { user_id: r.staff_user_id, staff_role: r.staff_role, permissions: r.permissions }))))
    .map((r) => ({ ...r, canDecide: r.status === "proposed" && r.proposed_by !== actor.id
      && (actor.role === "admin" || (!(r.staff_role === "center_manager" || r.related_to_owner))) }));
}

/** The owner marks relatives (conflict of interest): their cases go to the owner. */
export async function setRelated(owner: SessionUser, center: Center, staffId: string, related: boolean) {
  if (owner.role !== "admin" || !isUuid(staffId)) throw new CenterError("للمالك.");
  const r = await one(`UPDATE center_staff SET related_to_owner = $3 WHERE id = $1 AND center_id = $2 AND ended_on IS NULL RETURNING id`, [staffId, center.id, related]);
  if (!r) throw new CenterError("الموظفة غير موجودة.");
  await audit("center.staff.related", "center_staff", staffId, owner.id, { related });
}

export async function staffForAccountability(actor: SessionUser, center: Center) {
  const rows = await q<Emp & { job_title: string }>(
    `SELECT cs.id AS staff_id, u.id AS user_id, u.full_name, u.staff_role, u.permissions, cs.related_to_owner, cs.monthly_salary::text, cs.job_title
       FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE cs.center_id = $1 AND cs.ended_on IS NULL ORDER BY u.full_name`, [center.id]);
  return rows.filter((e) => e.user_id !== actor.id && (actor.role === "admin" || (canCenter(actor, "center.accountability") && oversees(actor, e))))
    .map((e) => ({ ...e, role: isCenterRole(e.staff_role) ? CENTER_ROLES[e.staff_role].label : e.staff_role, ownerOnly: ownerOnly(e) }));
}

export const openText = (enc: string | null) => decrypt(enc);
