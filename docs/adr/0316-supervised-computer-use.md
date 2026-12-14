# 0316. Supervised Computer Use in the workspace

Status: experimental, private pilot.

## Decision

The workspace can request a task for the selected Orbi. Only the native desktop app can confirm access, launch its bundled selector and exchange frames with it. A browser has no input bridge. A one-task grant expires at the end of that session. A remembered grant is scoped to this installation, server, organization and signed-in user. Stop cancels the session. Turn off also removes the remembered grant.

The server verifies membership, pilot access, agent visibility, account ownership, machine availability, provider policy and budget on the signed-in Lens path. Computer Use requires plan billing on both sides of the bridge. The gateway dispatches one structured proposal per frame and accounts for plan usage. No fallback to an API credential is allowed. A plan may still consume quota. Cancellation discards late answers and cannot undo previous input or usage.

The selector owns area selection, input checks, action review and a global stop shortcut. Only known application labels are displayed. To prevent a repeated input after intervening actions, the selector keeps local digests of small target regions and checks prior coordinates for the life of the session. Pointer takeover during typing stops the task. On macOS an Accessibility window identity supplements the foreground process check. The model sees the selected crop, goal and prior operation names. It cannot issue arbitrary keyboard shortcuts, change consent or enable timed mode. Treat the selected area as untrusted. The user must keep secrets and sensitive controls outside it. Model handoff instructions are not a reliable classifier of what a click does. Leave manual review on for any area that could cause a consequential action.

## Consequences

One session runs at a time. Focus changes, stale frames and uncertain clicks can end a session. Limits are 12 model turns and at most ten minutes. Windows, macOS and X11 use separate input adapters. The experimental single-monitor Wayland path uses a per-task desktop portal session for RemoteDesktop and ScreenCast, plus a separate GlobalShortcuts session. Only the portal owner can signal the helper. It checks the AT-SPI active window and requires manual review of each crop and action. Missing dependencies or permissions fail closed. Native compositor verification remains a release gate. See [the pilot guide](../lens-pilot.md) for verification and release gates.
