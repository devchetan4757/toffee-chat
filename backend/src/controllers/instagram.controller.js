import axios from "axios";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const IMAGE_CONTENT_TYPES = new Set([
  "image/avif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// Only ever proxy media from Instagram's own CDN (prevents SSRF).
const ALLOWED_MEDIA_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;

const SHORTCODE_RE = /^[\w-]{1,32}$/;

const getImageUrlFromEmbed = async (shortcode) => {
  const { data: html } = await axios.get(
    `https://www.instagram.com/p/${encodeURIComponent(shortcode)}/embed/captioned/`,
    {
      timeout: 10000,
      maxRedirects: 3,
      responseType: "text",
      headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
    }
  );
  const text = String(html).replace(/\\+"/g, '"');
  const metaTag = text
    .match(/<meta\b[^>]*>/gi)
    ?.find((tag) => /\b(?:property|name)\s*=\s*["']og:image["']/i.test(tag));
  const metaImageUrl = metaTag?.match(/\bcontent\s*=\s*(["'])(.*?)\1/i)?.[2];
  const jsonImageUrl = text.match(
    /"(?:display_url|thumbnail_src|image_url)"\s*:\s*"(https:[^"]+)"/
  )?.[1];
  const imageUrl = (metaImageUrl || jsonImageUrl)
    ?.replace(/\\+\//g, "/")
    .replace(/\\+u0026/gi, "&")
    .replace(/&amp;/gi, "&");

  if (!imageUrl) return null;

  const parsedUrl = new URL(imageUrl);
  if (!ALLOWED_MEDIA_HOST.test(parsedUrl.hostname)) return null;
  return parsedUrl.toString();
};

/* ------------------------------------------------------------------ */
/*  Existing: post image                                               */
/* ------------------------------------------------------------------ */
export const getInstagramPostImage = async (req, res) => {
  const { shortcode } = req.params;

  if (!SHORTCODE_RE.test(shortcode)) {
    return res.status(400).json({ message: "Invalid Instagram post ID" });
  }

  try {
    const imageUrl = await getImageUrlFromEmbed(shortcode);
    if (!imageUrl) {
      return res.status(404).json({ message: "Instagram post image not found" });
    }

    const response = await axios.get(
      imageUrl,
      {
        responseType: "arraybuffer",
        timeout: 10000,
        maxRedirects: 5,
        maxContentLength: MAX_IMAGE_BYTES,
        headers: { "User-Agent": UA, Accept: "image/*" },
        beforeRedirect: (options) => {
          if (!ALLOWED_MEDIA_HOST.test(options.hostname || "")) {
            throw new Error("Instagram redirected to an untrusted media host");
          }
        },
      }
    );

    const contentType = response.headers["content-type"]
      ?.split(";")[0]
      .trim()
      .toLowerCase();

    if (!IMAGE_CONTENT_TYPES.has(contentType)) {
      return res.status(502).json({ message: "Instagram returned an unsupported image" });
    }

    res.set("Content-Type", contentType);
    res.set("Cache-Control", "private, max-age=3600");
    res.set("X-Content-Type-Options", "nosniff");
    return res.status(200).send(Buffer.from(response.data));
  } catch (error) {
    console.error(
      "getInstagramPostImage error:",
      error.message,
      error.response?.status ? `(upstream ${error.response.status})` : ""
    );
    return res.status(502).json({ message: "Unable to fetch Instagram post image" });
  }
};