import { MCP_GUIDES, type McpGuide, mcpGuide } from "@cyryx-orbit/adapters/mcp-guides";
import { Field, Select } from "@cyryx-orbit/ui";
import { useTranslation } from "react-i18next";

const instructions = {
  fabric: {
    en: "Read Power BI reports and semantic models. Register Orbit’s redirect URI in a single-tenant Entra app with delegated Item.Read.All and Item.Execute.All permissions.",
    pt: "Consulte relatórios e modelos semânticos do Power BI. Cadastre a URL de retorno do Orbit em um app Entra de locatário único com as permissões delegadas Item.Read.All e Item.Execute.All.",
  },
  bigquery: {
    en: "Enable BigQuery and grant MCP Tool User. Register Orbit’s redirect URI in a Google OAuth web client. Queries need job and data access and may incur Google Cloud charges.",
    pt: "Ative o BigQuery e conceda o papel MCP Tool User. Cadastre a URL de retorno do Orbit em um cliente OAuth Web do Google. Consultas exigem acesso a jobs e dados e podem gerar custos no Google Cloud.",
  },
  workiq: {
    en: "Enable Work IQ in Microsoft 365. Start with delegated WorkIQ.Read in Entra. This preview can access data beyond SharePoint. Review tenant policies and usage charges.",
    pt: "Ative o Work IQ no Microsoft 365. Comece com a permissão delegada WorkIQ.Read no Entra. Esta prévia pode acessar dados além do SharePoint. Revise as políticas da organização e os custos de uso.",
  },
  vanta: {
    en: "Choose your Vanta account’s region. This beta uses OAuth and your existing permissions. Check the application and redirect address before granting access.",
    pt: "Escolha a região da sua conta Vanta. Esta versão beta usa OAuth e as permissões da sua conta. Confira o aplicativo e a URL de retorno antes de autorizar.",
  },
};

/** Only fills out the custom server form. Selecting a region must never initiate discovery or sign-in. */
export function McpServerGuide({
  guide,
  onChoose,
  admin,
}: {
  guide?: McpGuide;
  onChoose: (guide?: McpGuide) => void;
  admin: boolean;
}) {
  const { t, i18n } = useTranslation();
  const pt = i18n.language.startsWith("pt");
  const manual = pt ? "Outro endereço" : "Other address";
  return (
    <>
      <Field label={pt ? "Endereços oficiais (opcional)" : "Official addresses (optional)"} id="cflow-guide">
        <Select
          value={guide?.url ?? ""}
          onValueChange={(address) => onChoose(mcpGuide(address))}
          options={[{ label: manual, value: "" }, ...MCP_GUIDES.map(({ url, label }) => ({ value: url, label }))]}
        />
      </Field>
      {guide && (
        <p className="small muted" role="status">
          {instructions[guide.service][pt ? "pt" : "en"]}{" "}
          {guide.service !== "vanta" &&
            (admin
              ? pt
                ? `Para configurar, abra “${t("connectFlow.ownClient.title")}” abaixo. `
                : `To set up, open “${t("connectFlow.ownClient.title")}” below. `
              : t("connectFlow.ownClient.askAdmin"))}{" "}
          <a href={guide.docs} target="_blank" rel="noreferrer">
            {pt ? "Ver requisitos" : "View requirements"}
          </a>
        </p>
      )}
    </>
  );
}
