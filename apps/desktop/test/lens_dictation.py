"""Check the built Lens composer against the packaged offline recognizer using two synthetic WAVs."""
import base64
import json
from pathlib import Path
import subprocess
import sys

from lens_layout import HOST, serve, sync_playwright, expect

EXE = Path(__file__).resolve().parents[1] / "lens" / "dist" / "OrbitLens" / (
    "OrbitLens.exe" if sys.platform == "win32" else "OrbitLens"
)


def transcribe(language, audio):
    samples = base64.b64decode(audio, validate=True)
    assert 0 < len(samples) <= 1920000
    result = subprocess.run([EXE, "--transcribe", language], input=samples, capture_output=True, timeout=60)
    result.check_returncode()
    return json.loads(result.stdout)["text"]


def exercise(browser, locale, wav, expected):
    page = browser.new_page(locale=locale, viewport={"width": 360, "height": 570})
    page.route("**/*", serve)
    page.expose_function("offline", transcribe)
    page.add_init_script(HOST.replace("throw new Error(cmd);", """
      if(cmd==='lens_transcribe')return window.offline(args.language,args.audio);
      throw new Error(cmd);
    """))
    page.goto("http://localhost/lens.html")
    field = page.locator(".ol-question")
    expect(field).to_be_focused()
    page.evaluate("""async encoded=>{
      const context=new AudioContext();
      const bytes=Uint8Array.from(atob(encoded),v=>v.charCodeAt(0));
      const buffer=await context.decodeAudioData(bytes.buffer);
      window.streams=[];
      navigator.mediaDevices.getUserMedia=async()=>{
        await context.resume();
        const source=context.createBufferSource(), destination=context.createMediaStreamDestination();
        source.buffer=buffer;
        source.connect(destination);
        source.onended=()=>window.done=true;
        window.done=false;
        window.streams.push(destination.stream);
        source.start(context.currentTime+0.15);
        return destination.stream;
      };
    }""", base64.b64encode(Path(wav).read_bytes()).decode("ascii"))
    button = page.locator(".ol-voice button").first
    button.click()
    page.wait_for_function("window.done")
    button.click()
    review = page.locator(".ol-voice p").last
    expect(review).to_contain_text(expected, timeout=65000)
    assert page.evaluate("window.submitted.length===0 && window.streams.every(s=>!s.active)")
    print(locale, review.text_content())
    page.get_by_text("Usar texto" if locale.startswith("pt") else "Use text", exact=True).click()
    assert expected in field.input_value()
    assert page.evaluate("window.submitted.length===0")
    button.click()
    page.wait_for_function("window.streams.length===2")
    page.keyboard.press("Escape")
    page.wait_for_function("window.streams.every(s=>!s.active)")
    assert page.evaluate("window.submitted.length===0")
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chromium", headless=True)
        try:
            exercise(browser, "pt-BR", sys.argv[1], "reunião de hoje")
            exercise(browser, "en-US", sys.argv[2], "meeting today")
        finally:
            browser.close()
