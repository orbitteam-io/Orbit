// These proper names stay the same in all locales. Keep the short and full
// forms consistent in navigation, device names and accessible labels.
const app = "Orbit";
const lens = "Lens";
const charm = "Charm";

export const productNames = {
  app,
  orbi: "Orbi",
  labs: `${app} Labs`,
  lens,
  lensFull: `${app} ${lens}`,
  charm,
  charmFull: `${app} ${charm}`,
} as const;
