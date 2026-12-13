import { holdsKey, scrubSecrets } from "@cyryx-orbit/client/lib/import/shared";

export const COPY_LIMITS = { name: 80, role: 120, instructions: 6000 };

export function copyLabels(language: string) {
  return language.startsWith("pt")
    ? {
        title: "Compartilhar uma cópia",
        summary: "Crie um link para outra pessoa usar uma versão independente deste Orbi.",
        open: "Gerenciar link",
        loading: "Verificando o link…",
        privacy: "Qualquer pessoa com o link pode ver e copiar o nome, a função e as instruções abaixo por 30 dias.",
        excluded:
          "A cópia não inclui conversas, memórias, arquivos, habilidades, agenda, conexões ou acesso à sua conta.",
        active: "Link ativo",
        expires: "Expira em",
        rotate: "Um novo link substitui o atual. Você só vê o endereço no momento da criação.",
        name: "Nome da cópia",
        role: "Função (opcional)",
        instructions: "Instruções da cópia",
        placeholder: "Descreva a tarefa com exemplos fictícios.",
        load: "Usar instruções salvas",
        redacted: "Ocultamos possíveis credenciais. Confira se ainda há dados privados.",
        reviewed: "Revisei os três campos e confirmo que podem ser públicos.",
        privateData: "Remova e-mails, @menções, links e credenciais antes de compartilhar.",
        hidden: "Remova caracteres invisíveis ou quebras de linha indevidas.",
        tooLong: "Reduza o texto para até",
        chars: "caracteres.",
        publish: "Criar link",
        replace: "Substituir link",
        ready: "Link criado",
        saveNow: "Copie agora. O endereço não será exibido de novo.",
        link: "Link da cópia",
        copy: "Copiar link",
        copied: "Link copiado",
        manualCopy: "Selecione o endereço acima e copie manualmente.",
        revoke: "Revogar link",
        confirm: "Revogar este link?",
        consequences: "Ninguém poderá usar o link de novo. As cópias já criadas continuarão disponíveis.",
        revoked: "Link revogado",
        keep: "Manter link",
        loadError: "Não foi possível verificar se já há um link.",
        publishError:
          "Não foi possível confirmar a publicação. Revise o conteúdo e verifique o link antes de tentar de novo.",
        revokeError: "Não foi possível confirmar a revogação. Verifique o status do link.",
        retry: "Verificar de novo",
      }
    : {
        title: "Share a copy",
        summary: "Create a link so someone else can use an independent copy of this Orbi.",
        open: "Manage link",
        loading: "Checking the link…",
        privacy: "Anyone with the link can view and copy the name, role and instructions below for 30 days.",
        excluded:
          "The copy excludes conversations, memories, files, skills, schedules, connections and account access.",
        active: "Active link",
        expires: "Expires",
        rotate: "A new link replaces the current one. You only see the address when you create it.",
        name: "Copy name",
        role: "Role (optional)",
        instructions: "Copy instructions",
        placeholder: "Describe the task with fictional examples.",
        load: "Use saved instructions",
        redacted: "We hid possible credentials. Check for any remaining private data.",
        reviewed: "I reviewed all three fields and confirm they can be public.",
        privateData: "Remove email addresses, @mentions, links and credentials before sharing.",
        hidden: "Remove invisible characters or unexpected line breaks.",
        tooLong: "Shorten the text to at most",
        chars: "characters.",
        publish: "Create link",
        replace: "Replace link",
        ready: "Link created",
        saveNow: "Copy it now. The address won’t be shown again.",
        link: "Copy link address",
        copy: "Copy link",
        copied: "Link copied",
        manualCopy: "Select the address above and copy it manually.",
        revoke: "Revoke link",
        confirm: "Revoke this link?",
        consequences: "Nobody will be able to use the link again. Existing copies will remain available.",
        revoked: "Link revoked",
        keep: "Keep link",
        loadError: "We couldn’t check for an existing link.",
        publishError: "We couldn’t confirm publication. Review the content and check the link before trying again.",
        revokeError: "We couldn’t confirm revocation. Check the link status.",
        retry: "Check again",
      };
}

// Point to the affected field without echoing private content. The server checks every field independently.
export function copyFieldError(field: keyof typeof COPY_LIMITS, value: string, labels: ReturnType<typeof copyLabels>) {
  const max = COPY_LIMITS[field];
  if (value.length > max) return `${labels.tooLong} ${max} ${labels.chars}`;
  const visible = field === "instructions" ? value.replace(/[\r\n\t]/g, "") : value;
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(visible)) return labels.hidden;
  if (
    /https?:\/\/|www\.|@\S+|bearer\s+\S+/i.test(value) ||
    /(?:password|senha|passwd|secret|api[_ -]?key|token|(?:\b|_)key)["']?\s*[:=]/i.test(value) ||
    holdsKey(value) ||
    scrubSecrets(value).redacted
  )
    return labels.privateData;
}
