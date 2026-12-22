import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type UiLang = 'he' | 'en';

const STORAGE_KEY = 'glyphcraft_ui_lang';

interface I18nContextValue {
  lang: UiLang;
  isEn: boolean;
  dir: 'rtl' | 'ltr';
  setLang: (next: UiLang) => void;
  toggleLang: () => void;
  tr: (he: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'he',
  isEn: false,
  dir: 'rtl',
  setLang: () => {},
  toggleLang: () => {},
  tr: (he) => he,
});

function readInitialLang(): UiLang {
  if (typeof window === 'undefined') return 'he';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'he') return saved;
  } catch {
    // Ignore storage read errors
  }
  return 'he';
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<UiLang>(readInitialLang);

  const setLang = useCallback((next: UiLang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'he' ? 'en' : 'he');
  }, [lang, setLang]);

  useEffect(() => {
    const dir = lang === 'en' ? 'ltr' : 'rtl';
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
  }, [lang]);

  const tr = useCallback(
    (he: string, en: string) => (lang === 'en' ? en : he),
    [lang]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      isEn: lang === 'en',
      dir: lang === 'en' ? 'ltr' : 'rtl',
      setLang,
      toggleLang,
      tr,
    }),
    [lang, setLang, toggleLang, tr]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
