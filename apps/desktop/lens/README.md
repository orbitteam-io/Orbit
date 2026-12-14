# Orbit Lens · prévia para testes

O seletor roda separadamente do Orbit instalado. Abra o aplicativo antes de usar o atalho. A captura é pontual, sem gravação contínua. A prévia não lê credenciais do Orbit nem usa sua assinatura.

## Experimente

1. No Windows extraia toda a pasta e abra OrbitLens.exe ao lado da pasta _internal. Em um pacote nativo do macOS abra OrbitLens.app. Em um pacote nativo Linux extraia o arquivo tar e inicie OrbitLens. Não é preciso substituir o Orbit atual.
2. Deixe visível uma mensagem, uma célula ou um evento de teste. Use **Select on screen** ou **Selecionar na tela**. Com o Lens aberto, também é possível usar Alt + Shift + L no Windows e no X11 ou Option + Espaço no macOS. Se o atalho estiver ocupado ou bloqueado, use o botão ou altere a combinação. No Wayland use o botão e autorize o seletor do sistema. O portal pode salvar uma imagem no disco.
3. Aponte, confira o destaque e clique. Para ajustar, arraste com o mouse. Esc ou botão direito cancela. O destaque usa contraste e bordas, por isso pode incluir partes vizinhas. Clique na miniatura para verificar o recorte antes de enviar. Use **+** para substituí-lo ou **···** para copiar a imagem ou descartá-la. Copiar deixa uma imagem na área de transferência.
4. A seleção funciona sem IA. Para obter respostas, antes de selecionar, escolha **Ollama** com um modelo visual instalado e em execução no computador, ou **OpenAI** com chave de API própria. A API pode gerar cobrança. Não cole sua chave em chats. Digite-a somente no campo de chave do aplicativo. O programa não grava a chave nas preferências.
5. A seta ou Enter envia ao destino escolhido o recorte, a pergunta e até três trocas anteriores. O quadrado interrompe a espera. O provedor pode já ter recebido a solicitação. O botão × ou Esc descarta a conversa. A seleção expira após cinco minutos sem nova pergunta. Feche a janela inicial para encerrar.

A prévia não consulta automaticamente contas de terceiros, não cria reservas, não opera o mouse do computador e não realiza ações em nome do usuário. O aplicativo não é assinado para distribuição pública. Não desabilite proteções do sistema.

## A partir do código

Em cada sistema, use Python 3.13 em um ambiente virtual. Na pasta apps/desktop/lens execute os comandos abaixo com o Python desse ambiente. No Linux, instale também os componentes gráficos Qt/XCB do sistema e, para Wayland, um portal de captura compatível.

```sh
python -m pip install -r requirements.txt
python -m unittest
python orbit_lens.py
```

Para gerar uma distribuição nativa nesta máquina, execute `python build.py`. O resultado fica em dist. O processo verifica também o executável compilado em modo de teste com uma imagem sintética. O modo `python build.py --tauri` requer o repositório integral com os pré-requisitos do Orbit Desktop. Consulte docs/lens-pilot.md. Cada sistema precisa da sua compilação e validação próprias.
