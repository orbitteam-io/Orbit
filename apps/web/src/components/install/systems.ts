import type { Platform } from "@cyryx-orbit/client/lib/machines";

/**
 * The systems the desktop app installs on, apart from the install guide's drawings: the download route reads its
 * `?system=` with these alone, so the guide and its scenes load with the page, never before the first screen.
 */
export type InstallSystem = Platform;
export const INSTALL_SYSTEMS: InstallSystem[] = ["mac", "windows", "linux"];

export function systemOfParam(value: unknown): InstallSystem | undefined {
  return INSTALL_SYSTEMS.find((s) => s === value);
}
