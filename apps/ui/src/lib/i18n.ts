import faUI from "./faUI.json";
import { useSyncExternalStore } from "react";

export type Locale = "en" | "fa";

export const localeNames: Record<Locale, string> = {
  en: "English",
  fa: "فارسی",
};

const STORAGE_KEY = "tiscord.locale";

const en = {
  "app.skipToContent": "Skip to main content",
  "app.tagline": "Fast, lightweight voice & chat with Close Friend remote desktop.",
  "app.connecting": "Connecting…",
  "auth.login": "Sign in",
  "auth.loginTab": "Log in",
  "auth.register": "Create account",
  "auth.username": "Username",
  "auth.usernamePlaceholder": "Enter username",
  "auth.password": "Password",
  "auth.passwordPlaceholder": "Enter password",
  "auth.passwordNewPlaceholder": "At least 8 characters",
  "auth.newPassword": "New password",
  "auth.confirmPassword": "Confirm new password",
  "auth.totpCode": "2FA Code",
  "auth.logout": "Log out",
  "auth.forgotPassword": "Forgot password?",
  "auth.backToLogin": "Back to log in",
  "auth.resetPassword": "Reset password",
  "auth.recoveryCode": "One-time recovery code",
  "auth.continueWithKey": "Continue with Unified Cryptographic Key",
  "auth.restoreAndSignIn": "Restore and sign in",
  "auth.recoverKeyAccount": "Recover a key-only account",
  "auth.server": "Server",
  "auth.change": "Change",
  "auth.changeServer": "Change server",
  "auth.serverAddress": "Server address",
  "auth.continue": "Continue",
  "auth.serverRemember": "Tiscord remembers this server so you only set it up once.",
  "auth.cantReachServer": "Can't reach server",
  "auth.offlineHint": "Make sure Tiscord server is running and your connection is active.",
  "chat.placeholder": "Message #{channel}",
  "chat.send": "Send",
  "chat.retry": "Try again",
  "chat.uploadCancel": "Cancel upload",
  "chat.reconnecting": "Reconnecting to call…",
  "chat.jumpToUnread": "Jump to unread",
  "chat.newDivider": "NEW",
  "settings.title": "Settings",
  "settings.editProfileTitle": "Edit Profile & Activity",
  "settings.tab.account": "Edit Profile",
  "settings.tab.devices": "Devices",
  "settings.tab.password": "Password",
  "settings.tab.startup": "Startup",
  "settings.tab.appearance": "Appearance",
  "settings.tab.notifications": "Notifications",
  "settings.tab.activity": "Game Activity",
  "settings.tab.voice": "Voice & Audio",
  "settings.tab.keybinds": "Keybinds",
  "settings.tab.remote": "Remote Desktop",
  "settings.tab.bots": "Developer Bots",
  "settings.tab.updates": "Updates",
  "settings.tab.help": "Help",
  "settings.tab.server": "Change server",
  "settings.language": "Language",
  "settings.languageHint": "Switch interface language and layout direction (LTR / RTL).",
  "settings.theme": "Theme",
  "settings.themeDark": "Dark",
  "settings.themeLight": "Light",
  "settings.themeCustom": "Custom",
  "settings.interfaceFont": "Interface font",
  "settings.avatarRoundness": "Avatar roundness",
  "settings.highContrast": "High contrast",
  "settings.fontScale": "Font size",
  "settings.density": "Message density",
  "settings.streamerMode": "Streamer mode",
  "settings.helpDiagnostics": "Help & Diagnostics",
  "voice.groupCall": "Start group call",
  "voice.leaveCall": "Leave call",
  "error.generic": "Something went wrong",
} as const;

export type TranslationKey = keyof typeof en;

const fa: Record<TranslationKey, string> = {
  ...faUI,
  "app.skipToContent": "پرش به محتوای اصلی",
  "app.tagline": "گفت‌وگوی صوتی و متنی با دوستان و امکان کنترل از راه دور با اجازهٔ آن‌ها.",
  "app.connecting": "در حال اتصال…",
  "auth.login": "ورود",
  "auth.loginTab": "ورود",
  "auth.register": "ساخت حساب",
  "auth.username": "نام کاربری",
  "auth.usernamePlaceholder": "نام کاربری را وارد کنید",
  "auth.password": "رمز عبور",
  "auth.passwordPlaceholder": "رمز عبور را وارد کنید",
  "auth.passwordNewPlaceholder": "حداقل ۸ کاراکتر",
  "auth.newPassword": "رمز عبور جدید",
  "auth.confirmPassword": "تکرار رمز عبور جدید",
  "auth.totpCode": "کد ورود دومرحله‌ای",
  "auth.logout": "خروج",
  "auth.forgotPassword": "رمز عبور را فراموش کرده‌اید؟",
  "auth.backToLogin": "بازگشت به ورود",
  "auth.resetPassword": "بازیابی رمز عبور",
  "auth.recoveryCode": "کد بازیابی یک‌بارمصرف",
  "auth.continueWithKey": "ادامه با کلید رمزنگاری یکپارچه",
  "auth.restoreAndSignIn": "بازیابی پشتیبان و ورود",
  "auth.recoverKeyAccount": "بازیابی حساب مبتنی بر کلید",
  "auth.server": "سرور",
  "auth.change": "تغییر",
  "auth.changeServer": "تغییر سرور",
  "auth.serverAddress": "نشانی سرور",
  "auth.continue": "ادامه",
  "auth.serverRemember": "تایسکورد این سرور را به خاطر می‌سپارد تا فقط یک بار تنظیم کنید.",
  "auth.cantReachServer": "عدم دسترسی به سرور",
  "auth.offlineHint": "مطمئن شوید سرور Tiscord در حال اجراست و اتصال اینترنت شما برقرار است.",
  "chat.placeholder": "پیام در #{channel}",
  "chat.send": "ارسال",
  "chat.retry": "تلاش مجدد",
  "chat.uploadCancel": "لغو آپلود",
  "chat.reconnecting": "در حال اتصال مجدد به تماس…",
  "chat.jumpToUnread": "پرش به پیام‌های خوانده‌نشده",
  "chat.newDivider": "جدید",
  "settings.title": "تنظیمات",
  "settings.editProfileTitle": "ویرایش پروفایل و فعالیت",
  "settings.tab.account": "ویرایش پروفایل",
  "settings.tab.devices": "دستگاه‌ها",
  "settings.tab.password": "رمز عبور",
  "settings.tab.startup": "شروع خودکار",
  "settings.tab.appearance": "ظاهر",
  "settings.tab.notifications": "اعلان‌ها",
  "settings.tab.activity": "فعالیت بازی",
  "settings.tab.voice": "صدا و میکروفون",
  "settings.tab.keybinds": "میانبرهای کلیدی",
  "settings.tab.remote": "دسکتاپ از راه دور",
  "settings.tab.bots": "ربات‌های توسعه‌دهنده",
  "settings.tab.updates": "به‌روزرسانی‌ها",
  "settings.tab.help": "راهنما",
  "settings.tab.server": "تغییر سرور",
  "settings.language": "زبان",
  "settings.languageHint": "تغییر زبان رابط کاربری و جهت چیدمان (چپ‌به‌راست / راست‌به‌چپ).",
  "settings.theme": "تم",
  "settings.themeDark": "تیره",
  "settings.themeLight": "روشن",
  "settings.themeCustom": "سفارشی",
  "settings.interfaceFont": "فونت رابط کاربری",
  "settings.avatarRoundness": "گردی آواتار",
  "settings.highContrast": "کنتراست بالا",
  "settings.fontScale": "اندازهٔ فونت",
  "settings.density": "تراکم پیام‌ها",
  "settings.streamerMode": "حالت استریمر",
  "settings.helpDiagnostics": "راهنما و عیب‌یابی",
  "voice.groupCall": "آغاز تماس گروهی",
  "voice.leaveCall": "ترک تماس",
  "error.generic": "خطایی رخ داد",
};

const dictionaries: Record<Locale, Partial<Record<TranslationKey, string>>> = { en, fa };

export const translationKeys = [...Object.keys(en), ...Object.keys(faUI)];
export function formatLocale() {
  return getLocale() === "fa" ? "fa-IR" : "en-US";
}

let currentLocale: Locale = (() => {
  try { return localStorage.getItem(STORAGE_KEY) === "fa" ? "fa" : "en"; }
  catch { return "en"; }
})();

const listeners = new Set<() => void>();

export function applyLocaleToDocument(locale: Locale) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === "fa" ? "rtl" : "ltr";
}

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale) {
  if (currentLocale === locale) return;
  currentLocale = locale;
  try { localStorage.setItem(STORAGE_KEY, locale); } catch { /* session only */ }
  applyLocaleToDocument(locale);
  for (const fn of [...listeners]) {
    if (listeners.has(fn)) fn();
  }
}

export function useLocale(): Locale {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getLocale,
    () => "en",
  );
}

/** Translates a key in the active locale with automatic fallback to English and placeholder interpolation. */
export function t(key: TranslationKey | string, vars?: Record<string, string | number>, locale: Locale = currentLocale): string {
  const dict = dictionaries[locale] ?? en;
  const template = Object.hasOwn(dict, key) ? (dict as Record<string, string>)[key] : key;
  if (!vars) return template;
  // Substitute once so a username containing another placeholder stays literal.
  return template.replace(/\{(\w+)\}/g, (token, k: string) => {
    if (!Object.hasOwn(vars, k)) return token;
    const value = String(vars[k]);
    return locale === "fa" && /[\s@#:/]/.test(value) ? "\u2068" + value + "\u2069" : value;
  });
}
