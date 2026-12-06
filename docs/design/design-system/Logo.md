# Logo

A marca é **orbit**. O logo é o símbolo (um planeta sólido, o anel afilado que passa por trás e pela frente dele e o satélite sobre o anel) colado à palavra "orbit" em Geist 560, com 0.22em entre os dois. O pingo do "i" é o satélite: um ponto redondo no vermelho de sinal. O planeta leva a tinta (`ink`); o anel e o satélite levam o vermelho de sinal (`signal`), que no resto do produto só aparece quando algo precisa de uma pessoa.

Controle o tamanho por `font-size`. Versão de uma cor: `ac-logo--mono` (planeta, anel e satélite na cor do texto). Abaixo de 18px use só o símbolo (`LogoMark`). Onde o fundo não é nosso (aba do navegador, tela inicial do celular, notificações), o símbolo vai sobre um quadrado arredondado em grafite, com o planeta em osso.

Os arquivos saem do código, nunca à mão: `packages/ui/src/components/Logo.tsx` (app), `packages/ui/scripts/orbit-mark.mjs` e `favicon.mjs` (SVGs), `packages/ui/scripts/app-icons.mjs` (ícones e favicons) e `docs/design/brand/render.mjs` (capa de compartilhamento e logos de e-mail).
