/** Client-safe: permission names, labels and the default set for each staff role. */

export const PERMISSIONS = {
  "sessions.view": "متابعة الحصص",
  "sessions.manage": "إدارة الحصص (إعادة الجدولة وتعديل الحالة)",
  "requests.manage": "طلبات الحجز ومراجعة الاعتذارات",
  "parents.view": "عرض أولياء الأمور والمشتركين",
  "parents.manage": "إنشاء حسابات العملاء وإعادة كلمات المرور",
  "teachers.view": "عرض المعلمات وسيرهن الذاتية",
  "teachers.manage": "اعتماد المعلمات وإيقافهن وإضافتهن",
  "subscriptions.manage": "تفعيل الاشتراكات ومدفوعات سلة",
  "finance.view": "عرض المحاسبة والمستحقات",
  "finance.manage": "تسجيل المصروفات وصرف الأجور",
  "tickets.handle": "الدعم الفني (التذاكر)",
  "approvals.decide": "اعتماد الطلبات الحساسة",
  "insights.view": "استبيان التسجيل",
  "settings.manage": "الإعدادات (الباقات، سلة، تيمز، البريد)",
  "audit.view": "سجل العمليات",
} as const;
export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const STAFF_ROLES = {
  manager: {
    label: "مدير/ة",
    hint: "كل الصلاحيات، وتصل إليه التذاكر المصعّدة ويعتمد الطلبات الحساسة",
    perms: ALL_PERMISSIONS,
  },
  tech_lead: {
    label: "مسؤول/ة التقنية",
    hint: "تصل إليه مشكلات الاجتماعات والحسابات والأعطال التقنية",
    perms: ["tickets.handle", "sessions.view", "parents.view", "teachers.view", "settings.manage", "audit.view"],
  },
  support: {
    label: "دعم فني",
    hint: "يفتح التذاكر ويتابع العملاء والحصص وطلبات الحجز",
    perms: ["tickets.handle", "sessions.view", "parents.view", "teachers.view", "requests.manage"],
  },
  coordinator: {
    label: "منسق/ة أكاديمي/ة",
    hint: "يتابع الحصص والمعلمات وطلبات الحجز وأهداف الأسر",
    perms: ["sessions.view", "sessions.manage", "requests.manage", "teachers.view", "parents.view", "tickets.handle", "insights.view"],
  },
  accountant: {
    label: "محاسب/ة",
    hint: "المحاسبة والاشتراكات وصرف أجور المعلمات",
    perms: ["finance.view", "finance.manage", "subscriptions.manage", "parents.view"],
  },
} as const satisfies Record<string, { label: string; hint: string; perms: readonly Permission[] }>;
export type StaffRole = keyof typeof STAFF_ROLES;
export const STAFF_ROLE_KEYS = Object.keys(STAFF_ROLES) as StaffRole[];

// ------------------------------------------------------------------ physical centre (مركز الضيافة)

export const CENTER_PERMISSIONS = {
  "center.view": "لوحة المركز",
  "center.settings": "إعدادات المركز (الموقع والأوقات وأيام العمل)",
  "center.classes": "الفصول وتوزيع المعلمات عليها",
  "center.staff.view": "عرض الموظفات وبياناتهن الوظيفية",
  "center.staff.manage": "إضافة الموظفات وتعديل بياناتهن الوظيفية",
  "center.children.all": "عرض كل أطفال المركز (لا أطفال فصلها فقط)",
  "center.children.manage": "تسجيل الأطفال وتعديل ملفاتهم وإدارة الأسوار",
  "center.health.view": "الملف الصحي الكامل للطفل",
  "center.health.alerts": "التنبيهات الصحية المهمة (حساسية، دواء)",
  "center.attendance.children": "تسجيل حضور الأطفال وانصرافهم وتسليمهم",
  "center.attendance.staff": "متابعة حضور الموظفات",
  "center.development": "التقارير اليومية وتقييم مهارات الأطفال",
  "center.development.publish": "اعتماد التقارير الشهرية وإرسالها للأهل، ودليل المهارات",
  "center.accountability": "رصد المخالفات والقرار فيها، واقتراح نقاط التقدير واعتمادها (لمن تشرف عليهن)",
  "center.leave.decide": "اعتماد الإجازات والاستئذان",
  "center.finance.view": "عرض الفواتير والمالية",
  "center.finance.manage": "إصدار الفواتير والسندات والمصروفات والرواتب",
  "center.reports": "التقارير",
  "center.audit": "سجل عمليات المركز",
} as const;
export type CenterPermission = keyof typeof CENTER_PERMISSIONS;
export const ALL_CENTER_PERMISSIONS = Object.keys(CENTER_PERMISSIONS) as CenterPermission[];

/** Job levels at the centre. A new employee gets her level's defaults; the owner can then grant or remove any permission. */
export const CENTER_ROLES = {
  center_manager: {
    label: "مديرة المركز",
    hint: "الأطفال والفصول والحضور واعتماد الإجازات، وتعرض المالية دون تعديل",
    perms: ["center.view", "center.classes", "center.staff.view", "center.children.all", "center.children.manage", "center.health.view",
      "center.health.alerts", "center.attendance.children", "center.attendance.staff", "center.leave.decide",
      "center.development", "center.development.publish", "center.finance.view", "center.reports", "center.accountability"],
  },
  center_teacher: {
    label: "معلمة",
    hint: "أطفال فصلها فقط: الحضور والتنبيهات الصحية المهمة والتقارير اليومية والمهارات",
    perms: ["center.view", "center.attendance.children", "center.health.alerts", "center.development"],
  },
  safety_officer: {
    label: "مسؤولة السلامة",
    hint: "الملف الصحي الكامل وحضور الأطفال",
    perms: ["center.view", "center.children.all", "center.health.view", "center.health.alerts", "center.attendance.children"],
  },
  center_accountant: {
    label: "محاسبة",
    hint: "الفواتير والسندات والمصروفات والرواتب، دون البيانات الصحية",
    perms: ["center.view", "center.staff.view", "center.children.all", "center.finance.view", "center.finance.manage", "center.reports"],
  },
  reception: {
    label: "استقبال",
    hint: "دخول الأطفال وخروجهم ومن استلمهم",
    perms: ["center.view", "center.children.all", "center.attendance.children"],
  },
  worker: {
    label: "عاملة",
    hint: "حضورها وطلباتها فقط",
    perms: [],
  },
} as const satisfies Record<string, { label: string; hint: string; perms: readonly CenterPermission[] }>;
export type CenterRole = keyof typeof CENTER_ROLES;
export const CENTER_ROLE_KEYS = Object.keys(CENTER_ROLES) as CenterRole[];
export const isCenterRole = (r: string | null | undefined): r is CenterRole => !!r && r in CENTER_ROLES;

type Who = { role: string; staff_role?: string | null; permissions?: string[] | null };

/** Centre permissions: the owner has all; centre staff get their custom list, or their job level's defaults. */
export function centerPermissionsOf(u: Who): CenterPermission[] {
  if (u.role === "admin") return ALL_CENTER_PERMISSIONS;
  if (u.role !== "staff" || !isCenterRole(u.staff_role)) return [];
  const list = u.permissions ?? CENTER_ROLES[u.staff_role].perms;
  return list.filter((p): p is CenterPermission => p in CENTER_PERMISSIONS);
}
export function canCenter(u: Who, ...any: CenterPermission[]) {
  const mine = centerPermissionsOf(u);
  return any.some((p) => mine.includes(p));
}

/** The owner (admin) can do everything; staff get their custom list, or their role's defaults. */
export function permissionsOf(u: Who): Permission[] {
  if (u.role === "admin") return ALL_PERMISSIONS;
  if (u.role !== "staff" || !u.staff_role || !(u.staff_role in STAFF_ROLES)) return [];
  const list = u.permissions ?? STAFF_ROLES[u.staff_role as StaffRole].perms;
  return list.filter((p): p is Permission => p in PERMISSIONS);
}

export function can(u: Who, ...any: Permission[]) {
  const mine = permissionsOf(u);
  return any.some((p) => mine.includes(p));
}

export function roleLabel(u: Who) {
  if (u.role === "admin") return "المالك";
  if (u.role === "staff" && u.staff_role && u.staff_role in STAFF_ROLES) return STAFF_ROLES[u.staff_role as StaffRole].label;
  if (u.role === "staff" && isCenterRole(u.staff_role)) return CENTER_ROLES[u.staff_role].label;
  return u.role === "teacher" ? "معلمة" : "ولي أمر";
}
