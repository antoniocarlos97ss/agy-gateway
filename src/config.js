import dotenv from 'dotenv';
import path from 'path';
import os from 'os';

dotenv.config();

const allowedUsersRaw = process.env.ALLOWED_USERS || '';
const allowedUsers = allowedUsersRaw
  ? allowedUsersRaw.split(',').map(id => parseInt(id.trim(), 10)).filter(id => !isNaN(id))
  : [];

// Resolve default brain directory path based on the operating system
const defaultBrainDir = path.join(
  os.homedir(),
  '.gemini',
  'antigravity-cli',
  'brain'
);

const config = {
  telegramToken: process.env.TELEGRAM_BOT_TOKEN,
  allowedUsers,
  agyBin: process.env.AGY_BIN || 'agy',
  brainDir: process.env.BRAIN_DIR || defaultBrainDir,
};

export default config;
