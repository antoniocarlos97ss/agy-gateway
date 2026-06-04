import fs from 'fs';
import path from 'path';
import config from './config.js';

/**
 * Scans the brain directory to list past Antigravity conversations
 * @returns {Array<{id: string, title: string, date: Date}>}
 */
export function listConversations() {
  const brainDir = config.brainDir;
  
  if (!fs.existsSync(brainDir)) {
    console.warn(`[sessions] Brain directory not found at: ${brainDir}`);
    return [];
  }

  const items = fs.readdirSync(brainDir);
  const conversations = [];

  for (const item of items) {
    const itemPath = path.join(brainDir, item);
    
    try {
      const stat = fs.statSync(itemPath);
      if (!stat.isDirectory()) continue;

      // Search for the transcript file inside system logs folder
      const logsDir = path.join(itemPath, '.system_generated', 'logs');
      const transcriptPath = path.join(logsDir, 'transcript.jsonl');
      
      let title = 'Conversa sem título';
      let date = stat.mtime;

      if (fs.existsSync(transcriptPath)) {
        const tStat = fs.statSync(transcriptPath);
        date = tStat.mtime; // Use file mtime as date

        // Read the file to extract the first user prompt
        const lines = fs.readFileSync(transcriptPath, 'utf8').split('\n');
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const step = JSON.parse(line);
            // Locate the first USER_INPUT step representing the user query
            if (step.type === 'USER_INPUT' && step.content) {
              title = step.content;
              break;
            }
          } catch (e) {
            // line parse error, ignore
          }
        }
      }

      // Truncate title for UI sizing
      if (title.length > 60) {
        title = title.substring(0, 57) + '...';
      }

      // Remove markdown brackets/code quotes for clean button titles
      title = title.replace(/[`*_\\[\\]()#]/g, '');

      conversations.push({
        id: item,
        title,
        date,
      });
    } catch (err) {
      console.error(`Error parsing session directory ${item}:`, err);
    }
  }

  // Return sorted by date (newest first)
  return conversations.sort((a, b) => b.date - a.date);
}
