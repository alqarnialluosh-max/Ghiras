import asyncio, sys, json
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *; from reply import reply
from attack6 import withdraw
from playwright.async_api import async_playwright
st = load(); CA = st["CA"]
async def main():
    k = sql(f"INSERT INTO center_children (center_id,class_id,full_name,birth_date,gender,created_by) VALUES ('{CA}','{st['Y']}','منسحب {st['R']}','2021-01-01','m','{st['admin']}') RETURNING id").splitlines()[0]
    sql(f"INSERT INTO center_child_contacts (child_id,full_name,relation,phone_enc,phone_hash,email,is_guardian,is_primary,added_by) VALUES ('{k}','ولي منسحب','الأم','{enc('0550001111')}','abc{st['R']}','w{st['R']}@test.sa',true,true,'{st['admin']}')")
    st["kw"] = k
    import attack6; attack6.st["kw"] = k
    today = sql("SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')")
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        rc = await login(b, st["RC"]["email"], st["RC"]["pw"]); m = await login(b, st["M"]["email"], st["M"]["pw"])
        print("absent:", result((await call(rc, "absent", k, ""))[1])[:60])
        att = sql(f"SELECT id FROM center_attendance WHERE child_id='{k}'")
        tok = dec(json.loads(sql(f"SELECT params FROM email_outbox WHERE dedupe_key='center_absence:{att}'"))["link_enc"]).rsplit("/", 1)[1]
        print("withdraw absent child:", await withdraw(m, "kw", today))
        print("link after withdrawal:", await reply(b, tok, "sick", "x", ip="3.3.9.1"))
        await m.goto(f"{BASE}/center/attendance?period=morning"); t = await m.locator("main").inner_text()
        print("withdrawn child's absence row still on today's register (admin):", f"منسحب {st['R']}" in t)
        await b.close()
asyncio.run(main())
