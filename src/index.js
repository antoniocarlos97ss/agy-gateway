import { Telegraf, Markup } from 'telegraf';
import config from './config.js';
import { AgySession } from './agy-wrapper.js';
import { listConversations } from './sessions.js';

if (!config.telegramToken) {
  console.error('[ERROR] TELEGRAM_BOT_TOKEN is not defined in environment.');
  process.exit(1);
}

const bot = new Telegraf(config.telegramToken);

// Map of active process sessions: chatId -> AgySession
const activeSessions = new Map();

// Map of active conversation IDs: chatId -> conversationId
const userActiveConversations = new Map();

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

// Typing indicator control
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
function createSession(ctx, chatId, userMessage, conversationId) {
  const session = new AgySession(chatId, {
    onOutput: async (text) => {
      // Send as markdown, fallback to plain text if parse fails
      const chunks = splitText(text);
      for (const chunk of chunks) {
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

    onNewConversationCreated: (newId) => {
      userActiveConversations.set(chatId, newId);
      console.log(`[BOT][${chatId}] Saved new conversation ID to session: ${newId}`);
    },

    onExit: (code) => {
      stopTyping(chatId);
      activeSessions.delete(chatId);
      if (code !== 0 && code !== 124) {
        ctx.reply(`⏹️ *Processo Antigravity finalizado com aviso* (código: ${code}).`, { parse_mode: 'Markdown' });
      }
    }
  });

  activeSessions.set(chatId, session);
  session.start(userMessage, conversationId);
  return session;
}

// Commands
bot.command('start', (ctx) => {
  const welcome = `🛸 *Antigravity Telegram Gateway*\n\n` +
    `Este bot está conectado ao executável do *Antigravity CLI* (\`agy\`) rodando neste servidor VPS.\n\n` +
    `Ele foi configurado no modo *Print-Mode* (sem TUI visual), garantindo respostas limpas em Markdown direto no seu chat!\n\n` +
    `*Comandos de Sessão:*\n` +
    `• /new - Inicia uma nova conversa do zero\n` +
    `• /sessions - Lista e retoma conversas antigas da VPS\n` +
    `• /status - Mostra o estado atual do agente\n` +
    `• /kill - Encerra o processo atual forçadamente` +
    `\n\nEnvie qualquer mensagem para começar! Por padrão, ele continuará a conversa mais recente.`;
  ctx.reply(welcome, { parse_mode: 'Markdown' });
});

bot.command('new', (ctx) => {
  const chatId = ctx.chat.id;
  
  if (activeSessions.has(chatId)) {
    activeSessions.get(chatId).kill();
    activeSessions.delete(chatId);
  }

  userActiveConversations.delete(chatId);
  ctx.reply('🔄 Nova conversa configurada. Mande sua primeira mensagem para iniciar!');
});

bot.command('sessions', (ctx) => {
  const conversations = listConversations();
  
  if (conversations.length === 0) {
    return ctx.reply('📂 Nenhuma conversa anterior encontrada no diretório brain.');
  }

  // Create buttons for the 8 most recent conversations
  const buttons = conversations.slice(0, 8).map(conv => {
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
  const activeConvId = userActiveConversations.get(chatId) || 'Nenhuma (continuará a última)';

  if (!session) {
    ctx.reply(`💤 *Estado:* Inativo.\n*Conversa ativa:* \`${activeConvId}\``, { parse_mode: 'Markdown' });
  } else {
    ctx.reply(`🛸 *Estado:* Rodando (\`${session.state}\`)\n*Conversa ativa:* \`${activeConvId}\``, { parse_mode: 'Markdown' });
  }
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

// Inline action routing (approvals)
bot.action('approve_yes', async (ctx) => {
  const chatId = ctx.chat.id;
  const session = activeSessions.get(chatId);

  if (session && session.state === 'awaiting_permission') {
    await ctx.editMessageText('✅ _Permissão Aprovada! Enviando ao agente..._');
    startTyping(ctx, chatId);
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

  userActiveConversations.set(chatId, conversationId);
  await ctx.editMessageText(`✅ Sessão ID \`${conversationId.substring(0, 8)}...\` definida como ativa. Envie uma mensagem para continuar!`, { parse_mode: 'Markdown' });
});

// Normal message router
bot.on('text', (ctx) => {
  const chatId = ctx.chat.id;
  const messageText = ctx.message.text;

  if (messageText.startsWith('/')) return;

  // If a session is already active
  if (activeSessions.has(chatId)) {
    const session = activeSessions.get(chatId);
    if (session.state === 'awaiting_permission') {
      return ctx.reply('⏳ Por favor, aprove ou rejeite a permissão pendente usando os botões na tela.');
    } else {
      return ctx.reply('⏳ O Antigravity já está processando sua mensagem anterior. Aguarde ele terminar.');
    }
  }

  // Resolve the conversation ID to use
  let conversationId = userActiveConversations.get(chatId);
  
  if (!conversationId) {
    // If not in memory, try to load the most recent conversation from disk (auto-resume default)
    try {
      const conversations = listConversations();
      if (conversations.length > 0) {
        conversationId = conversations[0].id;
        userActiveConversations.set(chatId, conversationId);
        console.log(`[BOT][${chatId}] Auto-resumed most recent conversation ID: ${conversationId}`);
      }
    } catch (e) {
      console.error('Error auto-resuming conversation:', e);
    }
  }

  startTyping(ctx, chatId);
  createSession(ctx, chatId, messageText, conversationId);
});

bot.launch().then(() => {
  console.log('🛸 Antigravity Telegram Gateway started successfully in non-TUI mode!');
  console.log(`Scanning brain directory: ${config.brainDir}`);
}).catch(err => {
  console.error('Launch failed:', err);
});

process.once('SIGINT', () => {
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
