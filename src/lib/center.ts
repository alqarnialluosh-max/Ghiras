import "server-only";
import type { PoolClient } from "pg";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { decrypt, encrypt, normalizeSaudiPhone, phoneHash } from "./crypto";
import { one, q, tx } from "./db";
import { enqueue } from "./email";
import { CENTER_ROLES, centerPermissionsOf, isCenterRole, type CenterRole } from "./permissions";

/** A refusal the person can act on. `code` lets redirect-based forms show the right message. */
export class CenterError extends Error {
  constructor(message: string, readonly code: string = "error") { super(message); }
}
export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export type Center = {
  id: string; name: string; city: string; address: string | null; phone: string | null;
  lat: string | null; lng: string | null; radius_m: number;
  morning_start: string; morning_end: string; evening_start: string; evening_end: string;
  absence_cutoff: string; evening_cutoff: string; workdays: number[]; created_at: Date;
};

export type StaffRow = {
  id: string; user_id: string; full_name: string; email: string; staff_role: CenterRole; permissions: string[] | null;
  status: string; job_title: string; contract_type: string; daily_hours: string; monthly_salary: string; shift: string;
  hired_on: string; ended_on: string | null; end_reason: string | null; has_national_id: boolean;
};

const CENTER_COLS = `id, name, city, address, phone, lat::text, lng::text, radius_m, to_char(morning_start,'HH24:MI') AS morning_start,
  to_char(morning_end,'HH24:MI') AS morning_end, to_char(evening_start,'HH24:MI') AS evening_start,
  to_char(evening_end,'HH24:MI') AS evening_end, to_char(absence_cutoff,'HH24:MI') AS absence_cutoff,
  to_char(evening_cutoff,'HH24:MI') AS evening_cutoff, workdays, created_at`;

/** The employment row of a centre employee (null for the owner or an ended employment). */
export async function myEmployment(userId: string) {
  return one<{ id: string; center_id: string; job_title: string; shift: string }>(
    `SELECT id, center_id, job_title, shift FROM center_staff WHERE user_id = $1 AND ended_on IS NULL`, [userId]);
}

/**
 * The centre this person works in. Staff → their own centre only. The owner → the requested centre,
 * or the first active one. Null when there is none yet (or the employment has ended).
 */
export async function currentCenter(user: SessionUser, requested?: string | null): Promise<Center | null> {
  if (user.role === "admin") {
    if (requested && isUuid(requested)) {
      const c = await one<Center>(`SELECT ${CENTER_COLS} FROM centers WHERE id = $1 AND archived_at IS NULL`, [requested]);
      if (c) return c;
    }
    return one<Center>(`SELECT ${CENTER_COLS} FROM centers WHERE archived_at IS NULL ORDER BY created_at LIMIT 1`);
  }
  const emp = await myEmployment(user.id);
  if (!emp) return null;
  return one<Center>(`SELECT ${CENTER_COLS} FROM centers WHERE id = $1 AND archived_at IS NULL`, [emp.center_id]);
}

/** Like currentCenter, but fails for anyone outside the given centre. Use it on every centre write. */
export async function assertCenterAccess(user: SessionUser, centerId: string) {
  const c = await currentCenter(user, centerId);
  if (!c || c.id !== centerId) throw new CenterError("ليس لديك وصول إلى هذا المركز.");
  return c;
}

export type CenterInput = {
  name: string; city: string; address: string | null; phone: string | null; lat: number | null; lng: number | null;
  radius_m: number; morning_start: string; morning_end: string; evening_start: string; evening_end: string;
  absence_cutoff: string; evening_cutoff: string; workdays: number[];
};

export async function saveCenter(actor: SessionUser, id: string | null, d: CenterInput) {
  const vals = [d.name, d.city, d.address, d.phone, d.lat, d.lng, d.radius_m,
    d.morning_start, d.morning_end, d.evening_start, d.evening_end, d.absence_cutoff, d.workdays, d.evening_cutoff];
  return tx(async (c) => {
    if (!id) {
      if (actor.role !== "admin") throw new CenterError("إنشاء المركز للمالك فقط.");
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO centers (name, city, address, phone, lat, lng, radius_m, morning_start, morning_end, evening_start, evening_end,
                              absence_cutoff, workdays, evening_cutoff, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`, [...vals, actor.id]);
      await audit("center.create", "center", rows[0].id, actor.id, { name: d.name }, c);
      return rows[0].id;
    }
    const { rowCount } = await c.query(
      `UPDATE centers SET name=$1, city=$2, address=$3, phone=$4, lat=$5, lng=$6, radius_m=$7, morning_start=$8, morning_end=$9,
              evening_start=$10, evening_end=$11, absence_cutoff=$12, workdays=$13, evening_cutoff=$14
        WHERE id = $15 AND archived_at IS NULL`, [...vals, id]);
    if (!rowCount) throw new CenterError("المركز غير موجود.");
    await audit("center.update", "center", id, actor.id, { name: d.name, radius_m: d.radius_m, cutoff: d.absence_cutoff }, c);
    return id;
  });
}

export async function listStaff(centerId: string, includeEnded = false): Promise<StaffRow[]> {
  return q<StaffRow>(
    `SELECT cs.id, cs.user_id, u.full_name, u.email, u.staff_role, u.permissions, u.status, cs.job_title, cs.contract_type,
            cs.daily_hours::text, cs.monthly_salary::text, cs.shift, to_char(cs.hired_on,'YYYY-MM-DD') AS hired_on,
            to_char(cs.ended_on,'YYYY-MM-DD') AS ended_on, cs.end_reason,
            cs.national_id_enc IS NOT NULL AS has_national_id
       FROM center_staff cs JOIN users u ON u.id = cs.user_id
      WHERE cs.center_id = $1 ${includeEnded ? "" : "AND cs.ended_on IS NULL"}
      ORDER BY cs.ended_on NULLS FIRST, u.full_name`, [centerId]);
}

/**
 * Owner always. Anyone else with staff.manage: never herself, never a centre manager, and only levels whose
 * default permissions she already holds — so no one can hand out (or log in with) more than she has.
 */
export function mayAssignLevel(actor: SessionUser, level: string) {
  if (actor.role === "admin") return true;
  if (!isCenterRole(level) || level === "center_manager") return false;
  const mine = centerPermissionsOf(actor);
  return CENTER_ROLES[level].perms.every((p) => (mine as string[]).includes(p));
}
function assertMayManage(actor: SessionUser, level: string, targetUserId?: string, targetPerms?: string[] | null) {
  if (actor.role === "admin") return;
  // judge the person by what she can actually do (a personal list from the owner), not only by her level's label
  if (targetUserId && targetPerms !== undefined) {
    const theirs = centerPermissionsOf({ role: "staff", staff_role: level, permissions: targetPerms });
    const mine = centerPermissionsOf(actor) as string[];
    if (!theirs.every((p) => mine.includes(p))) throw new CenterError("صلاحيات هذه الموظفة أوسع من صلاحياتك. التعديل عن طريق المالك.");
  }
  if (targetUserId && targetUserId === actor.id) throw new CenterError("لا يمكنك تعديل بياناتك الوظيفية بنفسك.");
  if (level === "center_manager") throw new CenterError("إضافة مديرة أو تعديلها للمالك فقط.");
  if (!mayAssignLevel(actor, level)) throw new CenterError("لا يمكنك إسناد مستوى وظيفي بصلاحيات لا تملكينها. اطلبي ذلك من المالك.");
}

export type StaffInput = {
  full_name: string; email: string; phone: string | null; staff_role: CenterRole; job_title: string;
  contract_type: string; daily_hours: number; monthly_salary: number; shift: string; national_id: string | null; hired_on: string;
};

/**
 * Adds an employee. A former centre employee (same email, no active employment) is rehired on the same account,
 * so her history stays in one place. Returns the user id.
 */
export async function addStaff(actor: SessionUser, centerId: string, d: StaffInput, passwordHash: string) {
  assertMayManage(actor, d.staff_role);
  return tx(async (c) => {
    const prev = await c.query<{ id: string; role: string; staff_role: string | null }>(
      `SELECT id, role, staff_role FROM users WHERE email = $1 FOR UPDATE`, [d.email]);
    let uid: string;
    if (prev.rows[0]) {
      const p = prev.rows[0];
      const active = await c.query(`SELECT 1 FROM center_staff WHERE user_id = $1 AND ended_on IS NULL`, [p.id]);
      // Rehiring undoes an ending, so it is the owner's decision alone. Everyone else gets the same answer
      // for every taken email (no hint whether it belongs to a former employee).
      if (actor.role !== "admin" || p.role !== "staff" || !isCenterRole(p.staff_role) || active.rows.length)
        throw new CenterError("لا يمكن استخدام هذا البريد. استخدمي بريداً آخر أو تواصلي مع المالك.");
      uid = p.id;
      // the account keeps its name, so earlier records read as they were written
      await c.query(
        `UPDATE users SET status = 'active', staff_role = $2, permissions = NULL, password_hash = $3,
                failed_logins = 0, locked_until = NULL,
                phone_enc = COALESCE($4, phone_enc), phone_hash = COALESCE($5, phone_hash)
          WHERE id = $1`,
        [uid, d.staff_role, passwordHash, d.phone ? encrypt(normalizeSaudiPhone(d.phone)) : null, d.phone ? phoneHash(d.phone) : null]);
      await audit("center.staff.rehire", "user", uid, actor.id, { level: d.staff_role }, c);
    } else {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO users (role, status, full_name, email, phone_enc, phone_hash, password_hash, staff_role, permissions, created_by, email_verified_at)
         VALUES ('staff','active',$1,$2,$3,$4,$5,$6,NULL,$7, now()) RETURNING id`,
        [d.full_name, d.email, d.phone ? encrypt(normalizeSaudiPhone(d.phone)) : null, d.phone ? phoneHash(d.phone) : null,
         passwordHash, d.staff_role, actor.id]);
      uid = rows[0].id;
    }
    const emp = await c.query<{ id: string }>(
      `INSERT INTO center_staff (center_id, user_id, job_title, contract_type, daily_hours, monthly_salary, shift, national_id_enc, hired_on, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [centerId, uid, d.job_title, d.contract_type, d.daily_hours, d.monthly_salary, d.shift,
       d.national_id ? encrypt(d.national_id) : null, d.hired_on, actor.id]);
    await audit("center.staff.create", "center_staff", emp.rows[0].id, actor.id,
      { level: d.staff_role, center: centerId, salary: d.monthly_salary, hours: d.daily_hours, hired_on: d.hired_on }, c);
    await enqueue(c, { userId: uid, to: d.email, template: "staff_welcome", dedupeKey: `staff_welcome:${emp.rows[0].id}`,
      params: { name: d.full_name.split(" ")[0], role: CENTER_ROLES[d.staff_role].label,
        center: (await c.query<{ name: string }>(`SELECT name FROM centers WHERE id = $1`, [centerId])).rows[0]?.name ?? "المركز",
        selfSet: actor.role === "admin" ? "0" : "1" } });
    return uid;
  });
}

async function loadEmployment(c: PoolClient, empId: string, centerId: string) {
  const { rows } = await c.query<{ id: string; user_id: string; staff_role: string; permissions: string[] | null; ended_on: Date | null; hired_on: string;
    monthly_salary: string; daily_hours: string; job_title: string }>(
    `SELECT cs.id, cs.user_id, u.staff_role, u.permissions, cs.ended_on, to_char(cs.hired_on,'YYYY-MM-DD') AS hired_on,
            cs.monthly_salary::text, cs.daily_hours::text, cs.job_title
       FROM center_staff cs JOIN users u ON u.id = cs.user_id
      WHERE cs.id = $1 AND cs.center_id = $2 FOR UPDATE OF cs`, [empId, centerId]);
  if (!rows[0]) throw new CenterError("الموظفة غير موجودة في هذا المركز.");
  if (rows[0].ended_on) throw new CenterError("انتهت خدمة هذه الموظفة، وسجلها محفوظ للاطلاع فقط.");
  return rows[0];
}

export type StaffUpdate = Omit<StaffInput, "full_name" | "email" | "phone" | "hired_on" | "national_id"> & { national_id?: string | null };

export async function updateStaff(actor: SessionUser, centerId: string, empId: string, d: StaffUpdate) {
  return tx(async (c) => {
    const e = await loadEmployment(c, empId, centerId);
    assertMayManage(actor, e.staff_role, e.user_id, e.permissions);
    assertMayManage(actor, d.staff_role, e.user_id);
    const levelChanged = e.staff_role !== d.staff_role;
    // A new level starts from its own template: a personal list made for the old level never carries over.
    if (levelChanged) await c.query(`UPDATE users SET staff_role = $2, permissions = NULL WHERE id = $1 AND role = 'staff'`, [e.user_id, d.staff_role]);
    if (levelChanged && d.staff_role !== "center_teacher" && d.staff_role !== "center_manager") {
      const un = await c.query(`UPDATE center_classes SET teacher_id = NULL WHERE teacher_id = $1 AND archived_at IS NULL RETURNING id`, [empId]);
      if (un.rowCount) await audit("center.class.unassign", "center_staff", empId, actor.id, { classes: un.rows.map((r) => r.id), why: "level" }, c);
    }
    await c.query(
      `UPDATE center_staff SET job_title=$2, contract_type=$3, daily_hours=$4, monthly_salary=$5, shift=$6,
              national_id_enc = COALESCE($7, national_id_enc) WHERE id = $1`,
      [empId, d.job_title, d.contract_type, d.daily_hours, d.monthly_salary, d.shift, d.national_id ? encrypt(d.national_id) : null]);
    await audit("center.staff.update", "center_staff", empId, actor.id, {
      before: { level: e.staff_role, salary: e.monthly_salary, hours: e.daily_hours, title: e.job_title },
      after: { level: d.staff_role, salary: d.monthly_salary, hours: d.daily_hours, title: d.job_title },
      permissions_reset: levelChanged, national_id_changed: !!d.national_id }, c);
  });
}

/** Owner only: a personal permission list, or null to go back to the job level's defaults. */
export async function setStaffPermissions(actor: SessionUser, centerId: string, empId: string, perms: string[] | null) {
  if (actor.role !== "admin") throw new CenterError("منح الصلاحيات للمالك فقط.");
  return tx(async (c) => {
    const e = await loadEmployment(c, empId, centerId);
    await c.query(`UPDATE users SET permissions = $2 WHERE id = $1 AND role = 'staff'`, [e.user_id, perms]);
    await audit("center.staff.permissions", "center_staff", empId, actor.id, { permissions: perms }, c);
  });
}

/** Ends the employment: the account is suspended and signed out; every record stays. */
export async function endEmployment(actor: SessionUser, centerId: string, empId: string, reason: string, endedOn: string) {
  return tx(async (c) => {
    const e = await loadEmployment(c, empId, centerId);
    assertMayManage(actor, e.staff_role, e.user_id, e.permissions);
    if (endedOn < e.hired_on) throw new CenterError(`آخر يوم عمل لا يكون قبل تاريخ المباشرة (${e.hired_on}).`);
    await c.query(`UPDATE center_staff SET ended_on = $2, end_reason = $3 WHERE id = $1`, [empId, endedOn, reason]);
    const un = await c.query(`UPDATE center_classes SET teacher_id = NULL WHERE teacher_id = $1 AND archived_at IS NULL RETURNING id`, [empId]);
    if (un.rowCount) await audit("center.class.unassign", "center_staff", empId, actor.id, { classes: un.rows.map((r) => r.id), why: "ended" }, c);
    await c.query(`UPDATE users SET status = 'suspended' WHERE id = $1 AND role = 'staff'`, [e.user_id]);
    await c.query(`UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [e.user_id]);
    await audit("center.staff.end", "center_staff", empId, actor.id, { reason, ended_on: endedOn, level: e.staff_role }, c);
  });
}

/** Reveals an employee's national ID (audited). */
export async function revealNationalId(actor: SessionUser, centerId: string, empId: string) {
  const r = await one<{ national_id_enc: string | null; user_id: string; staff_role: string; permissions: string[] | null; ended_on: Date | null }>(
    `SELECT cs.national_id_enc, cs.user_id, u.staff_role, u.permissions, cs.ended_on FROM center_staff cs JOIN users u ON u.id = cs.user_id
      WHERE cs.id = $1 AND cs.center_id = $2`, [empId, centerId]);
  if (!r) throw new CenterError("الموظفة غير موجودة في هذا المركز.");
  if (actor.role !== "admin") {
    if (r.ended_on) throw new CenterError("بيانات من انتهت خدمتهن يطّلع عليها المالك فقط.");
    assertMayManage(actor, r.staff_role, r.user_id, r.permissions);
  }
  if (!r.national_id_enc) return null;
  await audit("center.staff.reveal_id", "center_staff", empId, actor.id, {});
  return decrypt(r.national_id_enc);
}

// ------------------------------------------------------------------ classes

export type ClassRow = {
  id: string; name: string; period: string; age_from: number; age_to: number; capacity: number;
  teacher_id: string | null; teacher_name: string | null; archived_at: Date | null;
};

export async function listClasses(centerId: string, includeArchived = false) {
  return q<ClassRow>(
    `SELECT k.id, k.name, k.period, k.age_from, k.age_to, k.capacity, k.teacher_id, u.full_name AS teacher_name, k.archived_at
       FROM center_classes k LEFT JOIN center_staff cs ON cs.id = k.teacher_id LEFT JOIN users u ON u.id = cs.user_id
      WHERE k.center_id = $1 ${includeArchived ? "" : "AND k.archived_at IS NULL"}
      ORDER BY k.archived_at NULLS FIRST, k.period, k.name`, [centerId]);
}

export type ClassInput = { name: string; period: string; age_from: number; age_to: number; capacity: number; teacher_id: string | null };

async function assertTeacherInCenter(c: PoolClient, centerId: string, teacherId: string | null) {
  if (!teacherId) return;
  const { rows } = await c.query(
    `SELECT 1 FROM center_staff cs JOIN users u ON u.id = cs.user_id
      WHERE cs.id = $1 AND cs.center_id = $2 AND cs.ended_on IS NULL AND u.staff_role IN ('center_teacher','center_manager')
      FOR SHARE OF cs`,
    [teacherId, centerId]);
  if (!rows.length) throw new CenterError("اختاري معلمة من موظفات هذا المركز.");
}

export async function saveClass(actor: SessionUser, centerId: string, id: string | null, d: ClassInput) {
  return tx(async (c) => {
    await assertTeacherInCenter(c, centerId, d.teacher_id);
    if (!id) {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO center_classes (center_id, name, period, age_from, age_to, capacity, teacher_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [centerId, d.name, d.period, d.age_from, d.age_to, d.capacity, d.teacher_id]);
      await audit("center.class.create", "center_class", rows[0].id, actor.id, { name: d.name }, c);
      return rows[0].id;
    }
    // moving a class to the other period would put a child in two classes of the same period
    const clash = await c.query(
      `SELECT 1 FROM center_classes k WHERE k.id = $1 AND k.period <> $2
          AND EXISTS (SELECT 1 FROM center_children ch WHERE $1 IN (ch.class_id, ch.class2_id) AND ch.class2_id IS NOT NULL AND ch.left_on IS NULL)`,
      [id, d.period]);
    if (clash.rows.length) throw new CenterError("في هذا الفصل أطفال مسجلون في الفترتين؛ تغيير فترته يجعل فصليهم في فترة واحدة. انقلهم أولاً.", "period_clash");
    const { rowCount } = await c.query(
      `UPDATE center_classes SET name=$3, period=$4, age_from=$5, age_to=$6, capacity=$7, teacher_id=$8
        WHERE id = $1 AND center_id = $2 AND archived_at IS NULL`, [id, centerId, d.name, d.period, d.age_from, d.age_to, d.capacity, d.teacher_id]);
    if (!rowCount) throw new CenterError("الفصل غير موجود.");
    await audit("center.class.update", "center_class", id, actor.id, { name: d.name, teacher: d.teacher_id }, c);
    return id;
  });
}

/** Idempotent: archiving an already-archived class of this centre is a no-op. */
export async function archiveClass(actor: SessionUser, centerId: string, id: string) {
  const exists = await one<{ archived: boolean; kids: number }>(
    `SELECT archived_at IS NOT NULL AS archived,
            (SELECT count(*)::int FROM center_children WHERE $1 IN (class_id, class2_id) AND left_on IS NULL) AS kids
       FROM center_classes WHERE id = $1 AND center_id = $2`, [id, centerId]);
  if (!exists) throw new CenterError("الفصل غير موجود.");
  if (exists.archived) return;
  if (exists.kids > 0) throw new CenterError(`في الفصل ${exists.kids} أطفال. انقلهم إلى فصل آخر أولاً.`, "has_children");
  const r = await one(`UPDATE center_classes SET archived_at = now() WHERE id = $1 AND center_id = $2 AND archived_at IS NULL RETURNING id`, [id, centerId]);
  if (r) await audit("center.class.archive", "center_class", id, actor.id, {}, undefined);
}

export const levelLabel = (r: string) => (isCenterRole(r) ? CENTER_ROLES[r].label : r);
