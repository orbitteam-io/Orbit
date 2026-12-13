import { createFileRoute } from "@tanstack/react-router";
import { ReceiveOrbi } from "@/pages/ReceiveOrbi";

export const Route = createFileRoute("/orbi-copy")({ component: ReceiveOrbi });
