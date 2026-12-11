"""Centre: a child in the morning period, the evening period or both (one class in each); the administration corrects a
child's attendance (reason kept, history kept); guardians' details can be edited (old values kept). Plain app on :3000."""
import asyncio, base64, json, random, subprocess
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.async_api import async_playwright, expect

BASE = "http://localhost:3000"
R = random.randint(10000, 99999)
ENV = dict(l.strip().split("=", 1) for l in open(".env.local") if "=" in l and not l.startswith("#"))
KEY = base64.b64decode(ENV["ENCRYPTION_KEY"].strip('"'))
def step(m): print("✓", m, flush=True)
def sql(q):
    r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()
def sql_fails(q): return subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True).returncode != 0
def dec(payload):
    v, iv, tag, ct = payload.split("."); b = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    return AESGCM(KEY).decrypt(b(iv), b(ct) + b(tag), None).decode()

async def main():
    sql("UPDATE centers SET archived_at = now() WHERE archived_at IS NULL")
    admin = sql("SELECT id FROM users WHERE email='admin@ghiras.test'")
    cid = sql(f"""INSERT INTO centers (name, phone, workdays, created_by) VALUES ('مركز الفترات {R}', '0127000000', '{{0,1,2,3,4,5,6}}', '{admin}') RETURNING id""").splitlines()[0]
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        a = await (await b.new_context(viewport={"width": 1366, "height": 900})).new_page()
        await a.goto(f"{BASE}/login"); await a.fill("#f-email", "admin@ghiras.test"); await a.fill("#f-password", "AdminPass12345")
        await a.click("button[type=submit]"); await a.wait_for_url("**/admin")
        await a.goto(f"{BASE}/center/staff")
        box = a.locator("details", has_text="إضافة موظفة")
        async def staff(name, email):
            if await box.get_attribute("open") is None: await box.locator("summary").click()
            await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
            await box.locator("input[name=staff_role][value=center_teacher]").check(); await box.locator("#f-job_title").fill("معلمة")
            await box.locator("button:has-text('إضافة الموظفة')").click(); await expect(box.get_by_role("status")).to_contain_text(f"أُضيفت {name}")
            return (await box.get_by_role("status").inner_text()).split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()
        epw = await staff(f"معلمة المساء {R}", f"c5e{R}@test.sa")
        await staff(f"معلمة الصباح {R}", f"c5m{R}@test.sa")
        emp = lambda e: sql(f"SELECT cs.id FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE u.email='{e}'")
        km = sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to, teacher_id) VALUES ('{cid}', 'الزهور', 'morning', 2, 7, '{emp(f'c5m{R}@test.sa')}') RETURNING id").splitlines()[0]
        ke = sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to, teacher_id) VALUES ('{cid}', 'القمر', 'evening', 2, 7, '{emp(f'c5e{R}@test.sa')}') RETURNING id").splitlines()[0]
        km2 = sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to) VALUES ('{cid}', 'النجوم', 'morning', 2, 7) RETURNING id").splitlines()[0]
        step("setup: a morning class and an evening class, each with its teacher")

        # ---------- 1) A child in both periods: one class in each; listed under both; the evening teacher sees the child
        await a.goto(f"{BASE}/center/children")
        d = a.locator("details", has_text="تسجيل طفل"); await d.locator("summary").click()
        await expect(d.locator("select[name=morning_class] option", has_text="القمر")).to_have_count(0)        # each select lists its period's classes
        await d.locator("#f-full_name").fill(f"ريم {R}"); await d.locator("#f-birth_date").fill("2021-03-03")
        await d.locator("select[name=gender]").select_option("f")
        await d.locator("select[name=morning_class]").select_option(label="الزهور"); await d.locator("select[name=evening_class]").select_option(label="القمر")
        await d.locator("input[name=enrolled_on]").fill("2026-01-01")
        await d.locator("#f-g_full_name").fill(f"أم ريم {R}"); await d.locator("#g-rel").fill("الأم"); await d.locator("#f-g_phone").fill("0551231231")
        await d.locator("#f-g_email").fill(f"rim{R}@test.sa")
        await d.locator("button:has-text('تسجيل الطفل')").click(); await a.wait_for_url("**done=created")
        kid = a.url.split("/children/")[1].split("?")[0]
        assert sql(f"SELECT (class_id = '{km}') || '|' || (class2_id = '{ke}') FROM center_children WHERE id='{kid}'") == "true|true"
        await expect(a.get_by_text("الزهور (صباحي) + القمر (مسائي)")).to_be_visible()
        assert sql_fails(f"UPDATE center_children SET class2_id = '{km2}' WHERE id='{kid}'")                     # two morning classes: refused
        await a.goto(f"{BASE}/center/children?class={ke}"); await expect(a.get_by_text(f"ريم {R}").first).to_be_visible()
        t = await (await b.new_context()).new_page()
        await t.goto(f"{BASE}/login"); await t.fill("#f-email", f"c5e{R}@test.sa"); await t.fill("#f-password", epw)
        await t.click("button[type=submit]"); await t.wait_for_url("**/center")
        await t.goto(f"{BASE}/center/children"); await expect(t.get_by_text(f"ريم {R}").first).to_be_visible()
        # the evening class can't be moved to the morning while it has children in both periods
        await a.goto(f"{BASE}/center/classes")
        cls = a.locator("li", has_text="القمر")
        await cls.locator("summary").click()
        await cls.locator("select[name=period]").select_option("morning"); await cls.get_by_role("button", name="حفظ").click()
        await expect(cls.get_by_text("مسجلون في الفترتين")).to_be_visible()
        assert sql(f"SELECT period FROM center_classes WHERE id='{ke}'") == "evening"
        # moving her to the morning only keeps a single class
        await a.goto(f"{BASE}/center/children/{kid}")
        ed = a.get_by_role("region", name="بيانات الطفل").locator("details").first; await ed.locator("summary").click()
        await expect(ed.locator("select[name=evening_class] option:checked")).to_have_text("القمر")
        await ed.locator("select[name=evening_class]").select_option(""); await ed.get_by_role("button", name="حفظ").click()
        await expect(ed.get_by_role("status")).to_contain_text("حُفظت")
        assert sql(f"SELECT (class2_id IS NULL) FROM center_children WHERE id='{kid}'") == "t"
        await ed.locator("select[name=evening_class]").select_option(label="القمر"); await ed.get_by_role("button", name="حفظ").click()
        await expect(ed.get_by_role("status")).to_contain_text("حُفظت")
        step("a child in both periods (one class each; same-period pair refused; class period change blocked); listed for both teachers; editable")

        # ---------- 2) Correcting attendance (any past day): reason required and kept; history of the change kept
        yday = sql("SELECT to_char((now() AT TIME ZONE 'Asia/Riyadh')::date - 1,'YYYY-MM-DD')")
        await a.goto(f"{BASE}/center/attendance?day={yday}&period=evening")
        row = a.locator("tr", has_text=f"ريم {R}")
        await row.locator("summary", has_text="تصحيح").click()
        await row.locator("select[name=status]").select_option("present")
        await row.locator("input[name=in_time]").fill("16:05"); await row.locator("input[name=out_time]").fill("18:00")
        await row.locator("input[name=reason]").fill("نسيت الاستقبال المسح"); await row.get_by_role("button", name="حفظ التصحيح").click()
        await a.wait_for_url("**done=fixed")
        r1 = sql(f"SELECT status || '|' || check_in_method || '|' || (class_id = '{ke}') || '|' || to_char(check_in_at AT TIME ZONE 'Asia/Riyadh','HH24:MI') FROM center_attendance WHERE child_id='{kid}' AND period='evening'")
        assert r1 == "present|correction|true|16:05", r1
        assert "نسيت" in dec(sql(f"SELECT pickup_exception_enc FROM center_attendance WHERE child_id='{kid}' AND period='evening'"))
        row = a.locator("tr", has_text=f"ريم {R}")
        await expect(row.get_by_text("انصرف")).to_be_visible()
        await row.locator("summary", has_text="تصحيح").click(); await row.locator("select[name=status]").select_option("absent")
        await row.locator("input[name=reason]").fill("كانت غائبة فعلاً"); await row.get_by_role("button", name="حفظ التصحيح").click()
        await a.wait_for_url("**done=fixed")
        assert sql(f"SELECT status || '|' || (check_in_at IS NULL) FROM center_attendance WHERE child_id='{kid}' AND period='evening'") == "absent|true"
        ev = sql(f"""SELECT count(*) || '|' || bool_and(before IS NOT NULL OR after IS NOT NULL) FROM center_attendance_events e JOIN center_attendance a ON a.id = e.attendance_id
                     WHERE a.child_id='{kid}' AND e.kind='correction'""")
        assert ev == "2|true", ev
        assert dec(sql(f"SELECT e.note_enc FROM center_attendance_events e JOIN center_attendance a ON a.id = e.attendance_id WHERE a.child_id='{kid}' AND e.kind='correction' ORDER BY e.id DESC LIMIT 1")) == "كانت غائبة فعلاً"
        # no reason → refused; the teacher has no correction form
        row = a.locator("tr", has_text=f"ريم {R}")
        await row.locator("summary", has_text="تصحيح").click(); await row.locator("input[name=reason]").evaluate("e => e.removeAttribute('required')")
        await row.get_by_role("button", name="حفظ التصحيح").click(); await a.wait_for_url("**done=fix_err**")
        await expect(a.locator("main [role=alert]")).to_contain_text("سبب التصحيح")
        await t.goto(f"{BASE}/center/attendance?day={yday}&period=evening")
        await expect(t.locator("tr", has_text=f"ريم {R}").locator("summary", has_text="تصحيح")).to_have_count(0)
        step("attendance corrected on a past day (times, then back to absent); class of that period kept; reason encrypted; every change kept")

        # ---------- 3) Editing a guardian's details: new phone saved, the old one kept (encrypted) in the history
        await a.goto(f"{BASE}/center/children/{kid}")
        g = a.locator("li", has_text=f"أم ريم {R}")
        await g.get_by_text("تعديل البيانات").click()
        await g.locator("input[name=g_phone]").fill("0559998887"); await g.locator("input[name=g_email]").fill(f"rim.new{R}@test.sa")
        await g.get_by_role("button", name="حفظ").click(); await expect(g.get_by_role("status")).to_contain_text("حُفظت بيانات")
        await a.reload(); await expect(a.get_by_text(f"rim.new{R}@test.sa")).to_be_visible()
        assert dec(sql(f"SELECT phone_enc FROM center_child_contacts WHERE child_id='{kid}' AND is_primary")) == "966559998887"
        old = json.loads(sql(f"SELECT data FROM audit_log WHERE action='center.contact.update' AND entity_id='{kid}' ORDER BY created_at DESC LIMIT 1"))
        assert dec(old["before"]["phone_enc"]) == "966551231231" and old["after"]["email"] == f"rim.new{R}@test.sa"
        step("guardian details edited; the previous values stay in the history (phone encrypted)")
        await b.close()
    print("\nALL PERIODS CHECKS PASSED")

asyncio.run(main())
