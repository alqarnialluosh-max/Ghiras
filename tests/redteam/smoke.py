import asyncio, json
from playwright.async_api import async_playwright
from rt import *
st = json.load(open("state.json"))
async def main():
    async with async_playwright() as p:
        b = await browser(p)
        a = await login(b, *ADMIN, "/admin")
        r = await call(a, "revealId", [("center_id", st["centerA"]), ("id", st["users"]["victim"]["emp"])])
        print(summarize(r)); print(r["body"][:600])
        await b.close()
asyncio.run(main())
