// C01: Unicode emoji skin tones, recent history persistence, and :emoji: / #channel keyboard completion.

export type SkinTone = "" | "\u{1F3FB}" | "\u{1F3FC}" | "\u{1F3FD}" | "\u{1F3FE}" | "\u{1F3FF}";

const RECENTS_KEY = "tiscord.emoji.recents.v1";

export const SKIN_TONES: SkinTone[] = ["", "\u{1F3FB}", "\u{1F3FC}", "\u{1F3FD}", "\u{1F3FE}", "\u{1F3FF}"];

export function applySkinTone(baseEmoji: string, tone: SkinTone): string {
  if (!tone) return baseEmoji;
  // Strip variation selector before appending Fitzpatrick skin tone modifier.
  return baseEmoji.replace(/\uFE0F$/, "") + tone;
}

interface Usage { emoji: string; last: number; score: number }
const usageKey = "tiscord.emoji.usage.v2";
const week = 7 * 86400000;
const weight = (u: Usage, now: number) => u.score * 2 ** (Math.min(0, u.last - now) / week);

function usage(): Usage[] {
  try {
    const rows = JSON.parse(localStorage.getItem(usageKey) || "null");
    if (Array.isArray(rows)) return rows.filter(r => typeof r?.emoji === "string" && Number.isFinite(r.last) && Number.isFinite(r.score));
    const old = JSON.parse(localStorage.getItem(RECENTS_KEY) || "[]");
    return old.filter((e: unknown) => typeof e === "string").map((emoji: string) => ({ emoji, last: Date.now(), score: 1 }));
  } catch { return []; }
}

export function recordRecentEmoji(emoji: string, max = 24): string[] {
  const rows = usage();
  const last = Date.now();
  const prev = rows.find(r => r.emoji === emoji);
  const next = [{ emoji, last, score: 1 + (prev ? weight(prev, last) : 0) }, ...rows.filter(r => r.emoji !== emoji)].slice(0, 128);
  try { localStorage.setItem(usageKey, JSON.stringify(next)); } catch { /* private browsing */ }
  return next.slice(0, max).map(r => r.emoji);
}

export function getRecentEmojis(): string[] {
  return usage().slice(0, 24).map(r => r.emoji);
}

// Pin the last four picks, then blend recency with a weekly half-life for frequency.
export function suggestedEmojis() {
  const now = Date.now();
  const rows = usage();
  const rank = (r: Usage) => weight(r, now) + 2 ** (Math.min(0, r.last - now) / 86400000);
  return [...rows.slice(0, 4), ...rows.slice(4).sort((a,b) => rank(b) - rank(a))]
    .slice(0, 32).map(r => r.emoji);
}

export interface AutocompleteMatch {
  kind: "emoji" | "channel";
  token: string;
  items: { id: string; label: string; insert: string }[];
}

export function findComposerAutocomplete(
  text: string,
  cursor: number,
  emojis: { shortcode: string; value: string }[],
  channels: { id: string; name: string }[],
): AutocompleteMatch | null {
  const before = text.slice(0, cursor);
  const emojiMatch = before.match(/(?:^|\s):([a-z0-9_+-]{1,32})$/i);
  if (emojiMatch) {
    const q = emojiMatch[1].toLowerCase();
    const items = emojis
      .filter((e) => e.shortcode.toLowerCase().includes(q))
      .slice(0, 8)
      .map((e) => ({ id: e.shortcode, label: `:${e.shortcode}:`, insert: e.value }));
    return items.length > 0 ? { kind: "emoji", token: `:${emojiMatch[1]}`, items } : null;
  }
  const chanMatch = before.match(/(?:^|\s)#([a-z0-9_-]{1,32})$/i);
  if (chanMatch) {
    const q = chanMatch[1].toLowerCase();
    const items = channels
      .filter((c) => c.name.toLowerCase().includes(q))
      .slice(0, 8)
      .map((c) => ({ id: c.id, label: `#${c.name}`, insert: `<#${c.id}>` }));
    return items.length > 0 ? { kind: "channel", token: `#${chanMatch[1]}`, items } : null;
  }
  return null;
}
