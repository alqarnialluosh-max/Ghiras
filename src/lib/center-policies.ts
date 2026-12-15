import "server-only";
import type { PoolClient } from "pg";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { CenterError, isUuid, type Center } from "./center";
import { sha256 } from "./crypto";
import { one, q, tx } from "./db";
import { CENTER_ROLES, isCenterRole } from "./permissions";
import { addDaysKey, riyadhDateKey } from "./time";

/** GH-INT-QMS-001: four kinds of document. */
export const CATEGORIES = {
  PUB: "عامة (على الموقع)",
  PAR: "لأولياء الأمور",
  INT: "داخلية لكل الموظفات",
  ROL: "لمسمى وظيفي محدد",
} as const;
export type Category = keyof typeof CATEGORIES;
export const DEPARTMENTS: Record<string, string> = {
  GOV: "الحوكمة والامتثال", HR: "الموارد البشرية", EDU: "التعليم", SAF: "السلامة والحماية", FIN: "المالية",
  PRC: "المشتريات والمرافق", CS: "خدمة الأهل", IT: "التقنية وحماية البيانات", QMS: "الجودة", MKT: "التسويق",
};
/** Days a member of staff has to acknowledge a substantive new version before her account is limited to it. */
export const ACK_GRACE_DAYS = 7;

export type PolicyRow = {
  id: string; code: string; title: string; category: Category; department: string; roles: string[]; requires_ack: boolean;
  owner_title: string; archived: boolean;
  version_id: string | null; version: string | null; effective_on: string | null; published_at: Date | null; changes: string | null;
  major_id: string | null; major_version: string | null; major_published_at: Date | null;
};

const LATEST = `
  p.id, p.code, p.title, p.category, p.department, p.roles, p.requires_ack, p.owner_title, p.archived_at IS NOT NULL AS archived,
  lv.id AS version_id, lv.version, to_char(lv.effective_on,'YYYY-MM-DD') AS effective_on, lv.published_at, lv.changes,
  mv.id AS major_id, mv.version AS major_version, mv.published_at AS major_published_at
  FROM center_policies p
  LEFT JOIN LATERAL (SELECT * FROM center_policy_versions v WHERE v.policy_id = p.id ORDER BY v.published_at DESC, v.id DESC LIMIT 1) lv ON true
  LEFT JOIN LATERAL (SELECT * FROM center_policy_versions v WHERE v.policy_id = p.id AND v.major ORDER BY v.published_at DESC, v.id DESC LIMIT 1) mv ON true`;

/** Which policies a person must follow: everyone's internal ones, her job level's, and (to read) the public and parents' ones. */
function appliesTo(p: Pick<PolicyRow, "category" | "roles">, user: SessionUser) {
  if (user.role === "admin") return true;
  if (p.category === "ROL") return isCenterRole(user.staff_role) && p.roles.includes(user.staff_role);
  return true;
}
const mustAck = (p: Pick<PolicyRow, "category" | "requires_ack">) => p.requires_ack && (p.category === "INT" || p.category === "ROL");

export async function listPolicies(centerId: string, opts: { withArchived?: boolean } = {}) {
  return q<PolicyRow>(`SELECT ${LATEST} WHERE p.center_id = $1 ${opts.withArchived ? "" : "AND p.archived_at IS NULL"} AND lv.id IS NOT NULL
                        ORDER BY p.category = 'PUB' DESC, p.category = 'PAR' DESC, p.category = 'INT' DESC, p.department, p.sort, p.code`, [centerId]);
}

/** Her policies with her acknowledgement state (an acknowledgement of a later editorial version also counts). */
export async function myPolicies(user: SessionUser, center: Center) {
  const all = (await listPolicies(center.id)).filter((p) => appliesTo(p, user));
  const acks = await q<{ policy_id: string; published_at: Date; decision: string; created_at: Date }>(
    `SELECT v.policy_id, v.published_at, a.decision, a.created_at FROM center_policy_acks a JOIN center_policy_versions v ON v.id = a.version_id
      WHERE a.user_id = $1 AND a.center_id = $2 ORDER BY a.id`, [user.id, center.id]);
  const joined = user.role === "admin" ? null
    : (await one<{ created_at: Date }>(`SELECT created_at FROM center_staff WHERE user_id = $1 AND ended_on IS NULL`, [user.id]))?.created_at ?? null;
  const today = riyadhDateKey(new Date());
  return all.map((p) => {
    const required = mustAck(p) && user.role !== "admin";
    const mine = acks.filter((a) => a.policy_id === p.id);
    const acked = !!p.major_published_at && mine.some((a) => a.decision === "ack" && a.published_at >= p.major_published_at!);
    const refused = !acked && !!p.major_published_at && mine.some((a) => a.decision === "refused" && a.published_at >= p.major_published_at!);
    // due: what was already in force when she joined, before her first shift; anything published later, within the grace days
    const before = !!joined && !!p.major_published_at && p.major_published_at <= joined;
    const due = before ? riyadhDateKey(joined!) : addDaysKey(p.major_published_at ? riyadhDateKey(p.major_published_at) : today, ACK_GRACE_DAYS);
    return { ...p, required, acked, refused, due, overdue: required && !acked && (before || today > due) };
  });
}

/** True when she has a required acknowledgement past its due date: her account is limited to policies and check-in. */
export async function ackGated(user: SessionUser): Promise<boolean> {
  if (user.role === "admin") return false;
  const row = await one<{ center_id: string; created_at: Date }>(
    `SELECT center_id, created_at FROM center_staff WHERE user_id = $1 AND ended_on IS NULL`, [user.id]);
  if (!row) return false;
  const role = isCenterRole(user.staff_role) ? user.staff_role : "";
  const pending = await q<{ published_at: Date; effective_on: string }>(
    `SELECT mv.published_at, to_char(mv.effective_on, 'YYYY-MM-DD') AS effective_on FROM center_policies p
       JOIN LATERAL (SELECT * FROM center_policy_versions v WHERE v.policy_id = p.id AND v.major ORDER BY v.published_at DESC, v.id DESC LIMIT 1) mv ON true
      WHERE p.center_id = $1 AND p.archived_at IS NULL AND p.requires_ack
        AND (p.category = 'INT' OR (p.category = 'ROL' AND $3 = ANY(p.roles)))
        AND NOT EXISTS (SELECT 1 FROM center_policy_acks a JOIN center_policy_versions av ON av.id = a.version_id
                         WHERE a.user_id = $2 AND a.decision = 'ack' AND av.policy_id = p.id AND av.published_at >= mv.published_at)`,
    [row.center_id, user.id, role]);
  const today = riyadhDateKey(new Date());
  // in force when she joined: owed before her first shift; published later: owed within the grace days
  // and never before the policy takes effect
  return pending.some((p) => today >= p.effective_on && (p.published_at <= row.created_at || today > addDaysKey(riyadhDateKey(p.published_at), ACK_GRACE_DAYS)));
}

export async function getPolicy(centerId: string, code: string) {
  if (!/^GH-(PUB|PAR|INT|ROL)-[A-Z]{2,4}-\d{3}$/.test(code)) return null;
  const p = await one<PolicyRow>(`SELECT ${LATEST} WHERE p.center_id = $1 AND p.code = $2 AND lv.id IS NOT NULL`, [centerId, code]);
  if (!p) return null;
  const versions = await q<{ id: string; version: string; major: boolean; body: string; body_hash: string; changes: string | null; effective_on: string; published_at: Date; by_name: string }>(
    `SELECT v.id, v.version, v.major, v.body, v.body_hash, v.changes, to_char(v.effective_on,'YYYY-MM-DD') AS effective_on, v.published_at, u.full_name AS by_name
       FROM center_policy_versions v JOIN users u ON u.id = v.published_by WHERE v.policy_id = $1 ORDER BY v.published_at DESC, v.id DESC`, [p.id]);
  return { ...p, versions };
}
export const canRead = (p: Pick<PolicyRow, "category" | "roles">, user: SessionUser) => appliesTo(p, user);

/** "I have read and understood": records the exact text she saw. */
export async function acknowledge(user: SessionUser, center: Center, versionId: string, meta: { ip: string; ua: string }) {
  if (user.role === "admin") throw new CenterError("المالك يعتمد السياسات ولا يُقر بها.");
  if (!isUuid(versionId)) throw new CenterError("الإصدار غير موجود.");
  const v = await one<{ body_hash: string; category: Category; roles: string[]; archived: boolean; latest: boolean }>(
    `SELECT v.body_hash, p.category, p.roles, p.archived_at IS NOT NULL AS archived,
            v.id = (SELECT x.id FROM center_policy_versions x WHERE x.policy_id = p.id ORDER BY x.published_at DESC, x.id DESC LIMIT 1) AS latest
       FROM center_policy_versions v JOIN center_policies p ON p.id = v.policy_id WHERE v.id = $1 AND p.center_id = $2`, [versionId, center.id]);
  if (!v || v.archived || !appliesTo(v, user)) throw new CenterError("السياسة غير موجودة.");
  if (!v.latest) throw new CenterError("صدر إصدار أحدث؛ اقرئيه ثم أقرّي به.");
  try {
    await q(`INSERT INTO center_policy_acks (center_id, version_id, body_hash, user_id, method, ip_hash, user_agent) VALUES ($1,$2,$3,$4,'online',$5,$6)`,
      [center.id, versionId, v.body_hash, user.id, meta.ip, meta.ua.slice(0, 200)]);
  } catch (e) {
    if ((e as { code?: string }).code !== "23505") throw e;   // already acknowledged: nothing to do
  }
}

/** She doesn't accept it: recorded with her reason and raised to the owner (refusing isn't itself a violation). */
export async function refuse(user: SessionUser, center: Center, versionId: string, reason: string) {
  if (user.role === "admin" || !isUuid(versionId)) throw new CenterError("طلب غير صالح.");
  const v = await one<{ body_hash: string; title: string; category: Category; roles: string[]; requires_ack: boolean; latest: boolean; already: boolean }>(
    `SELECT v.body_hash, p.title, p.category, p.roles, p.requires_ack,
            v.id = (SELECT x.id FROM center_policy_versions x WHERE x.policy_id = p.id ORDER BY x.published_at DESC, x.id DESC LIMIT 1) AS latest,
            EXISTS (SELECT 1 FROM center_policy_acks a WHERE a.version_id = v.id AND a.user_id = $3) AS already
       FROM center_policy_versions v JOIN center_policies p ON p.id = v.policy_id
      WHERE v.id = $1 AND p.center_id = $2 AND p.archived_at IS NULL`, [versionId, center.id, user.id]);
  if (!v || !appliesTo(v, user) || !mustAck(v)) throw new CenterError("السياسة غير موجودة.");
  if (!v.latest) throw new CenterError("صدر إصدار أحدث؛ اقرئيه أولاً.");
  if (v.already) throw new CenterError("سُجّل موقفك من هذا الإصدار مسبقاً.");
  await tx(async (c) => {
    await c.query(`INSERT INTO center_policy_acks (center_id, version_id, body_hash, decision, user_id, method, note) VALUES ($1,$2,$3,'refused',$4,'online',$5)`,
      [center.id, versionId, v.body_hash, user.id, reason]);
    await audit("center.policy.refused", "center", center.id, user.id, { version: versionId, policy: v.title }, c);
  });
}

// ------------------------------------------------------------------ the owner: publish and version

export type PolicyInput = { code: string; title: string; department: string; roles: string[]; requires_ack: boolean; owner_title: string; body: string; effective_on: string };

function checkRoles(category: string, roles: string[]) {
  if (category === "ROL" && (!roles.length || !roles.every(isCenterRole))) throw new CenterError("اختر المسميات التي تنطبق عليها السياسة.");
  if (category !== "ROL" && roles.length) throw new CenterError("المسميات للسياسات الخاصة بمسمى فقط.");
}
function checkEffective(effective: string, major: boolean) {
  const today = riyadhDateKey(new Date());
  if (effective < today) throw new CenterError("تاريخ السريان لا يكون في الماضي.");
  if (effective > addDaysKey(today, 365)) throw new CenterError("تاريخ السريان خلال سنة.");
  return major;
}

export async function createPolicy(owner: SessionUser, center: Center, d: PolicyInput) {
  if (owner.role !== "admin") throw new CenterError("اعتماد السياسات للمالك.");
  const m = /^GH-(PUB|PAR|INT|ROL)-([A-Z]{2,4})-\d{3}$/.exec(d.code);
  if (!m) throw new CenterError("الرمز بالصيغة GH-INT-HR-001.");
  if (m[2] !== d.department || !Object.hasOwn(DEPARTMENTS, d.department)) throw new CenterError("القسم في الرمز لا يطابق القسم المختار.");
  checkRoles(m[1], d.roles); checkEffective(d.effective_on, true);
  return tx(async (c) => {
    let id: string;
    try {
      ({ rows: [{ id }] } = await c.query<{ id: string }>(
        `INSERT INTO center_policies (center_id, code, title, category, department, roles, requires_ack, owner_title, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [center.id, d.code, d.title, m[1], d.department, d.roles, d.requires_ack, d.owner_title, owner.id]));
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw new CenterError("يوجد سياسة بهذا الرمز.");
      throw e;
    }
    await insertVersion(c, id, "1.0", true, d.body, null, d.effective_on, owner.id);
    await audit("center.policy.create", "center", center.id, owner.id, { code: d.code }, c);
    return id;
  });
}

async function insertVersion(c: PoolClient, policyId: string, version: string, major: boolean, body: string, changes: string | null, effective: string, by: string) {
  await c.query(`INSERT INTO center_policy_versions (policy_id, version, major, body, body_hash, changes, effective_on, published_by, published_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, clock_timestamp())`,
    [policyId, version, major, body, sha256(body), changes, effective, by]);
}

/** A new version: substantive (x+1.0, staff acknowledge again) or editorial (x.y+1, a notice is enough). The old ones stay. */
export async function newVersion(owner: SessionUser, center: Center, code: string, d: { body: string; major: boolean; changes: string; effective_on: string; title?: string }) {
  if (owner.role !== "admin") throw new CenterError("اعتماد السياسات للمالك.");
  checkEffective(d.effective_on, d.major);
  return tx(async (c) => {
    const { rows } = await c.query<{ id: string; archived: boolean }>(
      `SELECT id, archived_at IS NOT NULL AS archived FROM center_policies WHERE center_id = $1 AND code = $2 FOR UPDATE`, [center.id, code]);
    if (!rows[0] || rows[0].archived) throw new CenterError("السياسة غير موجودة.");
    const last = await c.query<{ version: string; body_hash: string }>(
      `SELECT version, body_hash FROM center_policy_versions WHERE policy_id = $1 ORDER BY published_at DESC, id DESC LIMIT 1`, [rows[0].id]);
    // a new version needs a new text (a title alone is not a reason to ask everyone again)
    if (last.rows[0]?.body_hash === sha256(d.body)) throw new CenterError("النص لم يتغيّر؛ الإصدار الجديد يكون بنص جديد.");
    const [maj, min] = (last.rows[0]?.version ?? "0.0").split(".").map(Number);
    if ((d.major && maj >= 99) || (!d.major && min >= 99)) throw new CenterError("بلغت السياسة أقصى رقم إصدار؛ أنشئ سياسة جديدة برمز جديد.");
    const version = d.major ? `${maj + 1}.0` : `${maj}.${min + 1}`;
    if (d.title) await c.query(`UPDATE center_policies SET title = $2 WHERE id = $1`, [rows[0].id, d.title]);
    await insertVersion(c, rows[0].id, version, d.major, d.body, d.changes, d.effective_on, owner.id);
    await audit("center.policy.version", "center", center.id, owner.id, { code, version, major: d.major }, c);
    return version;
  });
}

/** Retired: no longer shown or required; its versions and acknowledgements stay as the record. */
export async function archivePolicy(owner: SessionUser, center: Center, code: string) {
  if (owner.role !== "admin") throw new CenterError("اعتماد السياسات للمالك.");
  const r = await one(`UPDATE center_policies SET archived_at = now() WHERE center_id = $1 AND code = $2 AND archived_at IS NULL RETURNING id`, [center.id, code]);
  if (!r) throw new CenterError("السياسة غير موجودة.");
  await audit("center.policy.archive", "center", center.id, owner.id, { code });
}

// ------------------------------------------------------------------ guardians

/** The parents' policies that need a guardian's acknowledgement (latest version of each). */
export async function guardianPolicies(centerId: string) {
  return q<{ version_id: string; body_hash: string; code: string; title: string; version: string }>(
    `SELECT lv.id AS version_id, lv.body_hash, p.code, p.title, lv.version FROM center_policies p
       JOIN LATERAL (SELECT * FROM center_policy_versions v WHERE v.policy_id = p.id ORDER BY v.published_at DESC, v.id DESC LIMIT 1) lv ON true
      WHERE p.center_id = $1 AND p.archived_at IS NULL AND p.requires_ack AND p.category IN ('PAR', 'PUB') ORDER BY p.sort, p.code`, [centerId]);
}

/** Records a guardian's acknowledgement of every parents' policy (at registration, in person; or online on the pre-registration form). */
export async function recordGuardianAcks(c: PoolClient, centerId: string, who: { childId?: string; preregId?: string; name: string; method: "online" | "in_person"; recordedBy?: string; ip?: string }) {
  const list = await c.query<{ version_id: string; body_hash: string }>(
    `SELECT lv.id AS version_id, lv.body_hash FROM center_policies p
       JOIN LATERAL (SELECT * FROM center_policy_versions v WHERE v.policy_id = p.id ORDER BY v.published_at DESC, v.id DESC LIMIT 1) lv ON true
      WHERE p.center_id = $1 AND p.archived_at IS NULL AND p.requires_ack AND p.category IN ('PAR', 'PUB')`, [centerId]);
  for (const v of list.rows) {
    await c.query(`INSERT INTO center_policy_acks (center_id, version_id, body_hash, child_id, prereg_id, guardian_name, method, recorded_by, ip_hash)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [centerId, v.version_id, v.body_hash, who.childId ?? null, who.preregId ?? null, who.name, who.method, who.recordedBy ?? null, who.ip ?? null]);
  }
  return list.rows.length;
}

// ------------------------------------------------------------------ the record (owner / manager)

/** Who has acknowledged what: every active member of staff against every policy she must acknowledge. */
export async function ackMatrix(center: Center) {
  const staff = await q<{ user_id: string; full_name: string; staff_role: string; joined: Date }>(
    `SELECT u.id AS user_id, u.full_name, u.staff_role, cs.created_at AS joined
       FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE cs.center_id = $1 AND cs.ended_on IS NULL ORDER BY u.full_name`, [center.id]);
  const policies = (await listPolicies(center.id)).filter(mustAck);
  const acks = await q<{ user_id: string; policy_id: string; published_at: Date; decision: string; created_at: Date }>(
    `SELECT a.user_id, v.policy_id, v.published_at, a.decision, a.created_at FROM center_policy_acks a JOIN center_policy_versions v ON v.id = a.version_id
      WHERE a.center_id = $1 AND a.user_id IS NOT NULL`, [center.id]);
  const today = riyadhDateKey(new Date());
  return {
    policies,
    rows: staff.map((s) => ({
      ...s, role: isCenterRole(s.staff_role) ? CENTER_ROLES[s.staff_role].label : s.staff_role,
      cells: policies.map((p) => {
        if (p.category === "ROL" && !p.roles.includes(s.staff_role)) return { state: "na" as const };
        const mine = acks.filter((a) => a.user_id === s.user_id && a.policy_id === p.id && a.published_at >= p.major_published_at!);
        const ack = mine.find((a) => a.decision === "ack");
        if (ack) return { state: "ack" as const, at: ack.created_at };
        if (mine.some((a) => a.decision === "refused")) return { state: "refused" as const };
        const before = p.major_published_at! <= s.joined;
        const due = before ? riyadhDateKey(s.joined) : addDaysKey(riyadhDateKey(p.major_published_at!), ACK_GRACE_DAYS);
        return { state: before || today > due ? "overdue" as const : "pending" as const, due };
      }),
    })),
  };
}

export async function refusals(center: Center) {
  return q<{ full_name: string; code: string; title: string; version: string; note: string; created_at: Date }>(
    `SELECT u.full_name, p.code, p.title, v.version, a.note, a.created_at FROM center_policy_acks a
       JOIN users u ON u.id = a.user_id JOIN center_policy_versions v ON v.id = a.version_id JOIN center_policies p ON p.id = v.policy_id
      WHERE a.center_id = $1 AND a.decision = 'refused' ORDER BY a.id DESC LIMIT 100`, [center.id]);
}

// ------------------------------------------------------------------ public

/** The public and parents' policies of the (first) active centre, for the site. */
export async function publicPolicies() {
  const center = await one<{ id: string; name: string }>(`SELECT id, name FROM centers WHERE archived_at IS NULL ORDER BY created_at LIMIT 1`);
  if (!center) return { center: null, policies: [] as PolicyRow[] };
  const all = await listPolicies(center.id);
  return { center, policies: all.filter((p) => p.category === "PUB" || p.category === "PAR") };
}
export async function publicPolicy(code: string) {
  const center = await one<{ id: string }>(`SELECT id FROM centers WHERE archived_at IS NULL ORDER BY created_at LIMIT 1`);
  if (!center || !/^GH-(PUB|PAR)-/.test(code)) return null;
  const p = await getPolicy(center.id, code);
  return p && !p.archived ? p : null;
}
