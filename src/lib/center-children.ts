import "server-only";
import type { PoolClient } from "pg";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { CenterError, isUuid, myEmployment } from "./center";
import { riyadhDateKey } from "./time";
import { decrypt, encrypt, normalizeSaudiPhone, phoneHash, randomToken, sha256 } from "./crypto";
import { markPreregEnrolled } from "./center-prereg";
import { one, q, tx } from "./db";
import { canCenter } from "./permissions";

// ------------------------------------------------------------------ who sees which child

/**
 * The SQL condition (on alias `ch`) limiting children to what this person may see:
 * owner / center.children.all → the whole centre; anyone else → only children of classes she teaches.
 * Returns null when she may see no child at all.
 */
async function scope(user: SessionUser, centerId: string): Promise<{ sql: string; params: unknown[] } | null> {
  if (user.role === "admin" || canCenter(user, "center.children.all")) return { sql: "ch.center_id = $1", params: [centerId] };
  const emp = await myEmployment(user.id);
  if (!emp || emp.center_id !== centerId) return null;
  return {
    // a teacher never sees a child who has left (data minimisation); the administration keeps the closed file
    sql: `ch.center_id = $1 AND ch.left_on IS NULL
            AND ch.id IN (SELECT child_id FROM center_child_classes WHERE teacher_id = $2 AND archived_at IS NULL)`,
    params: [centerId, emp.id],
  };
}

export type ChildRow = {
  id: string; full_name: string; birth_date: string; gender: string; class_id: string | null; class_name: string | null;
  class_archived: boolean; class_period: string | null; class2_id: string | null; class2_name: string | null; class2_period: string | null; enrolled_on: string; left_on: string | null; left_reason_enc: string | null; has_bracelet: boolean; primary_name: string | null;
};

const CHILD_COLS = `ch.id, ch.full_name, to_char(ch.birth_date,'YYYY-MM-DD') AS birth_date, ch.gender, ch.class_id, k.name AS class_name,
  (k.archived_at IS NOT NULL) AS class_archived, k.period AS class_period,
  ch.class2_id, k2.name AS class2_name, k2.period AS class2_period,
  to_char(ch.enrolled_on,'YYYY-MM-DD') AS enrolled_on, to_char(ch.left_on,'YYYY-MM-DD') AS left_on, ch.left_reason_enc,
  EXISTS (SELECT 1 FROM center_bracelets b WHERE b.child_id = ch.id AND b.revoked_at IS NULL) AS has_bracelet,
  (SELECT full_name FROM center_child_contacts g WHERE g.child_id = ch.id AND g.is_primary AND g.removed_at IS NULL) AS primary_name`;

/** "الزهور (صباحي) + القمر (مسائي)" — the child's classes with their periods. */
export function classesLabel(c: Pick<ChildRow, "class_name" | "class_archived" | "class_period" | "class2_name" | "class2_period">) {
  if (!c.class_name) return "بدون فصل";
  const per = (p: string | null) => (p === "evening" ? "مسائي" : "صباحي");
  const first = `${c.class_name}${c.class_archived ? " (مؤرشف)" : ""}`;
  return c.class2_name ? `${first} (${per(c.class_period)}) + ${c.class2_name} (${per(c.class2_period)})` : `${first} · ${c.class_period === "evening" ? "الفترة المسائية" : "الفترة الصباحية"}`;
}

export const LIST_LIMIT = 500;
/** Up to LIST_LIMIT children; `truncated` says there were more. */
export async function listChildren(user: SessionUser, centerId: string, opts: { q?: string; classId?: string; left?: boolean } = {}) {
  const s = await scope(user, centerId);
  if (!s) return { rows: [] as ChildRow[], truncated: false };
  const params = [...s.params];
  let where = s.sql + (opts.left ? " AND ch.left_on IS NOT NULL" : " AND ch.left_on IS NULL");
  if (opts.classId && isUuid(opts.classId)) { params.push(opts.classId); where += ` AND $${params.length} IN (ch.class_id, ch.class2_id)`; }
  if (opts.q) { params.push(`%${opts.q.replace(/[%_\\]/g, (m) => "\\" + m)}%`); where += ` AND ch.full_name ILIKE $${params.length}`; }
  const rows = await q<ChildRow>(
    `SELECT ${CHILD_COLS} FROM center_children ch LEFT JOIN center_classes k ON k.id = ch.class_id LEFT JOIN center_classes k2 ON k2.id = ch.class2_id
      WHERE ${where} ORDER BY ch.full_name LIMIT ${LIST_LIMIT + 1}`, params);
  return { rows: rows.slice(0, LIST_LIMIT), truncated: rows.length > LIST_LIMIT };
}

/** One child, only if this person may see her/him; null otherwise (indistinguishable from "not found"). */
export async function getChild(user: SessionUser, centerId: string, childId: string): Promise<ChildRow | null> {
  if (!isUuid(childId)) return null;
  const s = await scope(user, centerId);
  if (!s) return null;
  return one<ChildRow>(
    `SELECT ${CHILD_COLS} FROM center_children ch LEFT JOIN center_classes k ON k.id = ch.class_id LEFT JOIN center_classes k2 ON k2.id = ch.class2_id
      WHERE ${s.sql} AND ch.id = $${s.params.length + 1}`, [...s.params, childId]);
}

export type ContactRow = {
  id: string; full_name: string; relation: string; phone: string; email: string | null;
  is_guardian: boolean; can_pickup: boolean; is_primary: boolean;
};

export async function listContacts(childId: string): Promise<ContactRow[]> {
  const rows = await q<Omit<ContactRow, "phone"> & { phone_enc: string }>(
    `SELECT id, full_name, relation, phone_enc, email, is_guardian, can_pickup, is_primary
       FROM center_child_contacts WHERE child_id = $1 AND removed_at IS NULL ORDER BY is_primary DESC, is_guardian DESC, added_at`, [childId]);
  return rows.map(({ phone_enc, ...r }) => ({ ...r, phone: decrypt(phone_enc) ?? "" }));
}

/** Private notes, national ID and withdrawal reason: administration only (children.manage), audited. */
export async function childPrivate(user: SessionUser, centerId: string, childId: string) {
  if (!canCenter(user, "center.children.manage")) return null;
  const r = await one<{ notes_enc: string | null; national_id_enc: string | null; left_reason_enc: string | null }>(
    `SELECT notes_enc, national_id_enc, left_reason_enc FROM center_children WHERE id = $1 AND center_id = $2`, [childId, centerId]);
  if (!r) return null;
  if (r.notes_enc || r.national_id_enc || r.left_reason_enc) await audit("center.child.private_view", "center_child", childId, user.id, {});
  return { notes: decrypt(r.notes_enc), national_id: decrypt(r.national_id_enc), left_reason: decrypt(r.left_reason_enc) };
}

// ------------------------------------------------------------------ writes (children.manage)

async function lockChild(c: PoolClient, centerId: string, childId: string) {
  const { rows } = await c.query<{ id: string; left_on: Date | null; enrolled_on: string; birth_date: string; full_name: string; class_id: string | null; class2_id: string | null; notes_enc: string | null }>(
    `SELECT id, left_on, to_char(enrolled_on,'YYYY-MM-DD') AS enrolled_on, to_char(birth_date,'YYYY-MM-DD') AS birth_date,
            full_name, class_id, class2_id, notes_enc
       FROM center_children WHERE id = $1 AND center_id = $2 FOR UPDATE`, [childId, centerId]);
  if (!rows[0]) throw new CenterError("الطفل غير موجود في هذا المركز.", "not_found");
  if (rows[0].left_on) throw new CenterError("انسحب هذا الطفل، وملفه محفوظ للاطلاع فقط.", "child_left");
  return rows[0];
}

/**
 * The class must belong to this centre, be open, have a free seat and suit the child's age.
 * Someone without center.children.all may only place children in classes she teaches.
 */
async function assertClass(c: PoolClient, actor: SessionUser, centerId: string, classId: string | null, birth: string, childId?: string) {
  if (!classId) return null;
  const { rows } = await c.query<{ capacity: number; age_from: number; age_to: number; teacher_id: string | null; name: string; period: string }>(
    `SELECT capacity, age_from, age_to, teacher_id, name, period FROM center_classes WHERE id = $1 AND center_id = $2 AND archived_at IS NULL FOR UPDATE`,
    [classId, centerId]);
  const k = rows[0];
  if (!k) throw new CenterError("اختر فصلاً من فصول هذا المركز.");
  if (actor.role !== "admin" && !canCenter(actor, "center.children.all")) {
    const emp = await myEmployment(actor.id);
    if (!emp || k.teacher_id !== emp.id) throw new CenterError("تستطيعين التسجيل في فصلك فقط.");
  }
  const n = await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM center_children WHERE $1 IN (class_id, class2_id) AND left_on IS NULL AND id <> COALESCE($2::uuid, '00000000-0000-0000-0000-000000000000')`,
    [classId, childId ?? null]);
  if (n.rows[0].n >= k.capacity) throw new CenterError(`فصل ${k.name} ممتلئ (${k.capacity} أطفال). اختر فصلاً آخر أو زد سعته.`);
  const age = Number(ageYears(birth, riyadhDateKey(new Date())));
  if (age < k.age_from || age > k.age_to) throw new CenterError(`عمر الطفل (${age} سنوات) خارج أعمار فصل ${k.name} (${k.age_from}–${k.age_to}).`);
  return k.period;
}

/** Both classes checked; a child in both periods has one morning and one evening class. */
async function assertClasses(c: PoolClient, actor: SessionUser, centerId: string, d: { class_id: string | null; class2_id: string | null; birth_date: string }, childId?: string) {
  if (d.class2_id && !d.class_id) throw new CenterError("اختر فصل الفترة أولاً.");
  if (d.class2_id && d.class2_id === d.class_id) throw new CenterError("اختر فصلين مختلفين للفترتين.");
  const p1 = await assertClass(c, actor, centerId, d.class_id, d.birth_date, childId);
  const p2 = await assertClass(c, actor, centerId, d.class2_id, d.birth_date, childId);
  if (p1 && p2 && p1 === p2) throw new CenterError("الطفل في الفترتين: اختر فصلاً صباحياً وفصلاً مسائياً.");
}

export type ChildInput = {
  full_name: string; birth_date: string; gender: "m" | "f"; class_id: string | null; class2_id: string | null; enrolled_on: string;
  national_id: string | null; notes: string | null;
};
export type ContactInput = {
  full_name: string; relation: string; phone: string; email: string | null; is_guardian: boolean; can_pickup: boolean;
};

async function insertContact(c: PoolClient, actor: SessionUser, childId: string, d: ContactInput, primary: boolean) {
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO center_child_contacts (child_id, full_name, relation, phone_enc, phone_hash, email, is_guardian, can_pickup, is_primary, added_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [childId, d.full_name, d.relation, encrypt(normalizeSaudiPhone(d.phone)), phoneHash(d.phone), d.email, d.is_guardian || primary,
     d.can_pickup, primary, actor.id]);
  return rows[0].id;
}

/** A child always starts with a primary guardian, who receives notices (absence, invoices). */
export async function addChild(actor: SessionUser, centerId: string, d: ChildInput, guardian: ContactInput, preregId?: string | null) {
  if (d.enrolled_on < d.birth_date) throw new CenterError("تاريخ التسجيل لا يكون قبل تاريخ الميلاد.");
  return tx(async (c) => {
    await assertClasses(c, actor, centerId, d);
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO center_children (center_id, class_id, class2_id, full_name, birth_date, gender, national_id_enc, notes_enc, enrolled_on, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [centerId, d.class_id, d.class2_id, d.full_name, d.birth_date, d.gender, d.national_id ? encrypt(d.national_id) : null,
       d.notes ? encrypt(d.notes) : null, d.enrolled_on, actor.id]);
    const id = rows[0].id;
    await insertContact(c, actor, id, { ...guardian, is_guardian: true }, true);
    await audit("center.child.create", "center_child", id, actor.id, { center: centerId, class: d.class_id, class2: d.class2_id, prereg: preregId ?? null }, c);
    if (preregId) await markPreregEnrolled(c, actor.id, preregId, id);   // from a pre-registration: linked in the same transaction
    return id;
  });
}

export async function updateChild(actor: SessionUser, centerId: string, childId: string, d: Omit<ChildInput, "enrolled_on">) {
  return tx(async (c) => {
    const ch = await lockChild(c, centerId, childId);
    if (d.birth_date > ch.enrolled_on) throw new CenterError(`تاريخ الميلاد لا يكون بعد تاريخ التسجيل (${ch.enrolled_on}).`);
    if (d.class_id !== ch.class_id || d.class2_id !== ch.class2_id || d.birth_date !== ch.birth_date) await assertClasses(c, actor, centerId, d, childId);
    await c.query(
      `UPDATE center_children SET full_name = $2, birth_date = $3, gender = $4, class_id = $5, class2_id = $8,
              national_id_enc = COALESCE($6, national_id_enc), notes_enc = $7 WHERE id = $1`,
      [childId, d.full_name, d.birth_date, d.gender, d.class_id, d.national_id ? encrypt(d.national_id) : null, d.notes ? encrypt(d.notes) : null, d.class2_id]);
    const oldNotes = decrypt(ch.notes_enc);
    // earlier values stay recoverable: plain fields as before/after, the private notes encrypted
    await audit("center.child.update", "center_child", childId, actor.id, {
      before: { name: ch.full_name, birth: ch.birth_date, class: ch.class_id, class2: ch.class2_id },
      after: { name: d.full_name, birth: d.birth_date, class: d.class_id, class2: d.class2_id },
      national_id_changed: !!d.national_id,
      ...(oldNotes !== (d.notes ?? null) ? { notes_before_enc: ch.notes_enc } : {}),
    }, c);
  });
}

/** Withdrawal is final: the bracelet stops working; every record stays. */
export async function withdrawChild(actor: SessionUser, centerId: string, childId: string, leftOn: string, reason: string) {
  return tx(async (c) => {
    const ch = await lockChild(c, centerId, childId);
    // a pre-registration that starts in the future is cancelled on its own start date
    const effective = ch.enrolled_on > riyadhDateKey(new Date()) ? ch.enrolled_on : leftOn;
    if (effective < ch.enrolled_on) throw new CenterError(`تاريخ الانسحاب لا يكون قبل تاريخ التسجيل (${ch.enrolled_on}).`);
    // a child still inside the centre must be handed over first (the bracelet stops working on withdrawal)
    const inside = await c.query(`SELECT 1 FROM center_attendance WHERE child_id = $1 AND status = 'present' AND check_out_at IS NULL LIMIT 1`, [childId]);
    if (inside.rows.length) throw new CenterError("الطفل حاضر الآن في المركز. سجّلي انصرافه وتسليمه أولاً، ثم سجّلي الانسحاب.", "inside");
    await c.query(`UPDATE center_children SET left_on = $2, left_reason_enc = $3 WHERE id = $1`, [childId, effective, encrypt(reason)]);
    await c.query(`UPDATE center_bracelets SET revoked_at = now(), revoked_by = $2, revoke_reason_enc = $3
                    WHERE child_id = $1 AND revoked_at IS NULL`, [childId, actor.id, encrypt("انسحاب الطفل")]);
    await audit("center.child.withdraw", "center_child", childId, actor.id, { left_on: effective }, c);
  });
}

export async function addContact(actor: SessionUser, centerId: string, childId: string, d: ContactInput) {
  return tx(async (c) => {
    await lockChild(c, centerId, childId);
    const { rows } = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM center_child_contacts WHERE child_id = $1 AND removed_at IS NULL`, [childId]);
    if (rows[0].n >= 10) throw new CenterError("10 أشخاص كحد أقصى لكل طفل.", "too_many");
    const id = await insertContact(c, actor, childId, d, false);
    await audit("center.contact.add", "center_child", childId, actor.id, { contact: id, guardian: d.is_guardian, pickup: d.can_pickup }, c);
  });
}

export async function removeContact(actor: SessionUser, centerId: string, childId: string, contactId: string) {
  return tx(async (c) => {
    await lockChild(c, centerId, childId);
    const { rows } = await c.query<{ is_primary: boolean }>(
      `SELECT is_primary FROM center_child_contacts WHERE id = $1 AND child_id = $2 AND removed_at IS NULL FOR UPDATE`, [contactId, childId]);
    if (!rows[0]) throw new CenterError("الشخص غير موجود.", "not_found");
    if (rows[0].is_primary) throw new CenterError("لا يمكن إزالة ولي الأمر الأساسي. اجعل غيره أساسياً أولاً.", "primary_remove");
    await c.query(`UPDATE center_child_contacts SET removed_at = now(), removed_by = $2 WHERE id = $1`, [contactId, actor.id]);
    await audit("center.contact.remove", "center_child", childId, actor.id, { contact: contactId }, c);
  });
}

/** Corrects a person's details (a new phone number, a typo…). The old values stay in the audit log (the phone encrypted). */
export async function updateContact(actor: SessionUser, centerId: string, childId: string, contactId: string, d: ContactInput) {
  return tx(async (c) => {
    await lockChild(c, centerId, childId);
    const { rows } = await c.query<{ full_name: string; relation: string; phone_enc: string; email: string | null; is_guardian: boolean; can_pickup: boolean; is_primary: boolean }>(
      `SELECT full_name, relation, phone_enc, email, is_guardian, can_pickup, is_primary FROM center_child_contacts
        WHERE id = $1 AND child_id = $2 AND removed_at IS NULL FOR UPDATE`, [contactId, childId]);
    const o = rows[0];
    if (!o) throw new CenterError("الشخص غير موجود.", "not_found");
    if (o.is_primary && (!d.is_guardian || !d.can_pickup)) throw new CenterError("ولي الأمر الأساسي يبقى ولي أمر مخوّلاً بالاستلام. اجعل غيره أساسياً أولاً.", "primary_flags");
    if (!d.is_guardian && !d.can_pickup) throw new CenterError("اختر أنه ولي أمر أو مخوّل بالاستلام (أو الاثنين).");
    await c.query(
      `UPDATE center_child_contacts SET full_name = $2, relation = $3, phone_enc = $4, phone_hash = $5, email = $6, is_guardian = $7, can_pickup = $8 WHERE id = $1`,
      [contactId, d.full_name, d.relation, encrypt(normalizeSaudiPhone(d.phone)), phoneHash(d.phone), d.email, d.is_guardian, d.can_pickup]);
    await audit("center.contact.update", "center_child", childId, actor.id, {
      contact: contactId,
      before: { name: o.full_name, relation: o.relation, email: o.email, guardian: o.is_guardian, pickup: o.can_pickup, phone_enc: o.phone_enc },
      after: { name: d.full_name, relation: d.relation, email: d.email, guardian: d.is_guardian, pickup: d.can_pickup },
    }, c);
  });
}

export async function makePrimary(actor: SessionUser, centerId: string, childId: string, contactId: string) {
  return tx(async (c) => {
    await lockChild(c, centerId, childId);
    const { rows } = await c.query(
      `SELECT 1 FROM center_child_contacts WHERE id = $1 AND child_id = $2 AND removed_at IS NULL AND is_guardian AND can_pickup FOR UPDATE`, [contactId, childId]);
    if (!rows.length) throw new CenterError("الأساسي يكون ولي أمر مخوّلاً باستلام الطفل.", "not_guardian");
    await c.query(`UPDATE center_child_contacts SET is_primary = false WHERE child_id = $1 AND is_primary AND removed_at IS NULL`, [childId]);
    await c.query(`UPDATE center_child_contacts SET is_primary = true WHERE id = $1`, [contactId]);
    await audit("center.contact.primary", "center_child", childId, actor.id, { contact: contactId }, c);
  });
}

// ------------------------------------------------------------------ health (append-only, consent-gated)

export type HealthInput = {
  alerts: string | null; allergies: string | null; conditions: string | null; medications: string | null;
  blood_type: string | null; doctor: string | null; emergency: string | null;
  consent_contact: string; consent_method: "paper" | "in_person" | "portal";
};
export type Health = Omit<HealthInput, "consent_contact"> & { consent_name: string; created_at: Date; by: string };
export type HealthRead = { level: "full" | "alerts" | "none"; health: Health | null; withdrawn: { at: Date; name: string } | null };

/** Saving needs the full-health permission and a recorded consent by one of the child's guardians. */
export async function saveHealth(actor: SessionUser, centerId: string, childId: string, d: HealthInput) {
  if (!canCenter(actor, "center.health.view")) throw new CenterError("حفظ البيانات الصحية لمن يملك صلاحية الملف الصحي.");
  return tx(async (c) => {
    await lockChild(c, centerId, childId);
    const g = await c.query(`SELECT 1 FROM center_child_contacts WHERE id = $1 AND child_id = $2 AND is_guardian AND removed_at IS NULL`, [d.consent_contact, childId]);
    if (!g.rows.length) throw new CenterError("الموافقة تكون من ولي أمر مسجل لهذا الطفل.");
    const e = (v: string | null) => (v ? encrypt(v) : null);
    await c.query(
      `INSERT INTO center_child_health (child_id, alerts_enc, allergies_enc, conditions_enc, medications_enc, blood_type, doctor_enc,
                                        emergency_enc, consent_contact, consent_method, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [childId, e(d.alerts), e(d.allergies), e(d.conditions), e(d.medications), d.blood_type, e(d.doctor), e(d.emergency),
       d.consent_contact, d.consent_method, actor.id]);
    await audit("center.health.save", "center_child", childId, actor.id, { consent_method: d.consent_method }, c);
  });
}

/**
 * What of the health record this person may see: "full" (audited), "alerts" (the short alert only), or nothing.
 * Callers must already have checked she may see the child (getChild).
 */
export async function readHealth(user: SessionUser, childId: string): Promise<HealthRead> {
  const full = canCenter(user, "center.health.view");
  const alerts = full || canCenter(user, "center.health.alerts");
  if (!alerts) return { level: "none", health: null, withdrawn: null };
  const level = full ? "full" : "alerts";
  const r = await one<Record<string, string | null> & { created_at: Date }>(
    `SELECT h.*, g.full_name AS consent_name, u.full_name AS by FROM center_child_health h
       JOIN center_child_contacts g ON g.id = h.consent_contact JOIN users u ON u.id = h.created_by
      WHERE h.child_id = $1 ORDER BY h.created_at DESC LIMIT 1`, [childId]);
  // consent withdrawn after the newest record → nothing is shown until a new consented record is saved
  const w = await one<{ created_at: Date; name: string }>(
    `SELECT w.created_at, g.full_name AS name FROM center_health_withdrawals w JOIN center_child_contacts g ON g.id = w.contact_id
      WHERE w.child_id = $1 ORDER BY w.created_at DESC LIMIT 1`, [childId]);
  if (w && (!r || w.created_at >= r.created_at)) return { level, health: null, withdrawn: { at: w.created_at, name: w.name } };
  if (!r) return { level, health: null, withdrawn: null };
  if (!full) {
    return { level: "alerts", withdrawn: null, health: { alerts: decrypt(r.alerts_enc), allergies: null, conditions: null, medications: null, blood_type: null,
      doctor: null, emergency: null, consent_method: r.consent_method as never, consent_name: "", created_at: r.created_at, by: "" } };
  }
  await audit("center.health.view", "center_child", childId, user.id, {});
  return { level: "full", withdrawn: null, health: {
    alerts: decrypt(r.alerts_enc), allergies: decrypt(r.allergies_enc), conditions: decrypt(r.conditions_enc),
    medications: decrypt(r.medications_enc), blood_type: r.blood_type, doctor: decrypt(r.doctor_enc), emergency: decrypt(r.emergency_enc),
    consent_method: r.consent_method as never, consent_name: r.consent_name ?? "", created_at: r.created_at, by: r.by ?? "" } };
}

/** A guardian withdraws consent: the record stays stored (never deleted) but is no longer shown to anyone. */
export async function withdrawConsent(actor: SessionUser, centerId: string, childId: string, contactId: string) {
  if (!canCenter(actor, "center.health.view")) throw new CenterError("لمن يملك صلاحية الملف الصحي.");
  return tx(async (c) => {
    await lockChild(c, centerId, childId);
    const g = await c.query(`SELECT 1 FROM center_child_contacts WHERE id = $1 AND child_id = $2 AND is_guardian AND removed_at IS NULL`, [contactId, childId]);
    if (!g.rows.length) throw new CenterError("سحب الموافقة يكون من ولي أمر مسجل لهذا الطفل.", "not_guardian");
    await c.query(`INSERT INTO center_health_withdrawals (child_id, contact_id, created_by) VALUES ($1,$2,$3)`, [childId, contactId, actor.id]);
    await audit("center.health.consent_withdrawn", "center_child", childId, actor.id, { contact: contactId }, c);
  });
}

// ------------------------------------------------------------------ bracelets

/** Issues a new bracelet (any previous one stops working). The QR holds only a random 128-bit token. */
export async function issueBracelet(actor: SessionUser, centerId: string, childId: string) {
  return tx(async (c) => {
    await lockChild(c, centerId, childId);
    await c.query(`UPDATE center_bracelets SET revoked_at = now(), revoked_by = $2, revoke_reason_enc = $3
                    WHERE child_id = $1 AND revoked_at IS NULL`, [childId, actor.id, encrypt("أُصدر سوار جديد")]);
    const token = randomToken(16);
    await c.query(`INSERT INTO center_bracelets (child_id, token_hash, token_enc, issued_by) VALUES ($1,$2,$3,$4)`,
      [childId, sha256(token), encrypt(token), actor.id]);
    await audit("center.bracelet.issue", "center_child", childId, actor.id, {}, c);
  });
}

export async function revokeBracelet(actor: SessionUser, centerId: string, childId: string, reason: string) {
  return tx(async (c) => {
    await lockChild(c, centerId, childId);
    const r = await c.query(`UPDATE center_bracelets SET revoked_at = now(), revoked_by = $2, revoke_reason_enc = $3
                              WHERE child_id = $1 AND revoked_at IS NULL RETURNING id`, [childId, actor.id, encrypt(reason)]);
    if (!r.rowCount) throw new CenterError("لا يوجد سوار فعّال لهذا الطفل.", "no_bracelet");
    await audit("center.bracelet.revoke", "center_child", childId, actor.id, {}, c);
  });
}

/** Active bracelet tokens for printing: children.manage, own centre, within the actor's scope; by ids or by class. */
export const PRINT_LIMIT = 200;
export async function braceletsForPrint(actor: SessionUser, centerId: string, by: { ids?: string[]; classId?: string }) {
  if (!canCenter(actor, "center.children.manage")) return { rows: [], truncated: false };
  const s = await scope(actor, centerId);
  if (!s) return { rows: [], truncated: false };
  const params = [...s.params];
  let filter = "";
  if (by.classId && isUuid(by.classId)) { params.push(by.classId); filter = `AND $${params.length} IN (ch.class_id, ch.class2_id)`; }
  else {
    const ids = (by.ids ?? []).filter(isUuid).slice(0, PRINT_LIMIT);
    if (!ids.length) return { rows: [], truncated: false };
    params.push(ids); filter = `AND ch.id = ANY($${params.length}::uuid[])`;
  }
  const rows = await q<{ child_id: string; full_name: string; class_name: string | null; token_enc: string }>(
    `SELECT ch.id AS child_id, ch.full_name, k.name AS class_name, b.token_enc
       FROM center_bracelets b JOIN center_children ch ON ch.id = b.child_id LEFT JOIN center_classes k ON k.id = ch.class_id
      WHERE b.revoked_at IS NULL AND ch.left_on IS NULL AND ${s.sql} ${filter}
      ORDER BY k.name NULLS LAST, ch.full_name LIMIT ${PRINT_LIMIT + 1}`, params);
  const list = rows.slice(0, PRINT_LIMIT);
  if (list.length) await audit("center.bracelet.print", "center", centerId, actor.id, { children: list.map((r) => r.child_id) });
  return {
    rows: list.map((r) => ({ child_id: r.child_id, full_name: r.full_name, class_name: r.class_name, token: decrypt(r.token_enc) ?? "" })),
    truncated: rows.length > PRINT_LIMIT,
  };
}

/** Resolves a scanned token. Never reveals anything about the child here — callers decide what to show. */
export async function resolveBracelet(token: string) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  // a bracelet of a child who left, or of a closed centre, counts as revoked
  return one<{ id: string; child_id: string; center_id: string; revoked: boolean; center_name: string; center_phone: string | null }>(
    `SELECT b.id, b.child_id, ch.center_id,
            (b.revoked_at IS NOT NULL OR ch.left_on IS NOT NULL OR c.archived_at IS NOT NULL) AS revoked,
            c.name AS center_name, CASE WHEN c.archived_at IS NULL THEN c.phone END AS center_phone
       FROM center_bracelets b JOIN center_children ch ON ch.id = b.child_id JOIN centers c ON c.id = ch.center_id
      WHERE b.token_hash = $1`, [sha256(token)]);
}

export async function logScan(braceletId: string | null, userId: string | null, outcome: "staff" | "public" | "revoked" | "unknown" | "limited", ipHash: string | null) {
  await q(`INSERT INTO center_scans (bracelet_id, scanned_by, outcome, ip_hash) VALUES ($1,$2,$3,$4)`, [braceletId, userId, outcome, ipHash]);
}

/** Whole years between two YYYY-MM-DD dates. */
export function ageYears(birth: string, today: string) {
  const [by, bm, bd] = birth.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  return Math.max(0, ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0));
}

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const years = (n: number) => (n === 1 ? "سنة" : n === 2 ? "سنتان" : n <= 10 ? `${n} سنوات` : `${n} سنة`);
const months = (n: number) => (n === 1 ? "شهر" : n === 2 ? "شهران" : n <= 10 ? `${n} أشهر` : `${n} شهراً`);

/** Age in Arabic ("4 سنوات و3 أشهر"); a month counts as complete on the same day, or on the month's last day. */
export function ageLabel(birth: string, today: string) {
  const [by, bm, bd] = birth.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  const monthDone = td >= bd || td === lastDay(ty, tm);
  let total = (ty - by) * 12 + (tm - bm) - (monthDone ? 0 : 1);
  if (total < 0) total = 0;
  const y = Math.floor(total / 12), m = total % 12;
  if (y === 0) return m === 0 ? "أقل من شهر" : months(m);
  return m ? `${years(y)} و${months(m)}` : years(y);
}
