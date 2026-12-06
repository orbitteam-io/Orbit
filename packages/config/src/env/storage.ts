import { z } from "zod";
import { flag, optionalText, optionalUrl } from "./kinds";

/* Where the platform keeps files: a folder, an S3-compatible bucket, or Postgres. */

/** An absolute path: `/data/files`, or on Windows (the desktop app's server) `C:\…` or `\\server\share\…`. */
export const absolutePath = () =>
  z
    .string()
    .regex(/^(\/|[A-Za-z]:[\\/]|\\\\)/, "must be an absolute path")
    .optional();

export const storageVars = {
  FILES_DIR: {
    schema: absolutePath(),
    description:
      "An absolute path to a folder on this server's disk where the platform stores files (Drive files, uploads, photos) when no `S3_*` bucket is set. With neither, files go into Postgres. Decide before the first upload: a file stays in the store it was written to.",
    section: "Storage",
    example: "/data/files",
  },
  S3_ENDPOINT: {
    schema: optionalUrl(),
    description:
      "An S3-compatible endpoint for the platform's files (artifacts, uploads), such as a Cloudflare R2 endpoint. It is used once S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are all set.",
    section: "Storage",
    example: "https://<account>.r2.cloudflarestorage.com",
  },
  S3_REGION: {
    schema: z.string().default("auto"),
    description: "The platform bucket's region (`auto` on R2).",
    section: "Storage",
  },
  S3_BUCKET: {
    schema: optionalText(),
    description:
      "The bucket for the platform's files. Every organization gets its own key prefix, and objects stay private.",
    section: "Storage",
  },
  S3_ACCESS_KEY_ID: {
    schema: optionalText(),
    description: "The platform bucket's access key id.",
    section: "Storage",
  },
  S3_SECRET_ACCESS_KEY: {
    schema: optionalText(),
    description: "The platform bucket's secret access key.",
    section: "Storage",
    secret: true,
  },
  S3_PATH_STYLE: {
    schema: flag(false),
    description:
      "Use path-style bucket URLs (`https://endpoint/bucket/key`), as MinIO, Garage and similar stores need. Off: virtual-hosted URLs (`https://bucket.endpoint/key`), as R2 and AWS expect.",
    section: "Storage",
  },
  S3_PRESIGNED_URLS: {
    schema: flag(true),
    description:
      "Let browsers and the apps fetch the platform bucket's files from the bucket itself, through short-lived presigned links the server gives out after its own checks (videos and downloads; previews still pass through the server). Only with an `https` `S3_ENDPOINT`: an `http` one is never linked. Set `false` when browsers can't reach `S3_ENDPOINT` (a bucket on a private network), and the server sends every file itself.",
    section: "Storage",
  },
} as const;

/** A token of at least 32 characters, unset by default. */
export const longToken = (hint = ". Generate one with `openssl rand -base64 48`") =>
  z.string().min(32, `must be at least 32 characters${hint}`).optional();

export const sandboxVars = {
  HOST_COMPUTER_TOKEN: {
    schema: longToken(),
    description:
      "Lets the machine running this server be a computer for its agents: `orbit-runner host` there, with the same token, joins the organizations that the installation's first account created and owns or administers (one computer per organization). Not allowed with `ALLOW_SIGNUP=true` or `MACHINE_PROVISIONING=external`. Unset: off.",
    section: "Sandbox",
    example: "<output of openssl rand -base64 48>",
    secret: true,
  },
  DESKTOP_RELEASES_TOKEN: {
    schema: optionalText(),
    description:
      "A fine-grained GitHub token (contents, read-only) for the repository that publishes the desktop app's and the server's releases. With it the server reads the latest `desktop-v*` release (`/api/desktop/latest`, `/api/desktop/download/...`) and, from the latest `v*` release, the packages that run Orbit without Docker (`/api/native/latest`, `/api/native/download/...`). Unset: those endpoints answer 404.",
    section: "Sandbox",
    secret: true,
  },
  DESKTOP_RELEASES_REPO: {
    schema: z
      .string()
      .regex(/^[\w.-]+\/[\w.-]+$/, "must be owner/repo")
      .default("CyryxLabs/Orbit"),
    description:
      "The GitHub repository (`owner/repo`) whose `desktop-v<version>` releases hold the desktop app and whose `v<version>` releases hold the packages without Docker.",
    section: "Sandbox",
  },
} as const;
