import { createHash, randomBytes } from "node:crypto";
import { and, type Database, desc, eq, gt, schema } from "@cyryx-orbit/db";
import { reportDocument } from "@cyryx-orbit/ui/widgets/spec";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { redactCredentials } from "../tool-detail";
import { dashboardRights, requireDashboard, requireWidget } from "./access";
import { getDashboard } from "./service";
import type { DashboardDeps } from "./types";

const { reportComments: comments, reportPublications: publications, users, dashboardWidgets: widgets } = schema;
const hash = (input: string) => createHash("sha256").update(input).digest("hex");
const scope = (orgId: string, boardId: string) =>
  and(eq(publications.orgId, orgId), eq(publications.dashboardId, boardId));

export async function reportState(db: Database, userId: string, orgId: string, boardId: string) {
  const { board, viewer } = await requireDashboard(db, userId, orgId, boardId, "see");
  const canPublish = board.kind === "board" && dashboardRights(board, viewer).manage && viewer.mayPublish;
  const notes = await db
    .select({
      id: comments.id,
      widgetId: comments.widgetId,
      author: users.name,
      authorId: comments.authorId,
      body: comments.body,
      excerpt: comments.excerpt,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.authorId))
    .innerJoin(
      widgets,
      and(
        eq(widgets.id, comments.widgetId),
        eq(widgets.orgId, orgId),
        eq(widgets.dashboardId, boardId),
        eq(widgets.draft, false),
      ),
    )
    .where(and(eq(comments.orgId, orgId), eq(comments.dashboardId, boardId)))
    .orderBy(desc(comments.createdAt))
    .limit(200);
  const [live] = canPublish
    ? await db
        .select({ expiresAt: publications.expiresAt })
        .from(publications)
        .where(and(scope(orgId, boardId), gt(publications.expiresAt, new Date())))
    : [];
  return {
    canPublish,
    canComment: viewer.mayPublish,
    expiresAt: live?.expiresAt.toISOString() ?? null,
    comments: notes.map(({ authorId, ...n }) => ({
      ...n,
      mine: authorId === userId,
      createdAt: n.createdAt.toISOString(),
    })),
  };
}

function includesQuote(value: unknown, excerpt: string): boolean {
  if (typeof value === "string" || typeof value === "number") return String(value).includes(excerpt);
  return !!value && typeof value === "object" && Object.values(value).some((v) => includesQuote(v, excerpt));
}

export async function commentOnReport(
  db: Database,
  userId: string,
  orgId: string,
  boardId: string,
  input: { widgetId: string; body: string; excerpt: string },
) {
  const { widget, viewer } = await requireWidget(db, userId, orgId, input.widgetId, "see");
  if (widget.dashboardId !== boardId || widget.draft) throw new NotFoundError();
  if (!viewer.mayPublish) throw new ForbiddenError();
  const text = input.body.trim(),
    excerpt = input.excerpt.trim();
  if (
    !text ||
    text.length > 2000 ||
    excerpt.length > 240 ||
    (text + excerpt).includes("\0") ||
    /[\uD800-\uDFFF]/u.test(text + excerpt)
  )
    throw new ValidationError("Invalid report comment");
  if (excerpt && !includesQuote([widget.title, widget.spec], excerpt))
    throw new ConflictError("The selection changed. Select the text again.");
  await db
    .insert(comments)
    .values({ orgId, dashboardId: boardId, widgetId: input.widgetId, authorId: userId, body: text, excerpt });
}

export async function removeReportComment(db: Database, userId: string, orgId: string, boardId: string, id: string) {
  const { board, viewer } = await requireDashboard(db, userId, orgId, boardId, "see");
  const [removed] = await db
    .delete(comments)
    .where(
      and(
        eq(comments.id, id),
        eq(comments.orgId, orgId),
        eq(comments.dashboardId, boardId),
        dashboardRights(board, viewer).manage ? undefined : eq(comments.authorId, userId),
      ),
    )
    .returning({ id: comments.id });
  if (!removed) throw new NotFoundError();
}

async function publisher(db: Database, userId: string, orgId: string, boardId: string) {
  const { board, viewer } = await requireDashboard(db, userId, orgId, boardId, "manage");
  if (board.kind !== "board" || !viewer.mayPublish) throw new ForbiddenError();
}

export async function previewReport(deps: DashboardDeps, userId: string, orgId: string, boardId: string) {
  await publisher(deps.db, userId, orgId, boardId);
  const board = await getDashboard(deps, userId, orgId, boardId);
  if (!board.widgets.some((w) => w.spec)) throw new ValidationError("No report data");
  const html = reportDocument(
    board.title,
    board.about,
    board.widgets.slice().sort((a, b) => a.layout.position - b.layout.position),
  );
  if (html.length > 1_000_000) throw new ValidationError("Report too large");
  if (redactCredentials(html) !== html) throw new ValidationError("Remove possible credentials before publishing");
  return { html, digest: hash(html) };
}

export async function publishReport(
  deps: DashboardDeps,
  userId: string,
  orgId: string,
  boardId: string,
  input: { password: string; days: number; digest: string },
) {
  if (
    !Number.isInteger(input.days) ||
    input.days < 1 ||
    input.days > 30 ||
    input.password.trim().length < 12 ||
    input.password.length > 128
  )
    throw new ValidationError("Invalid password or expiry");
  const { html, digest } = await previewReport(deps, userId, orgId, boardId);
  if (input.digest !== digest) throw new ConflictError("Review the updated report before sharing");
  const token = randomBytes(32).toString("hex");
  const passwordHash = await Bun.password.hash(input.password, {
    algorithm: "argon2id",
    memoryCost: 19456,
    timeCost: 2,
  });
  const expiresAt = new Date(Date.now() + input.days * 86_400_000);
  const fields = { orgId, publisherId: userId, html, passwordHash, tokenHash: hash(token), expiresAt };
  await deps.db
    .insert(publications)
    .values({ ...fields, dashboardId: boardId })
    .onConflictDoUpdate({ target: publications.dashboardId, set: fields });
  return { token, expiresAt: expiresAt.toISOString() };
}

export async function revokeReport(db: Database, userId: string, orgId: string, boardId: string) {
  await requireDashboard(db, userId, orgId, boardId, "manage");
  await db.delete(publications).where(scope(orgId, boardId));
}

export async function unlockReport(db: Database, token: string, password: string) {
  if (!/^[0-9a-f]{64}$/.test(token) || password.length > 128 || password.length < 12) return null;
  const current = and(eq(publications.tokenHash, hash(token)), gt(publications.expiresAt, new Date()));
  const [row] = await db
    .select({
      user: publications.publisherId,
      board: publications.dashboardId,
      org: publications.orgId,
      password: publications.passwordHash,
    })
    .from(publications)
    .where(current);
  if (!row || !(await Bun.password.verify(password, row.password))) return null;
  try {
    await publisher(db, row.user, row.org, row.board);
  } catch (e) {
    if (e instanceof ForbiddenError || e instanceof NotFoundError) return null;
    throw e;
  }
  const [snapshot] = await db
    .select({ html: publications.html })
    .from(publications)
    .where(and(scope(row.org, row.board), current, gt(publications.expiresAt, new Date())));
  return snapshot?.html ?? null;
}
