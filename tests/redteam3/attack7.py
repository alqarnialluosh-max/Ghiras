import asyncio, sys, json, time, subprocess, urllib.request
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *; from reply import reply
from playwright.async_api import async_playwright
st = load(); CA = st["CA"]
AR = {"q":"ض","w":"ص","e":"ث","r":"ق","t":"ف","y":"غ","u":"ع","i":"ه","o":"خ","p":"ح","[":"ج","]":"د","a":"ش","s":"س","d":"ي","f":"ب",
      "g":"ل","h":"ا","j":"ت","k":"ن","l":"م",";":"ك","'":"ط","z":"ئ","x":"ء","c":"ؤ","v":"ر","b":"لا","n":"ى","m":"ة",",":"و",".":"ز","/":"ظ","`":"ذ",
      "Q":"َ","W":"ً","E":"ُ","R":"ٌ","T":"لإ","Y":"إ","U":"‘","I":"÷","O":"×","P":"؛","A":"ِ","S":"ٍ","D":"]","F":"[","G":"لأ","H":"أ","J":"ـ","K":"،",
      "L":"/","Z":"~","X":"ْ","C":"}","V":"{","B":"لآ","N":"آ","M":"’"}
ar = lambda s: "".join(AR.get(c, c) for c in s)
def R_(t): return result(t[1])[:100]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        rc = await login(b, st["RC"]["email"], st["RC"]["pw"]); m = await login(b, st["M"]["email"], st["M"]["pw"])
        print("reply events k10:", sql(f"SELECT count(*) FROM center_attendance_events e JOIN center_attendance a ON a.id=e.attendance_id WHERE a.child_id='{st['k10']}' AND kind='reason'"))
        # 7) Arabic layout: evil host, special tokens
        #print("AR evil host:", R_(await call(rc, "scan", ar(f"https://evil.example/k/{st['k12tok']}"), "scanner")))
        special = "LbTGBgh012345678901234x"   # 25 chars with Shift+L and lam-alef keys
        sql(f"UPDATE center_bracelets SET revoked_at=now(), revoked_by='{st['admin']}', revoke_reason_enc='{enc('x')}' WHERE child_id='{st['k13']}' AND revoked_at IS NULL"); sql(f"INSERT INTO center_bracelets (child_id,token_hash,token_enc,issued_by) VALUES ('{st['k13']}','{sha(special)}','{enc(special)}','{st['admin']}')")
        print("AR special token:", R_(await call(rc, "scan", ar(f"https://ghirasedu.site/k/{special}"), "scanner")))
        ind = st["k14tok"]; ind_ar = ar(f"https://ghirasedu.site/k/{ind}").translate(str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩"))
        #print("AR + Arabic-Indic digits:", R_(await call(rc, "scan", ind_ar, "scanner")))
        # call(rc, "scan", "لا" * 200, "scanner"); print(f"400-char لا x200: {time.time()-t0:.2f}s", result(r[1])[:70])
        #.gather(*[call(rc, "scan", "ظنظ" + "لا" * 198, "scanner") for _ in range(20)]); print(f"20 parallel worst-case scans: {time.time()-t0:.2f}s")
        # 6) visibility: reason text and exception receiver
        print("absent k12:", R_(await call(rc, "absent", st["k15"], "")))
        att = sql(f"SELECT id FROM center_attendance WHERE child_id='{st['k15']}'")
        tok = dec(json.loads(sql(f"SELECT params FROM email_outbox WHERE dedupe_key='center_absence:{att}'"))["link_enc"]).rsplit("/", 1)[1]
        print(" reply:", await reply(b, tok, "sick", "سرّ طبي خاص", ip="3.3.5.1"))
        print(" replied page:", await reply(b, tok, "sick", "x", ip="3.3.5.2"))
        print("exception k11 by M:", R_(await call(m, "exception", st["k11"], "خالد المستلم", "الأم هاتفياً 10:40")))
        for who, pg in [("RC", rc), ("M", m)]:
            await pg.goto(f"{BASE}/center/attendance?period=morning"); t = await pg.locator("main").inner_text()
            print(f" {who}: sees reason text={'سرّ طبي' in t} | sees receiver={'خالد المستلم' in t}")
        save(st); await b.close()
asyncio.run(main())
