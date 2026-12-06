import { createFileRoute } from "@tanstack/react-router";
import { ChromeConnectedPage } from "@/pages/ChromeConnectPage";

/** The extension reads the one-time code from this page's address (ADR 0277 §2). */
export const Route = createFileRoute("/chrome/connected")({ component: ChromeConnectedPage });
