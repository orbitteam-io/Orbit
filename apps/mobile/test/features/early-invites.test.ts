import { expect, test } from "bun:test";
import { offersInvites } from "../../src/features/me/logic";

test("Invite people shows only where the server gives each person invitations", () => {
  const server = { socialProviders: { google: false, github: false }, signupOpen: false, firstRun: false };
  expect(offersInvites(undefined)).toBe(false);
  expect(offersInvites(server)).toBe(false);
  expect(offersInvites({ ...server, memberInvites: 0 })).toBe(false);
  expect(offersInvites({ ...server, memberInvites: 5 })).toBe(true);
});
