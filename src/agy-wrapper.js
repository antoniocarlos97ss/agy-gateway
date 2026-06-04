import { spawn } from 'child_process';
import config from './config.js';
import { listConversations } from './sessions.js';

// Regex to strip ANSI colors and cursor control escape codes
const ANSI_REGEX = /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g;

function stripAnsi(text) {
  return text.replace(ANSI_REGEX, '');
}

export class AgySession {
  /**
   * @param {string} chatId - Telegram chat identifier
   * @param {object} callbacks - Callback triggers for UI updates
   * @param {function} callbacks.onOutput - Sent text blocks
   * @param {function} callbacks.onPermissionRequired - Command approval hook
   * @param {function} callbacks.onNewConversationCreated - Saves the new session ID
   * @param {function} callbacks.onExit - Agy process exited
   */
  constructor(chatId, callbacks) {
    this.chatId = chatId;
    this.callbacks = callbacks;
    this.process = null;
    this.outputBuffer = '';
    this.debounceTimer = null;
    this.state = 'idle'; // idle, running, awaiting_permission, closed
    this.pendingPermissionDetails = null;
    this.conversationId = null;
  }

  /**
   * Spawns agy in print mode to process a single user prompt
   * @param {string} promptText - The user query
   * @param {string} conversationId - Optional past session UUID to resume
   */
  start(promptText, conversationId = null) {
    if (this.process) {
      console.warn(`[AgySession][${this.chatId}] Process already active.`);
      return;
    }

    this.conversationId = conversationId;
    const args = [];
    
    if (conversationId) {
      args.push('--conversation', conversationId);
    }
    
    // Run in print mode (non-interactive prompt execution) to avoid TUI drawing
    args.push('--print', promptText);

    console.log(`[AgySession][${this.chatId}] Spawning agy in print mode: ${config.agyBin} ${args.join(' ')}`);
    
    this.process = spawn(config.agyBin, args, {
      shell: false,
      env: { ...process.env, PAGER: 'cat' }
    });

    this.state = 'running';

    this.process.stdout.on('data', (data) => this.handleOutput(data, 'stdout'));
    this.process.stderr.on('data', (data) => this.handleOutput(data, 'stderr'));

    this.process.on('close', (code) => {
      console.log(`[AgySession][${this.chatId}] Process exited with code ${code}`);
      this.state = 'closed';
      this.flushBuffer();

      // If we started a new conversation, locate its ID
      if (code === 0 && !this.conversationId) {
        try {
          const conversations = listConversations();
          if (conversations.length > 0) {
            const newConvId = conversations[0].id;
            console.log(`[AgySession][${this.chatId}] Detected new conversation ID: ${newConvId}`);
            if (this.callbacks.onNewConversationCreated) {
              this.callbacks.onNewConversationCreated(newConvId);
            }
          }
        } catch (e) {
          console.error('Error finding new conversation ID:', e);
        }
      }

      if (this.callbacks.onExit) {
        this.callbacks.onExit(code);
      }
    });

    this.process.on('error', (err) => {
      console.error(`[AgySession][${this.chatId}] Process error:`, err);
      this.sendToTelegram(`❌ *Erro do sistema (CLI Process):*\n\`${err.message}\``);
    });
  }

  /**
   * Processes data chunks from stdout/stderr
   */
  handleOutput(data, source) {
    const rawText = data.toString();
    const cleanText = stripAnsi(rawText);
    
    console.log(`[CLI-${source}][${this.chatId}]:`, cleanText);

    // Buffer the text for sending
    this.outputBuffer += cleanText;

    // Analyze lines for permission prompts or waiting prompts
    this.analyzeBufferForPrompts(cleanText);

    // Debounce Telegram messages
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    
    const flushDelay = this.state === 'awaiting_permission' ? 100 : 800;
    this.debounceTimer = setTimeout(() => this.flushBuffer(), flushDelay);
  }

  /**
   * Checks if stdout contains a permission block
   */
  analyzeBufferForPrompts(newText) {
    const lines = newText.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // Intercept permission requests (run command, read file, etc.)
      if (
        (line.includes('[y/N]') || line.includes('(y/n)') || line.includes('[Y/n]') || line.includes('[Allow/Deny]')) &&
        (line.toLowerCase().includes('run') || 
         line.toLowerCase().includes('allow') || 
         line.toLowerCase().includes('execute') ||
         line.toLowerCase().includes('permission') ||
         line.toLowerCase().includes('approve'))
      ) {
        this.state = 'awaiting_permission';
        
        // Find preceding context lines representing the command details
        const fullBufferLines = this.outputBuffer.split('\n');
        const contextLines = fullBufferLines.slice(-6);
        const command = contextLines.join('\n').trim();

        this.pendingPermissionDetails = { command };
        
        if (this.callbacks.onPermissionRequired) {
          this.callbacks.onPermissionRequired(command);
        }
        break;
      }
    }
  }

  /**
   * Responds to permission approval prompts
   */
  approvePermission(isApproved) {
    if (!this.process || this.state !== 'awaiting_permission') {
      console.warn(`[AgySession][${this.chatId}] Not awaiting permission.`);
      return;
    }

    const response = isApproved ? 'y' : 'n';
    console.log(`[AgySession][${this.chatId}] Answering permission request:`, response);
    
    this.state = 'running';
    this.pendingPermissionDetails = null;
    this.process.stdin.write(response + '\n');
  }

  /**
   * Flushes buffer contents to Telegram callback
   */
  flushBuffer() {
    if (!this.outputBuffer.trim()) return;

    let textToSend = this.outputBuffer;
    
    // Clean terminal noise and prompt artifacts
    textToSend = textToSend.replace(/You \(Enter your message\):/gi, '');
    textToSend = textToSend.replace(/You:/g, '');

    // Skip printing standard system updates that clog the chat UI (like trailing spaces/escape lines)
    if (textToSend.trim().length < 4 && (textToSend.includes('q') || textToSend.includes('p'))) {
      this.outputBuffer = '';
      return;
    }

    if (textToSend.trim() && this.callbacks.onOutput) {
      this.callbacks.onOutput(textToSend);
    }
    this.outputBuffer = '';
  }

  sendToTelegram(msg) {
    if (this.callbacks.onOutput) {
      this.callbacks.onOutput(msg);
    }
  }

  /**
   * Forcefully kills the agy child process
   */
  kill() {
    if (this.process) {
      this.process.kill('SIGTERM');
      this.process = null;
      this.state = 'closed';
    }
  }
}
