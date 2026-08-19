# Repeated Regression Control

Use this reference when a Serein editor/UI bug was reportedly fixed before, when a video is the main evidence, or when Linux/browser automation disagrees with Windows/user feedback.

## 1. Reconstruct Product History

Search in this order:

1. `docs/PRODUCT_ITERATION_LOG.md` for the user-visible behavior and prior implementation boundary.
2. `docs/runbooks/KNOWN_FAILURES.md` for forbidden fixes and superseded architectures.
3. `docs/runbooks/PROJECT_MEMORY.md` for user preferences, prior mistakes, and platform differences.
4. `git log`, `git show`, and blame for the old fix and later changes in the same control path.

Report whether the recurrence is:

- the old root cause returning;
- a protection or regression test being removed;
- the old test covering the wrong input/boundary;
- a new adjacent root cause with a similar visible symptom.

Do not call two bugs identical merely because both look like a scroll jump, cursor jump, or save conflict.

## 2. Freeze The Input Contract

Before implementation, write down:

- platform and app build/commit;
- document/fixture identity;
- window size and system scale when relevant;
- pointer location and focused element;
- exact input: single click, hold, repeated click, wheel direction, touchpad inertia, drag, keyboard, resize, blur/focus, or external filesystem event;
- expected immediate and delayed result.

A screen recording shows pixels, not hidden wheel events, focus, DOM targets, or the running commit. Ask only for facts that local inspection cannot recover.

## 3. Build A Falsification Test

Prefer a test that can prove the current theory wrong:

- duplicate headings: verify heading identity and selected occurrence;
- delayed drift: sample target coordinates and scroll state at `0/50/100/250/500/1000/2000/4000/8000ms`;
- wheel leakage: focus the editor, hover the neighboring panel, test its middle/top/bottom boundaries, and assert editor delta is zero;
- long-document geometry: exaggerate sections, wraps, code blocks, tables, and hidden syntax, then compare initial/final `scrollHeight`;
- Windows-only report: keep Chromium evidence, but leave Windows status pending until WebView2/release is tested.

When the falsification test contradicts the theory, explicitly withdraw it and change the control action. Do not modify a complex editor subsystem merely because it was a plausible suspect.

## 4. Protect Ownership Boundaries

For Serein scrolling:

- `.cm-scroller` / `view.scrollDOM` owns正文 scrolling.
- `.editor-surface` clips and does not become a second scroll owner.
- Outline/sidebar scrolling may contain its own boundary events, but must not programmatically compensate正文 scrolling.
- Do not use repeated RAF, arbitrary delays, private CodeMirror state, full-document rendering, or正文 wheel interception to hide geometry/ownership errors.

For history and selection:

- history owns content and selection;
- viewport code may reveal a real offscreen selection, but must not invent one;
- Rich, Plain, code block, DOM selection, and menu/keyboard command paths need adjacent coverage when relevant.

## 5. Close And Record The Loop

Before claiming completion:

- run the smallest related interaction test;
- run typecheck/tests/build appropriate to the changed layer;
- state whether Windows release and real input hardware were tested;
- update `docs/PRODUCT_ITERATION_LOG.md` after verified user-visible change;
- link the old entry when this is a recurrence;
- use HANDOFF for current resume state and PROJECT_MEMORY for durable preferences/lessons.

The product log entry should include approximate date, target/symptom, key implementation, verification, current status, commit/version status, and unverified platforms.
