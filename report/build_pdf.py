"""Render report.html to the submission PDF.

Run from anywhere:  python report/build_pdf.py
Needs Playwright (pip install playwright) and Microsoft Edge, which ships with Windows.
"""

from pathlib import Path

from playwright.sync_api import sync_playwright

REPORT_DIR = Path(__file__).resolve().parent
SOURCE = REPORT_DIR / "report.html"
OUTPUT = REPORT_DIR / "Accessibility-statement-and-evaluation-report.pdf"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="msedge")
    page = browser.new_page()
    page.goto(SOURCE.as_uri())
    page.wait_for_load_state("networkidle")
    page.pdf(path=str(OUTPUT), format="A4", print_background=True, prefer_css_page_size=True)
    browser.close()

print(f"Saved {OUTPUT}")
