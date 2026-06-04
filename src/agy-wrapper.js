import { spawn } from 'child_process';
import config from './config.js';

// Regex to strip ANSI colors/cursor escape codes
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
   * @param {function} callbacks.onPromptRequired - Awaiting prompt trigger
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
  }

  /**
   * Starts a new or continued agy process
   * @param {string} conversationId - Optional past session UUID to resume
   */
  start(conversationId = null) {
    if (this.process) {
      console.warn(`[AgySession][${this.chatId}] Process already active.`);
      return;
    }

    const args = [];
    if (conversationId) {
      args.push('--conversation', conversationId);
    } else {
      // Start a fresh interactive session
      // Wait, we can pass --prompt-interactive if we want, or just start raw
      args.push('--prompt-interactive', 'Comece uma nova conversa de trabalho.');
    }

    console.log(`[AgySession][${this.chatId}] Spawning: ${config.agyBin} ${args.join(' ')}`);
    
    // Spawn with shell true or false (false is safer on VPS)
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

    // Debounce Telegram messages so we send formatted blocks rather than typing characters
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    
    // If we are awaiting permission, flush immediately to inform the user
    const flushDelay = this.state === 'awaiting_permission' ? 100 : 800;
    this.debounceTimer = setTimeout(() => this.flushBuffer(), flushDelay);
  }

  /**
   * Checks if stdout contains a permission block or is waiting for next message
   */
  analyzeBufferForPrompts(newText) {
    const lines = newText.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // Check if it's asking for tool/command execution approval
      // Example: "Do you want to run..." or "Allow command execution?" or "[y/N]"
      if (
        (line.includes('[y/N]') || line.includes('(y/n)') || line.includes('[Y/n]') || line.includes('[Allow/Deny]')) &&
        (line.toLowerCase().includes('run') || 
         line.toLowerCase().includes('allow') || 
         line.toLowerCase().includes('execute') ||
         line.toLowerCase().includes('permission') ||
         line.toLowerCase().includes('approve'))
      ) {
        this.state = 'awaiting_permission';
        
        // Try to locate the command being requested.
        // Usually, the CLI prints the command on the preceding line or lines
        let command = 'Comando desconhecido';
        
        // Search backwards in the accumulated lines or current chunk
        const fullBufferLines = this.outputBuffer.split('\n');
        // Let's inspect the last 5 lines for commands or details
        const contextLines = fullBufferLines.slice(-6);
        command = contextLines.join('\n').trim();

        this.pendingPermissionDetails = { command };
        
        if (this.callbacks.onPermissionRequired) {
          this.callbacks.onPermissionRequired(command);
        }
        break;
      }
      
      // Check if it's waiting for standard user prompt
      // Example: "You (Enter your message):" or "You:"
      if (
        line.toLowerCase().includes('you (enter your message):') || 
        line.toLowerCase().includes('enter a prompt:') ||
        line === 'You:'
      ) {
        this.state = 'idle';
        if (this.callbacks.onPromptRequired) {
          this.callbacks.onPromptRequired();
        }
      }
    }
  }

  /**
   * Writes text message to the agy process stdin
   */
  sendPrompt(message) {
    if (!this.process || this.state === 'closed') {
      throw new Error('Sessão encerrada ou inativa.');
    }
    
    console.log(`[AgySession][${this.chatId}] Writing prompt:`, message);
    this.state = 'running';
    this.process.stdin.write(message + '\n');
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
    
    // Strip standard prompt footers to keep Telegram output clean
    textToSend = textToSend.replace(/You \(Enter your message\):/gi, '');
    textToSend = textToSend.replace(/You:/g, '');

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
