import sys, asyncio, os
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 1500, 'height': 900})
        logs = []
        pg.on('pageerror', lambda e: logs.append('PAGEERROR: ' + str(e)))
        await pg.add_init_script(path=os.path.join(os.path.dirname(__file__), 'mockhost.js'))
        for deck, idxs in [('basic.tex', [0, 3, 4]), ('tricky.tex', [0, 1, 2, 3, 4, 5])]:
            await pg.goto('http://127.0.0.1:8765/index.html?deck=' + deck)
            await pg.wait_for_selector('#stageInner .slide')
            for i in idxs:
                await pg.evaluate(f"select(frameIdx()[{i}])")
                await pg.wait_for_timeout(2500)
                await pg.screenshot(path=f'/tmp/sh_{deck[:-4]}_{i}.png', clip={'x': 212, 'y': 48, 'width': 1288, 'height': 830})
        for l in logs: print(l)
        await b.close()
asyncio.run(main())
