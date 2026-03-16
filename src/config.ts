import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { parse as parseYaml } from 'yaml';
import type { AppConfig } from './types.js';

const CONFIG_DIR = join(homedir(), '.media-cataloger');
const CONFIG_FILE = join(CONFIG_DIR, 'config.yaml');

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const defaults: AppConfig = {
    defaultModel: 'gemini',
    ollamaUrl: 'http://localhost:11434',
    ollamaModel: 'llava:13b',
    dbPath: './catalog.db',
  };

  // Load config file if exists
  let fileConfig: Partial<AppConfig> = {};
  if (existsSync(CONFIG_FILE)) {
    try {
      const raw = readFileSync(CONFIG_FILE, 'utf-8');
      const parsed = parseYaml(raw) as Record<string, string>;
      fileConfig = {
        defaultModel: parsed.default_model,
        geminiApiKey: parsed.gemini_api_key,
        openaiApiKey: parsed.openai_api_key,
        ollamaUrl: parsed.ollama_url,
        ollamaModel: parsed.ollama_model,
      };
    } catch {
      // Ignore invalid config file
    }
  }

  // Environment variables
  const envConfig: Partial<AppConfig> = {};
  if (process.env.GEMINI_API_KEY) envConfig.geminiApiKey = process.env.GEMINI_API_KEY;
  if (process.env.OPENAI_API_KEY) envConfig.openaiApiKey = process.env.OPENAI_API_KEY;
  if (process.env.OLLAMA_URL) envConfig.ollamaUrl = process.env.OLLAMA_URL;
  if (process.env.OLLAMA_MODEL) envConfig.ollamaModel = process.env.OLLAMA_MODEL;

  return {
    ...defaults,
    ...stripUndefined(fileConfig),
    ...stripUndefined(envConfig),
    ...stripUndefined(overrides),
  };
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      (result as Record<string, unknown>)[key] = value;
    }
  }
  return result;
}
