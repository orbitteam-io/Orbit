import type { CrmContact } from "@cyryx-orbit/client";
import { Button, Card, CardHeader, Field, Input, Select } from "@cyryx-orbit/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { useDirectory } from "@/hooks/useDirectory";
import { useOrg } from "./org-context";

export function SharedCrm() {
  const { org } = useOrg();
  const api = useApi();
  const { t } = useTranslation();
  const agents = useDirectory(org.id).agents;
  const [rows, setRows] = useState<CrmContact[]>();
  const [filter, setFilter] = useState("all");
  const [draft, edit] = useState<CrmContact>();
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const matches = rows?.filter((row) => filter === "all" || row.agentIds.includes(filter));
  function open(row: CrmContact) {
    setTags(row.tags.join(", "));
    edit(row);
    setError("");
  }
  async function sync(input?: CrmContact) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (input) {
        const saved = await api.orgs.saveContact(org.id, {
          ...input,
          tags: [
            ...new Set(
              tags
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean),
            ),
          ],
        });
        setRows((old) => [saved, ...(old ?? []).filter((r) => r.id !== saved.id)]);
        edit(undefined);
        setFilter("all");
      } else setRows(await api.orgs.crm(org.id));
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 401 || status === 403 || status === 404) {
        setRows(undefined);
        edit(undefined);
        setTags("");
      }
      setError(t(status === 409 ? "crm.conflict" : "crm.error"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card aria-labelledby="shared-crm">
      <CardHeader id="shared-crm" icon="chart" title={t("crm.title")} />
      <p className="page__note">{t("crm.info")}</p>
      {error && <p role="alert">{error}</p>}
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.name.trim() && draft.agentIds.length) void sync(draft);
          }}
        >
          <fieldset disabled={busy} style={{ border: 0, display: "grid", gap: 12, minWidth: 0 }}>
            <Field label={t("crm.name")}>
              <Input
                required
                maxLength={160}
                value={draft.name}
                onChange={(e) => edit({ ...draft, name: e.target.value })}
              />
            </Field>
            <Field label={t("crm.status")}>
              <Select
                aria-label={t("crm.status")}
                value={draft.status}
                options={["lead", "active", "closed"].map((value) => ({
                  value,
                  label: t(`crm.${value}` as "crm.lead"),
                }))}
                onValueChange={(status) => edit({ ...draft, status: status as CrmContact["status"] })}
              />
            </Field>
            <Field label={t("crm.tags")}>
              <Input value={tags} onChange={(e) => setTags(e.target.value)} />
            </Field>
            <Field label={t("crm.plan")}>
              <Input maxLength={100} value={draft.plan} onChange={(e) => edit({ ...draft, plan: e.target.value })} />
            </Field>
            <Field label={t("crm.payment")}>
              <Select
                aria-label={t("crm.payment")}
                value={draft.payment}
                options={["pending", "paid", "overdue"].map((value) => ({
                  value,
                  label: t(`crm.${value}` as "crm.pending"),
                }))}
                onValueChange={(payment) => edit({ ...draft, payment: payment as CrmContact["payment"] })}
              />
            </Field>
            <fieldset>
              <legend>{t("crm.agents")}</legend>
              {agents.map((a) => (
                <label key={a.id}>
                  <input
                    type="checkbox"
                    checked={draft.agentIds.includes(a.id)}
                    onChange={(e) =>
                      edit({
                        ...draft,
                        agentIds: e.target.checked
                          ? [...draft.agentIds, a.id]
                          : draft.agentIds.filter((id) => id !== a.id),
                      })
                    }
                  />
                  {a.name}{" "}
                </label>
              ))}
            </fieldset>
            <div className="ac-acts">
              <Button type="submit" variant="primary" disabled={busy || !draft.name.trim() || !draft.agentIds.length}>
                {t("crm.save")}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  edit(undefined);
                  setError("");
                }}
              >
                {t("crm.cancel")}
              </Button>
            </div>
          </fieldset>
        </form>
      ) : (
        <>
          <div className="ac-acts">
            <Button disabled={busy} onClick={() => void sync()}>
              {t("crm.refresh")}
            </Button>
            {rows && (
              <Button
                disabled={busy}
                onClick={() =>
                  open({
                    id: crypto.randomUUID(),
                    version: 0,
                    name: "",
                    status: "lead",
                    tags: [],
                    plan: "",
                    payment: "pending",
                    agentIds: filter === "all" ? [] : [filter],
                  })
                }
              >
                {t("crm.add")}
              </Button>
            )}
          </div>
          {rows && (
            <Select
              aria-label={t("crm.agents")}
              value={filter}
              onValueChange={setFilter}
              options={[{ value: "all", label: t("crm.all") }, ...agents.map((a) => ({ value: a.id, label: a.name }))]}
            />
          )}
          {matches?.length === 0 && <p>{t("crm.empty")}</p>}
          {matches?.map((row) => (
            <div key={row.id} style={{ overflowWrap: "anywhere" }}>
              <Button disabled={busy} onClick={() => open(row)}>
                {row.name}
              </Button>
              <p>
                {[
                  t(`crm.${row.status}`),
                  row.plan,
                  t(`crm.${row.payment}`),
                  row.tags.join(", "),
                  agents
                    .filter((a) => row.agentIds.includes(a.id))
                    .map((a) => a.name)
                    .join(", "),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          ))}
        </>
      )}
    </Card>
  );
}
