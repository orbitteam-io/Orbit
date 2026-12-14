# Orbit Lens pilot

The server opt-in is `ORBIT_PILOT_FEATURES=lens`. Add `dining` to enable the optional review handoff. Removing `lens` disables both app routes on restart. The desktop menu and shortcut require a separate opt-in, `ORBIT_LENS_DESKTOP=1`. Leave these settings off for production until verified on the target devices.

## Use the pilot

1. Sign in and open the target workspace. Select **Lens** on its pilot page. On desktop, use **File → Orbit Lens** or the Windows/Linux tray. The global shortcut is off initially. Choose a preset in the Lens window. The app keeps only the shortcut setting on disk.
2. Select up to six excerpts. For a CSV, choose a UTF-8 comma-separated file up to 2 MB with a rectangular shape and enter a range such as `B2:D8`. Only the chosen cells and their range label enter the draft. A CSV may contain up to 10,000 records and 100,000 cells. Each excerpt is bounded to 400 cells and 8,000 characters.
3. The packaged desktop view requests a screen through the system picker where supported. Selecting a local image also works in a browser. Drag or enter coordinates in pixels. Crop the image, cover any sensitive pixels, then add it. The source canvas is released when replaced or dismissed. Removing a selection or editing an excerpt clears previous answers. The draft expires after five minutes and Esc clears it.
4. Choose an Orbi to list supported destinations. This metadata request carries no selected content. Check the account, workspace, provider and model.
5. Optionally expand **Find a workspace source**. Choose a source, type at least two characters and select **Search workspace**. Only the search term, source and destination go to the workspace during search. A search does not invoke AI. Compare the previews and use **Add this excerpt** on the intended record.
6. **Send** rechecks the destination and submits only the displayed selections, question and up to three visible prior exchanges. A draft edited after the answer stays local. A submitted request can incur usage even if the window closes.
7. A first text observation can open the dining review. The user checks the proposed fields before a search. This handoff makes no reservation.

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

The operator can restrict destinations through `ORBIT_MODEL_PROVIDERS`. A disabled provider is excluded from the picker, lookups and reviews, including requests using an older target. The gateway supports this pilot only for a reachable model-backed Orbi with a configured Anthropic, OpenAI or Gemini credential. Automatic mode previews a concrete low-cost model of the chosen connection. No fallback to a different credential or computer brain is attempted. The gateway enforces workspace standing, person limits and Orbi budget. The review uses a restricted instruction set, no agent tools and no memory. It writes normal usage accounting. Model-provider retention still applies to submitted content. Do not send regulated data in this pilot.

A private profile disables remote reviews. Local preview and edits are available without an AI call. No offline AI is included. The browser never receives the desktop framebuffer. Native screen selection depends on the host webview and OS actually offering a picker. A denied picker does not trigger another capture.

## Verification

Run from the repository root with dependencies installed.

```sh
bun test packages/ui/test/lens.test.tsx apps/extension/test apps/desktop/test/site-bridge.test.ts apps/desktop/test/lens-capture.test.ts packages/engine/test/lens.test.ts apps/server/test/lens.test.ts apps/web/test/lens-stream.test.ts --timeout 90000
```

The suite uses synthetic input, a local test database and fake model provider. It checks account and workspace isolation, target changes, a tool-free request, source changes and revocations, ambiguous previews, interrupted responses, crop geometry, CSV boundaries, Chrome restrictions and screen denial or cleanup. It does not establish real model quality or actual desktop capture.

Before rollout, build the Rust shell and exercise the shortcut, denial, focus restoration, mixed-DPI multi-monitor selection and repeated crop deletion on Windows, macOS, X11 and Wayland. Test the full Chrome handoff in a real, isolated signed-in browser. Verify live text and image contract support per provider. Direct queries to external calendars, mail, Slack, GitHub and Linear are outside this pilot. Native OCR, native response streaming and production certification remain open.
