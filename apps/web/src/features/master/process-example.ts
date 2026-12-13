/** Local, deterministic fixture checks only. Never evaluate user instructions or call an agent. */
export function checkExample(ref: string, example: string, pt: boolean) {
  if (ref === "proposal-v1") {
    const units = /\b(\d+) illustrations\b/i.exec(example);
    const price = /\bUSD (\d+) each\b/i.exec(example);
    if (!units || !price || !/revisions have no agreed price/i.test(example)) return null;
    const total = Number(units[1]) * Number(price[1]);
    if (!Number.isSafeInteger(total) || total <= 0) return null;
    return pt
      ? `Subtotal de US$ ${total}. O preço de revisões precisa de aprovação.`
      : `Subtotal USD ${total}. Revisions need price approval.`;
  }
  if (ref === "campaign-v1") {
    if (
      !/cover is approved/i.test(example) ||
      !/video awaits legal review/i.test(example) ||
      !/no assigned owner/i.test(example)
    )
      return null;
    return pt
      ? "A capa foi aprovada. O vídeo aguarda revisão jurídica e um responsável."
      : "Cover approved. Video held for legal review and assignment.";
  }
  if (ref === "dinner-v1") {
    const request = /for (\d+) on (\d{4}-\d\d-\d\d) at (\d\d:\d\d) in San Francisco/.exec(example);
    if (!request || !example.includes("wheelchair")) return null;
    return [
      request[1],
      request[2],
      request[3],
      "America/Los_Angeles",
      pt
        ? "Acesso para cadeira de rodas. Confirmar hotel e disponibilidade."
        : "Wheelchair access. Confirm the hotel and availability.",
    ].join(" · ");
  }
  return null;
}
