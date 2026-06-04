import { Telegraf, Markup } from 'telegraf';
import config from './config.js';
import { AgySession } from './agy-wrapper.js';
import { listConversations } from './sessions.js';

if (!config.telegramToken) {
  console.error('[ERROR] TELEGRAM_BOT_TOKEN is not defined in environment.');
  process.exit(1);
}

const bot = new Telegraf(config.telegramToken);

// Map of active chat sessions: chatId -> AgySession
const activeSessions = new Map();

// Helper to split long text for Telegram
function splitText(text, limit = 4000) {
  const chunks = [];
  let currentChunk = '';
  
  const lines = text.split('\n');
  for (const line of lines) {
    if ((currentChunk + line).length > limit) {
      chunks.push(currentChunk);
      currentChunk = line + '\n';
    } else {
      currentChunk += line + '\n';
    }
  }
  if (currentChunk.trim()) {
    chunks.push(currentChunk);
  }
  return chunks;
}

// Global whitelisting check
bot.use(async (ctx, next) => {
  const userId = ctx.from?.id;
  const username = ctx.from?.username || 'unknown';

  if (!userId) return;

  if (config.allowedUsers.length > 0 && !config.allowedUsers.includes(userId)) {
    console.warn(`[UNAUTHORIZED ACCESS] User ${username} (${userId}) tried to access agy gateway.`);
    return ctx.reply(
      `⛔ *Acesso Negado*\nVocê não tem permissão para acessar o gateway do Antigravity CLI.\nID: \`${userId}\`.`,
      { parse_mode: 'Markdown' }
    );
  }

  await next();
});

// typing indicator control
const typingIntervals = new Map();

function startTyping(ctx, chatId) {
  ctx.sendChatAction('typing').catch(() => {});
  const interval = setInterval(() => {
    ctx.sendChatAction('typing').catch(() => {});
  }, 4000);
  typingIntervals.set(chatId, interval);
}

function stopTyping(chatId) {
  const interval = typingIntervals.get(chatId);
  if (interval) {
    clearInterval(interval);
    typingIntervals.delete(chatId);
  }
}

/**
 * Gets or creates the agy session wrapper for a chat
 */
function getOrCreateSession(ctx, chatId) {
  if (activeSessions.has(chatId)) {
    return activeSessions.get(chatId);
  }

  const session = new AgySession(chatId, {
    onOutput: async (text) => {
      stopTyping(chatId);
      const chunks = splitText(text);
      for (const chunk of chunks) {
        // Send as markdown, fall back to plain text if markdown parsing fails
        try {
          await ctx.reply(chunk, { parse_mode: 'Markdown' });
        } catch (e) {
          await ctx.reply(chunk);
        }
      }
    },
    
    onPermissionRequired: async (commandContext) => {
      stopTyping(chatId);
      
      const keyboard = Markup.inlineKeyboard([
        Markup.button.callback('✅ Aprovar', 'approve_yes'),
        Markup.button.callback('❌ Rejeitar', 'approve_no')
      ]);

      await ctx.reply(
        `🛡️ *Pedido de Permissão do Antigravity*\n\n` +
        `O agente quer executar uma ação no terminal:\n` +
        `\`\`\`\n${commandContext}\n\`\`\`\n` +
        `Você autoriza?`,
        { parse_mode: 'Markdown', ...keyboard }
      );
    },

    onPromptRequired: () => {
      stopTyping(chatId);
      ctx.reply('💡 _O Antigravity terminou a tarefa e está aguardando você..._', { parse_mode: 'Markdown' });
    },

    onExit: (code) => {
      stopTyping(chatId);
      activeSessions.delete(chatId);
      ctx.reply(`⏹️ *Processo Antigravity finalizado* (código: ${code}).`, { parse_mode: 'Markdown' });
    }
  });

  activeSessions.set(chatId, session);
  return session;
}

// Commands
bot.command('start', (ctx) => {
  const welcome = `🛸 *Antigravity Telegram Gateway*\n\n` +
    `Este bot está conectado ao executável do *Antigravity CLI* (\`agy\`) rodando neste servidor VPS.\n\n` +
    `Você pode conversar com ele remotamente, e aprovar ou rejeitar comandos sugeridos pelo agente em tempo real!\n\n` +
    `*Comandos de Sessão:*\n` +
    `• /new - Inicia uma nova conversa com o Antigravity\n` +
    `• /sessions - Lista as conversas anteriores guardadas no disco e permite retomá-las\n` +
    `• /status - Mostra o estado atual do agente\n` +
    `• /kill - Encerra o processo atual forçadamente` +
    `\n\nEnvie qualquer mensagem para começar!`;
  ctx.reply(welcome, { parse_mode: 'Markdown' });
});

bot.command('new', (ctx) => {
  const chatId = ctx.chat.id;
  
  if (activeSessions.has(chatId)) {
    const session = activeSessions.get(chatId);
    session.kill();
    activeSessions.delete(chatId);
  }

  ctx.reply('🔄 Inicializando nova sessão do Antigravity...');
  const session = getOrCreateSession(ctx, chatId);
  startTyping(ctx, chatId);
  session.start();
});

bot.command('sessions', (ctx) => {
  const conversations = listConversations();
  
  if (conversations.length === 0) {
    return ctx.reply('📂 Nenhuma conversa anterior encontrada no diretório brain.');
  }

  // Create keyboard buttons for the 8 most recent conversations
  const buttons = conversations.slice(0, 8).map(conv => {
    // Label consists of a snippet title
    return [Markup.button.callback(`💬 ${conv.title}`, `resume_${conv.id}`)];
  });

  ctx.reply(
    `📂 *Conversas Anteriores (${conversations.length})*\n` +
    `Escolha uma das sessões recentes abaixo para retomar de onde parou:`,
    { parse_mode: 'Markdown', ...Markup.inlineKeyboard(buttons) }
  );
});

bot.command('status', (ctx) => {
  const chatId = ctx.chat.id;
  const session = activeSessions.get(chatId);

  if (!session) {
    return ctx.reply('💤 *Estado:* Inativo. Nenhuma sessão ativa no momento.');
  }

  ctx.reply(`🛸 *Estado:* \`${session.state}\``);
});

bot.command('kill', (ctx) => {
  const chatId = ctx.chat.id;
  const session = activeSessions.get(chatId);

  if (session) {
    session.kill();
    activeSessions.delete(chatId);
    ctx.reply('💥 Processo finalizado com sucesso.');
  } else {
    ctx.reply('Nenhum processo ativo no momento.');
  }
});

// Inline action routing
bot.action('approve_yes', async (ctx) => {
  const chatId = ctx.chat.id;
  const session = activeSessions.get(chatId);

  if (session && session.state === 'awaiting_permission') {
    await ctx.editMessageText('✅ _Permissão Aprovada! Enviando ao agente..._');
    session.approvePermission(true);
  } else {
    await ctx.answerCbQuery('Nenhuma solicitação de permissão pendente.');
  }
});

bot.action('approve_no', async (ctx) => {
  const chatId = ctx.chat.id;
  const session = activeSessions.get(chatId);

  if (session && session.state === 'awaiting_permission') {
    await ctx.editMessageText('❌ _Permissão Negada! Enviando ao agente..._');
    session.approvePermission(false);
  } else {
    await ctx.answerCbQuery('Nenhuma solicitação de permissão pendente.');
  }
});

// Resume conversation action routing
bot.action(/^resume_(.+)$/, async (ctx) => {
  const chatId = ctx.chat.id;
  const conversationId = ctx.match[1];

  if (activeSessions.has(chatId)) {
    activeSessions.get(chatId).kill();
    activeSessions.delete(chatId);
  }

  await ctx.editMessageText(`🔄 Retomando sessão ID \`${conversationId.substring(0, 8)}...\`...`, { parse_mode: 'Markdown' });
  
  const session = getOrCreateSession(ctx, chatId);
  startTyping(ctx, chatId);
  session.start(conversationId);
});

// Normal message router
bot.on('text', (ctx) => {
  const chatId = ctx.chat.id;
  const messageText = ctx.message.text;

  if (messageText.startsWith('/')) return;

  const session = getOrCreateSession(ctx, chatId);

  if (session.state === 'closed' || session.state === 'idle') {
    // If process exited or hasn't started, initialize it now
    ctx.reply('🔄 Iniciando Antigravity...');
    startTyping(ctx, chatId);
    session.start();
    // Wait slightly for spawn to register, then send the first prompt
    setTimeout(() => {
      try {
        session.sendPrompt(messageText);
      } catch (err) {
        ctx.reply(`❌ Falha: ${err.message}`);
      }
    }, 1200);
  } else if (session.state === 'awaiting_permission') {
    ctx.reply('⏳ Por favor, aprove ou rejeite a permissão pendente usando os botões na tela.');
  } else {
    // State is 'running' or general prompt input
    startTyping(ctx, chatId);
    try {
      session.sendPrompt(messageText);
    } catch (err) {
      stopTyping(chatId);
      ctx.reply(`❌ Falha ao enviar comando: ${err.message}`);
    }
  }
});

bot.launch().then(() => {
  console.log('🛸 Antigravity Telegram Gateway started successfully!');
  console.log(`Scanning brain directory: ${config.brainDir}`);
}).catch(err => {
  console.error('Launch failed:', err);
});

process.once('SIGINT', () => {
  // Terminate all sessions
  for (const session of activeSessions.values()) {
    session.kill();
  }
  bot.stop('SIGINT');
});
process.once('SIGTERM', () => {
  for (const session of activeSessions.values()) {
    session.kill();
  }
  bot.stop('SIGTERM');
});
