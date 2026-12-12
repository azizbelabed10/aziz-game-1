import React, { useState } from 'react';
import { Languages, ShieldCheck } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { PWAInstallButton } from './PWAInstallButton';

interface TopAppBarProps {
  activeSectionTitle: string;
}

export const TopAppBar: React.FC<TopAppBarProps> = ({ activeSectionTitle }) => {
  const [imgError, setImgError] = useState(false);
  const { language, setLanguage, t } = useLanguage();

  return (
    <header className="sticky top-0 z-30 h-[52px] border-b border-white/[0.08] bg-[#090B10]/90 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#11151E]">
            {!imgError ? (
              <img
                src="/assets/aistudio/Starscourge_Radahn_concept_art_5c4b4f45.png"
                alt="RADAHN Logo"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <ShieldCheck className="h-4 w-4 text-[#00D4FF]" aria-hidden="true" />
            )}
          </div>
          <span className="font-display text-base font-bold tracking-wider text-white whitespace-nowrap shrink-0">
            RADAHN
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="hidden md:inline text-xs font-medium text-slate-400 whitespace-nowrap shrink-0">
            {activeSectionTitle}
          </span>

          <div
            role="group"
            aria-label={t.languageLabel}
            data-testid="language-switcher"
            className="inline-flex items-center gap-0.5 rounded-lg border border-white/10 bg-[#11151E] p-0.5"
          >
            <Languages className="mx-1.5 h-3.5 w-3.5 text-[#00D4FF] shrink-0" aria-hidden="true" />
            <button
              type="button"
              data-testid="lang-en-btn"
              aria-pressed={language === 'en'}
              onClick={() => setLanguage('en')}
              className={`min-h-[30px] rounded-md px-2 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                language === 'en'
                  ? 'bg-[#182232] text-[#00D4FF]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              data-testid="lang-ar-btn"
              aria-pressed={language === 'ar'}
              onClick={() => setLanguage('ar')}
              className={`min-h-[30px] rounded-md px-2 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                language === 'ar'
                  ? 'bg-[#182232] text-[#00D4FF]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              العربية
            </button>
          </div>

          <PWAInstallButton />
        </div>
      </div>
    </header>
  );
};
