# Reserva de mesa no Orbit Labs

## Cobertura e controles

O único adaptador disponível é `orbit-simulator`. As filiais, horários, distâncias, posições no mapa, avaliações, titular e protocolos são fictícios. O cenário fica em São Francisco, no fuso `America/Los_Angeles`. A agenda do Orbit pode receber eventos privados quando o usuário escolher essa opção. Nenhuma mensagem, cobrança ou reserva sai do sistema.

| Configuração | Comportamento |
| --- | --- |
| Sem `dining` | Rotas de reserva indisponíveis |
| `dining` | Verificar horários, consultar comprovantes próprios, liberar seleção e reconciliar protocolos anteriores |
| `dining,dining-write` | Também permite selecionar e confirmar, alterar, cancelar e atualizar a agenda para membros habilitados |
| `team` adicional | Permite criar briefing separado depois da confirmação, com um Orbi autorizado |

A escrita exige permissão para aprovar ações e workspace em condições de operar. A atualização privada de agenda também exige permissão para postar. Datas conflitantes ou horários com alternativas no Lens pedem revisão manual. O piloto mostra o horário do restaurante e, se diferente, o fuso do dispositivo. A consulta vale por três minutos. Um bloqueio dura até dois minutos e respeita o prazo da consulta e o limite de alteração. A simulação não admite horários com depósito, cartão, login ou apenas consulta.

## Ensaio com dois usuários

1. Use um workspace descartável com dois membros autorizados. Execute uma consulta idêntica em duas sessões, de preferência para seis pessoas na próxima sexta às 19h. Escolha Luna, filial Harbor.
2. Selecione o mesmo horário nas duas sessões. Uma seleção vence. A outra sessão precisa refazer a consulta. O horário fica indisponível, sem revelar o titular nem seu compromisso. A filial Heights e os outros workspaces têm estoque separado.
3. Na primeira sessão, volte sem confirmar. Refaça a consulta na segunda e habilite o teste de perda de resposta. Selecione o horário liberado, confira os termos e confirme uma vez.
4. Reabra a área e verifique o protocolo original. Repetir a verificação não gera outra mesa. O estado pendente impede novas reservas e preserva a versão anterior do recibo.
5. Solicite uma alteração, confira horário, filial e prazo, depois confirme. Se o evento privado já existir, atualize-o separadamente. Cancele a reserva e remova o evento somente por escolha explícita. Verifique que o horário voltou à consulta da outra sessão.
6. Para conferir o perfil de consulta, retire `dining-write` antes de verificar um pedido pendente e reinicie o servidor com a mesma base descartável. Nenhuma nova operação de compromisso será aceita. O comprovante pode ser conciliado. A prévia temporária em memória perde os dados ao reiniciar, portanto use o teste automatizado ou uma instalação de desenvolvimento persistente para esta etapa.

## Contrato e recuperação

`apps/server/src/routes/app/dining-provider.ts` define o contrato de busca, revalidação, bloqueio, liberação, despacho de criação, alteração ou cancelamento, verificação e confirmação da leitura. O estoque representa uma mesa por filial e horário exato em cada workspace. A gravação usa o registro `dining-provider` do workspace e o registro `dining` da pessoa. O inventário guarda o identificador derivado do ator, a filial, o instante, a versão e a prova estruturada. Ele não armazena o pedido original, contato do titular ou texto de agenda.

O servidor bloqueia o inventário antes do registro individual. A primeira utilização projeta as reservas ativas, seleções válidas e solicitações pendentes da versão anterior. O despacho consome a aprovação e grava o protocolo e a prova do simulador numa transação. Uma transação posterior compara a revisão aceita e o comprovante do fornecedor. Uma prova ausente ou incompatível mantém o pedido pendente. Não use uma mensagem traduzida nem uma captura de tela para declará-lo confirmado. Ao retirar a versão, desative primeiro as escritas e concilie tudo que estiver pendente. Evite alternar versões antigas e novas gravando ao mesmo tempo no mesmo banco.

## Antes de um provedor comercial

O adaptador atual opera dentro da transação local, sem HTTP. Para um fornecedor remoto, implemente uma fila de saída persistida antes do acesso à rede, uma chave idempotente do provedor, consulta de protocolo e reconciliação de respostas tardias. Valide os escopos de leitura e de escrita por ambiente e filial, credenciais de teste, território, custo, garantias, política de cancelamento, licenças de mídia, prova no painel do fornecedor e procedimento de suporte. OpenTable, Yelp e Eat App continuam pendentes de autorização e homologação. Um resultado local não permite atribuir disponibilidade real a qualquer restaurante.

Os testes de contrato, API, interface e passagem para a equipe usam dados sintéticos.

```sh
bun test apps/server/test/master-dining.test.ts apps/server/test/pilot-journey.test.ts apps/web/test/master-dining.test.tsx --timeout 90000
```
