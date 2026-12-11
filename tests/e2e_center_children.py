"""Centre phase 2 — children, contacts, health (consent, encryption, versions), bracelets (QR, scan routing, revoke),
teacher scope, withdrawal. Plain app on :3000."""
import asyncio, base64, random, re, subprocess
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.async_api import async_playwright, expect

BASE = "http://localhost:3000"
R = random.randint(10000, 99999)
KEY = base64.b64decode(next(l.split("=", 1)[1].strip().strip('"') for l in open(".env.local") if l.startswith("ENCRYPTION_KEY=")))
def step(m): print("✓", m, flush=True)
def sql(q):
    r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()
def sql_fails(q):
    return subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True).returncode != 0
def dec(payload):
    v, iv, tag, ct = payload.split(".")
    b = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    return AESGCM(KEY).decrypt(b(iv), b(ct) + b(tag), None).decode()

async def login(b, email, pw, home):
    p = await (await b.new_context(viewport={"width": 1280, "height": 900})).new_page()
    await p.goto(f"{BASE}/login"); await p.fill("#f-email", email); await p.fill("#f-password", pw)
    await p.click("button[type=submit]"); await p.wait_for_url(f"**{home}")
    return p

async def add_staff(a, name, email, level):
    box = a.locator("details", has_text="إضافة موظفة")
    if await box.get_attribute("open") is None: await box.locator("summary").click()
    await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
    await box.locator(f"input[name=staff_role][value={level}]").check(); await box.locator("#f-job_title").fill("موظفة")
    await box.locator("button:has-text('إضافة الموظفة')").click()
    await expect(box.get_by_role("status")).to_contain_text(f"أُضيفت {name}")
    return (await box.get_by_role("status").inner_text()).split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()

async def add_class(a, name, teacher):
    box = a.locator("details", has_text="إضافة فصل")
    if await box.get_attribute("open") is None: await box.locator("summary").click()
    await box.locator("#f-name").fill(name); await box.locator("select[name=teacher_id]").select_option(label=teacher)
    await box.locator("button:has-text('إضافة الفصل')").click()
    await expect(box.get_by_role("status")).to_contain_text(f"أُضيف فصل {name}")

async def add_child(a, name, klass, guardian, phone):
    await a.goto(f"{BASE}/center/children")
    box = a.locator("details", has_text="تسجيل طفل")
    if await box.get_attribute("open") is None: await box.locator("summary").click()
    await box.locator("#f-full_name").fill(name); await box.locator("#f-birth_date").fill("2021-05-10")
    await box.locator("select[name=gender]").select_option("f"); await box.locator("select[name=morning_class]").select_option(label=klass)
    await box.locator("#f-g_full_name").fill(guardian); await box.locator("#g-rel").fill("الأب"); await box.locator("#f-g_phone").fill(phone)
    await box.locator("button:has-text('تسجيل الطفل')").click()
    await a.wait_for_url("**/center/children/*?done=created")
    return a.url.split("/children/")[1].split("?")[0]

async def main():
    sql("UPDATE centers SET archived_at = now() WHERE archived_at IS NULL")
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        a = await login(b, "admin@ghiras.test", "AdminPass12345", "/admin")
        await a.goto(f"{BASE}/center/settings")
        await a.fill("#f-name", f"مركز الأطفال {R}"); await a.fill("#f-phone", "0127000000")
        await a.click("button:has-text('إنشاء المركز')"); await expect(a.get_by_text("أُنشئ المركز")).to_be_visible()
        cid = sql(f"SELECT id FROM centers WHERE name = 'مركز الأطفال {R}'")
        await a.goto(f"{BASE}/center/staff")
        t1 = await add_staff(a, f"معلمة النجوم {R}", f"c2t1{R}@test.sa", "center_teacher")
        t2 = await add_staff(a, f"معلمة الأقمار {R}", f"c2t2{R}@test.sa", "center_teacher")
        so = await add_staff(a, f"مسؤولة السلامة {R}", f"c2so{R}@test.sa", "safety_officer")
        rc = await add_staff(a, f"الاستقبال {R}", f"c2rc{R}@test.sa", "reception")
        await a.goto(f"{BASE}/center/classes")
        await add_class(a, "النجوم", f"معلمة النجوم {R}"); await add_class(a, "الأقمار", f"معلمة الأقمار {R}")
        step("setup: centre, two classes with their teachers, safety officer, reception")

        # ---------- 1) Register children (validation first)
        await a.goto(f"{BASE}/center/children")
        box = a.locator("details", has_text="تسجيل طفل"); await box.locator("summary").click()
        await box.locator("#f-full_name").fill("طفل تجربة"); await box.locator("#f-birth_date").fill("2099-01-01")
        await box.locator("select[name=gender]").select_option("m")
        await box.locator("#f-g_full_name").fill("ولي"); await box.locator("#g-rel").fill("الأب"); await box.locator("#f-g_phone").fill("12345")
        await box.locator("button:has-text('تسجيل الطفل')").click()
        await expect(box.get_by_text("تاريخ الميلاد غير منطقي")).to_be_visible()
        await expect(box.get_by_text("رقم جوال سعودي غير صحيح")).to_be_visible()
        kid_a = await add_child(a, f"سارة النجوم {R}", "النجوم", f"محمد والد سارة {R}", "0551112222")
        kid_b = await add_child(a, f"ليان الأقمار {R}", "الأقمار", f"خالد والد ليان {R}", "0553334444")
        enc = sql(f"SELECT phone_enc FROM center_child_contacts WHERE child_id='{kid_a}' AND is_primary")
        assert "0551112222" not in enc and dec(enc) == "966551112222"
        step("children registered with a primary guardian (bad birth date / phone refused; phone encrypted)")

        # ---------- 2) Contacts: driver (pickup only), mother (guardian) → primary; father removed (kept in history)
        await a.goto(f"{BASE}/center/children/{kid_a}")
        async def add_contact(name, rel, phone, guardian, pickup):
            d = a.locator("details", has_text="إضافة شخص")
            if await d.get_attribute("open") is None: await d.locator("summary").click()
            await d.locator("#f-g_full_name").fill(name); await d.locator("#g-rel").fill(rel); await d.locator("#f-g_phone").fill(phone)
            g = d.locator("input[name=g_is_guardian]"); pk = d.locator("input[name=g_can_pickup]")
            await (g.check() if guardian else g.uncheck()); await (pk.check() if pickup else pk.uncheck())
            await d.locator("button:has-text('إضافة')").last.click()
            await expect(d.get_by_role("status")).to_contain_text(f"أُضيف {name}")
        await add_contact(f"سائق {R}", "السائق", "0557778888", False, True)
        await add_contact(f"أم سارة {R}", "الأم", "0559990000", True, True)
        await a.reload()
        row = a.locator("li", has_text=f"أم سارة {R}")
        await row.locator("button:has-text('اجعله الأساسي')").click(); await a.wait_for_url("**done=primary_set")
        row = a.locator("li", has_text=f"محمد والد سارة {R}")
        await row.locator("button:has-text('إزالة')").click(); await a.wait_for_url("**done=contact_removed")
        await expect(a.locator("li", has_text=f"محمد والد سارة {R}")).to_have_count(0)
        assert sql(f"SELECT count(*) FROM center_child_contacts WHERE child_id='{kid_a}'") == "3"     # removed one still stored
        assert sql(f"SELECT full_name FROM center_child_contacts WHERE child_id='{kid_a}' AND is_primary AND removed_at IS NULL") == f"أم سارة {R}"
        step("contacts: pickup-only driver, mother made primary, father removed (row kept)")

        # ---------- 3) Health: refused without consent; saved encrypted; new version on update; never updated in place
        hd = a.locator("details", has_text="إضافة الملف الصحي"); await hd.locator("summary").click()
        await hd.locator("#h-alerts").fill("حساسية فول سوداني شديدة"); await hd.locator("#h-allergies").fill("فول سوداني ومكسرات")
        await hd.locator("#h-medications").fill("بخاخ عند الحاجة")
        await hd.locator("button:has-text('حفظ الملف الصحي')").click()
        await expect(hd.get_by_text("لا تُحفظ البيانات الصحية بدون موافقة ولي الأمر")).to_be_visible()
        await hd.locator("select[name=consent_contact]").select_option(label=f"أم سارة {R} (الأم)")
        await hd.locator("select[name=consent_method]").select_option("paper"); await hd.locator("input[name=consent_ok]").check()
        await hd.locator("button:has-text('حفظ الملف الصحي')").click()
        await expect(a.get_by_role("status").filter(has_text="حُفظ الملف الصحي")).to_be_visible()   # its panel is renamed "تحديث" after saving
        raw = sql(f"SELECT allergies_enc FROM center_child_health WHERE child_id='{kid_a}'")
        assert "فول" not in raw and dec(raw) == "فول سوداني ومكسرات"
        await a.reload(); await expect(a.get_by_text("تنبيه صحي:")).to_be_visible()
        hd = a.locator("details", has_text="تحديث الملف الصحي"); await hd.locator("summary").click()
        await hd.locator("select[name=consent_contact]").select_option(label=f"أم سارة {R} (الأم)")
        await hd.locator("select[name=consent_method]").select_option("in_person"); await hd.locator("input[name=consent_ok]").check()
        await hd.locator("#h-conditions").fill("ربو خفيف"); await hd.locator("button:has-text('حفظ الملف الصحي')").click()
        await expect(a.get_by_role("status").filter(has_text="نسخة جديدة")).to_be_visible()
        assert sql(f"SELECT count(*) FROM center_child_health WHERE child_id='{kid_a}'") == "2"
        assert sql_fails(f"UPDATE center_child_health SET blood_type='O+' WHERE child_id='{kid_a}'")
        step("health: consent required; stored encrypted; each save is a new version; rows can't be edited")

        # ---------- 4) Bracelet: issue, print (child name on stub only), scan routing
        await a.locator("button:has-text('إصدار سوار')").click(); await a.wait_for_url("**done=bracelet_issued")
        tok1 = dec(sql(f"SELECT token_enc FROM center_bracelets WHERE child_id='{kid_a}' AND revoked_at IS NULL"))
        assert len(tok1) >= 20
        await a.click("a:has-text('طباعة السوار')"); await a.wait_for_url("**/center/children/print?ids=*")
        await expect(a.locator("svg").first).to_be_visible(); await expect(a.get_by_text(f"سارة النجوم {R}")).to_be_visible()
        await a.screenshot(path="/tmp/s_print.png", full_page=True)
        anon = await (await b.new_context()).new_page()
        await anon.goto(f"{BASE}/k/{tok1}")
        await expect(anon.get_by_text(f"مركز الأطفال {R}")).to_be_visible()
        assert f"سارة" not in await anon.content() and "النجوم" not in await anon.content()
        await anon.goto(f"{BASE}/k/AAAAAAAAAAAAAAAAAAAAAA"); await expect(anon.get_by_text("رمز غير معروف")).to_be_visible()
        p1 = await login(b, f"c2t1{R}@test.sa", t1, "/center")
        await p1.goto(f"{BASE}/k/{tok1}"); await p1.wait_for_url(f"**/center/children/{kid_a}?via=scan*")
        await expect(p1.get_by_text("تنبيه صحي:")).to_be_visible()
        await expect(p1.get_by_text("فول سوداني ومكسرات")).to_have_count(0)          # teacher sees the alert, not the file
        p2 = await login(b, f"c2t2{R}@test.sa", t2, "/center")
        await p2.goto(f"{BASE}/k/{tok1}"); await expect(p2.get_by_text("ليس ضمن فصلك")).to_be_visible()
        assert f"سارة" not in await p2.content()
        outcomes = sql(f"SELECT string_agg(outcome, ',' ORDER BY id) FROM center_scans WHERE bracelet_id = (SELECT id FROM center_bracelets WHERE child_id='{kid_a}' AND revoked_at IS NULL)")
        assert outcomes == "public,staff,limited", outcomes
        step("bracelet: QR printed (name on stub only); outsider sees centre only; her teacher → file (alert only); other teacher → limited; all logged")

        # ---------- 5) Scope: teachers see their class only; safety officer full health; reception no health
        await p1.goto(f"{BASE}/center/children")
        await expect(p1.get_by_text(f"سارة النجوم {R}")).to_be_visible(); await expect(p1.get_by_text(f"ليان الأقمار {R}")).to_have_count(0)
        r = await p1.goto(f"{BASE}/center/children/{kid_b}"); assert r.status == 404
        s = await login(b, f"c2so{R}@test.sa", so, "/center")
        await s.goto(f"{BASE}/center/children/{kid_a}"); await expect(s.locator("dd", has_text="فول سوداني ومكسرات")).to_be_visible()
        assert sql(f"SELECT count(*) FROM audit_log WHERE action='center.health.view' AND entity_id='{kid_a}'") != "0"
        rcp = await login(b, f"c2rc{R}@test.sa", rc, "/center")
        await rcp.goto(f"{BASE}/center/children/{kid_a}")
        await expect(rcp.get_by_text("ليست لديك صلاحية الاطلاع على الملف الصحي")).to_be_visible()
        await expect(rcp.get_by_text("حساسية فول سوداني")).to_have_count(0)
        await expect(rcp.locator("button:has-text('إصدار سوار')")).to_have_count(0)
        step("scope: teacher sees only her class (other child 404); safety officer sees full health (audited); reception sees no health, no admin buttons")

        # ---------- 5b) Edit keeps the chosen class across saves; a class with children can't be archived
        await a.goto(f"{BASE}/center/children/{kid_b}")
        ed = a.locator("details", has_text="تعديل").last; await ed.locator("summary").click()
        await ed.locator("select[name=morning_class]").select_option(label="النجوم")
        await ed.locator("button:has-text('حفظ')").click(); await expect(ed.get_by_role("status")).to_contain_text("حُفظت")
        await expect(ed.locator("select[name=morning_class] option:checked")).to_have_text("النجوم")       # not snapped back
        await ed.locator("#f-full_name").fill(f"ليان النجوم {R}"); await ed.locator("button:has-text('حفظ')").click()
        await expect(ed.get_by_role("status")).to_contain_text("حُفظت")
        assert sql(f"SELECT k.name FROM center_children ch JOIN center_classes k ON k.id = ch.class_id WHERE ch.id='{kid_b}'") == "النجوم"
        await ed.locator("#f-full_name").fill("😀"); await ed.locator("button:has-text('حفظ')").click()
        await expect(ed.get_by_text("اكتب اسم الطفل الكامل")).to_be_visible()                   # one emoji = one character, refused cleanly
        await a.goto(f"{BASE}/center/classes")
        card = a.locator("ul > li").filter(has=a.locator("p.font-medium", has_text=re.compile("^النجوم"))); await card.locator("summary").click()
        await card.locator("button:has-text('أرشفة الفصل')").click(); await a.wait_for_url("**done=archive_has_children")
        step("edit keeps the selected class after saving (no silent revert); emoji-only name refused; class with children not archivable")

        # ---------- 5c) Consent withdrawal hides the health record (kept, not deleted)
        await a.goto(f"{BASE}/center/children/{kid_a}")
        wc = a.locator("details", has_text="سحب الموافقة"); await wc.locator("summary").click()
        await wc.locator("select[name=contact_id]").select_option(label=f"أم سارة {R} (الأم)")
        await wc.locator("button:has-text('تسجيل سحب الموافقة')").click(); await a.wait_for_url("**done=consent_withdrawn")
        await expect(a.locator("dd", has_text="فول سوداني ومكسرات")).to_have_count(0)
        await expect(a.get_by_text("تنبيه صحي:")).to_have_count(0)
        assert sql(f"SELECT count(*) FROM center_child_health WHERE child_id='{kid_a}'") == "2"
        step("consent withdrawn → health record no longer shown to anyone; rows kept")

        # ---------- 6) Replacement bracelet revokes the old one; withdrawal closes the file
        await a.goto(f"{BASE}/center/children/{kid_a}")
        await a.locator("button:has-text('إصدار سوار بديل')").click(); await a.wait_for_url("**done=bracelet_issued")
        await anon.goto(f"{BASE}/k/{tok1}"); await expect(anon.get_by_text("هذا السوار موقوف")).to_be_visible()
        wf = a.locator("form", has_text="انسحاب الطفل")
        await wf.locator("#f-reason").fill("انتقال الأسرة"); await wf.locator("button:has-text('تسجيل الانسحاب')").click()
        await a.wait_for_url("**done=withdrawn")
        assert sql(f"SELECT count(*) FROM center_bracelets WHERE child_id='{kid_a}' AND revoked_at IS NULL") == "0"
        await expect(a.locator("button:has-text('إصدار سوار')")).to_have_count(0)
        assert sql_fails(f"UPDATE center_children SET full_name='x' WHERE id='{kid_a}'")
        for tbl in ["center_children", "center_child_contacts", "center_child_health", "center_bracelets", "center_scans"]:
            assert sql_fails(f"DELETE FROM {tbl}"), tbl
        r = await p1.goto(f"{BASE}/center/children/{kid_a}"); assert r.status == 404               # her teacher no longer sees a withdrawn child
        await p1.goto(f"{BASE}/center/children?left=1"); await expect(p1.get_by_text(f"سارة النجوم {R}")).to_have_count(0)
        raw = sql(f"SELECT left_reason_enc FROM center_children WHERE id='{kid_a}'")
        assert "الأسرة" not in raw and dec(raw) == "انتقال الأسرة"
        r = await a.goto(f"{BASE}/center/children/------------------------------------"); assert r.status == 404
        step("replacement bracelet stops the old one; withdrawal revokes it, closes the file, hides it from the teacher; reason encrypted; bad ids → 404")
        await b.close()
    print("\nALL CHILDREN CHECKS PASSED")

asyncio.run(main())
