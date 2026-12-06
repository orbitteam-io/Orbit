/**
 * The setup's pure logic, with no disk, Docker or terminal access (cli.ts does those). Each concern lives in its own
 * module under ./setup; this file is the single import point the command line and the tests use.
 */
export * from "./setup/answers";
export * from "./setup/basics";
export * from "./setup/computer";
export * from "./setup/computer-service";
export * from "./setup/docker";
export * from "./setup/ending";
export * from "./setup/env-file";
export * from "./setup/gyro";
export * from "./setup/options";
export * from "./setup/requirements";
export * from "./setup/ssh";
export * from "./setup/tailscale";
export * from "./setup/telemetry";
export * from "./setup/way-in";
