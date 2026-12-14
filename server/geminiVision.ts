import { GoogleGenAI, Type } from '@google/genai';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface DetectedGlyphLabel {
  id: string;
  char: string;
  confidence: string;
}

/**
 * Uses Gemini Vision (gemini-4-hydrogen) to identify numbered glyph boxes
 * in an annotated specimen image, even when the source image is blurry or noisy.
 */
export async function recognizeAnnotatedGlyphs(
  annotatedImageBase64: string,
  mimeType: string,
  expectedIds: string[],
  hintLanguage: string
): Promise<DetectedGlyphLabel[]> {
  const ai = getAiClient();

  const prompt = `You are a typography OCR expert. The attached image shows a font specimen where each detected character has a numbered bounding box (0, 1, 2, ...).
Identify the exact single character inside each numbered box (Hebrew letters like א ב ג ד ה ו ז ח ט י כ ך ל מ ם נ ן ס ע פ ף צ ץ ק ר ש ת, Latin letters A-Z a-z, digits 0-9, or punctuation).
Language hint: ${hintLanguage}.
Box IDs present in image: ${expectedIds.join(', ')}.
Return one entry per box ID with the exact single character (or "?" if completely unrecognizable) and confidence ("high", "medium", or "low").`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'image/png',
            data: annotatedImageBase64,
          },
        },
        { text: prompt },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            char: { type: Type.STRING },
            confidence: { type: Type.STRING },
          },
          required: ['id', 'char', 'confidence'],
        },
      },
    },
  });

  const rawText = (response.text ?? '[]').trim();
  const parsed = JSON.parse(rawText) as DetectedGlyphLabel[];
  return Array.isArray(parsed) ? parsed : [];
}
