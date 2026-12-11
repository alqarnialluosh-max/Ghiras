import asyncio, sys
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *; from reply import reply
from playwright.async_api import async_playwright
st = load()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pay = "<img src=x onerror=alert(1)>‮⁦evil" 
        res = await asyncio.gather(*[reply(b, st["k3ntok"], k, f"{k} {pay}", ip=f"6.6.6.{i}") for i, k in enumerate(["sick", "travel", "family", "other", "appointment"])])
        for r in res: print("concurrent:", r)
        print("db k3:", sql(f"SELECT reason_kind FROM center_absence_notices WHERE attendance_id='{st['k3att']}'"),
              "reason events:", sql(f"SELECT count(*) FROM center_attendance_events WHERE attendance_id='{st['k3att']}' AND kind='reason'"))
        print("stored text:", repr(dec(sql(f"SELECT reason_enc FROM center_absence_notices WHERE attendance_id='{st['k3att']}'"))))
        await b.close()
asyncio.run(main())
