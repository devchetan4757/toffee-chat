import { useEffect, useRef, useState } from "react";
import { Play, Pause, Volume2, VolumeX, Music2 } from "lucide-react";
import { axiosInstance } from "../lib/axios";
import { setCurrentAudio, clearCurrentAudio } from "../lib/audioController";

// Pull the post shortcode out of https://www.instagram.com/p/<code>/
const getShortcode = (url) => url?.match(/instagram\.com\/(?:p|reel|reels)\/([\w-]+)/i)?.[1];

// <audio> can't use axios, so build an absolute URL against the same base.
const buildStreamUrl = (streamPath) => {
  const base = axiosInstance.defaults.baseURL || "/api";
  return `${base.replace(/\/$/, "")}${streamPath}`;
};

const InstagramAudioControl = ({ url }) => {
  const shortcode = getShortcode(url);
  const audioRef = useRef(null);

  const [info, setInfo] = useState(null); // null = loading/unavailable
  const [loading, setLoading] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [failed, setFailed] = useState(false);

  // Fetch the song as soon as the post appears in the chat.
  useEffect(() => {
    if (!shortcode) return;
    let cancelled = false;

    axiosInstance
      // First request may download the audio server-side, so allow time.
      .get(`/upload/instagram-audio/${shortcode}`, { timeout: 120000 })
      .then((res) => {
        if (cancelled) return;
        if (res.data?.available) setInfo(res.data);
        else console.warn("[ig-audio] not available:", res.data?.reason);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [shortcode]);

  // Stop + release when the bubble unmounts.
  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (audio) {
        audio.pause();
        clearCurrentAudio(audio);
      }
    };
  }, [info]);

  if (loading) {
    return (
      <div className="mt-2 flex items-center gap-2 rounded-xl bg-slate-800 px-3 py-2 text-xs text-white/70">
        <span className="loading loading-spinner loading-xs" />
        Getting song…
      </div>
    );
  }

  if (!info || failed) return null;

  const togglePlay = (e) => {
    e.stopPropagation();
    const audio = audioRef.current;
    if (!audio) return;

    if (audio.paused) {
      setCurrentAudio(audio); // pauses any other playing audio
      audio.play().catch(() => setFailed(true));
    } else {
      audio.pause();
    }
  };

  const toggleMute = (e) => {
    e.stopPropagation();
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = !audio.muted;
    setIsMuted(audio.muted);
  };

  const label = [info.title, info.artist].filter(Boolean).join(" · ") || "Original audio";

  return (
    <div
      className="mt-2 flex items-center gap-2 rounded-xl bg-slate-800 px-3 py-2 text-white"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={togglePlay}
        aria-label={isPlaying ? "Pause song" : "Play song"}
        className="shrink-0"
      >
        {isPlaying ? <Pause size={18} /> : <Play size={18} />}
      </button>

      <Music2 size={14} className="shrink-0 opacity-60" />
      <span className="min-w-0 flex-1 truncate text-xs">{label}</span>

      <button
        type="button"
        onClick={toggleMute}
        aria-label={isMuted ? "Unmute" : "Mute"}
        className="shrink-0"
      >
        {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
      </button>

      <audio
        ref={audioRef}
        src={buildStreamUrl(info.streamPath)}
        preload="none"
        loop
        crossOrigin="use-credentials"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onError={() => setFailed(true)}
      />
    </div>
  );
};

export default InstagramAudioControl;