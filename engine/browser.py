"""Playwright real-browser session manager, DOM extractor, and screenshot helper."""

from __future__ import annotations

import base64
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

from playwright.sync_api import Browser, BrowserContext, Page, Playwright, sync_playwright

SCREENSHOTS_DIR = Path(__file__).resolve().parent.parent / "dashboard" / "screenshots"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/128.0.0.0 Safari/537.36 HullMysteryShopper/2.0"
)

COOKIE_ACCEPT_SELECTORS = [
    "#ccc-notify-accept",
    "#ccc-recommended-settings",
    "button:has-text('Accept all cookies')",
    "button:has-text('Accept All Cookies')",
    "button:has-text('Accept recommended settings')",
    "button:has-text('Accept all')",
    "button:has-text('I accept')",
    "#onetrust-accept-btn-handler",
]


@dataclass
class VisibleLink:
    index: int
    text: str
    href: str
    zone: str  # header | nav | main | footer
    above_fold: bool
    y: int
    aria_label: str = ""
    parent_heading: str = ""
    is_cta: bool = False


@dataclass
class PageSnapshot:
    url: str
    title: str
    status_code: int
    headings: list[str]
    body_text: str
    links: list[VisibleLink]
    pdf_links: list[dict[str, str]]
    forms: list[dict[str, Any]]
    breadcrumbs: list[str]
    scroll_height: int
    viewport_height: int
    scroll_screens: float
    above_fold_cta: bool
    console_errors: list[str] = field(default_factory=list)
    screenshot_rel: str = ""
    screenshot_abs: str = ""


class BrowserSession:
    def __init__(self, width: int = 1440, height: int = 900, headless: bool = True) -> None:
        self.width = width
        self.height = height
        self.headless = headless
        self._pw: Playwright | None = None
        self._browser: Browser | None = None
        self._context: BrowserContext | None = None
        self.page: Page | None = None
        self._console_errors: list[str] = []
        SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)

    def __enter__(self) -> "BrowserSession":
        self._pw = sync_playwright().start()
        self._browser = self._pw.chromium.launch(headless=self.headless)
        self._context = self._browser.new_context(
            viewport={"width": self.width, "height": self.height},
            user_agent=USER_AGENT,
            ignore_https_errors=False,
        )
        self.page = self._context.new_page()
        self.page.set_default_timeout(15000)
        self.page.on("console", self._on_console)
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        if self._context:
            self._context.close()
        if self._browser:
            self._browser.close()
        if self._pw:
            self._pw.stop()

    def _on_console(self, msg) -> None:
        if msg.type == "error":
            self._console_errors.append(msg.text[:200])

    def reset_page(self) -> None:
        """Start a fresh browser context per journey so cookies/state never leak across runs."""
        if self._context:
            self._context.close()
        assert self._browser is not None
        self._context = self._browser.new_context(
            viewport={"width": self.width, "height": self.height},
            user_agent=USER_AGENT,
        )
        self.page = self._context.new_page()
        self.page.set_default_timeout(10000)
        self.page.set_default_navigation_timeout(20000)
        self._console_errors = []
        self.page.on("console", self._on_console)

    def goto(self, url: str) -> int:
        assert self.page is not None
        self._console_errors = []
        resp = self.page.goto(url, wait_until="domcontentloaded", timeout=20000)
        try:
            self.page.wait_for_load_state("networkidle", timeout=2500)
        except Exception:
            pass
        self.dismiss_cookies()
        return resp.status if resp else 200

    def dismiss_cookies(self) -> bool:
        assert self.page is not None
        for sel in COOKIE_ACCEPT_SELECTORS:
            try:
                loc = self.page.locator(sel).first
                if loc.is_visible(timeout=400):
                    loc.click(timeout=1500)
                    time.sleep(0.35)
                    return True
            except Exception:
                continue
        return False

    def capture_screenshot(self, filename: str, highlight_href: str | None = None) -> tuple[str, str]:
        """Save a compressed JPEG screenshot to dashboard/screenshots/ and return (rel_path, abs_path)."""
        assert self.page is not None
        if highlight_href:
            try:
                self.page.evaluate(
                    """(targetHref) => {
                        for (const a of document.querySelectorAll('a[href]')) {
                            if (a.href === targetHref || a.getAttribute('href') === targetHref) {
                                a.dataset._prevOutline = a.style.outline || '';
                                a.style.outline = '4px solid #ef4444';
                                a.style.outlineOffset = '3px';
                                a.scrollIntoView({block: 'center', behavior: 'instant'});
                                break;
                            }
                        }
                    }""",
                    highlight_href,
                )
            except Exception:
                pass

        abs_path = SCREENSHOTS_DIR / filename
        self.page.screenshot(path=str(abs_path), type="jpeg", quality=72, full_page=False)

        if highlight_href:
            try:
                self.page.evaluate(
                    """() => {
                        for (const a of document.querySelectorAll('a[data-_prev-outline]')) {
                            a.style.outline = a.dataset._prevOutline || '';
                            delete a.dataset._prevOutline;
                        }
                    }"""
                )
            except Exception:
                pass

        return f"screenshots/{filename}", str(abs_path)

    def snapshot(self, status_code: int = 200, screenshot_name: str | None = None) -> PageSnapshot:
        assert self.page is not None
        raw = self.page.evaluate(
            """(viewportH) => {
                const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
                const title = clean(document.title);
                const scrollHeight = Math.max(document.body?.scrollHeight || 0, document.documentElement?.scrollHeight || 0);

                // Headings
                const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
                    .filter(el => el.offsetParent !== null)
                    .map(el => clean(el.innerText))
                    .filter(Boolean)
                    .slice(0, 25);

                // Clean body text (main preferred)
                const mainEl = document.querySelector('main') || document.body;
                const bodyText = clean(mainEl ? mainEl.innerText : '').slice(0, 8000);

                // Breadcrumbs
                const bcSelectors = [
                    'nav[aria-label*="breadcrumb" i] a, nav[aria-label*="breadcrumb" i] li',
                    '.breadcrumb a, .breadcrumb li, .breadcrumbs a, .breadcrumbs li',
                    '[class*="breadcrumb" i] a, [class*="breadcrumb" i] li'
                ];
                let breadcrumbs = [];
                for (const sel of bcSelectors) {
                    const els = Array.from(document.querySelectorAll(sel))
                        .map(e => clean(e.innerText))
                        .filter(t => t && t.length < 80);
                    if (els.length >= 2) {
                        breadcrumbs = Array.from(new Set(els)).slice(0, 10);
                        break;
                    }
                }
                if (breadcrumbs.length === 0) {
                    for (const sc of document.querySelectorAll('script[type="application/ld+json"]')) {
                        try {
                            const parsed = JSON.parse(sc.textContent || '{}');
                            const items = Array.isArray(parsed) ? parsed : [parsed];
                            for (const obj of items) {
                                if (obj && obj['@type'] === 'BreadcrumbList' && Array.isArray(obj.itemListElement)) {
                                    breadcrumbs = obj.itemListElement.map(i => clean(i.name || '')).filter(Boolean);
                                }
                            }
                        } catch {}
                    }
                }

                // Visible links with zone & CTA detection
                const seen = new Set();
                const links = [];
                const pdfLinks = [];
                const anchors = Array.from(document.querySelectorAll('a[href]'));
                for (const a of anchors) {
                    const href = a.href;
                    if (!href || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:')) continue;
                    const text = clean(a.innerText || a.getAttribute('aria-label') || '');
                    if (!text || text.length < 2) continue;

                    if (href.toLowerCase().includes('.pdf')) {
                        pdfLinks.push({ url: href, text: text.slice(0, 120) });
                    }

                    const rect = a.getBoundingClientRect();
                    const style = window.getComputedStyle(a);
                    const isVisible = rect.width > 4 && rect.height > 4 && style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
                    // Keep visible links, plus top-level nav links (even if inside collapsible menu)
                    const inNav = Boolean(a.closest('header, nav'));
                    if (!isVisible && !inNav) continue;

                    const key = href.split('#')[0] + '|' + text.toLowerCase();
                    if (seen.has(key)) continue;
                    seen.add(key);

                    let zone = 'main';
                    if (a.closest('footer')) zone = 'footer';
                    else if (a.closest('header')) zone = 'header';
                    else if (a.closest('nav')) zone = 'nav';

                    const y = Math.round(rect.top + window.scrollY);
                    const aboveFold = isVisible && rect.top >= 0 && rect.bottom <= viewportH;
                    const cls = (a.className || '').toString().toLowerCase();
                    const isCta = cls.includes('btn') || cls.includes('button') || cls.includes('cta') || /book|apply|register|enquire|find a course/i.test(text);

                    // Nearest heading inside card/section
                    let parentHeading = '';
                    const container = a.closest('section, article, .card, [class*="card"]');
                    if (container) {
                        const h = container.querySelector('h1, h2, h3, h4');
                        if (h) parentHeading = clean(h.innerText).slice(0, 80);
                    }

                    links.push({
                        text: text.slice(0, 100),
                        href: href.split('#')[0],
                        zone,
                        above_fold: aboveFold,
                        y,
                        aria_label: clean(a.getAttribute('aria-label') || '').slice(0, 80),
                        parent_heading: parentHeading,
                        is_cta: isCta,
                    });
                }

                // Above-the-fold CTA in main content
                const aboveFoldCta = links.some(l => l.zone === 'main' && l.above_fold && l.is_cta);

                // Forms (read-only audit, never submitted)
                const forms = Array.from(document.querySelectorAll('form')).slice(0, 8).map(f => {
                    const inputs = Array.from(f.querySelectorAll('input, select, textarea'))
                        .filter(i => i.type !== 'hidden')
                        .slice(0, 15)
                        .map(i => ({
                            name: i.name || i.id || '',
                            type: i.type || i.tagName.toLowerCase(),
                            required: Boolean(i.required),
                        }));
                    const hasSubmit = Boolean(f.querySelector('button[type="submit"], input[type="submit"], button:not([type])'));
                    return {
                        action: f.getAttribute('action') || '',
                        method: (f.getAttribute('method') || 'GET').toUpperCase(),
                        input_count: inputs.length,
                        inputs,
                        has_submit: hasSubmit,
                        crm_guard_active: true,
                    };
                });

                return {
                    url: window.location.href,
                    title,
                    headings,
                    body_text: bodyText,
                    breadcrumbs,
                    links: links.slice(0, 160),
                    pdf_links: pdfLinks.slice(0, 12),
                    forms,
                    scroll_height: scrollHeight,
                    above_fold_cta: aboveFoldCta,
                };
            }""",
            self.height,
        )

        visible_links = [
            VisibleLink(index=i, **lnk)
            for i, lnk in enumerate(raw["links"])
        ]
        scroll_screens = round(raw["scroll_height"] / max(self.height, 1), 2)

        rel_shot, abs_shot = ("", "")
        if screenshot_name:
            rel_shot, abs_shot = self.capture_screenshot(screenshot_name)

        return PageSnapshot(
            url=raw["url"],
            title=raw["title"],
            status_code=status_code,
            headings=raw["headings"],
            body_text=raw["body_text"],
            links=visible_links,
            pdf_links=raw["pdf_links"],
            forms=raw["forms"],
            breadcrumbs=raw["breadcrumbs"],
            scroll_height=raw["scroll_height"],
            viewport_height=self.height,
            scroll_screens=scroll_screens,
            above_fold_cta=raw["above_fold_cta"],
            console_errors=list(self._console_errors[:10]),
            screenshot_rel=rel_shot,
            screenshot_abs=abs_shot,
        )

    def navigate_link(self, href: str) -> int:
        """Navigate cleanly to a chosen link (tries clicking visible anchor first, falls back to goto)."""
        assert self.page is not None
        self._console_errors = []
        try:
            target_path = urlparse(href).path
            loc = self.page.locator(f'a[href="{href}"], a[href="{target_path}"]').first
            if loc.is_visible(timeout=800):
                with self.page.expect_navigation(wait_until="domcontentloaded", timeout=8000) as nav_info:
                    loc.click(timeout=2000)
                resp = nav_info.value
                try:
                    self.page.wait_for_load_state("networkidle", timeout=2000)
                except Exception:
                    pass
                self.dismiss_cookies()
                return resp.status if resp else 200
        except Exception:
            pass

        return self.goto(href)


def encode_image_b64(path: str | Path) -> str:
    return base64.b64encode(Path(path).read_bytes()).decode("ascii")
