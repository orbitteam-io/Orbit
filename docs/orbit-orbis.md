# Orbit · Entrega em equipe

## Experiência

O fluxo começa em **Trabalhar com Orbi**. Na barra lateral, selecione **Trabalho em equipe**. Também é possível preencher o pedido antes de clicar em **Delegar à equipe** ou escolher **Delegar** em uma resposta. Em todos os casos, o primeiro passo abre um rascunho.

1. Escreva o objetivo comum e selecione entre dois e quatro Orbis disponíveis. Se houver apenas um Orbi, use a conversa individual.
2. Especifique as instruções de cada um. O texto comum será enviado a todos os selecionados. Cada instrução individual vai apenas para o respectivo Orbi. O histórico de cada conversa privada continua valendo para aquele Orbi.
3. Em **Revisar tarefas**, confira as mensagens completas. **Iniciar tarefas** inicia uma execução por conversa. Em um workspace conectado isso pode consumir saldo e acionar ferramentas sob as políticas habituais.
4. Confira a atividade de cada Orbi. Para responder a uma pergunta ou aprovação, abra a conversa indicada. **Parar** atua apenas na execução indicada. Ações anteriores e tarefas independentes não são desfeitas.
5. Abra **Reunir entregas prontas** para compor um documento com as contribuições finalizadas. Novas respostas não substituem o rascunho em edição. Para incorporá-las, guarde suas alterações e refaça a seleção. Baixe o documento em Markdown ou gere um arquivo de texto para o aplicativo Windows. A opção de revisão por outro Orbi prepara uma mensagem que ainda precisa ser enviada.
6. **Preparar documento com histórico** cria uma cópia para revisão. Confira o Orbi de destino, o conteúdo e os campos do trabalho antes de criar. A visibilidade passa a seguir as permissões do quadro da equipe. Os textos em edição são locais à tela e podem ser perdidos ao sair. O seletor de histórico permite reabrir até 20 pedidos registrados.

## Roteiros de referência

- [X1 · Seleção de contexto](https://x.com/bot/status/2131436802481467495) e [post complementar](https://x.com/WillDobrev/status/2131441470674444294). No Lens, adicione duas seleções CSV com o mesmo número de linhas e colunas. A comparação local usa os valores visíveis, alinhados por posição. Se a linha mudou de ordem, corrija a seleção. Confira períodos, chaves e unidades. O painel não presume equivalência semântica. A comparação não exige envio ao modelo. O botão de tarefas reutiliza só o texto A ou o rascunho editado que o usuário escolheu.
- [X2 · Reservas](https://x.com/bot/status/2131832930519711874). No pedido individual, escreva “Jantar para seis em São Francisco na sexta às 19h”. Clique em **Ver mesas · simulação**, confira o pedido e escolha **Buscar mesas**. Compare horários, preços, distância e avaliações. Um clique na comparação localiza o cartão correspondente. Escolher um horário abre a revisão separada. Os estabelecimentos, horários, notas e comprovantes são fictícios. Não há uma reserva confirmada por restaurante.
- [X3 · Trabalho compartilhado](https://x.com/bot/status/2120582957782200586). Na reunião ou em um acompanhamento de jantar, escreva o briefing separado. Confira o texto e escolha **Revisar com os Orbis**. O conteúdo automático da reunião, os convidados e o recibo não são copiados. A autorização para criar o trabalho no quadro continua independente.
- [Escolha do Orbi no atalho](https://x.com/Texas_Twins_Dad/status/2131439564472676585). Em web e desktop, escolha **Lembrar neste workspace** para gravar somente a impressão digital do destino, com chave derivada do servidor, workspace e conta. A preferência é local ao aplicativo e ao dispositivo. Remova em **Esquecer Orbi preferido**. A mudança de destino exige nova escolha e não envia a seleção.
- **Computer use** continua no escopo descrito em [orbit-computer.md](orbit-computer.md). A parada no painel da equipe atua no servidor. A barra local e Ctrl + Shift + F8 controlam o aplicativo Windows.

Os links identificam os roteiros do plano original. Os vídeos não foram reabertos para comparação visual nesta revisão. A lista de 58 itens e os critérios ainda sujeitos a validação acompanham o pacote técnico.

## Execução e limites

Habilite `desk,team` em `ORBIT_PILOT_FEATURES` em um ambiente de teste. Inclua `lens,meetings,dining,dining-write,reports` apenas para os módulos em avaliação. O perfil privado continua sem o painel de delegação. O workspace deve ser elegível e o solicitante precisa ter permissão para atribuir trabalho e conversar com todos os envolvidos. O controle de custos fica sujeito a `reports` e `view_usage`. A estimativa representa o custo registrado no modelo para aquela execução e pode ser parcial. Faturamento de conectores e saldo total devem ser conferidos separadamente.

O índice de pedidos em `orbit_records` guarda identificação, hash do pedido, vínculo do usuário e referências às mensagens. O servidor consulta a autorização novamente ao recuperar as mensagens. Usa uma chave estável por pedido e Orbi, recusa o mesmo pedido com texto alterado e limita novas tentativas a 24 horas. As execuções independentes podem começar em momentos diferentes. Se houver uma falha parcial, use **Repetir o mesmo pedido** antes de sair da tela. O histórico permite conferir as execuções já registradas. Cada resposta é relacionada à sua mensagem de origem e à execução correspondente.

Na prévia do servidor, os agentes usam um modelo de teste. No HTML autônomo os três Orbis organizam o texto por regras locais e os dados da sessão desaparecem ao recarregar. O Lens dessa prévia usa apenas texto, arquivos de imagem e CSV escolhidos no dispositivo. A prévia não aciona ferramentas externas nem solicita acesso ao computador.

Para repetir os testes de desenvolvimento, siga [orbit-pilot.md](orbit-pilot.md). Gere uma nova cópia da experiência local com `bun scripts/dining-offline.ts ../Orbit-Orbis-Lens.html --desk` em um caminho novo.
