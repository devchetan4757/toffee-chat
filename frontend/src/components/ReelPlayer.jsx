import { useEffect, useRef, useState } from "react";
import { axiosInstance } from "../lib/axios";

const EMBED_SCRIPT_SRC = "https://www.instagram.com/embed.js";
const CROP_TOP = 58;
const CROP_BOTTOM = 160;
const CROP_SIDE = 3;
const EMBED_STATUS_CACHE_TTL = 5 * 60 * 1000;
let embedScriptPromise;
const embedStatusCache = new Map();

const getPermalink = (url) => {
  const match = url?.match(/instagram\.com\/(p|reel|reels)\/([\w-]+)/i);
  if (!match) return url;

  const type = match[1].toLowerCase() === "p" ? "p" : "reel";
  return `https://www.instagram.com/${type}/${match[2]}/`;
};

const getShortcode = (url) =>
  url?.match(/instagram\.com\/(?:p|reel|reels)\/([\w-]+)/i)?.[1];

const loadInstagramEmbedScript = () => {
  if (window.instgrm?.Embeds) return Promise.resolve();
  if (embedScriptPromise) return embedScriptPromise;

  embedScriptPromise = new Promise((resolve, reject) => {
    let script = document.querySelector(`script[src="${EMBED_SCRIPT_SRC}"]`);

    if (script?.dataset.loaded === "true") {
      resolve();
      return;
    }

    if (!script) {
      script = document.createElement("script");
      script.src = EMBED_SCRIPT_SRC;
      script.async = true;
    }

    script.addEventListener(
      "load",
      () => {
        script.dataset.loaded = "true";
        resolve();
      },
      { once: true }
    );
    script.addEventListener(
      "error",
      () => {
        script.remove();
        reject(new Error("Instagram embed script failed to load"));
      },
      { once: true }
    );

    if (!script.isConnected) document.body.appendChild(script);
  }).catch((error) => {
    embedScriptPromise = null;
    throw error;
  });

  return embedScriptPromise;
};

const ReelPlayer = ({ url }) => {
  const [embedSize, setEmbedSize] = useState(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [embedStatus, setEmbedStatus] = useState("checking");
  const [posterUrl, setPosterUrl] = useState(null);
  const viewportRef = useRef(null);
  const containerRef = useRef(null);
  const permalink = getPermalink(url);
  const shortcode = getShortcode(url);

  useEffect(() => {
    if (!shortcode) {
      setEmbedStatus("unavailable");
      return;
    }

    const cachedStatus = embedStatusCache.get(shortcode);
    if (cachedStatus && cachedStatus.expiresAt > Date.now()) {
      setEmbedStatus(cachedStatus.embeddable ? "available" : "unavailable");
      return;
    }

    const controller = new AbortController();
    setEmbedStatus("checking");

    axiosInstance
      .get(`/upload/instagram-reel/${encodeURIComponent(shortcode)}/status`, {
        signal: controller.signal,
      })
      .then(({ data }) => {
        const isAvailable = data.embeddable === true;
        embedStatusCache.set(shortcode, {
          embeddable: isAvailable,
          expiresAt: Date.now() + EMBED_STATUS_CACHE_TTL,
        });
        setEmbedStatus(isAvailable ? "available" : "unavailable");
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.warn("Unable to check Instagram reel embed", error);
        setEmbedStatus("unavailable");
      });

    return () => controller.abort();
  }, [shortcode]);

  useEffect(() => {
    if (embedStatus !== "unavailable" || !shortcode) return;

    let active = true;
    let objectUrl;
    const controller = new AbortController();
    setPosterUrl(null);

    axiosInstance
      .get(
        `/upload/instagram-post/${encodeURIComponent(shortcode)}?type=reel`,
        {
          responseType: "blob",
          signal: controller.signal,
          withCredentials: true,
        }
      )
      .then(({ data }) => {
        objectUrl = URL.createObjectURL(data);
        if (active) {
          setPosterUrl(objectUrl);
        } else {
          URL.revokeObjectURL(objectUrl);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          console.warn("Unable to load Instagram reel preview", error);
        }
      });

    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [embedStatus, shortcode]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      setViewportWidth((current) =>
        Math.abs(current - width) < 0.5 ? current : width
      );
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !permalink || embedStatus !== "available") return;

    container.innerHTML = "";
    setEmbedSize(null);

    let active = true;
    let observedFrame = null;

    const resizeObserver = new ResizeObserver(() => measureFrame());
    const mutationObserver = new MutationObserver(() => measureFrame());

    const measureFrame = () => {
      if (!active) return;
      const frame = container.querySelector("iframe");

      if (frame !== observedFrame) {
        if (observedFrame) resizeObserver.unobserve(observedFrame);
        observedFrame = frame;
        if (frame) resizeObserver.observe(frame);
      }

      if (!frame) {
        setEmbedSize(null);
        return;
      }

      const width = frame.offsetWidth;
      const height = frame.offsetHeight;
      if (!width || !height) return;

      setEmbedSize((current) =>
        current?.width === width && current?.height === height
          ? current
          : { width, height }
      );
    };

    mutationObserver.observe(container, {
      attributes: true,
      attributeFilter: ["height", "style", "width"],
      childList: true,
      subtree: true,
    });

    const blockquote = document.createElement("blockquote");
    blockquote.className = "instagram-media";
    blockquote.dataset.instgrmPermalink = permalink;
    blockquote.dataset.instgrmVersion = "14";
    blockquote.style.margin = "0";
    blockquote.style.width = "100%";
    blockquote.style.maxWidth = "100%";

    const link = document.createElement("a");
    link.href = permalink;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "View this reel on Instagram";
    blockquote.appendChild(link);
    container.appendChild(blockquote);
    measureFrame();

    loadInstagramEmbedScript()
      .then(() => {
        if (active) window.instgrm?.Embeds?.process();
      })
      .catch((error) => {
        console.error("Unable to load Instagram embed", error);
      });

    return () => {
      active = false;
      mutationObserver.disconnect();
      resizeObserver.disconnect();
      container.innerHTML = "";
    };
  }, [embedStatus, permalink]);

  const mediaWidth = embedSize
    ? embedSize.width - CROP_SIDE * 2
    : 0;
  const mediaHeight = embedSize
    ? embedSize.height - CROP_TOP - CROP_BOTTOM
    : 0;
  const isMeasured = mediaWidth > 0 && mediaHeight > 0;
  const scale = embedSize && viewportWidth
    ? viewportWidth / mediaWidth
    : 1;
  const viewportHeight = isMeasured ? mediaHeight * scale : 0;
  const contentTop = isMeasured
    ? -CROP_TOP * scale
    : 0;

  if (embedStatus !== "available") {
    return (
      <div
        style={{ width: "min(400px, 85vw)", maxWidth: "100%", margin: "5px 0" }}
      >
        <div className="overflow-hidden rounded-xl bg-black">
          {posterUrl ? (
            <img
              src={posterUrl}
              alt="Instagram reel preview"
              className="block h-auto w-full"
            />
          ) : (
            <div className="grid min-h-40 w-full place-items-center text-white/80">
              {embedStatus === "checking"
                ? "Loading reel preview..."
                : "Reel preview unavailable"}
            </div>
          )}
        </div>
        <a
          href={permalink}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-sm mt-2"
        >
          Open on Instagram
        </a>
      </div>
    );
  }

  return (
    <div
      ref={viewportRef}
      className="instagram-bubble"
      style={{
        position: "relative",
        width: embedSize
          ? `min(${mediaWidth}px, 400px, 85vw)`
          : "min(400px, 85vw)",
        maxWidth: "100%",
        height: isMeasured ? `${viewportHeight}px` : undefined,
        overflow: "hidden",
        borderRadius: "12px",
        margin: "5px 0",
        backgroundColor: "#000",
        transition: "height 180ms ease-out",
      }}
    >
      <div
        ref={containerRef}
        style={{
          position: "absolute",
          left: `${-CROP_SIDE * scale}px`,
          top: `${contentTop}px`,
          width: embedSize ? `${embedSize.width}px` : "100%",
          transform: `scale(${scale})`,
          transformOrigin: "top left",
          transition: "top 180ms ease-out, transform 180ms ease-out",
        }}
      />
    </div>
  );
};

export default ReelPlayer;
