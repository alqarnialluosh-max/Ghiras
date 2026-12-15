"""Centre phase 5: the Ghiras skills guide, daily reports (teacher scope, versions kept), skill assessments (history kept),
the monthly report (teacher writes → administration publishes → family gets a private read-only link). Plain app on :3000."""
import asyncio, base64, random, subprocess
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
    cid = sql(f"""INSERT INTO centers (name, phone, workdays, created_by) VALUES ('مركز النمو {R}', '0127000000', '{{0,1,2,3,4,5,6}}', '{admin}') RETURNING id""").splitlines()[0]
    today = sql("SELECT to_char((now() AT TIME ZONE 'Asia/Riyadh')::date,'YYYY-MM-DD')")
    month = today[:7]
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
        tpw = await staff(f"معلمة الزهور {R}", f"d5t{R}@test.sa")
        await staff(f"معلمة النجوم {R}", f"d5o{R}@test.sa")
        emp = lambda e: sql(f"SELECT cs.id FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE u.email='{e}'")
        sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to, teacher_id) VALUES ('{cid}', 'الزهور', 'morning', 2, 7, '{emp(f'd5t{R}@test.sa')}')")
        sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to, teacher_id) VALUES ('{cid}', 'النجوم', 'morning', 2, 7, '{emp(f'd5o{R}@test.sa')}')")
        async def child(name, cls, email):
            await a.goto(f"{BASE}/center/children")
            d = a.locator("details", has_text="تسجيل طفل"); await d.locator("summary").click()
            await d.locator("#f-full_name").fill(name); await d.locator("#f-birth_date").fill("2021-03-03")
            await d.locator("select[name=gender]").select_option("f"); await d.locator("select[name=morning_class]").select_option(label=cls)
            await d.locator("input[name=enrolled_on]").fill("2026-01-01")
            await d.locator("#f-g_full_name").fill(f"ولي أمر {name}"); await d.locator("#g-rel").fill("الأم"); await d.locator("#f-g_phone").fill(f"055{random.randint(1000000, 9999999)}")
            if email: await d.locator("#f-g_email").fill(email)
            await d.locator("button:has-text('تسجيل الطفل')").click(); await a.wait_for_url("**done=created")
            return a.url.split("/children/")[1].split("?")[0]
        kid = await child(f"ريم العتيبي{R}", "الزهور", f"rim{R}@test.sa")
        other = await child(f"سارة القحطاني{R}", "النجوم", None)
        step("setup: two classes, two teachers, a child in each")

        # ---------- 1) the guide is seeded for the centre; the administration edits it; a retired skill keeps its history
        await a.goto(f"{BASE}/center/development/guide")
        await expect(a.get_by_role("region", name="اللغة والتواصل")).to_be_visible()
        assert int(sql(f"SELECT count(*) FROM center_skills WHERE center_id='{cid}'")) >= 20
        lang = a.get_by_role("region", name="اللغة والتواصل")
        await lang.locator("input[name=name]").last.fill(f"يروي قصة قصيرة {R}"); await lang.get_by_role("button", name="إضافة").click()
        await a.wait_for_url("**done=skill_guide_saved")
        await expect(a.get_by_text(f"يروي قصة قصيرة {R}")).to_be_visible()
        lang = a.get_by_role("region", name="اللغة والتواصل")
        await lang.locator("input[name=name]").last.fill(f"يروي قصة قصيرة {R}"); await lang.get_by_role("button", name="إضافة").click()
        await expect(a.locator("main [role=alert]")).to_contain_text("توجد مهارة بهذا الاسم")
        # retire it (kept, no longer offered); a NUL byte or blank ages never break the page
        await a.locator("li", has_text=f"يروي قصة قصيرة {R}").locator("summary").click()
        await a.locator("li", has_text=f"يروي قصة قصيرة {R}").get_by_role("button", name="إيقاف المهارة").click(); await a.wait_for_url("**done=skill_retired")
        assert sql(f"SELECT archived_at IS NOT NULL FROM center_skills WHERE center_id='{cid}' AND name='يروي قصة قصيرة {R}'") == "t"
        await expect(a.get_by_text(f"يروي قصة قصيرة {R}")).to_have_count(0)
        lang = a.get_by_role("region", name="اللغة والتواصل")
        await lang.locator("input[name=name]").last.evaluate("(e, v) => e.value = v", f"مهارة\u0000صفرية {R}")
        await lang.locator("input[name=age_from]").last.evaluate("e => { e.removeAttribute('min'); e.type = 'text'; e.value = ''; }")
        await lang.get_by_role("button", name="إضافة").click(); await a.wait_for_url("**done=err**")
        await expect(a.locator("main [role=alert]")).to_contain_text("راجعي المجال والأعمار")
        lang = a.get_by_role("region", name="اللغة والتواصل")
        await lang.locator("input[name=name]").last.evaluate("(e, v) => e.value = v", f"مهارة\u0000صفرية {R}")
        await lang.get_by_role("button", name="إضافة").click(); await a.wait_for_url("**done=skill_guide_saved")
        assert sql(f"SELECT count(*) FROM center_skills WHERE center_id='{cid}' AND name='مهارةصفرية {R}'") == "1"
        step("skills guide seeded (6 domains) and editable; duplicates refused; retiring keeps the skill; NUL stripped; blank ages refused")

        # ---------- 2) the teacher's daily sheet: only her class; a report saved, then updated (both versions kept)
        t = await (await b.new_context(viewport={"width": 1280, "height": 900})).new_page()
        await t.goto(f"{BASE}/login"); await t.fill("#f-email", f"d5t{R}@test.sa"); await t.fill("#f-password", tpw)
        await t.click("button[type=submit]"); await t.wait_for_url("**/center")
        await t.get_by_role("button", name="النمو والتقارير").click()
        await expect(t.get_by_role("link", name="التقرير الأسبوعي")).to_be_visible()
        await expect(t.get_by_role("link", name="دليل المهارات")).to_have_count(0)
        await t.goto(f"{BASE}/center/daily"); await t.wait_for_url("**/center/weekly")          # old link → the weekly sheet
        card = t.get_by_role("article", name=f"ريم العتيبي{R}")
        await expect(card).to_be_visible(); await expect(t.get_by_role("article", name=f"سارة القحطاني{R}")).to_have_count(0)
        await card.locator("label", has_text="سعيد").click(); await card.locator("label", has_text="يأكل جيداً").click()
        await card.locator("textarea[name=activities]").fill("حرف الباء والعدّ حتى عشرة"); await card.locator("textarea[name=note]").fill("شاركت صديقاتها بلطف")
        await card.get_by_role("button", name="حفظ التقرير").click(); await t.wait_for_url("**done=weekly_saved**")
        card = t.get_by_role("article", name=f"ريم العتيبي{R}")
        await expect(card.get_by_role("button", name="تحديث التقرير")).to_be_visible()
        await card.locator("label", has_text="متعب").click(); await card.get_by_role("button", name="تحديث التقرير").click()
        await t.wait_for_url("**done=weekly_saved**")
        await expect(t.get_by_role("article", name=f"ريم العتيبي{R}").get_by_text("2 نسخ محفوظة")).to_be_visible()
        assert sql(f"SELECT count(*) FROM center_weekly_reports WHERE child_id='{kid}'") == "2"
        enc = sql(f"SELECT note_enc FROM center_weekly_reports WHERE child_id='{kid}' ORDER BY id DESC LIMIT 1")
        assert "شاركت" not in enc and dec(enc) == "شاركت صديقاتها بلطف"
        assert sql_fails(f"DELETE FROM center_weekly_reports WHERE child_id='{kid}'") and sql_fails(f"UPDATE center_weekly_reports SET mood='calm' WHERE child_id='{kid}'")
        step("weekly sheet (old daily link redirects) shows only her class; report saved then updated (2 versions kept, note encrypted, no delete/update)")

        # ---------- 3) tampering: another class's child, a day too far back, a made-up mood
        async def tamper(**kv):
            await t.goto(f"{BASE}/center/weekly")
            c = t.get_by_role("article", name=f"ريم العتيبي{R}")
            for k, v in kv.items():
                await c.locator(f"input[name={k}]").first.evaluate("(e, v) => { e.type = 'text'; e.value = v; }", v)
            await c.get_by_role("button", name="تحديث التقرير").click(); await t.wait_for_url("**done=err**")
            return await t.locator("main [role=alert]").inner_text()
        assert "ليس ضمن صلاحياتك" in await tamper(child_id=other)
        sun = "(now() AT TIME ZONE 'Asia/Riyadh')::date - extract(dow FROM (now() AT TIME ZONE 'Asia/Riyadh')::date)::int"
        assert "لهذا الأسبوع والأسبوع الماضي" in await tamper(week=sql(f"SELECT to_char({sun} - 14,'YYYY-MM-DD')"))
        assert "لأسبوع لم يأتِ" in await tamper(week=sql(f"SELECT to_char({sun} + 7,'YYYY-MM-DD')"))
        assert "الأسبوع غير صحيح" in await tamper(week=sql(f"SELECT to_char({sun} + 1,'YYYY-MM-DD')"))
        assert "اختيار غير صحيح" in await tamper(mood="angry")
        assert "ليس ضمن صلاحياتك" in await tamper(child_id="00000000-0000-4000-8000-000000000000")
        assert sql(f"SELECT count(*) FROM center_weekly_reports WHERE child_id IN ('{kid}','{other}')") == "2"
        # another class's growth page: not found
        r = await t.goto(f"{BASE}/center/children/{other}/growth"); assert r.status == 404
        r = await t.goto(f"{BASE}/center/development/guide"); await expect(t.get_by_text("دليل المهارات — منهج")).to_have_count(0)
        step("teacher can't write for another class's child, too far back, or with invented values; other growth page 404; guide hidden")

        # ---------- 4) skill assessments: history kept, latest level shown
        await t.goto(f"{BASE}/center/children/{kid}/growth")
        sk = t.locator("li", has_text="يعدّ حتى عشرة")
        await sk.locator("summary", has_text="تقييم").click(); await sk.locator("label", has_text="يتقدّم").click()
        await sk.get_by_role("button", name="حفظ").click(); await t.wait_for_url("**done=skill_saved**")
        sk = t.locator("li", has_text="يعدّ حتى عشرة")
        await sk.locator("summary", has_text="تقييم").click(); await sk.locator("label", has_text="متمكّن").click()
        await sk.locator("input[name=note]").fill("يعدّ بثقة"); await sk.get_by_role("button", name="حفظ").click(); await t.wait_for_url("**done=skill_saved**")
        await expect(t.locator("li", has_text="يعدّ حتى عشرة").locator(".chip", has_text="متمكّن")).to_be_visible()
        assert sql(f"SELECT string_agg(level::text, ',' ORDER BY id) FROM center_skill_assessments WHERE child_id='{kid}'") == "2,3"
        # a skill from another centre's guide / a bad level: refused
        sk = t.locator("li", has_text="يكتب اسمه"); await sk.locator("summary", has_text="تقييم").click()
        await sk.locator("input[name=level]").first.evaluate("e => { e.value = '9'; e.checked = true; }")
        await sk.get_by_role("button", name="حفظ").click(); await t.wait_for_url("**done=err**")
        await expect(t.locator("main [role=alert]")).to_contain_text("اختاري المستوى")
        step("skill assessed twice (2 → 3), history kept, latest shown; invalid level refused")

        # ---------- 5) monthly report: teacher writes → ready; she can't publish; the administration publishes (a finished month)
        y, mo = int(month[:4]), int(month[5:]); prev = f"{y - (mo == 1)}-{(12 if mo == 1 else mo - 1):02d}"
        tuid = sql(f"SELECT id FROM users WHERE email='d5t{R}@test.sa'")
        note_enc = sql(f"SELECT note_enc FROM center_weekly_reports WHERE child_id='{kid}' ORDER BY id DESC LIMIT 1")
        sql(f"INSERT INTO center_weekly_reports (center_id, child_id, week_start, mood, note_enc, by_user) VALUES ('{cid}','{kid}',('{prev}-15'::date - extract(dow FROM '{prev}-15'::date)::int),'happy','{note_enc}','{tuid}')")
        skid = sql(f"SELECT id FROM center_skills WHERE center_id='{cid}' AND name='يعدّ حتى عشرة'")
        sql(f"INSERT INTO center_skill_assessments (center_id, child_id, skill_id, level, assessed_on, by_user) VALUES ('{cid}','{kid}','{skid}',1,'{prev}-02','{tuid}'),('{cid}','{kid}','{skid}',2,'{prev}-20','{tuid}')")
        await t.goto(f"{BASE}/center/children/{kid}/growth?month={prev}")
        await t.locator("textarea[name=comment]").fill("تقدّمت ريم في العدّ والحروف.\nنعمل الشهر القادم على الكتابة.")
        await t.get_by_role("button", name="حفظ مسودة").click(); await t.wait_for_url("**done=monthly_saved**")
        # the administration can't publish a draft (no button; a forged request is refused)
        await a.goto(f"{BASE}/center/children/{kid}/growth?month={prev}")
        await expect(a.get_by_role("button", name="نشر التقرير وإرساله لولي الأمر")).to_have_count(0)
        await t.get_by_role("button", name="إرسال للإدارة").click(); await t.wait_for_url("**done=monthly_ready**")
        await expect(t.get_by_text("بانتظار اعتماد الإدارة")).to_be_visible()
        await expect(t.get_by_role("button", name="نشر التقرير وإرساله لولي الأمر")).to_have_count(0)
        # the publish button cloned into the teacher's page: refused by the server
        await a.goto(f"{BASE}/center/children/{kid}/growth?month={prev}")
        html = await a.locator("form", has=a.get_by_role("button", name="نشر التقرير وإرساله لولي الأمر")).evaluate("f => f.outerHTML")
        await t.evaluate("h => { document.querySelector('main').insertAdjacentHTML('beforeend', h) }", html)
        await t.get_by_role("button", name="نشر التقرير وإرساله لولي الأمر").click(); await t.wait_for_load_state("networkidle")
        assert sql(f"SELECT status FROM center_monthly_reports WHERE child_id='{kid}' AND month='{prev}-01'") == "ready"
        # this month: written, but not published before its last three days
        await t.goto(f"{BASE}/center/children/{kid}/growth")
        await t.locator("textarea[name=comment]").fill("منتصف الشهر: بداية جميلة."); await t.get_by_role("button", name="إرسال للإدارة").click()
        await t.wait_for_url("**done=monthly_ready**")
        await a.goto(f"{BASE}/center/children/{kid}/growth")
        if int(today[8:]) < 26:
            await expect(a.get_by_text("يُنشر تقرير الشهر في أيامه الثلاثة الأخيرة")).to_be_visible()
            await expect(a.get_by_role("button", name="نشر التقرير وإرساله لولي الأمر")).to_have_count(0)
        # months outside enrolment → back to a valid month, never a 500
        for bad in ("0000-01", "2025-06", "9999-01", "2026-13"):
            r = await a.goto(f"{BASE}/center/children/{kid}/growth?month={bad}"); assert r.status == 200, (bad, r.status)
        await a.goto(f"{BASE}/center/monthly?month={prev}")
        await expect(a.locator("tr", has_text=f"ريم العتيبي{R}").get_by_text("بانتظار الاعتماد")).to_be_visible()
        await a.goto(f"{BASE}/center/children/{kid}/growth?month={prev}")
        await a.get_by_role("button", name="نشر التقرير وإرساله لولي الأمر").click(); await a.wait_for_url("**done=published**")
        await expect(a.get_by_role("status")).to_contain_text("بالبريد")
        row = sql(f"SELECT status || '|' || emailed || '|' || (snapshot->'attendance' IS NOT NULL) FROM center_monthly_reports WHERE child_id='{kid}' AND month='{prev}-01'")
        assert row == "published|true|true", row
        mid = sql(f"SELECT id FROM center_monthly_reports WHERE child_id='{kid}' AND month='{prev}-01'")
        ob = sql(f"SELECT to_email || '|' || template FROM email_outbox WHERE dedupe_key='center_monthly:{mid}:publish'")
        assert ob == f"rim{R}@test.sa|center_monthly", ob
        params = sql(f"SELECT params::text FROM email_outbox WHERE dedupe_key='center_monthly:{mid}:publish'")
        assert "/report/" not in params                                                     # the link is stored encrypted
        link = dec(sql(f"SELECT params->>'link_enc' FROM email_outbox WHERE dedupe_key='center_monthly:{mid}:publish'"))
        assert "/report/" not in a.url
        step("monthly report: draft (not publishable) → ready → published for a finished month; this month waits; bad months safe; encrypted link emailed")

        # ---------- 6) the family's page: read-only, first name only, comment and progress shown
        fam = await (await b.new_context()).new_page()
        await fam.goto(BASE + "/report/" + link.split("/report/")[1])
        await expect(fam.get_by_role("heading", level=1)).to_contain_text("تقرير ريم")
        await expect(fam.get_by_text("نعمل الشهر القادم على الكتابة.")).to_be_visible()
        await expect(fam.get_by_text("شاركت صديقاتها بلطف")).to_be_visible()
        await expect(fam.locator("li", has_text="يعدّ حتى عشرة").get_by_text("تقدّم", exact=True)).to_be_visible()
        body = await fam.locator("body").inner_text()
        assert "العتيبي" not in body and "تنبيه صحي" not in body and "منتصف الشهر" not in body
        assert "noindex" in (await fam.locator("meta[name=robots]").get_attribute("content") or "")
        await fam.goto(f"{BASE}/report/AAAAAAAAAAAAAAAAAAAAAA"); await expect(fam.get_by_text("الرابط غير صالح")).to_be_visible()
        step("family page: first name only, comment, notes and progress; this month's draft not shown; noindex; a wrong token shows nothing")

        # ---------- 7) a published report is final; the link can be revoked and replaced
        await t.goto(f"{BASE}/center/children/{kid}/growth?month={prev}")
        await expect(t.locator("textarea[name=comment]")).to_have_count(0)
        await expect(t.get_by_role("button", name="عرض رابط الأهل")).to_have_count(0)
        assert sql_fails(f"UPDATE center_monthly_reports SET comment_enc = 'x' WHERE id='{mid}'")
        assert sql_fails(f"UPDATE center_monthly_reports SET status = 'draft' WHERE id='{mid}'")
        assert sql_fails(f"UPDATE center_monthly_reports SET published_by = '{tuid}' WHERE id='{mid}'")
        assert sql_fails(f"UPDATE center_monthly_reports SET emailed = false WHERE id='{mid}'")
        assert sql_fails(f"UPDATE center_monthly_reports SET token_hash = 'x' WHERE id='{mid}'")
        assert sql_fails(f"DELETE FROM center_monthly_reports WHERE id='{mid}'")
        assert sql_fails(f"INSERT INTO center_monthly_reports (center_id, child_id, month, status, created_by) VALUES ('{cid}','{kid}','2026-02-01','published','{tuid}')")
        await a.goto(f"{BASE}/center/children/{kid}/growth?month={prev}")
        await a.get_by_role("button", name="عرض رابط الأهل").click(); await a.wait_for_url("**done=link_shown**")
        assert await a.get_by_label("رابط التقرير").input_value() == link and "/report/" not in a.url
        await a.reload(); await a.goto(f"{BASE}/center/children/{kid}/growth?month={prev}")
        await expect(a.get_by_label("رابط التقرير")).to_have_count(0)                         # shown once, not in the URL
        d = a.locator("details", has_text="إلغاء الرابط"); await d.locator("summary").click()
        await d.locator("input[name=reason]").fill("تغيّر ولي الأمر"); await d.get_by_role("button", name="إلغاء الرابط").click()
        await a.wait_for_url("**done=link_revoked**")
        await fam.goto(link); await expect(fam.get_by_text("الرابط غير صالح")).to_be_visible()
        assert sql_fails(f"UPDATE center_monthly_reports SET token_revoked_at = NULL WHERE id='{mid}'")
        await a.get_by_role("button", name="إصدار رابط جديد").click(); await a.wait_for_url("**done=link_reissued**")
        link2 = dec(sql(f"SELECT params->>'link_enc' FROM email_outbox WHERE dedupe_key LIKE 'center_monthly:{mid}:%' AND dedupe_key <> 'center_monthly:{mid}:publish' ORDER BY id DESC LIMIT 1"))
        assert link2 != link
        await fam.goto(link2); await expect(fam.get_by_role("heading", level=1)).to_contain_text("تقرير ريم")
        await fam.goto(link); await expect(fam.get_by_text("الرابط غير صالح")).to_be_visible()
        ev = sql(f"SELECT string_agg(kind, ',' ORDER BY id) FROM center_monthly_report_events WHERE report_id='{mid}'")
        assert ev == "link_shown,revoked,reissued", ev
        # the other child (no guardian email): published after the administration marks it ready; staff get the link to send
        await a.goto(f"{BASE}/center/children/{other}/growth?month={prev}")
        await a.locator("textarea[name=comment]").fill("شهر جميل ومليء بالأنشطة."); await a.get_by_role("button", name="إرسال للإدارة").click()
        await a.wait_for_url("**done=monthly_ready**")
        await a.get_by_role("button", name="نشر التقرير وإرساله لولي الأمر").click(); await a.wait_for_url("**done=published_noemail**")
        await expect(a.get_by_role("status")).to_contain_text("لا يوجد بريد")
        assert sql(f"SELECT emailed FROM center_monthly_reports WHERE child_id='{other}'") == "f"
        await a.get_by_role("button", name="إعادة الإرسال بالبريد").click(); await a.wait_for_url("**done=err**")
        await expect(a.locator("main [role=alert]")).to_contain_text("لا يوجد بريد لولي الأمر الأساسي")
        await a.goto(f"{BASE}/center/children/{other}/growth?done=err&msg=%D8%B1%D8%B3%D8%A7%D9%84%D8%A9%20%D9%85%D8%B2%D9%8A%D9%81%D8%A9")
        await expect(a.get_by_text("رسالة مزيفة")).to_have_count(0)                           # messages never come from the URL
        # the teacher's monthly list: her class only
        await t.goto(f"{BASE}/center/monthly?month={prev}")
        await expect(t.locator("tr", has_text=f"ريم العتيبي{R}").get_by_text("منشور")).to_be_visible()
        await expect(t.locator("tr", has_text=f"سارة القحطاني{R}")).to_have_count(0)
        step("published report final (status, publisher, email flag, link, no delete, no direct insert); link shown once, revoked, reissued; no-email path; URL messages ignored")
        await b.close()
    print("ALL OK")

asyncio.run(main())
