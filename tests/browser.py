"""Run with Playwright Chromium. Pass the local Freenet website URL for a two-client smoke test."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import os,sys
with sync_playwright() as pw:
    cli=os.getenv("FW_CHROMIUM")
    browser=pw.chromium.launch(executable_path=cli or None,args=["--enable-unsafe-swiftshader","--disable-dev-shm-usage"])
    url=sys.argv[1] if len(sys.argv)>1 else Path('artifacts/web/FreeWorld.html').resolve().as_uri()
    network=len(sys.argv)>1
    errors=[]
    def load():
        page=browser.new_page(viewport={"width":820,"height":575},device_scale_factor=0.55)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.set_default_timeout(60000)
        page.goto(url)
        if network:
            page.wait_for_selector('iframe')
            frame=page.frame_locator('iframe')
        else:
            frame=page
        frame.locator('#hud').wait_for()
        if network:
            frame.locator('#mode').filter(has_text="Freenet").wait_for()
        return page,frame
    def click(f,sel):
        f.locator(sel).first.evaluate('b=>b.click()')
    def contains(f,sel,text):
        f.locator(sel).filter(has_text=text).first.wait_for()
    p,f=load()
    print("Loaded",url,flush=True)
    if network:
        p2,f2=load()
        print("Second client connected",flush=True)
        contains(f,'#mode','+1')
        contains(f2,'#mode','+1')
        click(f,'#bar [data-tab="Map"]')
        contains(f,'#page','Travelers here')
        f.wait_for_function("()=>!document.querySelector('#page').textContent.includes('No other travelers')")
        click(f,'#bar [data-tab="Map"]')
        print("Verified other travelers appear in the world and on the map",flush=True)
    contains(f,'#act','Gather pine')
    click(f,'#act')
    contains(f,'#act','Build here')
    if network:
        contains(f2,'#act','Build here')
        click(f2,'[data-tab="Journal"]')
        contains(f2,'#page','gathered 3 wood')
        p2.close()
        print("Verified remote tree harvest through the Freenet web container",flush=True)
    click(f,'[data-tab="Craft"]')
    f.locator('.row').filter(has_text='Plank × 2').locator('button').evaluate('b=>b.click()')
    contains(f,'#page','Wood 1/2')
    click(f,'[data-tab="Pack"]')
    contains(f,'#page','Plank')
    for tab in ['Village','Build','Map','Market','Worlds','Journal']:
        click(f,'#bar [data-tab="'+tab+'"]')
        contains(f,'#heading',tab)
    click(f,'#page button:has-text("Workshop")')
    f.locator('#recipe').fill('Sun Pearl')
    click(f,'button:has-text("Publish recipe")')
    click(f,'#bar [data-tab="Craft"]')
    contains(f,'#page','Sun Pearl')
    print('Verified menus and custom recipe',flush=True)
    if network:
        click(f,'#passport')
        f.locator('#passphrase').fill('only test accounts here')
        with p.expect_download() as dl:
            click(f,'#page button:has-text("Save traveler")')
        saved={"name":"test.traveler","mimeType":"application/json","buffer":dl.value.path().read_bytes()}
        p.close()
        p,f=load()
        p.on('dialog',lambda d:d.accept())
        click(f,'#passport')
        f.locator('#passphrase').fill('only test accounts here')
        f.locator('#restore').set_input_files(saved)
        contains(f,'#heading','Pack')
        contains(f,'#page','Plank')
        print('Verified encrypted traveler restore in a fresh browser profile',flush=True)
    else:
        # Aim with the atlas, mine a rock, and build on the cleared tile.
        click(f,'#bar [data-tab="Map"]')
        f.locator('#big').evaluate("""e=>{const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+r.width*(74.5/145),clientY:r.top+r.height*(79.5/145)}))}""")
        contains(f,'#act','Gather stone')
        click(f,'#act')
        contains(f,'#act','Build here')
        click(f,'#act')
        f.locator('.row').filter(has_text='Hut').locator('button').first.evaluate('b=>b.click()')
        contains(f,'#act','Inspect Hut')
        click(f,'#bar [data-tab="Worlds"]')
        with p.expect_download() as dl:
            click(f,'button:has-text("Export map")')
        import json
        data=json.loads(dl.value.path().read_text())
        assert len(data['events'])==5
        print('Verified building a home and exporting map history',flush=True)
        p.reload()
        f.locator('#hud').wait_for()
        click(f,'#bar [data-tab="Pack"]')
        contains(f,'#page','Stone')
        click(f,'#bar [data-tab="Map"]')
        contains(f,'#page','Home · 2, 7')
        p.set_viewport_size({"width":390,"height":780})
        click(f,'#bar [data-tab="Worlds"]')
        contains(f,'#heading','Worlds')
        assert f.locator('#bar').evaluate('e=>e.scrollWidth<=window.innerWidth')
        print('Verified local reload and mobile menu width',flush=True)
    assert not errors,errors
    browser.close()
