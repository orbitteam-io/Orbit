"""Exercise the built desktop page in a clean Playwright context with a synthetic IPC host."""

from pathlib import Path
from playwright.sync_api import sync_playwright, expect

DIST = Path(__file__).resolve().parents[1] / "dist"
HOST = """
window.fits=[];
window.areas=0;
window.submitted=[];
window.__TAURI_INTERNALS__={invoke:async(cmd, args)=>{
 if(cmd==='lens_context') return {selected:{server:'https://test.invalid',account:'dev@example.test',org:'synthetic',workspace:'Studio'},shortcut:'Alt+Shift+L',conflict:false,direct:true};
 if(cmd==='lens_region'){
 const canvas=document.createElement('canvas');
 canvas.width=230;canvas.height=58;
 const ctx=canvas.getContext('2d');
 ctx.fillStyle='#e5eaff';ctx.fillRect(0,0,230,58);ctx.fillStyle='#182458';ctx.font='16px sans-serif';ctx.fillText('Design review',10,24);ctx.fillText('11:00 – 12:00',10,46);
 return {png:canvas.toDataURL().split(',')[1],targetName:'Design review',source:++window.areas===1?'Calendar':'Notes'};}
 if(cmd==='lens_fit'){window.fits.push(args.height);return;}
 if(cmd==='lens_request'){
 if(args.body)window.submitted.push(JSON.parse(args.body));
 const mode=args.body && JSON.parse(args.body).mode;
 if(mode==="delegate") return {body:JSON.stringify({status:"sent"}),status:200};
 if(mode==="progress") return {body:JSON.stringify({status:"waiting_approval",runId:"fake"}),status:200};
 const data=args.body?{answer:'Design review · 11:00 – 12:00'}:{work:true,org:'Studio',account:'dev@example.test',links:[],agents:[{name:'API',model:'other',provider:'test',billing:'api',target:'key'},{name:'Luna',model:'Codex Luna',provider:'ChatGPT',billing:'plan',target:'abc'}]};
 return {body:JSON.stringify(data),status:200};}
 throw new Error(cmd);
}};
"""


def serve(route):
    path = route.request.url.removeprefix("http://localhost/")
    file = (DIST / path).resolve()
    if file.is_relative_to(DIST) and file.is_file():
        route.fulfill(path=file)
    else:
        route.abort()


def run():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chromium", headless=True)
        try:
            for lang, theme, width in [("pt-BR", "light", 360), ("en-US", "dark", 320)]:
                page = browser.new_page(
                    locale=lang,
                    color_scheme=theme,
                    viewport={"width": width, "height": 580},
                )
                page.route("**/*", serve)
                page.add_init_script(HOST)
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.goto("http://localhost/lens.html")
                point = page.locator("[data-point]")
                field = point.locator(".ol-question")
                expect(field).to_be_focused()
                page.wait_for_function("window.fits.some(h=>h<580)")
                height = page.evaluate("window.fits.at(-1)")
                page.set_viewport_size({"width": width, "height": height})
                assert page.evaluate("window.submitted.length===0")
                assert page.evaluate(
                    "document.documentElement.scrollWidth<=window.innerWidth"
                ), "horizontal overflow"
                assert (
                    field.bounding_box()["y"] + field.bounding_box()["height"] <= height
                )
                field.fill("Check the start time")
                assert height < 125, "initial composer should stay compact"
                point.locator(".ol-bot").click()
                point.locator(".ol-prepare").click()
                draft = point.locator(".ol-work textarea")
                expect(draft.first).to_have_value("Check the start time")
                expect(draft.last).to_have_value("Design review · 11:00 – 12:00")
                expect(draft.first).to_be_focused()
                assert page.evaluate("window.submitted.length===1 && !window.submitted[0].mode")
                assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth")
                point.locator(".ol-work button").last.click()
                expect(field).to_be_focused()
                expect(field).to_have_value("Check the start time")
                field.fill("When?")
                field.press("Enter")
                expect(point.locator(".ol-answer")).to_contain_text("11:00")
                page.wait_for_function("h=>window.fits.at(-1)>h", arg=height)
                assert page.evaluate(
                    "window.submitted.length===2 && window.submitted.every(q=>q.items.length===1 && !q.mode)"
                )
                assert page.evaluate(
                    "document.documentElement.scrollWidth<=window.innerWidth"
                )
                expect(point.locator(".ol-dest select")).to_have_value("abc")
                field.fill("And the end?")
                field.press("Enter")
                expect(point.locator(".ol-answer")).to_have_count(2)
                assert page.evaluate("window.submitted[2].history.length===1")
                page.evaluate("window.dispatchEvent(new Event('orbit-select-region'))")
                expect(point.locator(".ol-pick-chip")).to_have_count(2)
                expect(point.locator(".ol-picks")).to_contain_text("Notes")
                expect(point.locator(".ol-answer")).to_have_count(0)
                assert page.evaluate("window.submitted.length===3")
                field.fill("Compare the two")
                field.press("Enter")
                expect(point.locator(".ol-answer")).to_have_count(1)
                assert page.evaluate(
                    "window.submitted[3].target==='abc' && window.submitted[3].items.length===2 && "
                    "window.submitted[3].history.length===0 && !JSON.stringify(window.submitted).includes('Calendar') && "
                    "!JSON.stringify(window.submitted).includes('Notes')"
                )
                point.locator(".ol-bot").click()
                point.locator(".ol-remove").last.click()
                expect(point.locator(".ol-pick-chip")).to_have_count(1)
                expect(point.locator(".ol-answer")).to_have_count(0)
                assert not errors, errors
                print(lang, theme, width, height, page.evaluate("window.fits.at(-1)"))
                page.close()
            page = browser.new_page(locale="en-US", viewport={"width":330,"height":580})
            page.route("**/*", serve)
            page.add_init_script(HOST.replace("direct:true","direct:true,quick:true"))
            page.goto("http://localhost/lens.html")
            field = page.locator("[data-point] .ol-question")
            expect(field).to_be_focused()
            assert page.evaluate("window.areas===0 && window.submitted.length===0")
            expect(page.locator(".ol-connected")).to_be_in_viewport(ratio=1)
            assert page.locator(".ol-connected").bounding_box()["y"] >= field.bounding_box()["y"] - 5
            field.fill("Schedule a meeting tomorrow")
            field.press("Enter")
            expect(page.locator(".ol-work textarea").first).to_have_value("Schedule a meeting tomorrow")
            assert page.evaluate("window.areas===0 && window.submitted.length===0")
            page.locator(".ol-work button").last.click()
            page.locator(".ol-connected").click()
            field.fill("How many minutes in an hour?")
            field.press("Enter")
            expect(page.locator(".ol-answer")).to_have_count(1)
            assert page.evaluate("window.areas===0 && window.submitted[0].items.length===0")
            print("No-capture quick question passed")
            page.close()
            for command in ("Schedule a meeting", "Check Slack for updates", "Compare my emails with this sheet", "Consulte minha agenda"):
                page = browser.new_page(locale="en-US", viewport={"width": 440, "height": 580})
                page.route("**/*", serve)
                page.add_init_script(HOST)
                page.goto("http://localhost/lens.html")
                field = page.locator("[data-point] .ol-question")
                expect(field).to_be_focused()
                field.fill(command)
                field.press("Enter")
                expect(page.locator(".ol-work textarea").first).to_have_value(command)
                assert page.evaluate("window.submitted.length===1 && !window.submitted[0].mode")
                page.locator(".ol-work .ol-send").click()
                expect(page.locator(".ol-work [role=status]")).to_contain_text("approval request")
                job = page.evaluate("window.submitted[1]")
                assert job["mode"] == "delegate" and job["instruction"] == command
                assert job["evidence"] == "Design review · 11:00 – 12:00" and "items" not in job
                assert page.evaluate("window.submitted[2].requestId===window.submitted[1].requestId")
                page.close()
            print("Connected task review, text-only handoff and approval status passed")
        finally:
            browser.close()


if __name__ == "__main__":
    run()
