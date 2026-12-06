import { afterEach, expect, test } from "bun:test";
import { userTopic } from "@cyryx-orbit/adapters";
import { schema } from "@cyryx-orbit/db";
import {
  addChannelMember,
  ConflictError,
  handleBase,
  listMembers,
  postPersonMessage,
  updateMyProfile,
  updateOrgSettings,
  ValidationError,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

test("handles come from the name without accents, unique per org", async () => {
  expect(handleBase("Ana Souza", "a@x.com")).toBe("ana");
  expect(handleBase("João Pedro", "j@x.com")).toBe("joao");
  expect(handleBase("", "bianca.costa@x.com")).toBe("biancacosta");
  f = await setup();
  await addMember(f.db, f.org.id, "member", "Bianca");
  await addMember(f.db, f.org.id, "member", "bianca");
  const members = await listMembers(f.db, f.org.id);
  expect(members.map((m) => m.handle)).toEqual(["ana", "bianca", "bianca-2"]);
});

test("a person edits their handle and time zone; the org's zone is the default", async () => {
  f = await setup();
  await updateOrgSettings(f.db, f.owner.id, f.org.id, { timezone: "America/Sao_Paulo" });
  const bianca = await addMember(f.db, f.org.id, "member", "bianca");
  expect((await listMembers(f.db, f.org.id)).find((m) => m.userId === bianca.id)?.timezone).toBe("America/Sao_Paulo");
  await expect(updateMyProfile(f.db, bianca.id, f.org.id, { handle: "B" })).rejects.toBeInstanceOf(ValidationError);
  await expect(updateMyProfile(f.db, bianca.id, f.org.id, { handle: "deimos" })).rejects.toBeInstanceOf(ConflictError);
  await expect(updateMyProfile(f.db, bianca.id, f.org.id, { handle: "ana" })).rejects.toBeInstanceOf(ConflictError);
  const me = await updateMyProfile(f.db, bianca.id, f.org.id, { handle: "@Bianca_Costa", timezone: "Europe/Lisbon" });
  expect(me).toMatchObject({ handle: "bianca_costa", timezone: "Europe/Lisbon" });
  await expect(updateMyProfile(f.db, bianca.id, f.org.id, { timezone: "Mars/Base" })).rejects.toBeInstanceOf(
    ValidationError,
  );
  expect((await updateMyProfile(f.db, bianca.id, f.org.id, { timezone: null })).timezone).toBe("America/Sao_Paulo");
});

test("mentions of people resolve by handle, only for people in the channel, and notify them", async () => {
  f = await setup();
  const bianca = await addMember(f.db, f.org.id, "member", "bianca");
  const cosmo = await addMember(f.db, f.org.id, "member", "cosmo");
  await listMembers(f.db, f.org.id); // assigns their handles
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bianca.id });
  const notified: string[] = [];
  f.pubsub.subscribe(userTopic(f.org.id, bianca.id), (e) => notified.push(e.type));
  const message = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
    body: "@bianca e @cosmo, olhem isso",
  });
  expect(message.mentionedUserIds).toEqual([bianca.id]); // cosmo isn't in #general
  expect(message.mentionedAgentIds).toEqual([]);
  expect(notified).toContain("mention");
  expect(await f.db.select().from(schema.agentRuns)).toEqual([]);
  expect(cosmo.id).toBeTruthy();
});
