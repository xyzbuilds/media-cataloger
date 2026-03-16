import { readFileSync } from 'node:fs';
import { parseTagResponse, photoTaggingPrompt } from '../prompts.js';
import type { TagResult, VisionProvider } from '../../types.js';

export class OllamaProvider implements VisionProvider {
  name = 'ollama';
  private baseUrl: string;
  private modelName: string;
  private timeoutMs: number;

  constructor(baseUrl: string = 'http://localhost:11434', modelName: string = 'llava:13b') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.modelName = modelName;
    this.timeoutMs = 120_000;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(5000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async tagAsset(imagePath: string, prompt?: string): Promise<TagResult> {
    const imageData = readFileSync(imagePath);
    const base64 = imageData.toString('base64');
    const tagPrompt = prompt || photoTaggingPrompt();

    let lastError: Error | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(`${this.baseUrl}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: this.modelName,
            prompt: tagPrompt,
            images: [base64],
            stream: false,
            options: {
              temperature: 0.1,
            },
          }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (!response.ok) {
          const errText = await response.text();
          throw new Error(`Ollama API error ${response.status}: ${errText}`);
        }

        const data = (await response.json()) as { response: string };
        const parsed = parseTagResponse(data.response);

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
          const backoff = Math.pow(2, attempt) * 2000; // Longer backoff for local
          await new Promise(r => setTimeout(r, backoff));
        }
      }
    }

    throw lastError || new Error('Failed to tag asset with Ollama');
  }
}
