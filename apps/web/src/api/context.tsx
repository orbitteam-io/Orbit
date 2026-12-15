import { type ApiClient, ApiProvider as SharedApiProvider } from "@cyryx-orbit/client";
import { playAgentReaction } from "@cyryx-orbit/ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export { useApi } from "@cyryx-orbit/client";

/** The shared provider with the web's effects (an agent's face on 👍/👎). */
export function ApiProvider({ client, children }: { client: ApiClient; children: ReactNode }) {
  const { i18n } = useTranslation();
  return (
    <SharedApiProvider locale={i18n.language} client={client} onAgentReaction={playAgentReaction}>
      {children}
    </SharedApiProvider>
  );
}
