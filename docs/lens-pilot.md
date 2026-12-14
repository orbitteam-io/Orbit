# Orbit Lens pilot

The server opt-in is `ORBIT_PILOT_FEATURES=lens`. Add `dining` to enable the optional review handoff. Removing `lens` disables both app routes on restart. The Lens-specific desktop build includes the menu and shortcut by default. Set `ORBIT_LENS_DESKTOP=0` to disable both. Standard builds require an opt-in with `ORBIT_LENS_DESKTOP=1`. Leave these settings off for production until verified on the target devices.

## Computer Use in the private pilot

Enable the desk, team and Lens pilots together on an isolated workspace. Use a desktop build with the bundled selector and a supported agent on the owner's connected plan. Check plan spending settings first. In the workspace choose an Orbi, then **Computer use** or **Use computer** from its conversation. Lens alone lets you ask about an area without granting input control.

Choose one task or allow this device for the current account and workspace. Review the native prompt, focus the target window and select only a non-sensitive test area. Check the proposed target and text before applying. Optional four-second timed actions require a local choice for each task. **Stop** or **Ctrl+Shift+F8** interrupts the session. **Turn off** revokes remembered access. Check the actual destination after completion.

### Experimental Wayland support

Use the Lens pilot build with one unscaled monitor, native Qt Wayland, AT-SPI, PipeWire, GStreamer (`/usr/bin/gst-launch-1.0` with pipewiresrc, videoconvert and pngenc) and desktop portals for RemoteDesktop, ScreenCast and GlobalShortcuts. The compositor may prompt again even if Orbit remembers the account grant. Bind the stop shortcut and check its actual assignment in the portal. A rejected grant or missing active window ends the session. The system grants local monitor access. Inspect each crop before sharing it with the plan. Timed mode is disabled on Wayland. Stop using the assigned shortcut, the workspace or system sharing controls. Verify with a native compositor before release, especially window placement, focus, pointer takeover and shortcut delivery.

### Isolated checks

For offline validation use the Python unit tests in the desktop Lens directory and the browser, server and Rust tests separately. The opt-in server test in `apps/server/test/computer-x11.test.ts` requires an existing local `orbit-lens-check-local:qa8` image with Python, PySide6, python-xlib and Xvfb. Set `ORBIT_TEST_X11=1` and point `ORBIT_TEST_DESKTOP` to the Rust library test executable to exercise the bridge. The test uses a fake plan and isolated display. Set `ORBIT_TEST_X11_TIMED=1` to exercise local timed approval.

For a local vision run, also set `ORBIT_TEST_LOCAL_VISION` to a directory containing the verified SmolVLM-500M-Instruct-Q8_0.gguf and mmproj-SmolVLM-500M-Instruct-Q8_0.gguf files. The tester needs llama-mtmd-cli and llama-completion on PATH. Both run offline on synthetic data. The first pass transcribes the field, the second chooses type, done or stop. Independent checks reject any proposal inconsistent with the task. The field uses an EMPTY placeholder, the coordinates are fixed, and the test account is synthetic. This exercises the gateway and local interaction without certifying a commercial provider.

Use the isolated Xvfb display `:93` with the desktop test image and networking disabled to run `python -B computer_probe.py` separately with `--shortcut`, `--takeover`, `--interrupt`, `--focus`, `--stale`, `--stop`, `--clicks`, `--actions`, `--manual` and `--auto`. Verify that moving the pointer during typing prevents further characters, even within one window. Check standard error as well as exit status for event-loop exceptions. On macOS switch between two windows of the same app and verify that the session ends before another action. A missing Accessibility window must prevent input.

Before release verify native consent, account isolation, selection, scrolling, typing, focus loss, Stop during typing and revocation in the packaged app on each supported OS. On macOS test both denied and granted Screen Recording and Accessibility. Check plan behavior separately with an authorized synthetic fixture and confirmed spending limits. The browser, Xvfb and a mocked plan cannot establish native cross-platform parity.

## Use the pilot

Start inside an open workspace. **Start task** in the sidebar opens a private request with Kepler or another available agent. Pick the recipient, type a request and press **Send task** or Ctrl/Command+Enter. Use **Take the tour** to revisit the introduction. Reopen **Start task** in the same workspace to recover the unsent draft.

For a question about a screen, choose **Lens** beside **Start task**. The shortcut appears only for workspaces with Lens enabled. The browser opens the Lens tab in Orbit Labs without sharing content. A compatible desktop app requests local confirmation and rechecks the current account and workspace. Cancel keeps you in the workspace. If the desktop command is unavailable, continue in the browser panel. A private task from a Lens answer requires an additional review and confirmation.

1. Sign in, open the target workspace and connect your own ChatGPT (Codex) or Claude (Claude Code) sign-in to an Orbi on an online computer with runner protocol 99 or later. The desktop uses the workspace session. No model API key is required. The separate selector preview has no workspace session.
   - In the Windows or macOS selection build, hold **Control + Windows** or **Control + Option** respectively. The pointer appears immediately. Hold still for 400 ms on an item or move at least 8 points to sweep an area, then release. No click is needed. A short stationary tap cancels. Press Escape while holding to cancel.
   - Repeat to compare areas from different apps. Review the thumbnails, remove individual items with ×, or use **+** to select by click or drag. The first capture requires local consent. The gesture checks modifier keys and Escape, without reading the text you type. Avoid holding it while using another shortcut.
   - **File → Orbit Lens** and the Windows/Linux tray open the manual selector. Under **More options → Global shortcut**, select the hold gesture, an existing shortcut or **Off**. An existing shortcut preference takes precedence. Linux retains the manual selector and the X11 Alt+Shift+L default. On Wayland use the menu and system portal.
2. Select up to six excerpts. For a CSV, choose a UTF-8 comma-separated file up to 2 MB with a rectangular shape and enter a range such as `B2:D8`. Only the chosen cells and their range label enter the draft. A CSV may contain up to 10,000 records and 100,000 cells. Each excerpt is bounded to 400 cells and 8,000 characters.
3. In the selection build, point at a message, cell or calendar day on the display under the pointer. Click the suggested rectangle or drag a custom area. Esc or right-click cancels the overlay. Release to see just the rectangle and a focused question next to it where space permits. Use **Crop or hide** to mask sensitive details, **+ Select area** to add another region and **More options** to open the other sources. The alternate desktop flow requests a screen through the system picker where supported. Selecting a local image also works in a browser. Drag or enter coordinates in pixels. Crop the image, cover any sensitive pixels, then add it. The source canvas is released when replaced or dismissed. Removing a selection or editing an excerpt clears previous answers. The draft expires after five minutes and Esc clears it.
4. Choose an Orbi to list supported destinations. An eligible plan is preferred for a new selection. API connections are marked separately and require a deliberate choice or a previously saved preference. A native selection loads the list automatically. This metadata request carries no selected content. Check the account, workspace, provider and model.
5. Optionally expand **Find a workspace source**. Choose a source, type at least two characters and select **Search workspace**. Only the search term, source and destination go to the workspace during search. A search does not invoke AI. Compare the previews and use **Add this excerpt** on the intended record.
6. **Send** (or Enter in compact mode, Shift+Enter for a line break) rechecks the destination and submits only the displayed selections, question and up to three visible prior exchanges. A draft edited after the answer stays local. A submitted request can incur usage even if the window closes.
7. A first text observation can open the dining review. The user checks the proposed fields before a search. This handoff makes no reservation.

## Direct selection on Windows, macOS and Linux

Build on each supported system with Python 3.13 and the common instructions in [the selector README](../apps/desktop/lens/README.md). Keep the working tree private. Run `python apps/desktop/lens/native_probe.py` locally to exercise hover, selection and dismissal on a painted calendar without capturing the desktop or binding keys. In a disposable Linux container with networking disabled, no host display or socket mounts and Xvfb installed, use `xvfb-run -a python apps/desktop/lens/native_probe.py --isolated-xvfb` for X11 window capture and shortcut registration. Run `python apps/desktop/lens/build.py` on each platform to test and package the selector. Run `cargo test --offline --features lens-desktop --lib lens::tests` from apps/desktop/src-tauri with dependencies and desktop assets prepared. These checks do not publish code or start GitHub Actions. Native release acceptance remains separate. Run `python apps/desktop/lens/build.py --tauri` after preparing the standard desktop dependencies, native sidecars, licenses and signing configuration. It builds with the lens-desktop feature. The desktop uses its scoped workspace session and only requests a selection from the helper. The standalone preview has no workspace session and uses separately configured models.

The desktop selection helper asks on first invocation and uses a single still of the current monitor for each explicit selection. System permissions remain in effect. Wayland asks its portal for a screenshot. The portal may create a screenshot file and controls placement. The selector does not delete system files. The overlay releases its frame when dismissed, after a selection or after a minute. A stationary Windows hold first asks UI Automation for the element’s rectangle, with a 120 ms deadline. No accessible name, value or text is queried. If no usable rectangle is available, Lens uses local contrast. A left click in the manual selector accepts a local contrast-based suggestion. An explicit rectangle overrides it. Review pixels before sending as neighboring content can be included. Lens does not browse the accessibility tree, read calendars implicitly, control other apps or record the screen continuously. The selected PNG is scaled to a maximum of 2,400 pixels per side, 3 million pixels and 3 MB. The host checks workspace identity again before returning the crop.

For acceptance, use a disposable workspace and a synthetic grid with distinctive neighbors. Test reverse drags, negative screen origins, 125% scaling, a second selection, redaction, cancellation and changing workspace while selecting. Confirm that only a destination list is requested before sending. Verify a provider response, close the panel and confirm focus returns to the previous app.

## From a review to an Orbi task

To start directly, select your source and choose **Prepare task**. A text-only selection stays on this device until confirmation. For an image or workspace record, the chosen model first reads the selection so you can review the extracted text. This read-only pass can incur usage. The instruction stays editable. Confirm **Start task** to post the reviewed text or cancel to return to the selection. The regular question and follow-up flow remains available.

With `lens,team,desk` enabled, the account may open a task draft under the latest answer. The user reviews the instruction and optional context separately. Only the explicit Start task action posts those two text fields to the chosen Orbi's private conversation. Context is marked untrusted. Crops, source references and earlier exchanges are not automatically posted. The DM persists after Lens closes. Tool permissions, spending controls and external approvals remain in the normal agent runtime.

The host rechecks the workspace and the server rechecks the destination and assignment permission. Retries reuse the same request identifier. Progress and stop are scoped to the original sender, private channel, agent and triggering message. Only an answer belonging to that run is rendered. Closing Lens does not cancel a task. Stop requests cancellation and cannot undo an external action that has already occurred.

In the integrated desktop selector, Portuguese and English dictation runs with the bundled multilingual Whisper small Q5_1 model. Microphone access begins only on click. The local window stops recording on Finish, Escape, dismissal or after 60 seconds. Audio is decoded in memory and sent through a local pipe to the helper. Only reviewed text can enter a request. Browser-only dictation and other locales require an available local speech service. Model files are downloaded and SHA-256 checked at build time.

## Workspace sources

The pilot reads the Orbit database directly. The person and the selected Orbi must both have access. Source checks include fresh grants and individual tool denials, including when a person asks a follow-up.

- **Wiki pages** match titles and text, subject to the wiki audience. The preview includes the page version and update time.
- **Channel messages** match top-level messages by people in public, active channels the Orbi belongs to, within the last 90 days. The preview shows the channel and the edit or creation time. Private messages, confidential threads, notices, replies and files stay out.
- **Shared events** match event titles from 30 days ago to 60 days ahead. Both the person and Orbi must be invited and neither may have declined. The Orbi needs calendar read access. The preview omits the location, description and guest list.

Search returns up to eight records. A signed reference binds the displayed excerpt to its revision, person, workspace and chosen destination for at most five minutes. The server reads each reference again on Send. Changed or inaccessible references stop the review before the model receives any items. Selecting another Orbi clears attached workspace records and previous answers. The panel lists the precise excerpts sent under **Workspace evidence sent**. A source letter identifies a selection. Users should still check whether the model's interpretation matches that evidence.

The web panel shows a draft as text arrives. **Stop** cancels the request and discards partial text. Only a completed response enters the conversation. The native app receives the complete response together. Stopping does not undo a request that the provider already received.

## Chrome

Use a linked extension on the production app origin or a local development origin at localhost or 127.0.0.1. For an unpacked development build set `VITE_ORBIT_EXTENSION_ID` to the local extension ID. The release web build addresses only Orbit’s store ID.

The selection action is available on the active, already shared tab. Sharing a tab grants the existing browser controls separately. Choose a non-editable text selection on a test page, review it in the panel, and allow one import. Keep the panel open. In the paired workspace’s pilot page, choose the Orbi and select **Import from Chrome** within one minute. The panel checks the origin, workspace path and current browser link. No selection is put in a URL, clipboard or extension storage. A separate **Send** is required to use the model.

## Processing boundaries

The operator can restrict destinations through `ORBIT_MODEL_PROVIDERS`. Disabled providers are excluded from lists, lookups and reviews, including stale targets. Only a named, active sign-in owned by the requesting person and assigned to the Orbi is eligible. The runner checks availability and submits the reviewed input without agent tools or a persistent chat. Codex reads protected temporary PNGs that the runner removes after the call. Claude receives the images on standard input. Local application labels are excluded from the review body.

The review checks workspace standing, person limits and Orbi budget. Plan usage is recorded against the signed-in account. A busy, expired or unavailable plan does not switch to an API credential. Orbit excludes known full quotas. Provider-side metering may be stale or unavailable, and paid extra usage enabled on a subscription can incur charges. An explicitly selected API-backed Orbi uses the existing model gateway with an Anthropic, OpenAI or Gemini credential. A plan-backed task keeps its confirmed account, even if the workspace permits API fallback. Existing work can be monitored or stopped after the plan goes offline. Provider retention policies apply. Do not send regulated data in this pilot.

A private profile disables remote reviews. Local preview and edits are available without an AI call. No offline AI is included. The browser never receives the desktop framebuffer. Native screen selection depends on the host webview and OS actually offering a picker. A denied picker does not trigger another capture.

## Implementation and handoff

The desktop ports the [OpenMausBot Point gesture](https://github.com/milind-soni/OpenMausBot/blob/main/native/pointer/Sources/PointerCore/HoldMachine.swift) and [anchor and card placement](https://github.com/milind-soni/OpenMausBot/blob/main/electron/point-panels.mjs) to Qt and Tauri. The [Point components](https://github.com/milind-soni/OpenMausBot/tree/main/src/components/point) inform the local chips and compact follow-up conversation. The port keeps Orbit’s existing explicit review and task confirmation. See [attribution](../apps/desktop/lens/licenses/NOTICE.txt).

The host owns shortcut lifecycle, workspace scope and panel position in `apps/desktop/src-tauri/src/lens.rs`. The selector is in `apps/desktop/lens/orbit_lens.py`. The shared UI is in `packages/ui/src/lens/LensPanel.tsx`. Plan routing spans `packages/engine/src/lens-plan.ts` and `apps/server/runner/brain-route.ts`. Upgrade the server and paired runner together before testing a live subscription. Windows checks include a synthetic UI Automation card, the packaged pipe and a simulated webview. A one-time local server test passed a synthetic meeting crop to the real signed-in ChatGPT CLI via the Lens runner. The machine transport was simulated and the review was metered as plan usage. Live Claude, mixed-display global gestures and macOS acceptance remain separate.

## Verification

Run from the repository root with dependencies installed.

```sh
bun test apps/server/test/lens-plan.test.ts apps/server/test/runner/brain-route.test.ts packages/ui/test/lens-prepare.test.tsx packages/ui/test/lens.test.tsx apps/extension/test apps/desktop/test/site-bridge.test.ts apps/desktop/test/lens-capture.test.ts packages/engine/test/lens.test.ts apps/server/test/lens.test.ts apps/web/test/lens-stream.test.ts --timeout 90000
bun run --filter '@cyryx-orbit/desktop' build
python apps/desktop/test/lens_layout.py
python apps/desktop/lens/uia_probe.py
python apps/desktop/lens/windows_probe.py
```

For a packaged dictation check, run `python apps/desktop/test/lens_dictation.py pt.wav en.wav` with synthetic recordings of “Qual é o horário da reunião de hoje?” and “What time is the meeting today?”. The probe supplies isolated audio streams without accessing the real microphone.

The suite uses synthetic input, a local test database and fake model provider. It checks account and workspace isolation, target changes, a tool-free request, source changes and revocations, ambiguous previews, interrupted responses, crop geometry, CSV boundaries, Chrome restrictions and screen denial or cleanup. It does not establish real model quality or actual desktop capture.

Before rollout, build the Rust shell and exercise the shortcut, denial, focus restoration, mixed-DPI multi-monitor selection and repeated crop deletion on Windows, macOS, X11 and Wayland. Test the full Chrome handoff in a real, isolated signed-in browser. Verify live text and image contract support per provider. Direct queries to external calendars, mail, Slack, GitHub and Linear are outside this pilot. Native OCR, native response streaming and production certification remain open.

## Plan eligibility verification, 2026-12-14

See ADR 0317. A named account remains authoritative. For an owner using an unassigned computer agent, Lens can resolve an eligible shared login of the same provider on that computer for a reviewed answer. Recheck it before sending. An inferred login is never a task or computer-control grant.

The Windows 0.8.25 selector listed all 20 active Orbis after upgrading the Linux host runner from protocol 98 to 99 and updating the answer routing. Two authorized synthetic text questions returned correct real plan responses on Linux and Windows. The same external calculator control showed violet and then sky highlights. No user screen content was sent. Other agents were checked for eligibility only. Availability still depends on the machine connection, account and quota. Monitor the host service after its previous out-of-memory failure.
