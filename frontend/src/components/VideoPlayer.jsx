import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Maximize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { axiosInstance } from "../lib/axios";

const formatTime = (seconds = 0) => {
  if (!Number.isFinite(seconds)) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${minutes}:${remainder.toString().padStart(2, "0")}`;
};

const optimizeVideoUrl = (src) => {
  if (!src) return src;

  try {
    const url = new URL(src);
    if (url.hostname !== "res.cloudinary.com") return src;

    const uploadPath = "/video/upload/";
    if (!url.pathname.includes(uploadPath)) return src;

    const remainder = url.pathname.split(uploadPath)[1];
    if (remainder.startsWith("q_auto/") || remainder.startsWith("f_auto/")) {
      return src;
    }

    return src.replace(uploadPath, `${uploadPath}q_auto/f_auto/`);
  } catch {
    return src;
  }
};

const VideoPlayer = ({
  src,
  className = "",
  fit = "contain",
  autoPlay = false,
  compact = false,
  naturalRatio = false,
}) => {
  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const [shouldPreload, setShouldPreload] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [videoRatio, setVideoRatio] = useState(null);
  const [videoError, setVideoError] = useState(false);
  const isB2Video = src?.startsWith("b2://");
  const apiBase = (axiosInstance.defaults.baseURL || "/api").replace(/\/$/, "");
  const videoKey = isB2Video ? src.slice(5) : null;
  const videoSrc = isB2Video
    ? `${apiBase}/upload/video/b2/${encodeURIComponent(videoKey)}`
    : optimizeVideoUrl(src);
  const cachePrimeUrl = isB2Video
    ? `${apiBase}/upload/video/b2-prime/${encodeURIComponent(videoKey)}`
    : null;
  const [cachePrimed, setCachePrimed] = useState(false);
  const [streamWithoutCache, setStreamWithoutCache] = useState(false);
  const [isPreparingCache, setIsPreparingCache] = useState(false);
  const [cachePreparationError, setCachePreparationError] = useState("");
  const cachePreparationRef = useRef(false);
  const cachePreparationAbortRef = useRef(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (typeof IntersectionObserver === "undefined") {
      setShouldPreload(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldPreload(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px 0px" }
    );

    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.pause();
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setLoaded(false);
    setIsBuffering(false);
    setVideoRatio(null);
    setVideoError(false);
    setCachePrimed(false);
    setStreamWithoutCache(false);
    setIsPreparingCache(false);
    setCachePreparationError("");
    cachePreparationRef.current = false;
    cachePreparationAbortRef.current?.abort();
    video.load();
  }, [videoSrc]);

  useEffect(
    () => () => {
      cachePreparationAbortRef.current?.abort();
    },
    []
  );

  const playVideo = async (video) => {
    setShouldPreload(true);
    setIsBuffering(true);
    try {
      await video.play();
    } catch {
      setPlaying(false);
      setIsBuffering(false);
      setVideoError(true);
    }
  };

  const prepareCacheAndPlay = async (video) => {
    if (!cachePrimeUrl || cachePreparationRef.current) return;

    cachePreparationRef.current = true;
    const controller = new AbortController();
    cachePreparationAbortRef.current = controller;
    setVideoError(false);
    setCachePreparationError("");
    setIsPreparingCache(true);
    setIsBuffering(true);

    try {
      const response = await fetch(cachePrimeUrl, {
        credentials: "omit",
        signal: controller.signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.message || "Video could not be cached");
      }

      setCachePrimed(true);
      video.load();
      await video.play();
    } catch (error) {
      if (error.name === "AbortError") {
        setIsBuffering(false);
        return;
      }

      setCachePreparationError(
        error.message || "Video could not be prepared for playback"
      );
      setPlaying(false);
      setIsBuffering(false);
    } finally {
      cachePreparationRef.current = false;
      cachePreparationAbortRef.current = null;
      setIsPreparingCache(false);
    }
  };

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused) {
      if (cachePrimeUrl && !cachePrimed && !streamWithoutCache) {
        await prepareCacheAndPlay(video);
      } else {
        await playVideo(video);
      }
    } else {
      video.pause();
    }
  };

  const retryVideo = async () => {
    const video = videoRef.current;
    if (!video) return;

    setVideoError(false);
    setLoaded(false);
    if (cachePrimeUrl && !cachePrimed && !streamWithoutCache) {
      await prepareCacheAndPlay(video);
    } else {
      video.load();
      await playVideo(video);
    }
  };

  const continueWithoutCache = async () => {
    const video = videoRef.current;
    if (!video) return;

    setCachePreparationError("");
    setStreamWithoutCache(true);
    video.load();
    await playVideo(video);
  };

  const cancelCachePreparation = () => {
    cachePreparationAbortRef.current?.abort();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !muted;
    setMuted(!muted);
  };

  const enterFullscreen = async () => {
    const element = containerRef.current;
    if (!element) return;

    const video = videoRef.current;
    if (!document.fullscreenElement && video?.webkitEnterFullscreen) {
      video.webkitEnterFullscreen();
      return;
    }

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await element.requestFullscreen();
      }
    } catch {
      // Fullscreen may be unavailable in embedded browsers.
    }
  };

  const seek = (event) => {
    const video = videoRef.current;
    if (!video || !duration) return;
    const time = Number(event.target.value);
    video.currentTime = time;
    setCurrentTime(time);
  };

  return (
    <div
      ref={containerRef}
      className={`video-player group relative overflow-hidden bg-base-200 ${className}`}
      data-compact={compact ? "true" : "false"}
      style={
        naturalRatio && videoRatio
          ? { aspectRatio: videoRatio }
          : undefined
      }
    >
      <video
        ref={videoRef}
        src={videoSrc}
        autoPlay={autoPlay}
        muted={muted}
        loop={false}
        playsInline
        preload={autoPlay ? "auto" : shouldPreload ? "metadata" : "none"}
        className={`h-full w-full ${
          fit === "cover" ? "object-cover" : "object-contain"
        }`}
        onLoadedData={() => {
          setLoaded(true);
          setIsBuffering(false);
          setVideoError(false);
        }}
        onError={() => {
          setLoaded(true);
          setPlaying(false);
          setVideoError(true);
        }}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          setDuration(video.duration || 0);
          if (naturalRatio && video.videoWidth && video.videoHeight) {
            setVideoRatio(`${video.videoWidth} / ${video.videoHeight}`);
          }
        }}
        onWaiting={() => setIsBuffering(true)}
        onStalled={() => setIsBuffering(true)}
        onCanPlay={() => setIsBuffering(false)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPlaying={() => setIsBuffering(false)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onClick={togglePlay}
      />

      {cachePreparationError ? (
        <div
          role="alert"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-base-200/95 px-3 text-center text-base-content/75"
        >
          <AlertTriangle className="h-5 w-5 text-warning" />
          <span className="text-xs font-medium">
            {cachePreparationError}
          </span>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={retryVideo}
              className="btn btn-xs btn-ghost"
            >
              Retry cache
            </button>
            <button
              type="button"
              onClick={continueWithoutCache}
              className="btn btn-xs btn-primary"
            >
              Stream anyway
            </button>
          </div>
        </div>
      ) : videoError ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-base-200/95 px-3 text-center text-base-content/65">
          <AlertTriangle className="h-5 w-5 text-warning" />
          <span className="text-xs font-medium">Video couldn&apos;t be loaded</span>
          <button
            type="button"
            onClick={retryVideo}
            className="btn btn-xs btn-ghost"
          >
            Retry
          </button>
        </div>
      ) : isPreparingCache ? (
        <div
          role="status"
          aria-live="polite"
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/55 px-4 text-center text-white"
        >
          <span className="loading loading-spinner loading-md" />
          <span className="text-sm font-medium">
            Preparing full video in nearby cache...
          </span>
          <span className="text-xs text-white/75">
            Large videos can take a while.
          </span>
          <button
            type="button"
            onClick={cancelCachePreparation}
            className="btn btn-xs btn-ghost text-white"
          >
            Cancel
          </button>
        </div>
      ) : (((shouldPreload || autoPlay) && !loaded) || isBuffering) && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="flex items-center gap-2 rounded-full bg-black/60 px-3 py-2 text-xs text-white">
            <span className="loading loading-spinner loading-sm"></span>
            {isBuffering ? "Buffering..." : "Loading video..."}
          </div>
        </div>
      )}

      {!playing && !videoError && (
        <button
          type="button"
          onClick={togglePlay}
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-12 w-12 items-center justify-center rounded-full bg-black/65 text-white shadow-lg backdrop-blur-sm transition-transform hover:scale-105"
          aria-label="Play video"
        >
          <Play size={22} fill="currentColor" className="ml-0.5" />
        </button>
      )}

      {!videoError && (
        <div
          className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2.5 pb-2 pt-8 transition-opacity ${
            compact ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          } video-controls`}
        >
          <input
            type="range"
            min="0"
            max={duration || 0}
            step="0.1"
            value={currentTime}
            onChange={seek}
            aria-label="Video progress"
            className="video-progress mb-1 h-1 w-full cursor-pointer"
          />

          <div className="flex items-center gap-2 text-white">
            <button
              type="button"
              onClick={togglePlay}
              className="flex h-11 min-w-11 items-center justify-center rounded-lg hover:bg-white/15 sm:h-9 sm:min-w-9"
              aria-label={playing ? "Pause video" : "Play video"}
            >
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>

            <button
              type="button"
              onClick={toggleMute}
              className="flex h-11 min-w-11 items-center justify-center rounded-lg hover:bg-white/15 sm:h-9 sm:min-w-9"
              aria-label={muted ? "Unmute video" : "Mute video"}
            >
              {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>

            <span className="min-w-max text-[10px] tabular-nums opacity-90">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>

            <button
              type="button"
              onClick={enterFullscreen}
              className="ml-auto flex h-11 min-w-11 items-center justify-center rounded-lg hover:bg-white/15 sm:h-9 sm:min-w-9"
              aria-label="View fullscreen"
            >
              <Maximize size={18} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default VideoPlayer;
