# Orbit · Orbis e Computer Use

Versão piloto 0.1 para avaliação local. O acesso começa desligado. Use dados de teste e mantenha o computador sob sua supervisão.

## Experimente sem conceder acesso

Abra **Orbit-Computer-Use.html** no navegador. Escolha Luna, Atlas ou Nova e experimente um pedido como este.

> Decidimos abrir o piloto com cinco lojas. Amanhã, Ana vai preparar o treinamento. Falta confirmar o orçamento.

Experimente **Computer use**. Permitir, Parar e Desativar na simulação afetam somente a prévia da aba. O navegador não consegue interromper nem revogar uma tarefa no aplicativo Windows. A simulação organiza o texto com regras locais, sem IA externa. Os dados da sessão somem ao recarregar. Os arquivos baixados permanecem no computador.

## Teste assistido no Windows

Requer Windows x64, Microsoft .NET Desktop Runtime 9 x64 e Bloco de Notas com suporte ao padrão TextPattern do Windows. O aplicativo é experimental, sem assinatura digital. Use apenas se a origem for confiável e a política do computador permitir. Não desative proteções do Windows. Não execute como administrador.

1. Extraia todo o pacote **Orbit-Computer-Windows.zip**. Abra **OrbitComputer.exe** e selecione **Abrir arquivo .orbi**. Use **Exemplo.orbi** ou baixe uma entrega em **Computer use** na conversa. Também é possível arrastar o botão de download para o aplicativo se o navegador aceitar.
2. Confira a prévia completa. O nome do Orbi vem do arquivo e não autentica a origem. Clique em **Permitir** e confirme se quiser habilitar o controle. A escolha fica registrada para o nome do computador e a conta do Windows. Abrir um arquivo ou conceder acesso não inicia a digitação.
3. Abra uma página vazia no Bloco de Notas do Windows. Deixe o centro do editor livre e visível. Clique em **Iniciar digitação** no Orbit e, dentro de oito segundos, clique na página em branco. Não use atalhos nem troque de janela durante a escrita.
4. Para interromper, use **Parar** na barra flutuante ou **Ctrl + Shift + F8**. O texto já digitado permanece. O aplicativo não inicia uma tarefa se o atalho estiver indisponível. Se a janela mudar, confira o destino e o conteúdo antes de prosseguir.
5. Confira o resultado e salve manualmente se desejar. Depois da parada ou conclusão, clique em **Desativar** para remover a autorização. Fechar o programa para a tarefa e preserva a escolha de acesso. Cada nova entrega depende de uma ação sua.

O aplicativo verifica a janela ativa, lê o campo de texto para conferir se está vazio e exibe brevemente um recorte local de 120 × 48 pixels. Move o ponteiro, clica e digita apenas texto. Não mantém um serviço em segundo plano, não recebe comandos pela rede e não salva a captura. O controle não inclui navegação livre entre aplicativos, compras, envio de mensagens ou gravação do documento. A verificação de foco do Windows e a entrada de teclado são operações separadas. Evite janelas com dados sensíveis durante o teste. Parar interrompe as próximas ações e não desfaz entradas já aceitas.

O registro local de autorização fica em `%LOCALAPPDATA%\Cyryx\OrbitComputer\permission-v1.txt`. A entrega é um JSON de texto aberto com extensão `.orbi`, versão 1 e operação `compose`. O limite de entrada é de 8.000 unidades UTF-16 para o texto e 64 KiB para o arquivo. Não coloque segredos nesses arquivos.

## Conversa conectada

Em homologação, inclua `desk,team,lens` em `ORBIT_PILOT_FEATURES` e restrinja `ORBIT_PILOT_WORKSPACES` aos workspaces do piloto. Mantenha os demais módulos desejados. A área **Trabalhar com Orbi** requer equipe e fica indisponível no perfil local privado. O servidor usa a conversa privada existente e os trabalhadores do Orbit. O modelo, os conectores e as permissões do workspace definem quais tarefas o agente consegue executar. Em caso de aprovação pendente, siga o link para a conversa original.

No Lens, escolha uma janela ou tela no seletor do navegador em contexto seguro. A captura é de um quadro sem áudio. Recorte e oculte dados privados antes de enviar ao Orbi e ao provedor selecionado. O navegador pode pedir autorização a cada captura. Releia e edite a resposta. A exportação para o Windows contém o texto revisado e o nome do Orbi, sem enviar o recorte ao aplicativo. A autorização local do Windows não libera o compartilhamento do Lens.

## Validação

A prévia local do servidor usa uma resposta fixa de teste. O arquivo HTML usa regras locais. O teste nativo usa um editor em memória e permissões fictícias em pasta temporária. Esses testes não operam a tela real. Para repetir o teste interno no pacote Windows com o runtime instalado, execute `dotnet OrbitComputer.dll --self-test` em um terminal na pasta extraída. O código de saída esperado é zero.

No repositório, consulte também `docs/orbit-pilot.md`. Para compilar o aplicativo, use o SDK .NET 9 x64 dentro de `apps/desktop/computer-use` ou de `src` no pacote Windows.

```powershell
dotnet build -c Release --configfile .\NuGet.Config
dotnet .\bin\Release\net9.0-windows\OrbitComputer.dll --self-test
```
