# Open the editor in Chromium with the mock host and take screenshots. Usage: python3 shot.py deck.tex out.png [slideIndex]
import sys, asyncio, os
from playwright.async_api import async_playwright
deck, out = sys.argv[1], sys.argv[2]
slide = int(sys.argv[3]) if len(sys.argv) > 3 else None
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 1500, 'height': 900})
        logs = []
        pg.on('console', lambda m: logs.append(m.type + ': ' + m.text))
        pg.on('pageerror', lambda e: logs.append('PAGEERROR: ' + str(e)))
        await pg.add_init_script(path=os.path.join(os.path.dirname(__file__), 'mockhost.js'))
        await pg.goto('http://127.0.0.1:8765/index.html?deck=' + deck)
        await pg.wait_for_selector('#stageInner .slide', timeout=20000)
        if slide is not None:
            await pg.evaluate(f"document.querySelectorAll('#sorter .thumb')[{slide}].click()")
        await pg.wait_for_timeout(3500)
        await pg.screenshot(path=out)
        for l in logs: print(l)
        await b.close()
asyncio.run(main())
