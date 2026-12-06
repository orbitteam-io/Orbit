import type { LegalDocument } from "./types";

/**
 * How to delete an Orbit account and what that deletes (`/delete-account` on the Cloud), the page the app stores ask
 * for besides the in-app option. Its periods are the Privacy Policy's (Section 7, "retention"): change both together.
 */
export const accountDeletion: Record<"en" | "pt-BR", LegalDocument> = {
  en: {
    title: "Delete your Orbit account",
    summary: "How to delete your account in the Orbit app, on the web or by email, and what is deleted.",
    updated: "2026-12-04",
    sections: [
      {
        id: "in-the-app",
        heading: "1. In the app",
        blocks: [
          {
            list: [
              "**On the web or the computer app:** open Settings › Your account and choose **Delete account**.",
              "**On the phone app:** open You › Account and tap **Delete account**.",
            ],
          },
          "Orbit shows what will happen first: the workspaces you leave, any workspace that closes because you are its only member, and anything you must do before (such as making someone else an owner). For your security it may ask for a code sent to your email.",
        ],
      },
      {
        id: "by-email",
        heading: "2. Without the app",
        blocks: [
          "If you can't sign in, write to contact@orbitteam.io from the email address of your account and ask us to delete it. We confirm the request with you and delete the account within 30 days.",
        ],
      },
      {
        id: "what-is-deleted",
        heading: "3. What is deleted and what is kept",
        blocks: [
          {
            list: [
              "**Right away:** you are signed out on every device, and nobody in your workspaces can reach you.",
              "**After 7 days:** your account and its data (name, email, photo, sign-ins, settings and notifications) are deleted. Until then you can sign in to restore it. A workspace where you were the only member is deleted with it.",
              "**Backups:** your data leaves our backups within 30 days after that.",
              "**Kept:** messages you posted in shared workspaces stay there without your name, and each workspace's audit log keeps your name and email for as long as the workspace exists. Billing records are kept for as long as tax law requires, and records of abuse as the Privacy Policy describes.",
            ],
          },
          "To delete only one workspace, an owner can delete it in Settings › Your account. The full details are in the Privacy Policy: https://app.orbitteam.io/privacy",
        ],
      },
    ],
  },
  "pt-BR": {
    title: "Excluir sua conta do Orbit",
    summary: "Como excluir sua conta no app do Orbit, na web ou por email, e o que é excluído.",
    courtesy:
      "Esta é uma tradução de cortesia. Se houver diferença em relação à versão em inglês, a versão em inglês prevalece.",
    updated: "2026-12-04",
    sections: [
      {
        id: "in-the-app",
        heading: "1. No app",
        blocks: [
          {
            list: [
              "**Na web ou no app do computador:** abra Configurações › Sua conta e escolha **Apagar conta**.",
              "**No app do celular:** abra Você › Conta e toque em **Apagar conta**.",
            ],
          },
          "O Orbit mostra antes o que vai acontecer: os workspaces de que você sai, um workspace que fecha porque só você está nele e o que precisa fazer antes (como tornar outra pessoa dona). Por segurança, ele pode pedir um código enviado ao seu email.",
        ],
      },
      {
        id: "by-email",
        heading: "2. Sem o app",
        blocks: [
          "Se não conseguir entrar, escreva para contact@orbitteam.io do email da sua conta pedindo a exclusão. Confirmamos o pedido com você e excluímos a conta em até 30 dias.",
        ],
      },
      {
        id: "what-is-deleted",
        heading: "3. O que é excluído e o que fica",
        blocks: [
          {
            list: [
              "**Na hora:** você sai de todos os aparelhos, e ninguém nos seus workspaces consegue mais falar com você.",
              "**Depois de 7 dias:** sua conta e seus dados (nome, email, foto, formas de entrar, configurações e notificações) são excluídos. Até lá, você pode entrar para restaurá-la. Um workspace em que só você estava é excluído junto.",
              "**Backups:** seus dados saem dos nossos backups em até 30 dias depois disso.",
              "**O que fica:** as mensagens que você enviou em workspaces compartilhados continuam lá sem o seu nome, e o registro de auditoria de cada workspace guarda seu nome e email enquanto o workspace existir. Registros de cobrança ficam pelo tempo que a lei fiscal exige, e registros de abuso como descreve a Política de Privacidade.",
            ],
          },
          "Para excluir só um workspace, um dono pode apagá-lo em Configurações › Sua conta. Os detalhes completos estão na Política de Privacidade: https://app.orbitteam.io/privacy",
        ],
      },
    ],
  },
};

/** The page in `locale` where it has one, else in English. */
export function accountDeletionDocument(locale: string): LegalDocument {
  return locale === "pt-BR" ? accountDeletion["pt-BR"] : accountDeletion.en;
}
