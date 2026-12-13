import type { SkillDraft } from "@cyryx-orbit/client";

export type SkillFile = Omit<SkillDraft, "apps">;

// Mirrors POST /skills/drafted, with the 60-character display name kept by saveDraftedSkill.
export const skillFileLimits = { title: 60, description: 1024, body: 200_000 };

/**
 * A standalone SKILL.md, as exported by the Chrome extension. Read only the text the person
 * can review. Bundles and extra front matter belong to the ZIP installer, which preserves them.
 * Keep the YAML parser off the initial page load.
 */
export async function readSkillFile(
  file: Pick<File, "name" | "size" | "text">,
): Promise<SkillFile | "invalid" | "large" | "metadata" | "unreadable"> {
  if (!/\.md$/i.test(file.name)) return "invalid";
  if (file.size > 1_000_000) return "large";
  try {
    const { frontmatter } = await import("@cyryx-orbit/client/lib/import/shared");
    const parsed = frontmatter(await file.text());
    if (!parsed?.body || parsed.body.includes("\0")) return "invalid";
    const { name, description } = parsed.data;
    if (typeof name !== "string" || name.length > 64 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return "invalid";
    if (typeof description !== "string" || !description.trim() || description.includes("\0")) return "invalid";
    if (description.length > skillFileLimits.description || parsed.body.length > skillFileLimits.body) return "large";
    if (Object.keys(parsed.data).some((key) => key !== "name" && key !== "description")) return "metadata";
    const title = description.trim().replace(/\s+/g, " ");
    return {
      name,
      title: title.length <= skillFileLimits.title ? title : name.replaceAll("-", " ").slice(0, skillFileLimits.title),
      summary: "",
      icon: "globe",
      description: description.trim(),
      body: parsed.body,
    };
  } catch {
    return "unreadable";
  }
}
