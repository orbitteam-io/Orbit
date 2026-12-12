# Orbit Charm · piloto de 1,83″

Hardware exclusivo deste piloto — Waveshare ESP32-S3-Touch-LCD-1.83, tela de 240 × 284, flash de 16 MB e PSRAM de 8 MB. Confirme o modelo impresso na placa. O identificador USB e o chip por si só não identificam o modelo da tela.

## O que está pronto para testar

- No Orbit que contém esta alteração, abra Configurações → Dispositivos → Orbit Charm. Use o seu workspace de teste. O Charm virtual usa o microfone do navegador. Cada envio cria uma mensagem de voz na conversa privada com o agente escolhido.
- Na placa, a tela inicial permite testar localmente o microfone e o alto-falante. Toque em **Testar audio**, fale por um segundo e confira a reprodução. A configuração inicial usa o cabo USB.
- O teste local por USB devolve sua própria voz. O agente e a transcrição são simulados nessa modalidade. A DM, a fila, a montagem do áudio e o transporte passam pelo servidor de testes do Orbit, com banco temporário em memória.
- A conexão com agentes reais exige o servidor e o app desta versão, transcrição disponível e uma conta autorizada. A publicação no domínio público é uma etapa separada. O pacote de instalação, sozinho, não altera o servidor.

## Instalação na placa

A gravação troca o firmware e as configurações. Use cabo de dados, alimentação estável e um diretório privado fora do repositório para a cópia de segurança. O backup pode conter dados pessoais. Não o publique. Feche programas que estejam usando a porta serial.

Com Python 3.11 ou mais recente, execute os comandos a partir do pacote de firmware extraído. Troque COM4 pela porta verificada. A ferramenta valida o arquivo, exige uma placa de desenvolvimento compatível e verifica os 16 MB do backup antes de permitir a gravação.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe install.py --port COM4 --backup-dir "$HOME\OrbitCharmBackup" --install
```

Para fazer apenas a cópia de segurança, omita `--install`. Para restaurar, use apenas o backup integral desta mesma placa, confira o SHA-256 com o arquivo correspondente e mantenha o USB ligado. Os comandos abaixo sobrescrevem o piloto.

```powershell
.\.venv\Scripts\python.exe -m esptool --chip esp32s3 --port COM4 write-flash 0 CAMINHO_DO_BACKUP.bin
.\.venv\Scripts\python.exe -m esptool --chip esp32s3 --port COM4 verify-flash 0 CAMINHO_DO_BACKUP.bin
```

## Diagnóstico por USB sem conta de produção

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

Na pasta `tools/charm/esp32s3`, com o ESP-IDF 5.5.2 ativado, execute `idf.py build`. O arquivo de dependências registra as versões resolvidas. O pacote oficial da Waveshare cuida da tela, do toque e dos codecs. Para outra instalação, ajuste a URL em `idf.py menuconfig` e recompile. O perfil pressupõe um único processo da API para pareamento. Veja a decisão de arquitetura 0315.

A placa usa a cor do agente e um rosto compacto original com olhos animados. A interface de configuração dos apps tem 14 idiomas. A placa usa comandos em português e uma fonte limitada, com suporte parcial a caracteres acentuados e alfabetos não latinos. A entrada da placa usa Opus a 16 kHz. A saída usa PCM em blocos a 24 kHz, convertido na placa para 16 kHz. Não há garantia de latência inferior a um segundo. Atualização remota, instalador pelo navegador, retomada automática, aprovações na tela e validação de bateria ficam fora deste piloto.
