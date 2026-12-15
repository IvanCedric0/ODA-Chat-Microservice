const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<]+/gi;
const TRAILING_PUNCTUATION_PATTERN = /[.,!?;:)\]}]+$/;

export const normalizeMessageLink = (value) => {
  if (typeof value !== 'string') return null;

  const normalizedValue = value.trim();
  const candidate = normalizedValue.toLowerCase().startsWith('www.')
    ? `https://${normalizedValue}`
    : normalizedValue;

  try {
    const url = new URL(candidate);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url.href;
  } catch {
    return null;
  }
};

export const splitMessageLinks = (text) => {
  if (typeof text !== 'string' || text.length === 0) return [];

  const segments = [];
  let cursor = 0;

  for (const match of text.matchAll(URL_PATTERN)) {
    const matchIndex = match.index ?? 0;
    let urlText = match[0];
    const trailingPunctuation = urlText.match(TRAILING_PUNCTUATION_PATTERN)?.[0] || '';
    if (trailingPunctuation) {
      urlText = urlText.slice(0, -trailingPunctuation.length);
    }

    const href = normalizeMessageLink(urlText);
    if (!href) continue;

    if (matchIndex > cursor) {
      segments.push({ type: 'text', text: text.slice(cursor, matchIndex) });
    }
    segments.push({ type: 'link', text: urlText, href });
    cursor = matchIndex + urlText.length;

    if (trailingPunctuation) {
      segments.push({ type: 'text', text: trailingPunctuation });
      cursor += trailingPunctuation.length;
    }
  }

  if (cursor < text.length) {
    segments.push({ type: 'text', text: text.slice(cursor) });
  }

  return segments;
};
