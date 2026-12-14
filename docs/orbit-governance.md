# Governança do piloto

Aplique a migração descrita no [guia de operação](orbit-pilot.md). Em uma instância de teste, adicione `governance` a `ORBIT_PILOT_FEATURES` e inclua os identificadores da coorte em `ORBIT_PILOT_WORKSPACES`. Reinicie o serviço. A tela exige uma sessão de administrador interno. As ações de alteração exigem também permissão de escrita. Um convidado não pode consultar este painel.

## Limites de ativação

- A lista de workspaces afeta as áreas do piloto. Omitir a variável preserva a elegibilidade de todos os workspaces. Uma lista vazia não habilita ninguém. A lista não concede permissão de administrador.
- A configuração de `ORBIT_MODEL_PROVIDERS` vale para **toda a instância**. Confira também as rotinas fora da coorte antes de mudá-la. Omitir mantém as configurações anteriores. Para bloquear o gateway, use `none`. Para restringi-lo, informe os identificadores dos provedores aprovados, separados por vírgula. Vetorização exige a entrada própria `embedding:<id>`. Conectores externos, aplicativos do usuário e tráfego que não passa pelo gateway têm regras próprias.
- `ORBIT_TASK_BUDGET_CENTS` limita o custo estimado de chamadas vinculadas a uma tarefa, em centavos de dólar. O painel mostra o valor reservado que ainda não foi baixado e quantas tarefas têm uma reserva. Antes de liberar uma reserva incerta, confira a cobrança e a execução com o fornecedor. Este painel não libera crédito.
- Os eventos do [monitor](master-monitor.md), o [diretório](scim-pilot.md) e as [mensagens de canais](meeting-pilot.md) têm controles e instalações separados. Nunca cole uma chave de integração na tela ou nos relatórios.

## Conferência com duas sessões

1. Ative também `growth`. Na sessão de um membro, abra um exemplo do catálogo e registre um problema. Na sessão administrativa, atualize Governança e veja o total dos últimos sete dias.
2. Confira o modelo que será retirado. Cancele a revisão e confirme que o catálogo continua igual. Repita a ação e confirme a retirada. A medida impede novas instalações daquele exemplo no workspace. Cópias existentes e links independentes continuam sob suas próprias políticas.
3. Restaure a entrada. Solicite uma nova prévia antes de instalar. A confirmação anterior perde validade, inclusive após a restauração. Se dois administradores tentarem a mesma alteração, o segundo precisa recarregar a versão atual.
4. Confira os totais antes de exportar. O arquivo `Orbit-OTLP.json` inclui apenas contagens positivas de ações permitidas em uma janela móvel de sete dias. A geração fica registrada na auditoria. O arquivo não inclui conteúdo de mensagens, identificadores pessoais ou detalhes de execução. A ação baixa o arquivo no dispositivo e não envia eventos para um coletor externo.
5. Tente acessar os dados com uma conta sem permissão administrativa. O servidor deve negar a solicitação. Retire o workspace da coorte, reinicie o serviço e confirme que as rotas do piloto deixam de estar disponíveis.

O comando `bun scripts/check-pilot.ts service interface` exercita o servidor e os componentes com dados de teste. Uma implantação em outro ambiente exige conferir a configuração efetiva e as permissões desse ambiente.
