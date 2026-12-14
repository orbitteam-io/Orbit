# Orbit Labs

Prévia para desenvolvimento e validação. A execução local mantém dois usuários e um workspace descartáveis. A página oferece nove áreas. São elas [Trabalhar com Orbi](orbit-computer.md), Lens, Reservas, Equipe, Reuniões, Modelos, Uso, Viagens e compras e Governança. O acesso administrativo continua restrito. Os dados de custo iniciais são fictícios. O modelo de teste devolve uma resposta fixa. Não use dados de clientes.

## Como testar no Windows

Com as dependências deste checkout instaladas, abra `Orbit-Labs.cmd`. O inicializador usa Bun e o build local. Em um checkout novo, instale com `bun install --frozen-lockfile` na raiz e compile a interface com Node na pasta `apps/web` usando `node ../../node_modules/vite/bin/vite.js build`. Recompile se mudar a interface. As versões locais de desenvolvimento são Bun 1.4.4 e Node 24.15. O servidor recusa produção e a variável TEST_DATABASE_URL.

A janela exibe dois endereços em 127.0.0.1. O primeiro abre no navegador padrão. Cole o segundo em uma janela privada para assumir o papel de colega. Cada link funciona uma vez. Não compartilhe os links. Se precisar de outra porta, rode `bun scripts/pilot-preview.ts 4399` na raiz. O servidor para em duas horas ou com Ctrl+C. Reiniciar apaga a sessão do teste e cria outros endereços. Apenas as rotas necessárias ao piloto são liberadas. A navegação geral, as notificações em tempo real e os serviços externos ficam fora desta prévia.

### Sem servidor local

As três demonstrações em português funcionam separadamente, com JavaScript habilitado. Abra no navegador os arquivos baixados e use dados fictícios. Não há chamadas a restaurantes, bancos ou fornecedores. Recarregar a aba apaga a sessão. Um arquivo ICS baixado continua no dispositivo. O primeiro exemplo permite alternar entre duas sessões locais para testar a disputa por um horário. O segundo exige nova aprovação após uma alteração de preço e permite consultar o resultado de uma operação interrompida.

Para gerar cópias novas com as dependências de desenvolvimento, use destinos ainda inexistentes.

```sh
bun scripts/dining-offline.ts ../Orbit-Reservas.html
bun scripts/dining-offline.ts ../Orbit-Computer-Use.html --desk
node scripts/commerce-offline/build.mjs ../Orbit-Viagens.html
node scripts/commerce-offline/verify.mjs ../Orbit-Viagens.html
```

### Fontes e mensagens de teste

Na prévia com servidor, busque **Orion** nas mensagens pelo Lens. Confira a fonte e o trecho escolhido. Uma fonte que expirou, mudou ou deixou de ser acessível precisa de nova seleção. A sessão do responsável também inclui mensagens de teste de Slack e Teams. Em **Reuniões**, revise o conteúdo e edite um rascunho. A aprovação termina dentro do Orbit, sem resposta ao canal.

### Uma reserva em equipe

1. No Lens, crie a seleção de texto A com “Jantar de aniversário para seis em São Francisco, sexta por volta das 19h”. Use **Revisar pedido de reserva de A**. Confira cidade, data, hora e pessoas.
2. Consulte os horários. Escolha uma vaga sem depósito, confira os termos e confirme no simulador. Quando o teste de interrupção estiver ligado, consulte o protocolo antes de seguir. Um pedido pendente ainda não é um comprovante.
3. No comprovante, adicione o evento de teste à agenda privada. Isso não dispara um convite. Escolha **Planejar acompanhamento em equipe** e o Orbi de destino. Escreva somente o que os colegas podem ver. Confira e crie o trabalho.
4. Na sessão do colega, abra **Equipe** e selecione o mesmo Orbi. Reabra a aba para atualizar os dados. Assuma o trabalho, ajuste o próximo passo e salve. Confira que o comprovante não aparece no simulador do colega.

### Uma reunião e uma entrega

Importe um TXT, VTT ou SRT fictício. Revise o texto antes de salvar. Gere um briefing separado, com as informações autorizadas. Em **Equipe**, edite uma peça ou conteúdo, marque as partes restritas, revise o texto final e confirme o destinatário interno. A entrega pode ser uma cópia de texto ou uma apresentação editável gerada com os slides autorizados no Orbit. Somente o destinatário aprovado baixa o PPTX entregue. Essa revisão não limpa documentos arbitrários enviados pelo usuário. Alterar o trabalho ou o destinatário exige nova revisão. Chamadas de vídeo e distribuição externa permanecem fora do piloto.

### Modelos e custos

Em **Modelos**, confira um exemplo e os requisitos antes de instalar. A rotina nasce pausada e não herda acessos. Em **Uso**, filtre por período, Orbi e status. A consulta exige permissão para ver consumo e inclui até 200 execuções recentes. O traço representa custo desconhecido. O CSV acompanha os filtros. Serviços externos, assinaturas e chamadas avulsas ficam fora desse cálculo.

## Habilitação controlada e retirada

Em outro ambiente, aplique a migração aditiva `0402_orbit_pilot.sql` pelo processo normal do projeto antes de atualizar a aplicação. Ela cria registros com chave composta por workspace, área e identificador e inclui uma coluna opcional em orbi_copies. Não altere o histórico das migrações. A atualização de registros antigos tem um ensaio dedicado em `packages/db/test/pilot-upgrade.test.ts`.

| Configuração | Efeito |
| --- | --- |
| ORBIT_PILOT_FEATURES | Lista separada por vírgulas. Omitir desabilita as nove áreas. Os módulos são desk (requer team), lens, dining, team, meetings, growth, reports, commerce e governance. |
| ORBIT_PILOT_WORKSPACES | Lista de UUIDs dos workspaces elegíveis. Uma lista explicitamente vazia bloqueia todos. Omitir mantém a elegibilidade geral para os módulos habilitados. |
| ORBIT_MODEL_PROVIDERS | Restringe o gateway da instância inteira. Uma lista vazia ou none bloqueia tudo no gateway. Omitir conserva as opções existentes. |
| scim | Exige ORBIT_SCIM_INSTALLATIONS e identidades já verificadas. Os grupos são para consulta. |
| monitor | Exige ORBIT_MONITOR_INSTALLATIONS para aceitar eventos assinados. A tela administrativa também requer governance. |
| dining-write | Autoriza alterações no simulador quando dining estiver ativo. Não conecta um restaurante. |
| send | Autoriza entrega interna revisada quando team estiver ativo. |
| ingest | Com meetings, exige instalações assinadas em ORBIT_CHANNEL_INSTALLATIONS. Nunca inserir segredos no cliente. |
| ORBIT_LOCAL_PROFILE=private | Recusa consulta remota do Lens e a entrada assinada de canais, o monitor e o provisionamento SCIM. O isolamento do restante da máquina depende da instalação local. |
| ORBIT_LENS_DESKTOP=1 | Habilita as entradas nativas do Lens separadamente. |
| ORBIT_TASK_BUDGET_CENTS | Limite estimado de chamadas de modelo e imagem vinculadas a uma tarefa. Zero bloqueia essas chamadas. Omitir conserva a política anterior. |

Para interromper novos efeitos, retire primeiro dining-write, send, scim, monitor e ingest e reinicie o serviço. Mantenha a leitura de reservas enquanto houver protocolos pendentes. Concilie antes de retirar os outros módulos. Uma chamada com resultado financeiro incerto mantém sua reserva de custo. Confira a cobrança com o provedor antes de liberar saldo. Não apague comprovantes nem a tabela para desativar a interface. Desligar o piloto preserva as alterações comuns de voz, privacidade e validação de links. Para reverter essas alterações, restaure a versão anterior da aplicação, preservando o banco e revisando compatibilidade dos novos modelos antes de reabrir links.

## Verificação reproduzível

Na raiz, em ambiente descartável, execute os comandos abaixo com o build atualizado.

```sh
bun scripts/check-pilot.ts
bun scripts/pilot-preview.ts --check
bun run check:migrations
bun run check:boundaries
bun run check:cycles
```

O primeiro comando isola os grupos em processos diferentes. O segundo verifica a página, o JavaScript compilado, as sessões, as rotas, uma busca simulada e as negativas com requisições internas. Não valida o transporte de rede. Para reexecutar uma parte, use por exemplo `bun scripts/check-pilot.ts navigation service budget`.

O utilitário `bun scripts/pilot-qualification.ts --help` gera uma matriz a partir do catálogo e dos casos de aceite fornecidos. Ele verifica o vínculo dos arquivos com o escopo e o hash. A aprovação funcional ainda depende de revisão humana. O relatório de coortes só processa eventos locais fornecidos pelo operador.

Consulte os guias de [Lens](lens-pilot.md), [reservas](dining-pilot.md), [viagens e compras](commerce-pilot.md), [reuniões e canais](meeting-pilot.md), [governança](orbit-governance.md), [eventos](master-monitor.md), [diretório](scim-pilot.md) e [coortes](pilot-cohorts.md).
