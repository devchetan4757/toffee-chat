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
const PREVIEW_UA = "facebookexternalhit/1.1";

// Only ever proxy media from Instagram's own CDN (prevents SSRF).
const ALLOWED_MEDIA_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;

const SHORTCODE_RE = /^[\w-]{1,32}$/;

const decodeImageUrl = (value) =>
  value
    .replace(/\\+\//g, "/")
    .replace(/\\+u0026/gi, "&")
    .replace(/&amp;/gi, "&");

const getAttribute = (tag, name) =>
  tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "i"))?.[2];

export const extractInstagramImageUrls = (html) => {
  const text = String(html).replace(/\\+"/g, '"');
  const postImageUrls = [];
  const otherImageUrls = [];
  const candidates = [];
  const uncroppedUrls = [];

  const addCandidate = (value, target) => {
    if (!value) return;

    try {
      const parsedUrl = new URL(decodeImageUrl(value));
      if (
        parsedUrl.protocol === "https:" &&
        ALLOWED_MEDIA_HOST.test(parsedUrl.hostname)
      ) {
        target.push(parsedUrl.toString());
      }
    } catch {
      // Ignore malformed and untrusted image URLs.
    }
  };

  for (const tag of text.match(/<meta\b[^>]*>/gi) || []) {
    if (!/\b(?:property|name)\s*=\s*["']og:image["']/i.test(tag)) continue;
    addCandidate(getAttribute(tag, "content"), candidates);
  }

  for (const field of [
    "thumbnail_url",
    "display_url",
    "thumbnail_src",
    "image_url",
  ]) {
    const matches = text.matchAll(
      new RegExp(`"${field}"\\s*:\\s*"(https:[^"]+)"`, "g")
    );
    for (const match of matches) addCandidate(match[1], candidates);
  }

  for (const tag of text.match(/<img\b[^>]*>/gi) || []) {
    const target = /instagram\s+(?:post|reel)\s+shared/i.test(
      getAttribute(tag, "alt") || ""
    )
      ? postImageUrls
      : otherImageUrls;
    const srcset = getAttribute(tag, "srcset");
    if (srcset) {
      for (const entry of srcset.split(",")) {
        const value = entry.trim().split(/\s+/)[0];
        addCandidate(value, target);
      }
    }
    addCandidate(
      getAttribute(tag, "src") || getAttribute(tag, "data-src"),
      target
    );
  }

  for (const url of [...postImageUrls, ...candidates, ...otherImageUrls]) {
    if (
      /\bstp=dst(?:-|%2D)jpg(?:_|%5F)e35(?:_|%5F)(?!s\d+x\d+)/i.test(url) ||
      /\bstp=dst-jpg_e35_tt6/i.test(url)
    ) {
      uncroppedUrls.push(url);
    }
  }

  return [
    ...new Set([
      ...uncroppedUrls,
      ...postImageUrls,
      ...candidates,
      ...otherImageUrls,
    ]),
  ].slice(0, 8);
};

export const getInstagramReelEmbedStatus = async (req, res) => {
  const { shortcode } = req.params;

  if (!SHORTCODE_RE.test(shortcode)) {
    return res.status(400).json({ message: "Invalid Instagram reel ID" });
  }

  const embedUrl = `https://www.instagram.com/reel/${encodeURIComponent(shortcode)}/embed/`;

  try {
    const { data: html } = await axios.get(embedUrl, {
      timeout: 10000,
      maxRedirects: 3,
      maxContentLength: 2 * 1024 * 1024,
      responseType: "text",
      headers: {
        "User-Agent": PREVIEW_UA,
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.instagram.com/",
      },
    });

    const htmlText = String(html);
    const isUnavailable =
      /link to this (?:photo or video|post) may be broken|post may have been removed|content isn't available/i.test(
        htmlText
      );
    return res.json({ embeddable: !isUnavailable });
  } catch (error) {
    console.warn("Instagram reel embed check failed:", error.message);
    return res
      .status(502)
      .json({ message: "Unable to check Instagram reel availability" });
  }
};

const getImageUrlsFromInstagram = async (shortcode, type) => {
  const path = type === "reel" ? "reel" : "p";
  const postUrl = `https://www.instagram.com/${path}/${encodeURIComponent(shortcode)}/`;
  const requestOptions = {
    timeout: 10000,
    maxRedirects: 3,
    responseType: "text",
    headers: {
      "User-Agent": PREVIEW_UA,
      "Accept-Language": "en-US,en;q=0.9",
      Referer: "https://www.instagram.com/",
    },
  };

  let postPageError;
  try {
    const { data: html } = await axios.get(postUrl, requestOptions);
    const imageUrls = extractInstagramImageUrls(html);
    if (imageUrls.length) {
      const needsUncroppedEmbed =
        imageUrls.length === 1 &&
        /[?&]stp=c\d+\./i.test(imageUrls[0]);
      if (!needsUncroppedEmbed) return imageUrls;
    }
  } catch (error) {
    postPageError = error;
  }

  const { data: embedHtml } = await axios.get(
    `${postUrl}embed/captioned/`,
    requestOptions
  );
  const embedImageUrls = extractInstagramImageUrls(embedHtml);
  if (!embedImageUrls.length && postPageError) {
    console.warn(
      "Instagram post page lookup failed:",
      postPageError.message
    );
  }
  return embedImageUrls;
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
    const imageUrls = await getImageUrlsFromInstagram(shortcode, type);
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
          headers: {
            "User-Agent": UA,
            Accept: "image/*",
            Referer: "https://www.instagram.com/",
          },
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