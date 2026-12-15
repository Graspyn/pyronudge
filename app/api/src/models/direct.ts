import table from './prices-direct.json' with { type: 'json' };

// What the Gemini and OpenAI providers share: their price table and the picture shapes.

type Entry = { perImage: number; note: string };
type Table = {
  gemini: { source: string; checked: string; unknown: number; models: Record<string, Entry> };
  openai: {
    source: string;
    checked: string;
    unknown: number;
    tokens: { textInput: number; imageInput: number; imageOutput: number; per: number; currency: string };
    models: Record<string, Entry>;
  };
};
export const DIRECT_PRICES = table as Table;

/** The aspect ratio of a fal.ai size preset (the texture pipeline names sizes that way). Default: square. */
export function aspectOf(imageSize: string | undefined): '1:1' | '16:9' | '9:16' | '4:3' | '3:4' {
  switch (imageSize) {
    case 'landscape_16_9':
      return '16:9';
    case 'portrait_16_9':
      return '9:16';
    case 'landscape_4_3':
      return '4:3';
    case 'portrait_4_3':
      return '3:4';
    default:
      return '1:1';
  }
}

/** A short, key-free piece of a provider's error answer for a message. */
export function shortDetail(text: string, redact: (t: string) => string): string {
  return redact(text.replace(/\s+/g, ' ').trim()).slice(0, 300);
}
