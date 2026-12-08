import { useEffect, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { axiosInstance } from "../lib/axios";

const getShortcode = (url) =>
  url?.match(/instagram\.com\/(?:p|reel|reels)\/([\w-]+)/i)?.[1];

const InstagramBubble = ({ url, type }) => {
  const isReel = type === "reel";
  const [imageFailed, setImageFailed] = useState(false);
  const shortcode = getShortcode(url);
  const base = (axiosInstance.defaults.baseURL || "/api").replace(/\/$/, "");
  const imageUrl = shortcode
    ? `${base}/upload/instagram-post/${encodeURIComponent(shortcode)}?type=${
        isReel ? "reel" : "post"
      }`
    : null;

  useEffect(() => {
    setImageFailed(false);
  }, [imageUrl]);

  return (
    <div
      className="instagram-post-bubble bg-base-200"
      style={{
        width: isReel ? "250px" : "min(540px, 85vw)",
        maxWidth: "100%",
        aspectRatio: isReel
          ? "2 / 3"
          : imageFailed || !imageUrl
            ? "1 / 1"
            : undefined,
        overflow: "hidden",
        borderRadius: "12px",
        margin: "5px 0",
      }}
    >
      {imageUrl && !imageFailed ? (
        <img
          src={imageUrl}
          alt={isReel ? "Instagram reel preview" : "Instagram post preview"}
          loading="lazy"
          decoding="async"
          crossOrigin="use-credentials"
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