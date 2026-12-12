# Orbit Charm · piloto de 1,83″

Hardware exclusivo deste piloto — Waveshare ESP32-S3-Touch-LCD-1.83, tela de 240 × 284, flash de 16 MB e PSRAM de 8 MB. Confirme o modelo impresso na placa. O identificador USB e o chip por si só não identificam o modelo da tela.

## O que está pronto para testar

- No Orbit que contém esta alteração, abra Configurações → Dispositivos → Orbit Charm. Use o seu workspace de teste. O Charm virtual usa o microfone do navegador. Cada envio cria uma mensagem de voz na conversa privada com o agente escolhido.
- Na placa, a tela inicial permite testar localmente o microfone e o alto-falante. Deslize sobre Kepler para ver os 57 Orbis. Toque em **Testar audio**, aguarde os dois tons e diga uma frase durante a contagem de três segundos. O Charm reproduz a sua voz e descarta a gravação local. O diagnóstico por USB mostra apenas os códigos de erro, o tempo e os picos de sinal dos dois canais. A configuração inicial usa o cabo USB.
- O teste local por USB devolve sua própria voz. Kepler, Argo, Vega, Lyra, Orion, Nova e Cosmo integram o workspace temporário. A resposta dos agentes e a transcrição são simuladas nessa modalidade. A DM, a fila, a montagem do áudio e o transporte passam pelo servidor de testes do Orbit, com banco temporário em memória.
- A conexão com agentes reais exige o servidor e o app desta versão, transcrição disponível e uma conta autorizada. A publicação no domínio público é uma etapa separada. O pacote de instalação, sozinho, não altera o servidor.

## Instalação na placa

A gravação troca o firmware e as configurações. Use cabo de dados, alimentação estável e um diretório privado fora do repositório para a cópia de segurança. O backup pode conter dados pessoais. Não o publique. Feche programas que estejam usando a porta serial.

Com Python 3.11 ou mais recente, execute os comandos a partir do pacote de firmware extraído. Troque COM4 pela porta verificada. A ferramenta valida o arquivo, exige uma placa de desenvolvimento compatível e verifica os 16 MB do backup antes de permitir a gravação.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe install.py --port COM4 --backup-dir "$HOME\OrbitCharmBackup" --install
```

Para fazer apenas a cópia de segurança, omita `--install`. Se cancelar durante a confirmação, reinicie a placa para sair do carregador de inicialização. Para restaurar, use apenas o backup integral desta mesma placa, confira o SHA-256 com o arquivo correspondente e mantenha o USB ligado. Os comandos abaixo sobrescrevem o piloto.

```powershell
.\.venv\Scripts\python.exe -m esptool --chip esp32s3 --port COM4 write-flash 0 CAMINHO_DO_BACKUP.bin
.\.venv\Scripts\python.exe -m esptool --chip esp32s3 --port COM4 verify-flash 0 CAMINHO_DO_BACKUP.bin
```

## Diagnóstico por USB sem conta de produção

Com o Charm na tela de configuração, rode `python connect.py --port COM4 --status` no pacote. Toque em **Testar audio**. A ferramenta lê somente os resultados. `TONE=0`, `MIC=0` e `PLAY=0` indicam que os drivers aceitaram as operações. `PEAK` mostra os níveis máximos nos dois canais. Os códigos não comprovam que o som saiu pelo alto-falante. Se não houver uma linha `TEST`, confira se a tela exibiu a contagem ao tocar no botão inferior.

Para iniciar a conversa de teste com um comando, rode `python tools/charm/usb_test.py --port COM4` na raiz do Orbit com as dependências do projeto e do pacote, Bun e FFmpeg instalados. O comando conecta somente à instância temporária na própria máquina, associa a placa ao ambiente de teste e devolve a fala gravada ao segurar e soltar. Ao encerrar com Ctrl+C, aguarde o aviso de desconexão e toque em **Reconectar**. Para exercitar a ponte sem a placa, use `python tools/charm/test_usb.py`.

### Pareamento manual no ambiente de teste

Na raiz da cópia de desenvolvimento do Orbit com as dependências instaladas, use Bun e FFmpeg no PATH. Deixe o primeiro terminal aberto. O servidor local escuta somente em 127.0.0.1 e recusa origens de navegador. Não defina DATABASE_URL ou TEST_DATABASE_URL.

```powershell
bun --no-env-file tools/charm/bench.ts
```

Em outro terminal, a partir do pacote de firmware, faça a ponte USB. Ela só funciona com a tela de configuração da placa ativa.

```powershell
.\.venv\Scripts\python.exe connect.py --port COM4 --server ws://127.0.0.1:37383/api/charm/v1/socket
```

Digite no primeiro terminal as seis letras da tela. Segure o botão inferior, fale e solte. Confira o texto e a reprodução da sua própria voz. Digite `ring` para localizar o aparelho ou `exit` para encerrar o teste. Ctrl+C encerra a ponte. O teste sem placa usa `python tools/charm/test_bench.py` na raiz do projeto com as dependências Python acima.

## Agentes do workspace

1. O servidor precisa aceitar o WebSocket em `/api/charm/v1/socket` e as rotas de pareamento. Use um workspace de teste e um agente sem ferramentas sensíveis. As permissões e automações configuradas para o agente continuam valendo.
2. Para USB, substitua o endereço local na ponte pelo WSS da sua instalação. Para Wi-Fi direto, a imagem deste piloto aponta para `wss://app.orbitteam.io/api/charm/v1/socket`. Verifique primeiro se essa versão está publicada. Execute `python connect.py --port COM4 --wifi` no ambiente preparado. Digite a senha apenas no prompt local. A placa guarda os dados de rede em NVS. A flash da placa de desenvolvimento não é criptografada. Prefira uma rede isolada de 2,4 GHz com WPA2.
3. Se já houver Wi-Fi salvo, toque na faixa inferior durante a inicialização para voltar à configuração USB. O Wi-Fi direto requer DNS, sincronização de hora e TLS. Uma queda de conexão exige nova associação.
4. Na web ou no celular, escolha o workspace, abra **Dispositivos → Orbit Charm**, dê um nome, digite as seis letras e conecte. O QR contém as letras. O código vale três minutos. Cada conexão dura até oito horas. Use **Desconectar** para encerrar imediatamente.
5. Deslize horizontalmente para escolher o agente. Segure a faixa inferior, fale por até 30 segundos e solte. Arraste para cima antes de soltar para descartar. Depois do envio, parar a reprodução não retira a mensagem da conversa. Role o texto para ler. Decisões e aprovações continuam no app.

## Compilação e limites

Na raiz do Orbit com as dependências instaladas, execute `bun --no-env-file tools/charm/pack-orbis.ts` antes da primeira compilação ou após mudar a arte. O gerador usa `@napi-rs/canvas` 1.1.1, os arquivos WebP do aplicativo móvel e a função `drawPainted` da interface do Orbit. O ZIP já traz `orbis.bin` e `orbis_data.h` em `sources/esp32s3/main`. Para compilar a partir do repositório, entre em `tools/charm/esp32s3`. No ZIP, entre em `sources/esp32s3`. Com o ESP-IDF 5.5.2 ativado, execute `idf.py build`. O arquivo de dependências registra as versões resolvidas. O pacote oficial da Waveshare cuida da tela, do toque e dos codecs. Para outra instalação, ajuste a URL em `idf.py menuconfig` e recompile. O perfil pressupõe um único processo da API para pareamento. Veja a decisão de arquitetura 0315.

A tela de configuração mostra a coleção local de 57 Orbis. Depois do pareamento, apenas os agentes autorizados aparecem. A placa usa as pinturas e os olhos do Orbit em RGB565 com piscada, coração e estrela. A cor personalizada aparece no nome. A pintura conserva a paleta de origem. O movimento e as expressões têm menos variações que no app. A interface de configuração dos apps tem 14 idiomas. A placa usa comandos em português e uma fonte limitada, com suporte parcial a caracteres acentuados e alfabetos não latinos. A entrada da placa usa Opus a 16 kHz. A saída usa PCM em blocos a 24 kHz, convertido na placa para 16 kHz. Não há garantia de latência inferior a um segundo. Atualização remota, instalador pelo navegador, retomada automática, aprovações na tela e validação de bateria ficam fora deste piloto.
