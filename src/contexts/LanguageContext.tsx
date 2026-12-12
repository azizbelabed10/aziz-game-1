import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  type AppLanguage,
  type TranslationDictionary,
  applyDocumentLanguage,
  getStoredLanguage,
  getTranslations,
  saveStoredLanguage,
} from '../utils/i18n';

interface LanguageContextValue {
  language: AppLanguage;
  isRtl: boolean;
  setLanguage: (lang: AppLanguage) => void;
  toggleLanguage: () => void;
  t: TranslationDictionary;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<AppLanguage>(() => {
    const initial = getStoredLanguage();
    applyDocumentLanguage(initial);
    return initial;
  });

  useEffect(() => {
    applyDocumentLanguage(language);
    saveStoredLanguage(language);
  }, [language]);

  const setLanguage = useCallback((next: AppLanguage) => {
    setLanguageState(next);
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguageState((prev) => (prev === 'ar' ? 'en' : 'ar'));
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      isRtl: language === 'ar',
      setLanguage,
      toggleLanguage,
      t: getTranslations(language),
    }),
    [language, setLanguage, toggleLanguage]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    const fallbackLang: AppLanguage = 'en';
    return {
      language: fallbackLang,
      isRtl: false,
      setLanguage: () => undefined,
      toggleLanguage: () => undefined,
      t: getTranslations(fallbackLang),
    };
  }
  return ctx;
}
