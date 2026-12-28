import { Apple, Car, Clock3, Flag, Hand, Heart, Lightbulb, PawPrint, Search, Smile, Sticker, Volleyball, X } from "lucide-react";
import { useMemo, useState } from "react";
import { emojiUrl, type GuildEmoji, type GuildSticker, stickerUrl } from "../lib/api";
import { SKIN_TONES, suggestedEmojis } from "../lib/emojiHelper";
import { useLocale } from "../lib/i18n";
import data from "../lib/emojiData.json";

const categories = [
  ["Smileys & Emotion", "شکلک‌ها و احساسات", Smile],
  ["People & Body", "افراد و حرکات", Hand],
  ["Animals & Nature", "حیوانات و طبیعت", PawPrint],
  ["Food & Drink", "خوراکی‌ها و نوشیدنی‌ها", Apple],
  ["Activities", "فعالیت‌ها", Volleyball],
  ["Travel & Places", "سفر و مکان‌ها", Car],
  ["Objects", "اشیا", Lightbulb],
  ["Symbols", "نمادها", Heart],
  ["Flags", "پرچم‌ها", Flag],
] as const;
const normalize = (s: string) => s.toLowerCase().replaceAll("ي","ی").replaceAll("ك","ک").replace(/[\u200c\ufe0f_]/g,"");
const entries = data.map(([group, char, en, fa, tags, ...tones]) => ({
  group, char, tones, en, fa: fa || en, keywords: normalize([en, fa, tags, char].join(" ")),
}));
const byChar = new Map(entries.flatMap(e => [e.char, ...e.tones].map(char => [normalize(char), { ...e, char }] as const)));
const toneKey = "tiscord.emoji.tone";

/** Renders either a Unicode emoji or a custom server reaction (`custom:<id>:<name>`). */
export function ReactionIcon({ emoji }: { emoji: string }) {
  if (emoji.startsWith("custom:")) {
    const [, id, name] = emoji.split(":");
    if (id && name) {
      return <img className="rx-custom-img" src={emojiUrl(id)} alt={`:${name}:`} data-tooltip={`:${name}:`} />;
    }
  }
  return <span className="rx-emoji">{emoji}</span>;
}

export function EmojiPicker({
  guildEmojis = [],
  guildStickers = [],
  mode,
  onPick,
  onPickSticker,
}: {
  guildEmojis?: GuildEmoji[];
  guildStickers?: GuildSticker[];
  /** "text" inserts `:name:` for custom emojis; "reaction" returns `custom:<id>:<name>`. */
  mode: "text" | "reaction";
  onPick: (value: string) => void;
  onPickSticker?: (sticker: GuildSticker) => void;
}) {
  const showStickers = mode === "text" && guildStickers.length > 0 && !!onPickSticker;
  const [tonesOpen, setTonesOpen] = useState(false);
  const [tone, setTone] = useState(() => {
    try { return Math.max(0, SKIN_TONES.findIndex(t => t === localStorage.getItem(toneKey))); }
    catch { return 0; }
  });
  const [query, setQuery] = useState("");
  const fa = useLocale() === "fa";
  const recent = useMemo(() => suggestedEmojis().map(c => byChar.get(normalize(c))).filter(e => !!e), []);
  const [cat, setCat] = useState<string>(recent.length ? "recent" : categories[0][0]);
  const serverLabel = fa ? "ایموجی‌های سرور" : "Server Emojis";
  const stickerLabel = fa ? "استیکرهای سرور" : "Server Stickers";
  const historyLabel = fa ? "اخیر و پراستفاده" : "Recent & Frequent";
  const category = categories.find(c => c[0] === cat);
  const searchLabel = fa ? (showStickers ? "جست‌وجوی ایموجی و استیکر" : "جست‌وجوی ایموجی") :
    (showStickers ? "Search emojis & stickers" : "Search emojis");

  const toneLabel = fa ? "رنگ پوست" : "Skin tone";
  const q = query.trim().toLowerCase();

  const filteredCustom = useMemo(() => {
    if (!q) return guildEmojis;
    return guildEmojis.filter((e) => e.name.toLowerCase().includes(q));
  }, [guildEmojis, q]);

  const filteredStickers = useMemo(() => {
    if (!showStickers) return [];
    if (!q) return guildStickers;
    return guildStickers.filter(
      (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
    );
  }, [guildStickers, q, showStickers]);

  const filteredUnicode = useMemo(() => {
    if (q) {
      const term = normalize(q);
      const exact = byChar.get(term);
      return exact ? [exact] : entries.filter(e => e.keywords.includes(term));
    }
    return entries.filter(e => e.group === (cat === "recent" ? categories[0][0] : cat));
  }, [cat, q]);

  function renderCell(e: typeof entries[number], keepTone = false) {
    const char = keepTone ? e.char : e.tones[tone - 1] ?? e.char;
    return <button key={char} type="button" className="ep-cell"
      aria-label={fa ? e.fa : e.en} data-tooltip={fa ? e.fa : e.en}
      onClick={() => onPick(char)}>{char}</button>;
  }

  return (
    <div className="emoji-picker" onClick={(e) => e.stopPropagation()}>
      <div className="ep-search">
        <Search size={13} strokeWidth={2} />
        <input
          type="text"
          aria-label={searchLabel} placeholder={searchLabel} dir={query ? "auto" : undefined}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
        {query && <button type="button" className="ep-tab" aria-label={fa ? "پاک کردن" : "Clear"} onClick={() => setQuery("")}><X size={15}/></button>}
        <button type="button" className="ep-tab ep-tone" aria-expanded={tonesOpen}
          aria-label={toneLabel} data-tooltip={toneLabel} onClick={() => setTonesOpen(!tonesOpen)}>👋{SKIN_TONES[tone]}</button>
      </div>
      {tonesOpen && <div className="ep-tones">
        {SKIN_TONES.map((t, i) => <button key={t} type="button" className="ep-cell" aria-pressed={tone === i}
          onClick={() => {
            setTone(i);
            setTonesOpen(false);
            try { localStorage.setItem(toneKey, t); } catch { /* session only */ }
          }}>👋{t}</button>)}
      </div>}

      <div className="ep-grid-wrap" key={q || cat}>
        {(q || cat === "stickers") && filteredStickers.length > 0 && onPickSticker && (
          <div className="ep-sec">
            <div className="ep-sec-title">{stickerLabel}</div>
            <div className="ep-sticker-grid">
              {filteredStickers.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className="ep-sticker-cell"
                  data-tooltip={st.description ? `${st.name} — ${st.description}` : st.name}
                  onClick={() => onPickSticker(st)}
                >
                  <img src={stickerUrl(st.id)} alt={st.name} />
                  <span>{st.name}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {(q || cat === "server") && filteredCustom.length > 0 && (
          <div className="ep-sec">
            <div className="ep-sec-title">{serverLabel}</div>
            <div className="ep-grid">
              {filteredCustom.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className="ep-cell"
                  data-tooltip={`:${e.name}:`}
                  onClick={() => onPick(mode === "reaction" ? `custom:${e.id}:${e.name}` : `:${e.name}: `)}
                >
                  <img className="ep-custom-img" src={emojiUrl(e.id)} alt={`:${e.name}:`} />
                </button>
              ))}
            </div>
          </div>
        )}

        {!q && cat === "recent" && <div className="ep-sec">
          <div className="ep-sec-title">{historyLabel}</div>
          <div className="ep-grid">{recent.map(e => renderCell(e, true))}</div>
        </div>}
        {(q || (cat !== "server" && cat !== "stickers")) && (
          <div className="ep-sec">
            {!q && <div className="ep-sec-title">{(category ?? categories[0])[fa ? 1 : 0]}</div>}
            <div className="ep-grid">{filteredUnicode.map(e => renderCell(e, !!q && byChar.has(normalize(q))))}</div>
            {q && filteredUnicode.length === 0 && filteredCustom.length === 0 && filteredStickers.length === 0 && (
              <p className="ep-empty">{fa ? "نتیجه‌ای پیدا نشد" : "No results found"}</p>
            )}
          </div>
        )}
      </div>
      {!q && (
        <div className="ep-tabs">
          {!!recent.length && <button type="button" className="ep-tab" aria-pressed={cat === "recent"}
            aria-label={historyLabel} data-tooltip={historyLabel} onClick={() => setCat("recent")}><Clock3 size={17}/></button>}
          {categories.map(([id, label, Icon]) => (
            <button key={id} type="button" className="ep-tab" aria-pressed={cat === id}
              aria-label={fa ? label : id} data-tooltip={fa ? label : id} onClick={() => setCat(id)}>
              <Icon size={17} strokeWidth={1.8}/>
            </button>
          ))}
          {guildEmojis.length > 0 && (
            <button
              type="button"
              className={"ep-tab" + (cat === "server" ? " active" : "")}
              aria-label={serverLabel} data-tooltip={serverLabel}
              onClick={() => setCat("server")}
            >
              <img className="ep-tab-img" src={emojiUrl(guildEmojis[0].id)} alt="" />
            </button>
          )}
          {showStickers && (
            <button
              type="button"
              className={"ep-tab" + (cat === "stickers" ? " active" : "")}
              aria-label={stickerLabel} data-tooltip={stickerLabel}
              onClick={() => setCat("stickers")}
            >
              <Sticker size={15} strokeWidth={1.9} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
