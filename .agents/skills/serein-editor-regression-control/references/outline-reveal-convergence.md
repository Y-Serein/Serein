# Outline Reveal Convergence

Use this reference when a Serein outline click lands on the wrong heading, repeated clicks gradually approach the target, the last headings are unreliable, or the viewport first reaches the correct heading and then jumps away.

## 1. Freeze The Input And Symptom

Record the exact input before choosing a cause:

- Pure outline single click or repeated clicks.
- No wheel or touchpad input unless the user explicitly reports it.
- Target heading, first visible heading after the click, and whether a later jump occurs.
- Platform, app/build, window size, display scaling, document fixture, and focused element.
- Immediate result and samples through at least 8 seconds when delayed drift is possible.

Do not use a wheel-leak explanation for a pure-click recording. Do not call the problem slow when the actual failure is a fast jump to the wrong place.

## 2. Separate Four Facts

Measure these independently:

1. **Heading identity**: level, text, same-name occurrence, and current-document fallback index.
2. **Selection**: the CodeMirror position actually selected by the command.
3. **Rendered viewport**: whether the target position is in `visibleRanges` and its `coordsAtPos()` rectangle is inside the real scroll viewport.
4. **Virtual height map**: the provisional geometry returned for content that is still outside the rendered viewport.

Source line numbers and Markdown offsets prove identity, not Rich pixel geometry. Rich headings, hidden syntax, quotes, code blocks, tables, widgets, wrapping, and Frontmatter all change rendered height.

## 3. Preserve Scroll Ownership

The current contract is:

- `.cm-scroller` / `view.scrollDOM` is the only正文 scroll owner.
- `.editor-surface` clips and stays at `scrollTop = 0`.
- Selection is submitted against the current `view.state.doc`.
- Viewport correction may only write `view.scrollDOM`.

Do not restore ancestor scrolling, `EditorView.scrollHandler`, Source-mode conversion, source-line ratios, wheel compensation, fixed structure pixels, repeated RAF, arbitrary timers, full-document rendering, or a last-heading special case.

## 4. Use A Feedback-Driven Reveal

Use this control model:

1. Cancel the previous reveal generation.
2. Resolve the heading against the current CodeMirror document and set selection.
3. On the initial check and after real feedback, test actual visibility with `visibleRanges` and `coordsAtPos()` against the `view.scrollDOM` viewport.
4. If the target is not genuinely visible, use `lineBlockAt()` only to push it toward the viewport.
5. Once visible, stop all scroll writes. Keep a short-lived read-only observation window so a later height-map correction can be detected.
6. Re-enter correction only if real feedback makes the target invisible again.

Real feedback means `scrollend` and正文 size changes observed by `ResizeObserver`. Use `scroll` only as a compatibility fallback when `scrollend` is unavailable. An empty chain of `requestMeasure()` calls is not independent feedback; it can repeatedly inspect the same provisional geometry.

The correction budget is a safety bound, not a guessed animation duration. Choose it from the hardest real sample. The 2026-08-18 Windows Edge sample needed at least 13 effective corrections, so the current bound is 16.

## 5. Cancellation And Lifetime

Cancel the active reveal when any of these occurs:

- A newer outline reveal starts.
- The user wheels, touches, clicks or types in正文.
- The editor loses focus.
- The window resizes.
- The document changes.
- The editor component is destroyed.

Disconnect `ResizeObserver`, remove scroll/scrollend listeners, and invalidate stale callbacks on cancellation or destruction. A completed visible target must not leave an active writer behind.

## 6. Interpret Common Failure Shapes

- **Repeated clicks gradually approach the target**: identity may be correct while each click teaches the virtual height map more geometry.
- **First correct, then jumps away**: a later correction is still writing after the target became visible, often competing with CodeMirror scroll anchoring.
- **Many clicks always land near the same wrong place**: check whether the same provisional geometry is being reused, whether the online module is stale, and whether the target ever enters `visibleRanges`.
- **Only the final heading is unreliable**: test middle, third-last, second-last, and last headings before adding any boundary theory. Do not introduce a final-heading special case without evidence.

## 7. Windows-Adjacent Verification

Linux Chromium is useful for logic and instrumentation, but it is not Windows WebView2 evidence. Prefer this order:

1. Pure logic/static checks.
2. A clean Vite instance and Chromium regression.
3. Windows Edge using the same Blink/WebView2 engine family.
4. User-built Windows release `.exe` as the final platform result.

For each target, verify:

- Selection points to the intended heading.
- The heading is truly visible after the first click.
- Middle, third-last, second-last, and last headings are covered.
- The target remains stable for 8 seconds.
- There is no later jump after first becoming correct.
- Console/page errors remain empty.

Windows Edge is higher-correlation evidence than Linux Chromium, but it does not prove the Tauri release shell.

## 8. Prevent Stale Harness Results

After changing reveal constants or state-machine logic:

- Start a clean Vite process or clean port.
- Fetch the transformed module over HTTP and confirm it contains the current source markers/constants.
- Do not trust a long-running HMR page when runtime behavior is invariant after source changes.

Treat a stale module as a test-harness failure, not a product result.

## 9. Release Test Resources

Browser automation must not leave pages or background processes behind:

- Use a one-time browser profile; do not reuse a profile that restores tabs.
- Prefer one headless Edge/Chromium process per run.
- Record the exact PID and owned ports.
- Close targets in `finally`, then terminate the exact owned process if needed.
- Stop the Vite/service process and confirm its ports are free.
- Never use a broad browser kill that can terminate the user's unrelated session.

The 2026-08-18 test accidentally accumulated about 20 Edge pages because targets were created without reliable teardown. This is a regression-control failure even if the product assertion passes.

## 10. Adjacent Behavior To Protect

An outline fix must not change:

- Rich/Source Frontmatter exclusivity: Rich shows the property row, Source shows raw YAML, never both.
- Markdown source, save format, dirty baseline, Vault index, tags/aliases/status.
- Undo/redo selection ownership.
- Links, code blocks, tables, images, clipboard, or file IO.

Record the result in `docs/PRODUCT_ITERATION_LOG.md`, keep release status pending until the current Windows package is tested, and update HANDOFF/memory after a long recurrence session.
