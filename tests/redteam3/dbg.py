import asyncio, sys
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *; from reply import reply
from playwright.async_api import async_playwright
st = load()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        print("constructor", await reply(b, st["k2ntok"], "constructor", "x", ip="5.5.5.7"))
        print("db:", sql(f"SELECT reason_kind, replied_at FROM center_absence_notices WHERE attendance_id='{st['k2att']}'"))
        await b.close()
asyncio.run(main())
