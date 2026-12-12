# Accessibility report — v0.21.1 (12 December 2026)

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

What was **actually checked**, how, and what was not. Automated and scripted checks do not equal full accessibility. No user with assistive technology has tested DueMate.

## Checked

| Check | Method | Result |
|---|---|---|
| Horizontal overflow, public site | Chrome headless at 320, 360, 390, 430, 768, 1024, 1280, 1440 and 1920 px. Any element whose right edge passes the viewport fails: **0 px tolerance**. Elements inside a scrolling container (the capability table) are exempt. | 9/9 pass (`evidence/browser-check-0211.json`) |
| Overflow, staff routes | 7 dashboard routes at 320 and 1920 px, same strict rule | 14/14 pass |
| Overflow, owner onboarding (390 px), retailer page (360 px) | same | pass |
| 200% zoom | Not emulated separately. A 1280 px window at 200% lays out as 640 CSS px, which falls between the 430 and 768 px widths checked above. | Covered by width equivalence only |
| One `<h1>` per staff page | DOM count | pass on all 7 routes |
| Language semantics | Rendered DOM, not source. Root `<html lang="en">`. Retailer `<main lang="bn">` in Bangla mode. Toggling to English switches `<main lang>` to `en`. | pass |
| Retailer touch targets | Every visible button and link on the retailer page ≥ 24×24 CSS px (WCAG 2.2 AA 2.5.8 minimum) | 0 undersized |
| Keyboard focus visible | First Tab on the landing page lands on a link with a visible outline or ring | pass |
| Text contrast (landing) | WCAG formula on the actual colour tokens. Muted text #8493a8 on #070d1d is 6.2:1; on cards (#0b1224) 6.0:1. Body text 11.9:1. Gold 10.6:1. Status green 12.7:1 and amber 15.6:1. Button text on gold 9.4:1. | All ≥ 4.5:1 (AA) |
| Form labels on new controls | The workspace approval form uses `<label>`-wrapped `select` and `input` with the shared `inputCls` focus ring (pinned by `tests/focus-rings-targets-0160.test.ts`) | pass |
| Data table semantics | New capability table uses `<caption>` (screen-reader only), `<th scope="col">` and an overflow container | source + render |
| Reduced motion | Browser contexts ran with `reducedMotion: "reduce"`. No new animation was added. | Not separately verified |

## Not checked (remaining work)

- Screen reader passes (TalkBack on Android in Bangla, NVDA in English) on the retailer journey.
- Focus order through the retailer proposal form and the approval form. Escape behaviour of any modal (no new modals were added).
- Live-region announcement of form validation errors (the signup and retailer forms show text errors, but `aria-live` was not audited).
- Physical-device testing at 200% system font size.
- Bangla screen-reader pronunciation of ৳ amounts and dates.
