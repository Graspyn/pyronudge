// The prompt styles of in-app picture generation. The providers (fal.ai, ElevenLabs) are in ../models.

/** What the picture is for. It decides the style text added to the user's prompt. */
export const IMAGE_USES = ['reference', 'texture', 'keyframe'] as const;
export type ImageUse = (typeof IMAGE_USES)[number];

// Effect textures are stored as greyscale (the engine applies the palette), so textures are asked for that way.
const STYLE: Record<ImageUse, string> = {
  reference: '',
  texture:
    ' Stylized hand-painted game VFX texture, bold simple shapes with painterly detail, rendered in GREYSCALE ONLY' +
    ' (white = hottest and brightest, mid greys for the body, dark greys for shadows), a single element centred with a' +
    ' generous empty margin, on pure black #000000, no text, no frame, no checkerboard, no drop shadow.',
  keyframe:
    ' One frame of a game visual effect, a single effect centred with a generous empty margin, on pure black #000000,' +
    ' no character, no scenery, no text, no frame.',
};

export const styledPrompt = (prompt: string, use: ImageUse): string => prompt.trim().replace(/\s+$/, '') + STYLE[use];
