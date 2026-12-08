# Scripted editing: each step prints what changed in the .tex, so we can check that only the edited text changes.
import asyncio, os, difflib, sys
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 1500, 'height': 900})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        await pg.add_init_script(path=os.path.join(os.path.dirname(__file__), 'mockhost.js'))
        await pg.goto('http://127.0.0.1:8765/index.html?deck=basic.tex')
        await pg.wait_for_selector('#stageInner .slide')
        await pg.wait_for_timeout(800)
        orig = await pg.evaluate('TM.joinDoc(S.doc)')
        prev = [orig]
        async def step(name):
            await pg.wait_for_timeout(400)
            await pg.evaluate('flushEdit()')
            now = await pg.evaluate('TM.joinDoc(S.doc)')
            d = [l for l in difflib.unified_diff(prev[0].split('\n'), now.split('\n'), lineterm='', n=0) if not l.startswith(('---', '+++'))]
            print('==', name); print('\n'.join(d) if d else '   (no change)')
            prev[0] = now
        sel = lambda i: pg.evaluate(f"select(frameIdx()[{i}])")
        await sel(1)
        # 1. type at the end of the first paragraph
        t = pg.locator('#stageInner .fbody > .para .tx').first
        await t.click(); await pg.keyboard.press('Meta+ArrowDown') ; await pg.keyboard.press('End')
        await pg.evaluate("(()=>{const t=document.querySelector('#stageInner .fbody > .para .tx');const r=document.createRange();r.selectNodeContents(t);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);t.focus()})()")
        await pg.keyboard.type(' Here 50% & go_now #1 ~x')
        await step('typed at end of paragraph (with special characters)')
        # 2. Enter at end of first item, new item, Tab to indent
        await pg.evaluate("(()=>{const t=document.querySelectorAll('#stageInner .item .tx')[0];const r=document.createRange();r.selectNodeContents(t);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);t.focus()})()")
        await pg.keyboard.press('Enter'); await pg.keyboard.type('A new item')
        await step('Enter after first item, typed')
        await pg.keyboard.press('Tab')
        await step('Tab: indent the new item')
        await pg.keyboard.press('Shift+Tab')
        await step('Shift+Tab: outdent it again')
        # 3. inline math by typing $
        await pg.keyboard.type(' with '); await pg.keyboard.press('$')
        await pg.wait_for_selector('#pop:not([hidden]) textarea'); await pg.wait_for_timeout(100)
        await pg.keyboard.type('\\alpha^2'); await pg.keyboard.press('Enter')
        await step('inline math via $')
        # 4. bold
        await pg.keyboard.press('Shift+Home')
        await pg.evaluate("ED.fmt('textbf')")
        await step('bold the item')
        # 5. undo
        await pg.evaluate("undo()")
        await step('undo')
        # 6. edit the title of slide 3 (cmd-form \\frametitle)
        await sel(2)
        await pg.evaluate("(()=>{const t=document.querySelector('#stageInner .ttl');const r=document.createRange();r.selectNodeContents(t);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);t.focus()})()")
        await pg.keyboard.type(' functional')
        await step('title edit (\\frametitle form)')
        # 7. new slide, title and a bullet list
        await pg.evaluate("cmd('new-slide')")
        await pg.keyboard.type('Fresh slide')
        await pg.keyboard.press('Enter'); await pg.keyboard.press('Enter')
        await pg.keyboard.type('Intro line')
        await pg.evaluate("cmd('ins-itemize')"); await pg.keyboard.type('point one'); await pg.keyboard.press('Enter'); await pg.keyboard.type('point two')
        await step('new slide with title, paragraph, list')
        # 8. Backspace on empty item removes it; Enter on empty item leaves the list
        await pg.keyboard.press('Enter'); await pg.keyboard.press('Enter'); await pg.keyboard.type('After the list')
        await step('Enter on empty item exits the list')
        # 9. move slide up
        await pg.evaluate("cmd('move-up')")
        await step('move slide up')
        await pg.evaluate("undo()"); await pg.evaluate("undo()")
        await step('undo twice')
        # 10. block and columns
        await sel(5)
        print('   slide 5 title:', await pg.evaluate("document.querySelector('#stageInner .ttl').textContent"))
        await pg.evaluate("(()=>{const t=document.querySelectorAll('#stageInner .fbody > .para .tx')[0];const r=document.createRange();r.selectNodeContents(t);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);t.focus()})()")
        await pg.evaluate("cmd('ins-block')"); await pg.keyboard.type('Key fact'); await pg.keyboard.press('Enter'); await pg.keyboard.type('Inside the block.')
        await step('insert block after paragraph')
        await pg.evaluate("cmd('save')")
        saved = await pg.evaluate('window.__saved')
        # untouched frames must be byte-identical
        import re
        TM = None
        same = [c for c in ['\\begin{frame}{Two columns}', '\\titlepage'] if c in saved]
        print('== saved; untouched frames present:', same, '; dirty after save:', await pg.evaluate('S.dirty'))
        print('ERRORS:', errs)
        await pg.screenshot(path='/tmp/s3.png')
        await b.close()
asyncio.run(main())
