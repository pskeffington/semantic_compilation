import json
import os
import sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("AQC_URL", "http://127.0.0.1:8787")
OUT = os.environ.get("AQC_UI_OUT", "dist/ui-check")
os.makedirs(OUT, exist_ok=True)

CONTRAST_SCRIPT = """
() => {
  const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(',').map(Number); return p.slice(0, 3); };
  const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
  const bgOf = (el) => { while (el) { const c = getComputedStyle(el).backgroundColor; if (c && !c.includes('rgba(0, 0, 0, 0)') && c !== 'transparent') return c; el = el.parentElement; } return 'rgb(255,255,255)'; };
  const selectors = ['body', '.tagline', 'label', '.help', 'button.primary', '.tabs [role=tab][aria-selected=true]', '.tabs [role=tab][aria-selected=false]', 'th', 'td', '.status-passed', '.status-warning', '.status-failed', '.metric .label', '.history-list button'];
  const results = [];
  for (const s of selectors) {
    const el = document.querySelector(s);
    if (!el) continue;
    const fg = parse(getComputedStyle(el).color), bg = parse(bgOf(el));
    if (fg && bg) results.push({ selector: s, ratio: Math.round(ratio(fg, bg) * 100) / 100 });
  }
  return results;
}
"""

AUDIT_SCRIPT = """
() => {
  const issues = [];
  if (!document.documentElement.lang) issues.push('missing html lang');
  for (const el of document.querySelectorAll('input, select, textarea')) {
    const id = el.id;
    const labelled = (id && document.querySelector(`label[for="${id}"]`)) || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.closest('label');
    if (!labelled) issues.push(`unlabelled control ${el.outerHTML.slice(0, 80)}`);
  }
  for (const el of document.querySelectorAll('button, a[href], [role=button]')) {
    const name = (el.getAttribute('aria-label') || el.textContent || '').trim();
    if (!name) issues.push(`unnamed control ${el.outerHTML.slice(0, 80)}`);
  }
  const ids = {};
  for (const el of document.querySelectorAll('[id]')) { ids[el.id] = (ids[el.id] || 0) + 1; }
  for (const [id, n] of Object.entries(ids)) if (n > 1) issues.push(`duplicate id ${id}`);
  for (const tab of document.querySelectorAll('[role=tab]')) {
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    if (!panel || panel.getAttribute('role') !== 'tabpanel') issues.push(`tab ${tab.id} lacks tabpanel`);
  }
  if (!document.querySelector('main')) issues.push('missing main landmark');
  if (!document.querySelector('[aria-live]')) issues.push('missing live region');
  const headings = [...document.querySelectorAll('h1')];
  if (headings.length !== 1) issues.push(`expected one h1, found ${headings.length}`);
  return issues;
}
"""

def main():
    report = {"base_url": BASE, "checks": [], "contrast": {}, "issues": {}}
    def check(name, ok, detail=""):
        report["checks"].append({"name": name, "ok": bool(ok), "detail": detail})
        print(("PASS" if ok else "FAIL"), name, detail)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for scheme in ["light", "dark"]:
            context = browser.new_context(viewport={"width": 1440, "height": 1000}, color_scheme=scheme, bypass_csp=True)
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.goto(BASE + "/", wait_until="networkidle")
            page.wait_for_function("document.querySelectorAll('#optimization-profile option').length > 0")
            check(f"{scheme}: profiles populated", page.locator("#optimization-profile option").count() == 7, str(page.locator("#optimization-profile option").count()))
            check(f"{scheme}: model profiles populated", page.locator("#model-profile option").count() == 7, str(page.locator("#model-profile option").count()))
            page.click("#load-example")
            page.select_option("#optimization-profile", "scientific_research")
            page.click("#compile-button")
            page.wait_for_function("document.querySelector('#live-status').textContent.startsWith('Compiled')", timeout=15000)
            check(f"{scheme}: compile via API", "sealed" in page.text_content("#live-status"), page.text_content("#live-status"))
            check(f"{scheme}: integrity shown verified", page.text_content("#status-integrity") == "verified")
            page.screenshot(path=f"{OUT}/overview-{scheme}.png", full_page=False)
            report["contrast"][scheme] = page.evaluate(CONTRAST_SCRIPT)
            original = page.input_value("#revision")
            original_hash = page.get_attribute("#status-hash", "title")
            trace = page.locator(".source-trace").first
            check(f"{scheme}: normalized source shown", "chlorination" in trace.locator("mark").first.inner_text())
            trace.locator("button").first.focus()
            page.keyboard.press("Enter")
            check(f"{scheme}: keyboard source to task", page.locator("#task-heading").evaluate("(e) => document.activeElement === e"))
            page.click("#tab-overview")
            page.focus("#tab-overview")
            page.keyboard.press("ArrowRight")
            check(f"{scheme}: arrow key moves tab", page.get_attribute("#tab-tasks", "aria-selected") == "true")
            page.screenshot(path=f"{OUT}/tasks-{scheme}.png")
            page.keyboard.press("ArrowRight")
            page.wait_for_selector("#panel-graph svg")
            check(f"{scheme}: graph rendered", page.locator("#panel-graph .graph-node").count() >= 1, str(page.locator("#panel-graph .graph-node").count()))
            page.screenshot(path=f"{OUT}/graph-{scheme}.png")
            page.locator("#panel-graph .graph-node").first.focus()
            page.keyboard.press("Enter")
            check(f"{scheme}: graph node opens task", page.get_attribute("#tab-tasks", "aria-selected") == "true")
            page.fill("#edit-instructions", "Restrict the review to peer-reviewed trials with registered protocols.")
            check(f"{scheme}: draft clears digest and downloads", page.inner_text("#status-state") == "draft"
                  and not page.get_attribute("#status-hash", "title") and not page.locator("a[download]").count())
            check(f"{scheme}: descendants pending", page.locator(".task-list .category", has_text="pending").count() > 1)
            page.click("text=Apply and revalidate")
            page.wait_for_function("document.querySelector('#live-status').textContent.startsWith('Revalidated')", timeout=15000)
            check(f"{scheme}: edit triggers revalidation", "valid" in page.text_content("#live-status"), page.text_content("#live-status"))
            page.click("#tab-prompts")
            check(f"{scheme}: prompt comparison", page.locator("#panel-prompts pre").count() == 2)
            page.screenshot(path=f"{OUT}/prompts-{scheme}.png")
            page.click("#tab-validation")
            check(f"{scheme}: validation table", page.locator("#panel-validation table").count() >= 3)
            page.screenshot(path=f"{OUT}/validation-{scheme}.png")
            page.click("#tab-integration")
            check(f"{scheme}: export links", page.locator("#panel-integration a[download]").count() == 3)
            edited = page.input_value("#revision")
            edited_hash = page.get_attribute("#status-hash", "title")
            check(f"{scheme}: new edit revision", edited != original and edited_hash != original_hash)
            with page.expect_download() as event:
                page.locator("a[download]").first.click()
            with open(event.value.path(), encoding="utf-8") as handle:
                package = json.load(handle)
            check(f"{scheme}: download matches selected digest", package["integrity"]["package_sha256"] == edited_hash)
            with page.expect_download() as event:
                page.locator('a[download$=".integration.json"]').click()
            with open(event.value.path(), encoding="utf-8") as handle:
                submission = json.load(handle)["core_submission"]
            check(f"{scheme}: current proposal has no authority",
                  submission["idempotency_key"] == edited_hash
                  and submission["requested_state"] == "pending_authorization"
                  and submission["workload"]["authority"]["reservation"] is None)
            page.select_option("#revision", original)
            page.wait_for_function("hash => document.querySelector('#status-hash').title === hash", arg=original_hash)
            check(f"{scheme}: no historical submission", not page.locator('a[download$=".integration.json"]').count())
            check(f"{scheme}: prior revision read only", not page.locator("#apply-edit").count()
                  and original in page.locator("a[download]").first.get_attribute("href"))
            page.reload()
            button = page.locator("#history-list button", has_text=package["query_id"]).first
            button.click()
            page.wait_for_function("hash => document.querySelector('#status-hash').title === hash", arg=edited_hash)
            check(f"{scheme}: history restores latest edit", page.input_value("#revision") == edited
                  and page.input_value("#query-text") == package["ir"]["query"]["normalized_text"]
                  and page.input_value("#optimization-profile") == "scientific_research")
            issues = page.evaluate(AUDIT_SCRIPT)
            report["issues"][scheme] = issues
            check(f"{scheme}: structural accessibility audit", len(issues) == 0, "; ".join(issues))
            check(f"{scheme}: no console or page errors", len(errors) == 0, "; ".join(errors[:5]))
            low = [c for c in report["contrast"][scheme] if c["ratio"] < 4.5]
            check(f"{scheme}: text contrast >= 4.5:1 on sampled elements", len(low) == 0, json.dumps(low))
            page.set_viewport_size({"width": 390, "height": 844})
            page.click("#tab-overview")
            overflow = page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1")
            check(f"{scheme}: no horizontal page overflow at 390px", not overflow)
            page.screenshot(path=f"{OUT}/mobile-{scheme}.png")
            page.fill("#query-text", "Translate it.")
            page.click("#compile-button")
            page.wait_for_selector("#blockers:visible")
            check(f"{scheme}: unresolved draft blocked", "unresolved_referent" in page.inner_text("#blockers")
                  and not page.locator("a[download]").count())
            blocked = page.input_value("#revision")
            page.reload()
            page.locator("#history-list button").first.click()
            page.wait_for_selector("#blockers:visible")
            check(f"{scheme}: blocked history review", page.input_value("#revision") == blocked
                  and not page.locator("a[download]").count())
            context.close()
        browser.close()
    report["passed"] = all(c["ok"] for c in report["checks"])
    with open(f"{OUT}/dashboard-check.json", "w") as handle:
        json.dump(report, handle, indent=2)
    print("DASHBOARD CHECK", "PASSED" if report["passed"] else "FAILED")
    return 0 if report["passed"] else 1

if __name__ == "__main__":
    sys.exit(main())
