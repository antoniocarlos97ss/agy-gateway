# Antigravity Telegram Gateway 🛸💬 (agy-telegram-bridge)

O **Antigravity Telegram Gateway** é um intermediador (bridge) inteligente desenvolvido em Node.js. Ele permite que você execute o **Antigravity CLI** (\`agy\`) de forma contínua em um servidor VPS e converse com ele de forma remota via Telegram, mantendo controle total sobre **aprovações de comando**, **mudanças de arquivos** e a capacidade de **retomar sessões antigas**.

---

## 🛠️ Como Funciona?

1.  **Processo Interativo:** O gateway inicia o processo executável do Antigravity (\`agy\`) em segundo plano no servidor VPS usando fluxos de entrada/saída (\`stdin\` e \`stdout\`).
2.  **Interceptador de Permissões:** Quando o Antigravity planeja rodar um comando de terminal (como \`npm install\` ou rodar um script), ele imprime uma pergunta de confirmação (\`y/n\`). O gateway intercepta essa pergunta antes de enviá-la para você e envia botões interativos de aprovação no Telegram: **[✅ Aprovar]** e **[❌ Rejeitar]**.
3.  **Envio de Entrada:** O clique do botão simula a digitação de \`y\` ou \`n\` no stdin do terminal, e o agente continua seu trabalho.
4.  **Limpeza de Terminal (ANSI):** O gateway limpa todos os códigos de formatação de cores e posições de cursor do terminal clássico, entregando mensagens limpas e formatadas em Markdown no seu celular.
5.  **Acesso ao Histórico (Brain):** O gateway varre a pasta local do banco de dados do Antigravity (a pasta \`brain\`) e lista suas conversas passadas via menu interativo de botões para você retomar qualquer sessão a qualquer momento.

---

## 📋 Pré-requisitos no Servidor (VPS)

1.  **Antigravity CLI (\`agy\`)** instalado na VPS e autenticado com a sua conta do Google AI Studio/Vertex.
2.  **Node.js (v18+)** e **NPM**.
3.  **Token de Bot do Telegram** criado a partir do [@BotFather](https://t.me/BotFather).
4.  **PM2** (recomendado para gerenciar processos Node 24/7).

---

## ⚙️ Configuração e Inicialização

### Passo 1: Configurar Variáveis de Ambiente
Na pasta `agy-telegram-gateway` da sua VPS, abra o arquivo `.env` e preencha:

*   `TELEGRAM_BOT_TOKEN`: O token fornecido pelo BotFather.
*   `ALLOWED_USERS`: **(CRÍTICO)** O seu ID numérico do Telegram. Isso impede que qualquer outra pessoa tente usar o seu bot para controlar seu servidor.
*   `AGY_BIN`: O comando executável do Antigravity. Por padrão é `agy`. Se o comando não estiver no PATH global da VPS, passe o caminho absoluto (ex: `/home/usuario/.local/bin/agy`).
*   `BRAIN_DIR`: O caminho para a pasta `brain/` do Antigravity. Se deixado em branco, o script tenta adivinhar o caminho padrão baseado no sistema operacional (`~/.gemini/antigravity-cli/brain`).

---

### Passo 2: Executar o Bot

#### Opção A: Execução Local/Desenvolvimento
```bash
# Instale as dependências
npm install

# Inicie o bot
npm start
```

#### Opção B: Execução 24/7 em Produção (Usando PM2)
Para garantir que o gateway nunca pare de rodar e inicialize junto com o servidor VPS:
```bash
# Instale o PM2 globalmente se não tiver
npm install -g pm2

# Inicie o bot na lista do PM2
pm2 start src/index.js --name agy-gateway

# Salve a configuração para inicializar no boot da VPS
pm2 startup
pm2 save
```

---

## 📱 Guia de Uso no Telegram

*   **Iniciar/Nova Sessão (`/new`):** Cria um novo processo `agy` limpo e inicia uma nova conversa.
*   **Retomar Conversas (`/sessions`):** Lista suas últimas conversas salvas no servidor. O gateway lê os arquivos de log do Antigravity no disco e gera botões com o título (primeiro prompt do usuário) de cada conversa para você retomar no celular.
*   **Aprovação de Ações:** Quando o agente precisar rodar um comando, o bot enviará uma mensagem no seguinte formato:
    > 🛡️ **Pedido de Permissão do Antigravity**
    > O agente quer executar uma ação no terminal:
    > ```
    > execute_command: npm run build
    > ```
    > Você autoriza?
    > **[✅ Aprovar]** **[❌ Rejeitar]**
*   **Encerramento Manual (`/kill`):** Encerra à força o processo do Antigravity caso ele entre em loop ou trave.
*   **Status (`/status`):** Informa se o processo está ocupado, ocioso ou aguardando resposta.
