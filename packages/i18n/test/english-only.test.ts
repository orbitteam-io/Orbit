import { expect, test } from "bun:test";
import { en } from "../src";
import { helpEn } from "../src/help/pages.en";
import { accountDeletion, legalDocuments } from "../src/legal";

const portuguese =
  /\b(?:você|vocês|não|agente|agentes|engenharia|finanças|pesquisa|produto|suporte|tarefa|trabalho|salvar|cancelar|continuar|voltar|criar|editar|conectar|dados|mensagem|automático|nenhum|nenhuma|preço|margem|usar|sorteado|sortear|permissões|aprovar|recusar)\b/i;

function strings(value: unknown, path = "root"): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => strings(child, `${path}.${key}`));
}

test("English product, help and legal copy contains no Portuguese", () => {
  const copy = [
    ...strings(en, "product"),
    ...strings(helpEn, "help"),
    ...strings(legalDocuments.terms.en, "terms"),
    ...strings(legalDocuments.privacy.en, "privacy"),
    ...strings(accountDeletion.en, "deletion"),
  ];
  expect(copy.filter(([, text]) => portuguese.test(text) && !text.includes("Lei Geral de Proteção de Dados"))).toEqual(
    [],
  );
});
