/**
 * جدول المخالفات والجزاءات ونقاط غِراس.
 * الأساس: جدول 02-hr (5.2)، مدموجاً معه ما ورد في 01، 03، 04، 05، 06، 07، 08، 09، 10.
 * - أربعة جزاءات للمرة الأولى حتى الرابعة خلال 180 يوماً (م68)، وجزاء واحد للمخالفة.
 * - الغرامة والإيقاف لا يتجاوزان أجر 5 أيام (م70). الغرامة بالأيام من الأجر اليومي (الراتب ÷ 30)؛
 *   والكسر (مثل 0.05) نسبة من أجر يوم كما في الجدول النموذجي.
 * - verified=true فقط لما رُمز له «ن» في 02-hr (مطابق للجدول النموذجي الوزاري). الباقي مقترح يُدرج في لائحة خاصة.
 * - الكل يُطابق مع النسخة الحالية في «قوى» قبل النشر، ولا يُوقَّع جزاء غير وارد في اللائحة المعتمدة (م67).
 * - kind "note" مستعمل هنا للحرمان من العلاوة أو تأجيل الترقية (م66) لعدم وجود نوع مخصص.
 */
import type { Penalty, RewardType, ViolationType } from "./types";

const pct = (d: number) => `${Math.round(d * 100)}% من الأجر اليومي`;
const dayWord = (d: number) => (d === 1 ? "يوم" : d === 2 ? "يومين" : `${d} أيام`);

const W = (text = "إنذار كتابي"): Penalty => ({ kind: "warning", text });
const F = (days: number): Penalty => ({ kind: "fine", days, text: days < 1 ? `غرامة ${pct(days)}` : `غرامة أجر ${dayWord(days)}` });
const S = (days: number): Penalty => ({ kind: "suspend", days, text: `إيقاف عن العمل ${dayWord(days)} بلا أجر` });
const D = (text = "الفصل وفق المادة 80 متى انطبقت إحدى حالاتها، بعد تحقيق كامل"): Penalty => ({ kind: "dismissal", text });
const N = (text = "الحرمان من العلاوة الدورية مرة واحدة (م66)"): Penalty => ({ kind: "note", text });

const DISMISS_EOS = "الفصل مع مكافأة نهاية الخدمة";
const DONE = "لا ينطبق؛ سبق الفصل في مرة سابقة";

export const VIOLATIONS: ViolationType[] = [
  // ============================================================ مواعيد العمل (02-hr أ)
  { code: "V-ATT-01", title: "التأخر حتى 15 دقيقة دون تعطيل عمل غيرها", group: "attendance", penalties: [W(), F(0.05), F(0.1), F(0.2)], verified: true },
  { code: "V-ATT-02", title: "التأخر حتى 15 دقيقة مع تعطيل عمل غيرها (تأخر مقدمة الرعاية يخل بالنسبة فيُعد تعطيلاً)", group: "attendance", penalties: [W(), F(0.15), F(0.25), F(0.5)], verified: true },
  { code: "V-ATT-03", title: "التأخر من 15 إلى 30 دقيقة دون تعطيل", group: "attendance", penalties: [F(0.1), F(0.15), F(0.25), F(0.5)], verified: true },
  { code: "V-ATT-04", title: "التأخر من 15 إلى 30 دقيقة مع تعطيل", group: "attendance", penalties: [F(0.25), F(0.5), F(0.75), F(1)], verified: true },
  { code: "V-ATT-05", title: "التأخر من 30 إلى 60 دقيقة دون تعطيل", group: "attendance", penalties: [F(0.25), F(0.5), F(0.75), F(1)], verified: true },
  { code: "V-ATT-06", title: "التأخر من 30 إلى 60 دقيقة مع تعطيل", group: "attendance", penalties: [F(0.3), F(0.5), F(1), F(2)], verified: true },
  { code: "V-ATT-07", title: "التأخر أكثر من ساعة", group: "attendance", penalties: [W(), F(1), F(2), F(3)], verified: true },
  { code: "V-ATT-08", title: "الانصراف المبكر أو ترك مكان العمل دون إذن مسبق في النظام", group: "attendance", penalties: [W(), F(0.1), F(0.25), F(1)], verified: false },
  { code: "V-ATT-09", title: "الغياب يوماً دون عذر مقبول", group: "attendance", penalties: [F(2), F(3), F(4), N("الحرمان من العلاوة الدورية مرة واحدة (م66)")], verified: true },
  { code: "V-ATT-10", title: "الغياب أكثر من 15 يوماً متصلة أو 30 يوماً متفرقة في السنة", group: "attendance",
    penalties: [W("إنذار كتابي عند بلوغ الغياب 10 أيام متصلة أو 20 يوماً متفرقة"), D("الفصل وفق المادة 80 عند تجاوز 15 يوماً متصلة أو 30 متفرقة"), D(DONE), D(DONE)], verified: false },
  { code: "V-ATT-11", title: "إثبات الحضور عن زميلة، أو مشاركة الرمز، أو استخدام جهاز غير معتمد", group: "attendance", penalties: [F(3), F(5), D(DISMISS_EOS), D(DONE)], verified: false },

  // ============================================================ السلوك وتنظيم العمل (02-hr ب، 01، 07، 10)
  { code: "V-CON-01", title: "استخدام الجوال الشخصي أثناء الإشراف المباشر على الأطفال", group: "conduct", penalties: [W(), F(0.25), F(0.5), F(1)], verified: false },
  { code: "V-CON-02", title: "قبول هدية تتجاوز 100 ريال أو هدية نقدية، أو إعطاء درس خصوصي لطفل من المركز دون إذن", group: "conduct", penalties: [W(), F(1), F(3), F(5)], verified: false },
  { code: "V-CON-03", title: "الشجار أو الإساءة أو المعاملة غير اللائقة لزميلة أو ولي أمر", group: "conduct", penalties: [F(1), F(2), F(3), F(5)], verified: false },
  { code: "V-CON-04", title: "التدخين داخل المركز أو محيطه", group: "conduct", penalties: [F(2), F(3), F(5), D(DISMISS_EOS)], verified: false },
  { code: "V-CON-05", title: "عدم الإقرار بسياسة منشورة خلال المهلة دون رفض موثق", group: "conduct", penalties: [W(), F(0.05), F(0.1), F(0.25)], verified: false },
  { code: "V-CON-06", title: "الحديث باسم المركز أو النشر عنه دون تفويض", group: "conduct", penalties: [W(), F(0.5), F(1), F(2)], verified: false },
  { code: "V-CON-07", title: "وعد الأهل بخصم أو باستحقاق «قرة» دون اعتماد، أو استخدام «روضة» أو «تقوية» في مادة عامة", group: "conduct", penalties: [W(), F(0.25), F(0.5), F(1)], verified: false },

  // ============================================================ سلامة الطفل وحمايته (02-hr ج، 01، 03، 04، 07)
  { code: "V-CHS-01", title: "ترك طفل دون إشراف أو الإخلال المتعمد بنسبة الإشراف", group: "child_safety", penalties: [F(2), F(4), F(5), D(DISMISS_EOS)], verified: false },
  { code: "V-CHS-02", title: "قبول أطفال فوق نسبة الإشراف أو السعة دون إبلاغ", group: "child_safety", penalties: [F(1), F(3), S(5), D()], verified: false },
  { code: "V-CHS-03", title: "تسليم طفل دون تحقق في النظام أو لشخص غير مفوَّض", group: "child_safety", penalties: [F(3), F(5), D(DISMISS_EOS), D(DONE)], verified: false },
  { code: "V-CHS-04", title: "إدخال شخص غير مخوَّل إلى المركز", group: "child_safety", penalties: [F(2), S(3), S(5), D()], verified: false },
  { code: "V-CHS-05", title: "مخالفة قاعدة الرؤية (الانفراد بطفل بعيداً عن الرؤية)", group: "child_safety",
    penalties: [W("إنذار كتابي نهائي مع إبعاد احترازي عن الأطفال بأجر كامل أثناء التحقيق"), S(3), S(5), D("الفصل وفق المادة 80 بعد الإنذار الكتابي")], verified: false },
  { code: "V-CHS-06", title: "إعطاء دواء لطفل دون تفويض ولي الأمر أو دون تسجيل", group: "child_safety",
    penalties: [W("إنذار كتابي نهائي"), D("الفصل وفق المادة 80 (عدم مراعاة تعليمات السلامة رغم الإنذار)"), D(DONE), D(DONE)], verified: false },
  { code: "V-CHS-07", title: "إهانة لفظية أو صراخ أو تهديد أو عزل عقابي لطفل", group: "child_safety", penalties: [F(3), F(5), D(DISMISS_EOS), D(DONE)], verified: false },
  { code: "V-CHS-08", title: "عقاب بدني أو إيذاء ثابت لطفل", group: "child_safety",
    penalties: [D("الفصل وفق المادة 80 مع إبلاغ 1919 والجهات المختصة؛ وتُبعد عن الأطفال بأجر كامل أثناء التحقيق"), D(DONE), D(DONE), D(DONE)], verified: false },
  { code: "V-CHS-09", title: "عدم الإبلاغ الفوري عن اشتباه إيذاء أو إهمال، أو التستر عليه", group: "child_safety",
    penalties: [D("الفصل وفق المادة 80 متى انطبقت، وإلا إيقاف 5 أيام مع إنذار بالفصل؛ مع إبلاغ الجهات المختصة"), D("الفصل وفق المادة 80"), D(DONE), D(DONE)], verified: false },

  // ============================================================ البيانات والسرية (02-hr ج، 01، 05، 07، 08، 10)
  { code: "V-DAT-01", title: "التواصل مع الأهل من رقم أو حساب شخصي", group: "data", penalties: [W(), F(0.5), F(1), S(2)], verified: false },
  { code: "V-DAT-02", title: "مشاركة الحساب أو كلمة المرور أو الدخول من جهاز غير معتمد", group: "data", penalties: [W(), F(1), F(2), S(3)], verified: false },
  { code: "V-DAT-03", title: "تأخير الإبلاغ عن فقدان جهاز أكثر من 24 ساعة", group: "data", penalties: [W(), F(1), F(2), F(3)], verified: false },
  { code: "V-DAT-04", title: "تصوير الأطفال بجهاز شخصي أو حفظ بياناتهم عليه أو نشر صورهم دون موافقة", group: "data", penalties: [F(3), F(5), D(DISMISS_EOS), D(DONE)], verified: false },
  { code: "V-DAT-05", title: "الاطلاع على ملف صحي أو تسجيلات الكاميرات أو نسخها دون صلاحية", group: "data", penalties: [S(5), D(), D(DONE), D(DONE)], verified: false },
  { code: "V-DAT-06", title: "إفشاء بيانات مالية أو بيانات الموظفات", group: "data", penalties: [W("إنذار كتابي نهائي"), D(), D(DONE), D(DONE)], verified: false },
  { code: "V-DAT-07", title: "تسريب أو نشر بيانات طفل الصحية أو تسجيل كاميرا عمداً", group: "data",
    penalties: [D("الفصل وفق المادة 80 مع الإحالة النظامية (م35 من نظام حماية البيانات الشخصية)"), D(DONE), D(DONE), D(DONE)], verified: false },

  // ============================================================ المالية والمشتريات (01، 05، 06)
  { code: "V-FIN-01", title: "صرف نثري دون إيصال أو تأخر رفعه", group: "finance", penalties: [W(), F(0.5), F(1), F(2)], verified: false },
  { code: "V-FIN-02", title: "تأخر إيداع النقد المحصَّل أكثر من يومي عمل", group: "finance", penalties: [W(), F(1), F(2), S(3)], verified: false },
  { code: "V-FIN-03", title: "شراء أو التزام دون طلب شراء معتمد", group: "finance", penalties: [W(), F(1), F(2), N()], verified: false },
  { code: "V-FIN-04", title: "تجاوز حد الصلاحية أو التوقيع، أو منح خصم أو استرجاع دون تفويض", group: "finance", penalties: [W(), F(1), F(2), S(2)], verified: false },
  { code: "V-FIN-05", title: "تجزئة طلب الشراء للتحايل على حدود الاعتماد", group: "finance", penalties: [F(2), S(3), S(5), D(DISMISS_EOS)], verified: false },
  { code: "V-FIN-06", title: "استلام مشتريات دون فحص", group: "finance", penalties: [F(1), F(3), S(3), S(5)], verified: false },
  { code: "V-FIN-07", title: "استخدام أصل لغرض شخصي أو إتلافه بإهمال (مع التعويض وفق النظام)", group: "finance", penalties: [W(), F(1), F(2), F(3)], verified: false },
  { code: "V-FIN-08", title: "إخفاء تضارب مصالح أو قبول عمولة من مورد", group: "finance", penalties: [F(2), F(3), S(5), D()], verified: false },
  { code: "V-FIN-09", title: "استلام مبلغ دون إيصال أو على حساب شخصي، أو عجز غير مبرر في العهدة", group: "finance",
    penalties: [D("الفصل وفق المادة 80 (الإخلال بالأمانة) بعد التحقيق، مع المطالبة بالتعويض"), D(DONE), D(DONE), D(DONE)], verified: false },

  // ============================================================ الجودة والإجراءات (02-hr ب، 03، 04، 07، 09، 10)
  { code: "V-QLT-01", title: "تأخر التقرير اليومي أو الأسبوعي أو الخطة الأسبوعية أو إدخال الحضور", group: "quality", penalties: [W(), F(0.1), F(0.25), F(0.5)], verified: false },
  { code: "V-QLT-02", title: "عدم كتابة التقرير اليومي أو إرسال تقرير غير صحيح", group: "quality", penalties: [W(), F(0.5), F(1), F(2)], verified: false },
  { code: "V-QLT-03", title: "عدم إتمام قائمة فحص أو تنظيف مسندة، أو تأخير تسجيل حادث بسيط", group: "quality", penalties: [W(), F(0.5), F(1), F(2)], verified: false },
  { code: "V-QLT-04", title: "تأخر إغلاق إجراء تصحيحي مسند دون عذر", group: "quality", penalties: [W(), F(1), F(2), F(3)], verified: false },
  { code: "V-QLT-05", title: "تجاوز زمن الرد في ميثاق الخدمة دون مبرر", group: "quality", penalties: [W(), F(0.25), F(0.5), F(1)], verified: false },
  { code: "V-QLT-06", title: "مخالفة إجراء عمل قياسي دون أثر على طفل", group: "quality", penalties: [W(), F(2), N(), S(3)], verified: false },
  { code: "V-QLT-07", title: "تنفيذ نشاط غير معتمد يخالف الاشتراطات (كتدريس منهج مدرسي)", group: "quality", penalties: [W(), F(0.5), F(1), F(2)], verified: false },
  { code: "V-QLT-08", title: "عدم الإبلاغ عن حادثة أو شبه حادثة لطفل في اليوم نفسه، أو إخفاء شكوى", group: "quality", penalties: [F(3), S(2), S(5), D(DISMISS_EOS)], verified: false },
  { code: "V-QLT-09", title: "تزوير سجل (حضور، قائمة فحص، تقرير طفل، سجل مالي) أو التوقيع على عمل لم يُنفَّذ", group: "quality",
    penalties: [D("الفصل وفق المادة 80 (التزوير) بعد تحقيق كامل"), D(DONE), D(DONE), D(DONE)], verified: false },

  // ============================================================ السلامة العامة (02-hr ب/ج، 04، 06)
  { code: "V-SAF-01", title: "مخالفة تعليمات السلامة المعلنة (الأبواب، المنظفات، الأدوية)", group: "safety", penalties: [W(), F(1), F(3), D("الفصل وفق المادة 80 بعد الإنذار الكتابي")], verified: false },
  { code: "V-SAF-02", title: "عدم تجديد شهادة إلزامية في موعدها (وتُبعد عن الرعاية حتى التجديد)", group: "safety", penalties: [W(), F(1), F(2), F(3)], verified: false },
  { code: "V-SAF-03", title: "التغيب عن تدريب إخلاء دون عذر", group: "safety", penalties: [W(), F(1), F(2), F(3)], verified: false },
  { code: "V-SAF-04", title: "عدم الإبلاغ عن عطل يمس السلامة", group: "safety", penalties: [F(1), F(3), S(3), S(5)], verified: false },
  { code: "V-SAF-05", title: "إدخال منتج غير مطابق إلى فصول الأطفال", group: "safety", penalties: [F(1), F(3), S(3), S(5)], verified: false },
];

/**
 * نقاط غِراس (09-quality ومصادر أخرى). مسار مستقل: النقاط لا تمحو المخالفات، والمخالفات لا تُسقط النقاط.
 * حد شهري 40 نقطة، وكل منحة فوق 10 نقاط تحتاج اعتماداً ثانياً من المالك.
 * الاستبدال: 50 شهادة تقدير، 100 «موظفة الفصل»، 150 دعم دورة تدريبية.
 */
export const REWARDS: RewardType[] = [
  { code: "R-GOAL-EARLY", title: "إتمام هدف تطويري أو شهادة قبل موعدها", points: 20, criteria: "هدف من خطة التطوير أُنجز قبل تاريخه المستحق", evidence: "الشهادة أو الدليل معتمداً من المتحقِّق في النظام" },
  { code: "R-SAFE-FLAG", title: "راية السلامة الفصلية", points: 20, criteria: "قاعة بلا حوادث متوسطة طوال الفصل والتزام 100% بتدريبات الإخلاء", evidence: "سجل الحوادث ومحاضر التدريبات" },
  { code: "R-IDEA", title: "مقترح تحسين طُبِّق", points: 15, criteria: "توفير أو تحسين قابل للقياس اعتمده المالك وطُبِّق", evidence: "المقترح وقرار التطبيق وقياس الأثر" },
  { code: "R-PICKUP", title: "منع خطر فعلي بالتزام إجراء الاستلام", points: 15, criteria: "رفض تسليم طفل لغير مفوَّض أو كشف محاولة استلام مخالفة", evidence: "سجل البوابة وتقرير الحادثة" },
  { code: "R-PUNCTUAL", title: "الانضباط التام لربع كامل", points: 15, criteria: "ربع كامل بلا تأخر ولا غياب غير مأذون", evidence: "كشف الحضور الربعي من النظام" },
  { code: "R-CASH-CLEAN", title: "فصل كامل بلا فروق في النقد أو العهدة", points: 15, criteria: "مطابقة كل الإيصالات والعهد طوال الفصل", evidence: "تقارير المطابقة الشهرية" },
  { code: "R-NEAR-MISS", title: "الإبلاغ عن شبه حادثة منعت ضرراً", points: 10, criteria: "رصد خطر والإبلاغ عنه قبل وقوع إصابة", evidence: "بلاغ في سجل الحوادث وشبه الحوادث" },
  { code: "R-AUDIT-100", title: "تدقيق قسم بنتيجة 100%", points: 10, criteria: "قائمة الفحص الشهرية للقسم كلها مطابقة", evidence: "نتيجة التدقيق في النظام" },
  { code: "R-COMPLIANCE", title: "حارسة الامتثال", points: 10, criteria: "اكتشاف خلل نظامي والإبلاغ عنه قبل التدقيق", evidence: "البلاغ والإجراء التصحيحي المفتوح" },
  { code: "R-DATA-ALERT", title: "الإبلاغ المبكر عن حادثة بيانات أو ثغرة", points: 10, criteria: "إبلاغ فوري عن تسرب محتمل أو ثغرة أو جهاز مفقود", evidence: "سجل الحوادث التقنية" },
  { code: "R-INVENTORY", title: "جرد بلا فروقات ثلاثة أشهر متتالية", points: 10, criteria: "جرد عهدة الفصل أو المخزون مطابق ثلاثة أشهر", evidence: "محاضر الجرد الشهرية" },
  { code: "R-CLEAN-100", title: "جدول النظافة والتعقيم 100% لشهر كامل", points: 10, criteria: "قوائم يومية موقعة كاملة وفحص مفاجئ ناجح", evidence: "القوائم الموقعة ونتيجة الفحص" },
  { code: "R-REFERRAL", title: "إحالة طفل التحق وأتم شهره الأول", points: 10, criteria: "تسجيل طفل بإحالة الموظفة وإتمامه شهراً", evidence: "سجل التسجيل ومصدر الإحالة" },
  { code: "R-PARENT-SAT", title: "رضا أهل الفصل 90% فأكثر", points: 10, criteria: "تقييم فصل ≥ 90% أو أعلى تقييم شهري من الأهل", evidence: "نتيجة الاستبيان في النظام" },
  { code: "R-THANKS", title: "شكر موثق من ولي أمر", points: 5, criteria: "إشادة مكتوبة من ولي أمر عبر قنوات المركز", evidence: "الرسالة أو التذكرة في النظام" },
  { code: "R-COVER", title: "تغطية زميلة في ظرف طارئ", points: 5, criteria: "تغطية تحفظ نسبة الإشراف بطلب الإدارة", evidence: "سجل المناوبة المعتمد" },
  { code: "R-ACTIVITY", title: "نشاط معتمد أُضيف إلى بنك الأنشطة", points: 5, criteria: "نشاط اعتمدته المنسقة أو المديرة باسم صاحبته", evidence: "النشاط في بنك الأنشطة" },
  { code: "R-PHISH", title: "كشف رسالة تصيّد في التمرين", points: 5, criteria: "الإبلاغ عن رسالة التمرين دون فتح رابطها", evidence: "نتيجة التمرين" },
  { code: "R-ON-TIME", title: "اكتمال الإقرارات والشهادات قبل مواعيدها", points: 5, criteria: "كل الإقرارات والشهادات الإلزامية سارية ومكتملة قبل موعدها طوال الفصل", evidence: "ملف الموظفة في النظام" },
];
