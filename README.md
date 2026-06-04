# Antigravity Telegram Gateway 🛸💬 (agy-telegram-bridge)

O **Antigravity Telegram Gateway** é um intermediador (bridge) inteligente desenvolvido em Node.js. Ele permite que você execute o **Antigravity CLI** (`agy`) de forma contínua em um servidor VPS e converse com ele de forma remota via Telegram, mantendo controle total sobre **aprovações de comando**, **mudanças de arquivos** e a capacidade de **retomar sessões antigas**.

---

## 🛠️ Arquitetura e Fluxo de Funcionamento

Diferente de wrappers de terminal convencionais, o gateway opera em **Modo de Impressão (`--print`)**, resolvendo os seguintes desafios:

```
[Usuário Telegram] ──( Mensagem )──> [Telegram Bot] ──( Executa )──> [agy --conversation <id> --print]
                                                                                   │
[Usuário Telegram] <──( Markdown )─── [Telegram Bot] <──( Captura )───────────────┘
```

1.  **Sem Poluição Visual (TUI Bypass):** O executável do Antigravity (`agy`) por padrão renderiza uma interface visual rica em terminal (com listas de arquivos e caixas de texto). Para evitar que caracteres ANSI de formatação e blocos de desenho (como `[1 q`, `27$p`) poluam o Telegram, o gateway executa os comandos usando a flag `--print`.
2.  **Stateless Request-Response (Sem Travamento de Trava de Banco de Dados):** O Antigravity utiliza travas locais em seu banco de dados para evitar escritas concorrentes. Manter um processo interativo persistente aberto no Node.js bloquearia o banco para qualquer outro uso do CLI. O gateway resolve isso executando o `agy` em requisições únicas: o processo inicia, processa o prompt, atualiza o histórico na VPS e finaliza, liberando a trava imediatamente.
3.  **Continuação de Contexto Automática:** A ponte gerencia o ID das conversas. Toda mensagem recebida no Telegram é direcionada para a conversa ativa usando `--conversation <id>`. Caso nenhuma sessão esteja em cache de memória do bot, ele varre a pasta local do banco do Antigravity (`~/.gemini/antigravity-cli/brain`) e retoma automaticamente a conversa mais recente.
4.  **Aprovação Remota de Comandos (Inline Buttons):** Quando o agente autônomo planeja executar um comando no terminal do servidor, ele faz uma pergunta de permissão. O gateway intercepta essa pergunta e exibe botões **`[✅ Aprovar]`** e **`[❌ Rejeitar]`** diretamente no chat do Telegram. Ao clicar, o gateway escreve `y` ou `n` no fluxo de entrada do processo, mantendo você no controle total de segurança.

---

## 📱 Recursos e Comandos no Telegram

*   `/start` — Exibe a mensagem de introdução e guia de comandos.
*   `/new` — Inicia uma nova linha de conversa do zero na VPS.
*   `/sessions` — Escaneia a pasta do banco de dados na VPS e exibe uma lista interativa das últimas conversas (usando a primeira pergunta do usuário como título do botão). Clicar em qualquer botão ativa aquela sessão.
*   `/status` — Mostra o estado atual da conexão e qual UUID de conversa está ativo.
*   `/kill` — Finaliza o processo atual à força caso ele trave ou entre em loop.
*   **Mensagens Normais** — Dão andamento à conversa ativa (ou iniciam/continuam a conversa mais recente automaticamente).

---

## 📋 Pré-requisitos no Servidor (VPS)

1.  **Antigravity CLI (`agy`)** instalado na VPS e autenticado (`agy` executado pelo menos uma vez no terminal para validar o login do Google).
2.  **Node.js (v18+)** e **NPM** instalados.
3.  **Token de Bot do Telegram** criado a partir do [@BotFather](https://t.me/BotFather).
4.  **PM2** instalado globalmente (`npm install -g pm2`).

---

## 🚀 Guia de Instalação e Implantação na VPS

### Passo 1: Clonar o Projeto
Conecte-se via SSH na sua VPS e clone este repositório:
```bash
git clone https://github.com/antoniocarlos97ss/agy-gateway.git
cd agy-gateway
npm install
```

### Passo 2: Configurar o Ambiente
Copie o arquivo de exemplo `.env.example` para `.env`:
```bash
cp .env.example .env
nano .env
```
Preencha as variáveis de ambiente:
*   `TELEGRAM_BOT_TOKEN`: O token gerado pelo BotFather.
*   `ALLOWED_USERS`: O seu ID numérico do Telegram (use [@userinfobot](https://t.me/userinfobot) para descobrir).
*   `AGY_BIN`: O caminho para o executável. Se estiver no PATH global (ex: após criar um link simbólico), use apenas `agy`. Caso contrário, use o caminho absoluto (ex: `/root/.local/bin/agy`).
*   `BRAIN_DIR`: O caminho para a pasta do banco de dados (pode deixar vazio para usar o padrão `/root/.gemini/antigravity-cli/brain` ou `/home/usuario/.gemini/antigravity-cli/brain`).

### Passo 3: Criar Atalho Global para o `agy` (Opcional, mas Recomendado)
Se o comando `agy` não funcionar de qualquer pasta, crie um link simbólico:
```bash
ln -s /root/.local/bin/agy /usr/local/bin/agy
```

### Passo 4: Inicializar em Produção via PM2
Para garantir que o gateway rode 24/7 e reinicie em caso de queda do servidor:
```bash
# Entre na pasta do projeto
cd /root/agy-gateway

# Inicie o bot no PM2
pm2 start src/index.js --name agy-gateway

# Configure para rodar no boot da máquina
pm2 startup
pm2 save
```

Você pode verificar os logs e o status do bot na VPS a qualquer momento:
```bash
pm2 status
pm2 logs agy-gateway
```
