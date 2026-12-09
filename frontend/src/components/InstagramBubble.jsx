import { useEffect, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { axiosInstance } from "../lib/axios";
import ReelPlayer from "./ReelPlayer";

const getShortcode = (url) =>
  url?.match(/instagram\.com\/(?:p|reel|reels)\/([\w-]+)/i)?.[1];

const InstagramBubble = ({ url, type }) => {
  const isReel = type === "reel";
  const [imageFailed, setImageFailed] = useState(false);
  const [imageSrc, setImageSrc] = useState(null);
  const shortcode = getShortcode(url);
  const imageRequestUrl = shortcode
    ? `/upload/instagram-post/${encodeURIComponent(shortcode)}?type=post`
    : null;

  useEffect(() => {
    if (isReel) return;

    let cancelled = false;
    let objectUrl;
    const controller = new AbortController();
    setImageFailed(false);
    setImageSrc(null);

    if (imageRequestUrl) {
      axiosInstance
        .get(imageRequestUrl, {
          responseType: "blob",
          signal: controller.signal,
          withCredentials: true,
        })
        .then(({ data }) => {
          objectUrl = URL.createObjectURL(data);
          if (cancelled) {
            URL.revokeObjectURL(objectUrl);
          } else {
            setImageSrc(objectUrl);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setImageFailed(true);
          }
        });
    } else {
      setImageFailed(true);
    }

    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageRequestUrl, isReel]);

  if (isReel) {
    return <ReelPlayer url={url} />;
  }

  return (
    <div
      className="instagram-post-bubble bg-base-200"
      style={{
        width: "min(540px, 85vw)",
        maxWidth: "100%",
        aspectRatio:
          imageFailed || !imageRequestUrl ? "1 / 1" : undefined,
        overflow: "hidden",
        borderRadius: "12px",
        margin: "5px 0",
      }}
    >
      {imageSrc && !imageFailed ? (
        <img
          src={imageSrc}
          alt="Instagram post preview"
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
          style={{
            display: "block",
            width: "100%",
            height: "auto",
            objectFit: "contain",
          }}
        />
      ) : (
        <div
          role="img"
          aria-label="Instagram image preview unavailable"
          className="grid h-full min-h-40 w-full place-items-center text-base-content/40"
        >
          <ImageIcon size={28} aria-hidden="true" />
        </div>
      )}
    </div>
  );
};

export default InstagramBubble;