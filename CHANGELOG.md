# Changelog

## Unreleased

- The long MOCK banner is replaced by the shared Real-or-mock modal (`shared/mode-modal`, vendored and pinned): the page opens on a MOCK modal with the same facts (no tenant, no money, proofs minted by the lab, the same-origin mock phone), closed with Got it and not shown again in that browser session. Nothing else on the page changed.
- AirGuard Airlines (a fictional airline) is the default story: a new `airlines` story pack is `DEFAULT_VERTICAL`; the banner no longer says "bank"; the talk track and example customer config follow. The `bank`, `healthcare` and `travel` packs still load, and an unknown vertical is still refused at start.
- The header shows this lab's own Verified / In progress mark (set on the demo shelf) beside the Shelf link, through the shared verify-mark vendored from AI-DEMO-Standalone `shared/verify-mark` (#238). Nothing shows when the shelf has no mark for the lab or cannot be reached.

## 0.4.0 (moved to the -LAB standard, 2026-11-01)

One clean commit in a new repository; no features were added.

- Node 26 everywhere (engines, `.nvmrc`, `node:26-alpine`, CI).
- Removed the SE k8s mock build (manifests, deploy script, hosted per-browser sessions, `MODE`) and the old self-hosted CI.
- Settings come from the one shared `~/Development/.env` through one key, `PTL_LAB_MODE` (`live` is ignored with a start-up message and the lab opens in Mock).
- Header Mock | Live toggle with an honest Live refusal, mode chip, banner with a data state, P / Esc presenter keys (modifier keys ignored), page Reset restores the diagram boxes.
- Shared stylesheet vendored byte-for-byte; app CSS rewritten on its tokens; `aria-disabled` instead of `disabled`.
- Diagram: edges leave from the facing side, labels never overlap (0 overlaps at 1280 and 375 px), arrowheads; node data nudged apart.
- Talk track generated from data with a drift test; `reset` script; doctor checks Node version, port free, mode and talk-track drift.
- Netguard also covers UDP send and connect, DNS resolve and fetch, with a self-test for each.
- Shelf entry with a portable `composeFile`; GitHub-hosted `ci.yml` with build, test, doctor, e2e, forbidden-strings and gitleaks.

Earlier history (0.1.0 to 0.3.0) lives in the original private repository and is not carried over.
