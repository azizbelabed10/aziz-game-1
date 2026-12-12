import React from 'react';
import { ExternalLink, Globe } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { GamingNewsSource } from '../types/gaming';

interface SourceCitationsProps {
  sources?: GamingNewsSource[];
  accentColor?: 'cyan' | 'emerald';
}

export const SourceCitations: React.FC<SourceCitationsProps> = ({
  sources,
  accentColor = 'cyan',
}) => {
  const { t } = useLanguage();
  if (!sources || sources.length === 0) return null;

  const hoverClass =
    accentColor === 'emerald'
      ? 'hover:border-[#10B981]/45 hover:text-[#10B981]'
      : 'hover:border-[#00D4FF]/45 hover:text-[#00D4FF]';

  return (
    <div className="mt-3 border-t border-white/[0.06] pt-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
        <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{t.verifiedSources}</span>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {sources.slice(0, 5).map((src) => (
          <a
            key={src.url}
            href={src.url}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-[32px] max-w-full items-center gap-1 rounded-lg border border-white/10 bg-[#11151E] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors ${hoverClass}`}
          >
            <span className="max-w-[200px] truncate">{src.title}</span>
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
          </a>
        ))}
      </div>
    </div>
  );
};
