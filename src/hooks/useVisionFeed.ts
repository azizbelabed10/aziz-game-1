import { useCallback, useEffect, useRef, useState } from 'react';
import type { VisionFeedSource } from '../types/gaming';
import {
  DEFAULT_FRAME_DIFF_THRESHOLD,
  DEFAULT_VISION_INTERVAL_MS,
  computeFrameDelta,
  computeFrameLumaSignature,
  shouldTriggerAutonomousScan,
} from '../utils/visionAgents';

export type VisionFeedState = 'idle' | 'live' | 'paused' | 'scanning' | 'error';

export interface CapturedFrame {
  base64: string;
  mimeType: 'image/jpeg';
  previewDataUrl: string;
  sourceType: VisionFeedSource;
  frameDelta: number;
}

interface UseVisionFeedOptions<TResult> {
  intervalMs?: number;
  diffThreshold?: number;
  analyzeFrame: (frame: CapturedFrame) => Promise<TResult>;
  onResult: (result: TResult, frame: CapturedFrame) => void;
  onQuotaOrFatalError?: (message: string) => void;
}

const MAX_CAPTURE_WIDTH = 960;
const SIG_GRID = 8;

export function useVisionFeed<TResult>({
  intervalMs = DEFAULT_VISION_INTERVAL_MS,
  diffThreshold = DEFAULT_FRAME_DIFF_THRESHOLD,
  analyzeFrame,
  onResult,
  onQuotaOrFatalError,
}: UseVisionFeedOptions<TResult>) {
  const [sourceType, setSourceType] = useState<VisionFeedSource | null>(null);
  const [status, setStatus] = useState<VisionFeedState>('idle');
  const [isPaused, setIsPaused] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);
  const [lastPreviewUrl, setLastPreviewUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastSignatureRef = useRef<number[]>([]);
  const lastScanMsRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);

  const analyzeFrameRef = useRef(analyzeFrame);
  analyzeFrameRef.current = analyzeFrame;
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const onErrorRef = useRef(onQuotaOrFatalError);
  onErrorRef.current = onQuotaOrFatalError;

  const stopTracks = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track cleanup errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const stopFeed = useCallback(() => {
    stopTracks();
    setSourceType(null);
    setStatus('idle');
    setIsPaused(false);
    setIsAnalyzing(false);
    lastSignatureRef.current = [];
    lastScanMsRef.current = 0;
  }, [stopTracks]);

  useEffect(() => {
    return () => {
      stopTracks();
    };
  }, [stopTracks]);

  const attachStreamToVideo = useCallback(async (stream: MediaStream) => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    videoEl.srcObject = stream;
    try {
      await videoEl.play();
    } catch {
      // Autoplay might wait until metadata loads
    }
  }, []);

  const captureFromVideoElement = useCallback(
    (activeSource: VisionFeedSource): CapturedFrame | null => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return null;
      }

      if (!canvasRef.current) {
        canvasRef.current = document.createElement('canvas');
      }
      const canvas = canvasRef.current;
      const scale = Math.min(1, MAX_CAPTURE_WIDTH / video.videoWidth);
      const targetW = Math.max(64, Math.round(video.videoWidth * scale));
      const targetH = Math.max(64, Math.round(video.videoHeight * scale));
      canvas.width = targetW;
      canvas.height = targetH;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, targetW, targetH);

      const imageData = ctx.getImageData(0, 0, targetW, targetH);
      const nextSig = computeFrameLumaSignature(imageData.data, targetW, targetH, SIG_GRID);
      const frameDelta = computeFrameDelta(lastSignatureRef.current, nextSig);

      const previewDataUrl = canvas.toDataURL('image/jpeg', 0.78);
      const commaIdx = previewDataUrl.indexOf(',');
      if (commaIdx === -1) return null;

      return {
        base64: previewDataUrl.slice(commaIdx + 1),
        mimeType: 'image/jpeg',
        previewDataUrl,
        sourceType: activeSource,
        frameDelta,
      };
    },
    []
  );

  const runAnalysis = useCallback(
    async (frame: CapturedFrame, signatureAfter?: number[]) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setIsAnalyzing(true);
      setStatus('scanning');
      setErrorMsg(null);
      setLastPreviewUrl(frame.previewDataUrl);

      try {
        const result = await analyzeFrameRef.current(frame);
        if (signatureAfter) {
          lastSignatureRef.current = signatureAfter;
        }
        lastScanMsRef.current = Date.now();
        setScanCount((c) => c + 1);
        setLastScannedAt(new Date().toISOString());
        onResultRef.current(result, frame);
        setStatus((prev) => (prev === 'idle' ? 'idle' : isPaused ? 'paused' : 'live'));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Visual scan failed.';
        setErrorMsg(msg);
        // Auto-pause autonomous stream on quota/auth failures to avoid spamming API
        if (/quota|429|permission|api key/i.test(msg)) {
          setIsPaused(true);
          setStatus('paused');
        } else {
          setStatus(streamRef.current ? 'live' : 'error');
        }
        onErrorRef.current?.(msg);
      } finally {
        inFlightRef.current = false;
        setIsAnalyzing(false);
      }
    },
    [isPaused]
  );

  const scanCurrentStream = useCallback(
    async (force = false) => {
      if (!streamRef.current || !sourceType || sourceType === 'image') return;
      if (inFlightRef.current) return;

      const frame = captureFromVideoElement(sourceType);
      if (!frame) return;

      const nowMs = Date.now();
      const shouldScan = shouldTriggerAutonomousScan({
        nowMs,
        lastScanMs: lastScanMsRef.current,
        minIntervalMs: intervalMs,
        frameDelta: frame.frameDelta,
        diffThreshold,
        force,
      });

      if (!shouldScan) return;

      const video = videoRef.current;
      const canvas = canvasRef.current;
      let nextSig: number[] | undefined;
      if (video && canvas) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          nextSig = computeFrameLumaSignature(img.data, canvas.width, canvas.height, SIG_GRID);
        }
      }

      await runAnalysis(frame, nextSig);
    },
    [captureFromVideoElement, diffThreshold, intervalMs, runAnalysis, sourceType]
  );

  // Autonomous periodic tick while live feed is active & unpaused
  useEffect(() => {
    if (!streamRef.current || !sourceType || sourceType === 'image' || isPaused) {
      return;
    }

    const warmupTimer = window.setTimeout(() => {
      void scanCurrentStream(true);
    }, 900);

    const tickInterval = window.setInterval(() => {
      void scanCurrentStream(false);
    }, Math.max(2500, Math.min(intervalMs, 4000)));

    return () => {
      window.clearTimeout(warmupTimer);
      window.clearInterval(tickInterval);
    };
  }, [intervalMs, isPaused, scanCurrentStream, sourceType]);

  const startScreenFeed = useCallback(async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setErrorMsg('Screen capture is not supported in this browser. Use Upload Frame instead.');
      return;
    }

    stopTracks();
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 5, max: 15 } },
        audio: false,
      });

      streamRef.current = stream;
      lastSignatureRef.current = [];
      lastScanMsRef.current = 0;
      setIsPaused(false);
      setSourceType('screen');
      setStatus('live');

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          stopFeed();
        });
      }

      await attachStreamToVideo(stream);
    } catch (err) {
      const name = (err as { name?: string })?.name ?? '';
      if (name === 'NotAllowedError' || name === 'AbortError') {
        setErrorMsg('Screen share permission was cancelled or denied.');
      } else {
        setErrorMsg('Unable to start live screen feed in this environment. Use Upload Frame to test visual scanning.');
      }
      stopFeed();
    }
  }, [attachStreamToVideo, stopFeed, stopTracks]);

  const startCameraFeed = useCallback(async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Camera capture is not supported in this browser. Use Upload Frame instead.');
      return;
    }

    stopTracks();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });

      streamRef.current = stream;
      lastSignatureRef.current = [];
      lastScanMsRef.current = 0;
      setIsPaused(false);
      setSourceType('camera');
      setStatus('live');

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          stopFeed();
        });
      }

      await attachStreamToVideo(stream);
    } catch (err) {
      const name = (err as { name?: string })?.name ?? '';
      if (name === 'NotAllowedError') {
        setErrorMsg('Camera access denied. Grant permission or use Upload Frame.');
      } else {
        setErrorMsg('No camera device available here. Use Screen Feed or Upload Frame.');
      }
      stopFeed();
    }
  }, [attachStreamToVideo, stopFeed, stopTracks]);

  const analyzeUploadedFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        setErrorMsg('Select a valid PNG, JPEG, or WebP frame image.');
        return;
      }
      if (file.size > 8 * 1024 * 1024) {
        setErrorMsg('Image frame must be under 8 MB.');
        return;
      }

      setErrorMsg(null);
      stopTracks();
      setSourceType('image');

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('Failed to read image file.'));
        reader.readAsDataURL(file);
      });

      if (!dataUrl) {
        setErrorMsg('Could not read uploaded frame.');
        return;
      }

      // Downscale uploaded frame onto offscreen canvas for consistent fast vision payload
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Invalid image format.'));
        img.src = dataUrl;
      });

      const canvas = canvasRef.current ?? document.createElement('canvas');
      canvasRef.current = canvas;
      const scale = Math.min(1, MAX_CAPTURE_WIDTH / Math.max(1, img.width));
      canvas.width = Math.max(64, Math.round(img.width * scale));
      canvas.height = Math.max(64, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const jpegUrl = canvas.toDataURL('image/jpeg', 0.82);
      const commaIdx = jpegUrl.indexOf(',');
      if (commaIdx === -1) return;

      await runAnalysis({
        base64: jpegUrl.slice(commaIdx + 1),
        mimeType: 'image/jpeg',
        previewDataUrl: jpegUrl,
        sourceType: 'image',
        frameDelta: 1,
      });
    },
    [runAnalysis, stopTracks]
  );

  const togglePause = useCallback(() => {
    setIsPaused((prev) => {
      const next = !prev;
      setStatus(next ? 'paused' : streamRef.current ? 'live' : 'idle');
      return next;
    });
  }, []);

  return {
    videoRef,
    sourceType,
    status,
    isPaused,
    isAnalyzing,
    scanCount,
    lastScannedAt,
    lastPreviewUrl,
    errorMsg,
    clearError: () => setErrorMsg(null),
    startScreenFeed,
    startCameraFeed,
    analyzeUploadedFile,
    scanNow: () => scanCurrentStream(true),
    togglePause,
    stopFeed,
  };
}
