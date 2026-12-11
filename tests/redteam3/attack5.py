import asyncio, sys
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *; from reply import reply
from playwright.async_api import async_playwright
st = load()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        m = await login(b, st["M"]["email"], st["M"]["pw"])
        dialogs = []; m.on("dialog", lambda d: (dialogs.append(d.message), asyncio.ensure_future(d.dismiss())))
        pay = "<img src=x onerror=alert(1)>" + "‮" + "ب" * 30
        print("exception by manager:", result((await call(m, "exception", st["k1"], pay, "<script>alert(2)</script> اتصلت الام"))[1])[:120])
        print("stored:", repr(dec(sql(f"SELECT pickup_exception_enc FROM center_attendance WHERE child_id='{st['k1']}'")))[:120])
        await m.goto(f"{BASE}/center/attendance?period=morning"); await m.wait_for_load_state("networkidle")
        body = await m.locator("main").inner_text()
        print("k3 reason shown escaped:", "<img src=x onerror=alert(1)>" in body, "| dialogs:", dialogs, "| exception details visible:", "ب" * 10 in body)
        # reply after the child withdrew
        today = sql("SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')")
        sql(f"UPDATE center_children SET left_on='{today}', left_reason_enc='{enc('x')}' WHERE id='{st['k4']}'")
        print("reply after withdrawal:", await reply(b, st["k4ntok"], "sick", "after withdrawal", ip="4.4.4.4"))
        # late arrival after a notice: notice link still asks the guardian for an absence reason
        print("k2 late arrival:", result((await call(m, "manual", st["k2"]))[1])[:80])
        print("k2 notice still open after arrival:", await reply(b, st["k2ntok"], "travel", "", ip="4.4.4.5"))
        print("k2 email outbox status:", sql(f"SELECT status FROM email_outbox WHERE dedupe_key='center_absence:{st['k2att']}'"))
        await b.close()
asyncio.run(main())
