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

const decodeImageUrl = (value) =>
  value
    .replace(/\\+\//g, "/")
    .replace(/\\+u0026/gi, "&")
    .replace(/&amp;/gi, "&");

const getImageUrlsFromEmbed = async (shortcode, type) => {
  const path = type === "reel" ? "reel" : "p";
  const { data: html } = await axios.get(
    `https://www.instagram.com/${path}/${encodeURIComponent(shortcode)}/embed/captioned/`,
    {
      timeout: 10000,
      maxRedirects: 3,
      responseType: "text",
      headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
    }
  );
  const text = String(html).replace(/\\+"/g, '"');
  const candidates = [];

  const metaTags = text.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    if (!/\b(?:property|name)\s*=\s*["']og:image["']/i.test(tag)) continue;
    const value = tag.match(/\bcontent\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (value) candidates.push(value);
  }

  for (const field of ["display_url", "thumbnail_src", "image_url"]) {
    const matches = text.matchAll(
      new RegExp(`"${field}"\\s*:\\s*"(https:[^"]+)"`, "g")
    );
    for (const match of matches) candidates.push(match[1]);
  }

  return [
    ...new Set(
      candidates.flatMap((candidate) => {
        try {
          const parsedUrl = new URL(decodeImageUrl(candidate));
          return parsedUrl.protocol === "https:" &&
            ALLOWED_MEDIA_HOST.test(parsedUrl.hostname)
            ? [parsedUrl.toString()]
            : [];
        } catch {
          return [];
        }
      })
    ),
  ].slice(0, 4);
};

/* ------------------------------------------------------------------ */
/*  Existing: post image                                               */
/* ------------------------------------------------------------------ */
export const getInstagramPostImage = async (req, res) => {
  const { shortcode } = req.params;
  const type = req.query.type || "post";

  if (!SHORTCODE_RE.test(shortcode)) {
    return res.status(400).json({ message: "Invalid Instagram post ID" });
  }
  if (type !== "post" && type !== "reel") {
    return res.status(400).json({ message: "Invalid Instagram media type" });
  }

  try {
    const imageUrls = await getImageUrlsFromEmbed(shortcode, type);
    if (!imageUrls.length) {
      return res.status(404).json({ message: "Instagram post image not found" });
    }

    for (const imageUrl of imageUrls) {
      try {
        const response = await axios.get(imageUrl, {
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
        });

        const contentType = response.headers["content-type"]
          ?.split(";")[0]
          .trim()
          .toLowerCase();

        if (!IMAGE_CONTENT_TYPES.has(contentType)) continue;

        res.set("Content-Type", contentType);
        res.set("Cache-Control", "private, max-age=3600");
        res.set("X-Content-Type-Options", "nosniff");
        return res.status(200).send(Buffer.from(response.data));
      } catch (error) {
        console.warn("Instagram preview candidate failed:", error.message);
      }
    }

    return res.status(502).json({ message: "No usable Instagram preview image was found" });
  } catch (error) {
    console.error(
      "getInstagramPostImage error:",
      error.message,
      error.response?.status ? `(upstream ${error.response.status})` : ""
    );
    return res.status(502).json({ message: "Unable to fetch Instagram post image" });
  }
};