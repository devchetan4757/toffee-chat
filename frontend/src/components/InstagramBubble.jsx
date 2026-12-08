import { useEffect, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { axiosInstance } from "../lib/axios";

const getShortcode = (url) =>
  url?.match(/instagram\.com\/(?:p|reel|reels)\/([\w-]+)/i)?.[1];

const InstagramBubble = ({ url, type }) => {
  const isReel = type === "reel";
  const [imageFailed, setImageFailed] = useState(false);
  const [imageSrc, setImageSrc] = useState(null);
  const shortcode = getShortcode(url);
  const imageRequestUrl = shortcode
    ? `/upload/instagram-post/${encodeURIComponent(shortcode)}?type=${
        isReel ? "reel" : "post"
      }`
    : null;

  useEffect(() => {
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
  }, [imageRequestUrl]);

  return (
    <div
      className="instagram-post-bubble bg-base-200"
      style={{
        width: isReel ? "250px" : "min(540px, 85vw)",
        maxWidth: "100%",
        aspectRatio: isReel
          ? "2 / 3"
          : imageFailed || !imageRequestUrl
            ? "1 / 1"
            : undefined,
        overflow: "hidden",
        borderRadius: "12px",
        margin: "5px 0",
      }}
    >
      {imageSrc && !imageFailed ? (
        <img
          src={imageSrc}
          alt={isReel ? "Instagram reel preview" : "Instagram post preview"}
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
          style={{
            display: "block",
            width: "100%",
            height: isReel ? "100%" : "auto",
            objectFit: isReel ? "cover" : "contain",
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