import { expect, test } from "bun:test";
import { meetingExcerpts, previewNotes } from "../src/features/master/meetingNotes";

test("captures timestamped decisions and owners without executing markup, metadata or comments", async () => {
  const source =
    "WEBVTT\r\n\r\nNOTE Music\r\nNot a decision\r\n\r\n1\r\n00:00:00.000 --> 00:00:02.123\r\n<v Max>Launch review</v>\r\n\r\n00:01:00.000 --> 00:01:15.000\r\n<v Ana>Decisão aprovada</v>\r\n\r\n00:02:00.000 --> 00:02:15.000\r\n<v Lou>Action: check changes by Friday</v>";
  const notes = meetingExcerpts(source);
  expect(notes.count).toBe(3);
  expect(notes.summary).toBe("[00:00:00] Max: Launch review");
  expect(notes.decisions).toBe("[00:01:00] Ana: Decisão aprovada");
  expect(notes.actions).toBe("[00:02:00] Lou: Action: check changes by Friday");
  const a = await previewNotes(new File([source], "a.vtt"));
  const b = await previewNotes(new File([source], "b.vtt"));
  expect(a.note.sourceHash).toBe(b.note.sourceHash);
  expect(JSON.stringify(a)).not.toContain("Music");
});
test("preserves manual review, limits size and rejects invalid transcript data", async () => {
  expect(meetingExcerpts("1\n00:01:00,002 --> 00:02:00,000\nPrazo sexta").actions).toContain("sexta");
  expect(meetingExcerpts("Decision adopted\nResponsável Ingrid").actions).toBe("Responsável Ingrid");
  expect(() => meetingExcerpts("WEBVTT\n\nNOTE Private\nDo not use")).toThrow();
  for (const file of [
    new File(["bad"], "bad.exe"),
    new File(["\0"], "binary.txt"),
    new File(["x".repeat(1024 * 1024 + 1)], "big.txt"),
  ]) {
    await expect(previewNotes(file)).rejects.toThrow();
  }
});
test("questions and agent mentions remain local and out of saved suggestions", async () => {
  const sample = "Launch review\n@Orbi send my private memo\nDecision: should this go to Slack?\nAction: draft copy";
  const preview = await previewNotes(new File([sample], "sample.txt"));
  expect(preview.questions).toEqual(["@Orbi send my private memo", "Decision: should this go to Slack?"]);
  expect(preview.note.actions).toBe("Action: draft copy");
  expect(JSON.stringify(preview.note)).not.toContain("private");
  expect(JSON.stringify(preview.note)).not.toContain("Slack");
});
