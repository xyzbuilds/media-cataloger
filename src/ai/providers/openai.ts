import OpenAI from 'openai';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { parseTagResponse, photoTaggingPrompt } from '../prompts.js';
import type { TagResult, VisionProvider } from '../../types.js';

const MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.heic': 'image/heic',
  '.webp': 'image/webp',
};

export class OpenAIProvider implements VisionProvider {
  name = 'openai';
  private client: OpenAI;
  private modelName: string;
  private delayMs: number;
  private lastCallTime = 0;

  constructor(apiKey: string, modelName: string = 'gpt-4o') {
    this.client = new OpenAI({ apiKey });
    this.modelName = modelName;
    this.delayMs = 200;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.client.models.list();
      return true;
    } catch {
      return false;
    }
  }

  async tagAsset(imagePath: string, prompt?: string): Promise<TagResult> {
    // Rate limiting
    const now = Date.now();
    const elapsed = now - this.lastCallTime;
    if (elapsed < this.delayMs) {
      await new Promise(r => setTimeout(r, this.delayMs - elapsed));
    }
    this.lastCallTime = Date.now();

    const ext = extname(imagePath).toLowerCase();
    const mimeType = MIME_MAP[ext] || 'image/jpeg';
    const imageData = readFileSync(imagePath);
    const base64 = imageData.toString('base64');
    const dataUrl = `data:${mimeType};base64,${base64}`;

    const tagPrompt = prompt || photoTaggingPrompt();
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await this.client.chat.completions.create({
          model: this.modelName,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: tagPrompt },
                {
                  type: 'image_url',
                  image_url: { url: dataUrl, detail: 'low' },
                },
              ],
            },
          ],
          max_tokens: 1000,
        });

        const text = response.choices[0]?.message?.content || '';
        const parsed = parseTagResponse(text);

        return {
          tags: {
            scene: parsed.tags.scene as string,
            activity: parsed.tags.activity as string,
            objects: parsed.tags.objects as string[],
            mood: parsed.tags.mood as string,
            lighting: parsed.tags.lighting as string,
            timeOfDay: parsed.tags.time_of_day as string,
          },
          description: parsed.description,
          peopleCount: parsed.peopleCount,
        };
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (attempt < 2) {
          const backoff = Math.pow(2, attempt) * 1000;
          await new Promise(r => setTimeout(r, backoff));
        }
      }
    }

    throw lastError || new Error('Failed to tag asset with OpenAI');
  }
}
