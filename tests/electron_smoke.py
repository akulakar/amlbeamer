# Boot the real Electron app on a deck, then check the page, a real frame compile and a full typeset through main.js
import asyncio, subprocess, os, time, sys
from playwright.async_api import async_playwright
deck = os.path.abspath('tests/decks/basic.tex')
proc = subprocess.Popen(['xvfb-run', '-a', '-s', '-screen 0 1600x1000x24', 'node_modules/.bin/electron', '--no-sandbox', '--remote-debugging-port=9333', '.', deck], stdout=open('/tmp/el.log', 'w'), stderr=subprocess.STDOUT)
async def main():
    async with async_playwright() as p:
        for _ in range(40):
            try: b = await p.chromium.connect_over_cdp('http://127.0.0.1:9333'); break
            except Exception: time.sleep(0.5)
        ctx = b.contexts[0]
        for _ in range(40):
            pages = [pg for pg in ctx.pages if pg.url.startswith('app://')]
            if pages: break
            await asyncio.sleep(0.5)
        pg = pages[0]
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.wait_for_selector('#stageInner .slide', timeout=30000)
        await pg.evaluate("select(frameIdx()[1])")
        await pg.wait_for_selector('#slidePdf canvas', timeout=60000)
        print('frame preview:', await pg.evaluate("document.querySelectorAll('#slidePdf canvas').length"), 'pages;', await pg.evaluate("document.querySelector('#slideState').textContent"))
        r = await pg.evaluate("typeset().then(r => r && ({ok: r.ok, errors: r.errors.length, pages: !!r.pdf}))")
        print('full typeset:', r)
        await pg.wait_for_timeout(1500)
        await pg.screenshot(path='/tmp/el.png')
        print('title:', await pg.title(), '| page errors:', errs)
        await b.close()
try: asyncio.run(main())
finally:
    proc.terminate(); time.sleep(1); subprocess.run(['pkill', '-f', 'electron'], capture_output=True)
    print(open('/tmp/el.log').read()[-1500:])
