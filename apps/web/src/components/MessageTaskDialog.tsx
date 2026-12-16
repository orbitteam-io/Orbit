import { keys, type Message } from "@cyryx-orbit/client";
import { Button, Dialog, DialogBody, DialogFooter } from "@cyryx-orbit/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { useOrg } from "./org-context";
import "./message-task.css";

/** The native task route derives both the message body and its audience on the server. */
export function MessageTaskDialog({
  message,
  visibility,
  onClose,
}: {
  message: Message;
  visibility: "public" | "private";
  onClose: () => void;
}) {
  const { org } = useOrg();
  const api = useApi();
  const { i18n } = useTranslation();
  const t = (en: string, pt: string) => (i18n.language.startsWith("pt") ? pt : en);
  const navigate = useNavigate();
  const client = useQueryClient();
  const [title, edit] = useState(message.body.trim().split("\n")[0]?.slice(0, 120) ?? "");
  const [failed, warn] = useState(false);
  const [pending, setPending] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function create() {
    if (active.current || !title.trim()) return;
    const c = new AbortController();
    active.current = c;
    warn(false);
    setPending(true);
    try {
      const task = await api.issues.fromMessage(org.id, message.id, { title: title.trim() });
      void client.invalidateQueries({ queryKey: keys.issues(org.id) });
      if (c.signal.aborted) return;
      onClose();
      void navigate({ to: "/org/$orgId/issues/$number", params: { orgId: org.id, number: String(task.number) } });
    } catch {
      if (!c.signal.aborted) {
        active.current = null;
        warn(true);
        setPending(false);
      }
    }
  }
  const cancel = t("Cancel", "Cancelar");
  const createLabel = t("Create task", "Criar tarefa");
  return (
    <Dialog
      open
      width={490}
      title={createLabel}
      closeLabel={cancel}
      onOpenChange={(value) => {
        if (!value && !pending) onClose();
      }}
    >
      <DialogBody>
        <div className="message-task">
          <label>
            {t("Task title", "Título da tarefa")}
            <input
              disabled={pending}
              maxLength={300}
              value={title}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void create();
                }
              }}
            />
          </label>
          <div>
            <strong>{t("From this message", "A partir desta mensagem")}</strong>
            <blockquote dir="auto">{message.body}</blockquote>
          </div>
          <p>
            {visibility === "private"
              ? t(
                  "Channel members and workspace administrators can see this task, including the message and linked files.",
                  "Membros do canal e administradores do workspace poderão ver a tarefa, incluindo a mensagem e os arquivos vinculados.",
                )
              : t(
                  "Everyone in the workspace can see this task, including the message and linked files.",
                  "Todos no workspace poderão ver a tarefa, incluindo a mensagem e os arquivos vinculados.",
                )}
          </p>
          {failed && (
            <p role="alert">
              {t(
                "Could not confirm creation. Check your tasks and access before retrying.",
                "Não foi possível confirmar a criação. Confira as tarefas e seu acesso antes de tentar novamente.",
              )}
            </p>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={pending} onClick={onClose}>
          {cancel}
        </Button>
        <Button variant="primary" disabled={pending || !title.trim()} onClick={() => void create()}>
          {pending ? t("Creating…", "Criando…") : createLabel}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
