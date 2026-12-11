import asyncio, random, secrets, sys
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *
from playwright.async_api import async_playwright, expect
R = random.randint(10000, 99999)
CA = sql("SELECT id FROM centers WHERE archived_at IS NULL ORDER BY created_at LIMIT 1")
admin = sql("SELECT id FROM users WHERE email='admin@ghiras.test'")
st = {"R": R, "CA": CA, "admin": admin}
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        a = await login(b, "admin@ghiras.test", "AdminPass12345")
        await a.goto(f"{BASE}/center/staff")
        box = a.locator("details", has_text="إضافة موظفة")
        async def staff(name, email, level):
            if await box.get_attribute("open") is None: await box.locator("summary").click()
            await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
            await box.locator(f"input[name=staff_role][value={level}]").check(); await box.locator("#f-job_title").fill("موظفة")
            await box.locator("button:has-text('إضافة الموظفة')").click(); await expect(box.get_by_role("status")).to_contain_text(f"أُضيفت {name}")
            return (await box.get_by_role("status").inner_text()).split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()
        for key, lvl in [("T", "center_teacher"), ("RC", "reception"), ("M", "center_manager"), ("S", "center_staff_settings_none")][:3]:
            email = f"rt3{key.lower()}{R}@test.sa"
            st[key] = {"email": email, "pw": await staff(f"احمر {key} {R}", email, lvl)}
        await b.close()
    tid = sql(f"SELECT cs.id FROM center_staff cs JOIN users u ON u.id=cs.user_id WHERE u.email='{st['T']['email']}'")
    st["X"] = sql(f"INSERT INTO center_classes (center_id,name,period,age_from,age_to,teacher_id) VALUES ('{CA}','صف اكس {R}','morning',2,7,'{tid}') RETURNING id").splitlines()[0]
    st["Y"] = sql(f"INSERT INTO center_classes (center_id,name,period,age_from,age_to) VALUES ('{CA}','صف واي {R}','morning',2,7) RETURNING id").splitlines()[0]
    def child(center, klass, name):
        return sql(f"INSERT INTO center_children (center_id,class_id,full_name,birth_date,gender,created_by) VALUES ('{center}','{klass}','{name}','2021-01-01','m','{admin}') RETURNING id").splitlines()[0]
    def contact(ch, name, primary=False, email=None):
        e = f"'{email}'" if email else "NULL"
        return sql(f"INSERT INTO center_child_contacts (child_id,full_name,relation,phone_enc,phone_hash,email,is_guardian,is_primary,added_by) VALUES ('{ch}','{name}','الأم','{enc('0550001111')}','{secrets.token_hex(8)}',{e},{str(primary).lower()},{str(primary).lower()},'{admin}') RETURNING id").splitlines()[0]
    def bracelet(ch):
        tok = secrets.token_urlsafe(16)
        sql(f"INSERT INTO center_bracelets (child_id,token_hash,token_enc,issued_by) VALUES ('{ch}','{sha(tok)}','{enc(tok)}','{admin}')")
        return tok
    for k, klass in [("k1", "X"), ("k2", "Y"), ("k3", "Y"), ("k4", "Y"), ("k5", "Y"), ("k6", "Y"), ("k7", "Y")]:
        st[k] = child(CA, st[klass], f"طفل {k} {R}")
        st[k + "g"] = contact(st[k], f"ولي {k} {R}", True, f"rt3{k}{R}@test.sa")
        st[k + "tok"] = bracelet(st[k])
    st["k1rm"] = contact(st["k1"], f"محذوف {R}")
    sql(f"UPDATE center_child_contacts SET removed_at=now(), removed_by='{admin}' WHERE id='{st['k1rm']}'")
    # centre B
    st["CB"] = sql(f"""INSERT INTO centers (name, phone, morning_start, morning_end, evening_start, evening_end, absence_cutoff, evening_cutoff, workdays, created_by)
        VALUES ('مركز ب {R}', '0127000001', '00:00','23:00','23:01','23:58','23:00','23:30','{{0,1,2,3,4,5,6}}','{admin}') RETURNING id""").splitlines()[0]
    kb = sql(f"INSERT INTO center_classes (center_id,name,period,age_from,age_to) VALUES ('{st['CB']}','صف ب','morning',2,7) RETURNING id").splitlines()[0]
    st["kB"] = child(st["CB"], kb, f"طفل ب {R}"); st["kBg"] = contact(st["kB"], f"ولي ب {R}", True, f"rt3b{R}@test.sa"); st["kBtok"] = bracelet(st["kB"])
    save(st); print(st)
asyncio.run(main())
