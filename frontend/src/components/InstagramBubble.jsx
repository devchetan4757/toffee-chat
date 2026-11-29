import { useState } from "react";
import { RotateCw } from "lucide-react";
import ReelPlayer from "./ReelPlayer";
import InstagramAudioControl from "./InstagramAudioControl";
import { axiosInstance } from "../lib/axios";

const getShortcode = (url) =>
  url?.match(/instagram\.com\/(?:p|reel|reels)\/([\w-]+)/i)?.[1];

const InstagramBubble = ({ url, type }) => {
  const isReel = type === "reel";
  const [imageFailed, setImageFailed] = useState(false);

  const handleReplay = () => {
    window.location.reload();
  };

  if (isReel) {
    return (
      <div
        className="instagram-bubble"
        style={{
          width: "250px",
          height: "380px",
          borderRadius: "12px",
          overflow: "hidden",
          margin: "5px 0",
          position: "relative",
          backgroundColor: "#000",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: "-58px",
            left: "-39px",
            width: "300px",
            height: "530px",
          }}
        >
          <ReelPlayer url={url} type={type} />
        </div>

        <button
          onClick={handleReplay}
          style={{
            position: "absolute",
            bottom: "8px",
            right: "8px",
            background: "rgba(0,123,255,0.9)",
            borderRadius: "50%",
            padding: "6px",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: "0 2px 6px rgba(0,0,0,0.3)",
          }}
        >
          <RotateCw size={18} color="#fff" />
        </button>
      </div>
    );
  }

  // Post: image from our backend proxy + the song player underneath.
  const shortcode = getShortcode(url);
  const base = (axiosInstance.defaults.baseURL || "/api").replace(/\/$/, "");

  return (
    <div
      className="instagram-post-bubble"
      style={{
        width: "min(540px, 85vw)",
        maxWidth: "100%",
        overflow: "visible",
        margin: "5px 0",
      }}
    >
      {shortcode && !imageFailed ? (
        <img
          src={`${base}/upload/instagram-post/${shortcode}`}
          alt="Instagram post"
          loading="lazy"
          decoding="async"
          crossOrigin="use-credentials"
          onError={() => setImageFailed(true)}
          style={{
            display: "block",
            width: "100%",
            height: "auto",
            borderRadius: "12px",
          }}
        />
      ) : shortcode ? (
        <div
          style={{
            width: "100%",
            aspectRatio: "1.05 / 1",
            borderRadius: "12px",
            overflow: "hidden",
            position: "relative",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: "-70px",
              left: "-2px",
              width: "calc(100% + 4px)",
            }}
          >
            <ReelPlayer url={url} type={type} />
          </div>
        </div>
      ) : (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="block rounded-xl border border-base-300 bg-base-100 px-4 py-3 text-sm text-primary underline"
        >
          Unable to load the post image. Open it on Instagram.
        </a>
      )}

      <InstagramAudioControl url={url} />

      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-2 inline-flex rounded-lg border border-base-300 bg-base-100 px-3 py-2 text-sm text-primary underline"
      >
        Open on Instagram
      </a>
    </div>
  );
};

export default InstagramBubble;