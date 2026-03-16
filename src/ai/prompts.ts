export function photoTaggingPrompt(): string {
  return `Analyze this image and return a JSON object with the following structure. Return ONLY valid JSON, no markdown fences or extra text.

{
  "tags": {
    "scene": "indoor" or "outdoor" or "nature" or "urban" or "mixed",
    "activity": "description of activity happening",
    "objects": ["list", "of", "notable", "objects"],
    "mood": "description of mood/atmosphere",
    "lighting": "description of lighting conditions",
    "time_of_day": "morning" or "afternoon" or "evening" or "night" or "unknown"
  },
  "description": "1-2 sentence natural language description of the image",
  "people_count": 0
}`;
}

export function videoFrameTaggingPrompt(): string {
  return `Analyze this video frame and return a JSON object with the following structure. Return ONLY valid JSON, no markdown fences or extra text.

{
  "tags": {
    "scene": "indoor" or "outdoor" or "nature" or "urban" or "mixed",
    "activity": "description of activity happening",
    "objects": ["list", "of", "notable", "objects"],
    "mood": "description of mood/atmosphere",
    "lighting": "description of lighting conditions",
    "time_of_day": "morning" or "afternoon" or "evening" or "night" or "unknown"
  },
  "description": "1-2 sentence natural language description of what is happening in this video segment",
  "people_count": 0
}`;
}

export function parseTagResponse(raw: string): {
  tags: Record<string, unknown>;
  description: string;
  peopleCount: number;
} {
  // Try direct parse
  let parsed: Record<string, unknown> | null = null;

  try {
    parsed = JSON.parse(raw);
  } catch {
    // Try extracting JSON from markdown fences
    const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenceMatch) {
      try {
        parsed = JSON.parse(fenceMatch[1].trim());
      } catch { /* continue */ }
    }

    // Try finding JSON object in text
    if (!parsed) {
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          parsed = JSON.parse(jsonMatch[0]);
        } catch { /* continue */ }
      }
    }
  }

  if (!parsed) {
    throw new Error(`Failed to parse AI response as JSON: ${raw.substring(0, 200)}`);
  }

  const tags = (parsed.tags as Record<string, unknown>) ?? {};
  const description = (parsed.description as string) ?? '';
  const peopleCount = (parsed.people_count as number) ?? 0;

  return { tags, description, peopleCount };
}
