"""Smoke test against local servers only. GPA_TEST_URL must include the local invitation fragment."""
import os
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright


def check(browser, url, width):
    page = browser.new_page(viewport={"width": width, "height": 860}, is_mobile=width < 780)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.goto(url)
    page.click("#guest")
    expect(page.locator("#program")).to_be_enabled()
    page.fill("[name=courseName]", "MAT101")
    page.locator(".suggestion").first.click()
    page.fill("[name=score10]", "8.3")
    page.click("#add")
    title = page.locator("[name=courseName]").last
    page.locator("[name=score10]").last.fill("7,7")
    warning = page.locator(".duplicate-warning")
    for value in ["đstt", "DAI SO TUYEN TINH", "MAT 101", "?? [MAT-101] abc", "Đại số tuyênn tính"]:
        title.fill(value)
        expect(warning).to_contain_text("dòng 1")
        page.keyboard.press("Escape")
        page.click("#calculate")
        expect(page.locator("#modal")).not_to_be_visible()
        page.click("#save")
        expect(page.locator("#modal")).not_to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    title.fill("JMAT101")
    page.locator(".suggestion").first.click()
    expect(warning).to_have_count(0)
    page.click("#calculate")
    expect(page.locator("#gpa .hero strong")).to_have_text("3.3", timeout=12000)
    page.click("#ok")
    page.locator(".row .delete").last.click()
    page.click("#add")
    title.fill("Tên // tự chọn 22")
    expect(warning).to_have_count(0)
    page.click("#add")
    title.fill("ten tu chon 22!!!")
    expect(warning).to_contain_text("dòng 2")
    page.keyboard.press("Escape")
    page.locator(".row .delete").last.click()
    expect(warning).to_have_count(0)
    page.locator(".row .delete").last.click()
    page.click("#browse")
    page.fill("#search", "MAT101 MAT101 COS135 COS135")
    expect(page.locator("#apply")).to_have_text("Thêm 1 môn")
    page.click("#apply")
    expect(page.locator(".row")).to_have_count(2)
    # Bypass form validation to verify the Java guest service also rejects duplicates.
    status = page.evaluate("""async () => {
        const courses = ['MAT101', 'đstt'].map(courseName=>({courseName, credits:3, score10:8, excluded:false}));
        const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({action:'CALC_GPA',guest:true,payload:{courses}})});
        return [r.status,(await r.json()).message];
    }""")
    assert status[0] == 400 and "dòng 1 và 2" in status[1], status
    assert not errors, errors
    page.close()
    print("PASS duplicate checks, width", width, flush=True)


if __name__ == "__main__":
    url = os.environ["GPA_TEST_URL"]
    if urlparse(url).hostname != "127.0.0.1":
        raise ValueError("Use the local web development server")
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=os.environ.get("GPA_BROWSER"))
        for width in (390, 1440):
            check(browser, url, width)
        browser.close()
