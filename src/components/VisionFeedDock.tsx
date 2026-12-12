import React, { useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  ImagePlus,
  Loader2,
  Monitor,
  Pause,
  Play,
  ScanLine,
  Square,
  X,
} from 'lucide-react';
import type { VisionFeedSource } from '../types/gaming';
import type { VisionFeedState } from '../hooks/useVisionFeed';
import { useLanguage } from '../contexts/LanguageContext';

export const VISION_CADENCE_OPTIONS = [
  { value: 4000, label: 'Every 4s', key: 'every4s' as const },
  { value: 8000, label: 'Every 8s', key: 'every8s' as const },
  { value: 15000, label: 'Every 15s', key: 'every15s' as const },
] as const;

interface VisionFeedDockProps {
  title: string;
  subtitle: string;
  accent?: 'cyan' | 'emerald';
  videoRef: React.RefObject<HTMLVideoElement | null>;
  sourceType: VisionFeedSource | null;
  status: VisionFeedState;
  isPaused: boolean;
  isAnalyzing: boolean;
  scanCount: number;
  lastScannedAt: string | null;
  lastPreviewUrl: string | null;
  errorMsg: string | null;
  intervalMs: number;
  onChangeIntervalMs: (nextMs: number) => void;
  onStartScreen: () => void;
  onStartCamera: () => void;
  onUploadFrame: (file: File | undefined) => void;
  onScanNow: () => void;
  onTogglePause: () => void;
  onStop: () => void;
  onClearError: () => void;
  testIdPrefix?: string;
}

function formatScanClock(iso: string | null, fallbackLabel: string): string {
  if (!iso) return fallbackLabel;
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return fallbackLabel;
  }
}

export const VisionFeedDock: React.FC<VisionFeedDockProps> = ({
  title,
  subtitle,
  accent = 'cyan',
  videoRef,
  sourceType,
  status,
  isPaused,
  isAnalyzing,
  scanCount,
  lastScannedAt,
  lastPreviewUrl,
  errorMsg,
  intervalMs,
  onChangeIntervalMs,
  onStartScreen,
  onStartCamera,
  onUploadFrame,
  onScanNow,
  onTogglePause,
  onStop,
  onClearError,
  testIdPrefix = 'vision-dock',
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showPreview, setShowPreview] = useState(true);
  const { t } = useLanguage();

  const isLiveStream = sourceType === 'camera' || sourceType === 'screen';
  const accentText = accent === 'emerald' ? 'text-[#10B981]' : 'text-[#00D4FF]';
  const accentBorder =
    accent === 'emerald' ? 'border-[#10B981]/35' : 'border-[#00D4FF]/35';

  const statusText = isAnalyzing
    ? t.scanningFrame
    : isLiveStream
      ? isPaused
        ? sourceType === 'screen'
          ? t.pausedScreen
          : t.pausedCamera
        : sourceType === 'screen'
          ? t.autonomousActiveScreen
          : t.autonomousActiveCamera
      : sourceType === 'image'
        ? t.frameAnalyzed
        : t.standby;

  return (
    <section
      data-testid={`${testIdPrefix}-container`}
      aria-label={title}
      className={`rounded-2xl border ${
        isLiveStream && !isPaused ? accentBorder : 'border-white/[0.08]'
      } bg-[#11151E] p-3.5 sm:p-4`}
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Eye className={`h-4 w-4 shrink-0 ${accentText}`} aria-hidden="true" />
            <h2 className="font-display text-xs font-semibold text-white sm:text-sm">
              {title}
            </h2>
            <span
              data-testid={`${testIdPrefix}-status`}
              className={`font-mono text-[11px] font-medium ${
                isAnalyzing || (isLiveStream && !isPaused) ? accentText : 'text-slate-400'
              }`}
            >
              · {statusText}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {subtitle}
            {scanCount > 0
              ? ` · ${scanCount} ${t.scansUnit} · ${t.lastPrefix} ${formatScanClock(lastScannedAt, t.notScannedYet)}`
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
          <button
            type="button"
            onClick={onStartScreen}
            aria-label={t.screenFeed}
            data-testid={`${testIdPrefix}-screen-btn`}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sourceType === 'screen'
                ? 'border-[#00D4FF]/50 bg-[#00D4FF]/15 text-[#00D4FF]'
                : 'border-white/10 bg-[#090B10] text-slate-200 hover:border-[#00D4FF]/40 hover:text-white'
            }`}
          >
            <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.screenFeed}</span>
          </button>

          <button
            type="button"
            onClick={onStartCamera}
            aria-label={t.cameraFeed}
            data-testid={`${testIdPrefix}-camera-btn`}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sourceType === 'camera'
                ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]'
                : 'border-white/10 bg-[#090B10] text-slate-200 hover:border-[#10B981]/40 hover:text-white'
            }`}
          >
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.cameraFeed}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            data-testid={`${testIdPrefix}-file-input`}
            aria-label={t.scanFrame}
            onChange={(e) => {
              onUploadFrame(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={isAnalyzing}
            onClick={() => fileInputRef.current?.click()}
            aria-label={t.scanFrame}
            data-testid={`${testIdPrefix}-upload-btn`}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#00D4FF]/40 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isAnalyzing && sourceType === 'image' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00D4FF]" aria-hidden="true" />
            ) : (
              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{t.scanFrame}</span>
          </button>
        </div>
      </div>

      {/* Live Stream Controls */}
      {isLiveStream && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${testIdPrefix}-cadence`} className="text-[11px] text-slate-400">
              {t.cadence}
            </label>
            <select
              id={`${testIdPrefix}-cadence`}
              value={intervalMs}
              onChange={(e) => onChangeIntervalMs(Number(e.target.value))}
              className="min-h-[34px] rounded-lg border border-white/10 bg-[#090B10] px-2 text-xs text-slate-200 focus:border-[#00D4FF] focus:outline-none cursor-pointer"
            >
              {VISION_CADENCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t[opt.key]}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={isAnalyzing}
              onClick={onScanNow}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#00D4FF]/35 bg-[#0D1A26] px-2.5 text-xs font-semibold text-[#00D4FF] hover:bg-[#00D4FF]/20 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAnalyzing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isAnalyzing ? t.scanning : t.scanNow}</span>
            </button>

            <button
              type="button"
              onClick={onTogglePause}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#090B10] px-2.5 text-xs font-medium text-slate-200 hover:border-white/25 cursor-pointer"
            >
              {isPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                  <span>{t.resume}</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  <span>{t.pause}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onStop}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-rose-500/35 bg-[#1B1014] px-2.5 text-xs font-medium text-rose-200 hover:bg-rose-500/20 cursor-pointer"
            >
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              <span>{t.stopFeed}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            aria-expanded={showPreview}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-slate-400 hover:bg-white/5 hover:text-white cursor-pointer"
          >
            <span>{showPreview ? t.hidePreview : t.showPreview}</span>
            {showPreview ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      )}

      {/* Hidden/Visible Video Element for MediaStream Capture */}
      <div
        className={`mt-3 overflow-hidden rounded-xl border border-white/[0.08] bg-[#090B10] ${
          isLiveStream && showPreview ? 'block' : 'hidden'
        }`}
      >
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className="max-h-48 w-full object-contain"
        />
      </div>

      {/* Compact Last Captured Image Preview when uploaded */}
      {!isLiveStream && lastPreviewUrl && status !== 'idle' && (
        <div className="mt-2.5 flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#090B10] p-2">
          <img
            src={lastPreviewUrl}
            alt={t.lastAnalyzedFrame}
            className="h-12 w-20 rounded-lg border border-white/10 object-cover"
          />
          <div className="min-w-0 flex-1 text-[11px] text-slate-300">
            <div className="font-medium text-white">
              {isAnalyzing ? t.analyzingCapturedFrame : t.lastAnalyzedFrame}
            </div>
            <div className="text-slate-400">{formatScanClock(lastScannedAt, t.notScannedYet)}</div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-[#1B1014] px-3 py-2 text-xs text-rose-200"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={onClearError}
            aria-label="Dismiss vision feed error"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-rose-200 hover:bg-white/10 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
};
