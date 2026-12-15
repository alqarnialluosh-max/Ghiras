/** Shapes of the founder's proposed content (filled from the consultants' reports; the owner reviews and adopts in the system). */
export type RoleKey = "center_manager" | "center_teacher" | "safety_officer" | "center_accountant" | "reception" | "worker";

export type ProposedPolicy = {
  code: string;                       // GH-(PUB|PAR|INT|ROL)-DEPT-NNN, DEPT one of GOV HR EDU SAF FIN PRC CS IT QMS MKT
  title: string;                      // فصحى, ≤ 120 chars
  category: "PUB" | "PAR" | "INT" | "ROL";
  department: "GOV" | "HR" | "EDU" | "SAF" | "FIN" | "PRC" | "CS" | "IT" | "QMS" | "MKT";
  roles: RoleKey[];                   // only for ROL, else []
  requires_ack: boolean;
  owner_title: string;                // the job title that owns the policy, e.g. "مديرة المركز"
  source: string;                     // which consultant report(s), e.g. "04-safety"
  needs_verification?: string;        // anything to confirm with the ministry/lawyer before publishing
  body: string;                       // markdown subset: ## headings, "1." numbered, "-" bullets, **bold**, | tables
};

export type JobTitle = {
  key: RoleKey | string;              // existing role key, or a future one (e.g. "assistant_teacher")
  title: string;
  reports_to: string | null;          // key
  at_opening: number;                 // headcount at opening
  at_100: number;                     // headcount at ~100 children
  summary: string;
  duties: string[];
  qualifications: string[];
  licensing: string[];                // requirements the ministry's controls impose on this job
};

export type DevGoal = {
  role: RoleKey;
  title: string;
  kind: "professional" | "administrative";
  method: "course" | "certificate" | "skill" | "task";
  provider: string | null;            // real Saudi/known provider when known
  months: number;                     // deadline in months from hiring (or from adoption for current staff)
  evidence: string;                   // what proves it's done
  mandatory: boolean;                 // required by licensing/law (not just development)
};

export type Penalty = { kind: "note" | "warning" | "fine" | "suspend" | "dismissal"; days?: number; text: string };
export type ViolationType = {
  code: string;                       // e.g. V-ATT-01
  title: string;
  group: "attendance" | "conduct" | "child_safety" | "data" | "finance" | "quality" | "safety";
  penalties: [Penalty, Penalty, Penalty, Penalty];   // 1st, 2nd, 3rd, 4th occurrence within 180 days
  verified: boolean;                  // matched to the ministry's model regulation
};
export type RewardType = { code: string; title: string; points: number; criteria: string; evidence: string };
