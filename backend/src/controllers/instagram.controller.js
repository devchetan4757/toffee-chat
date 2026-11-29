import axios from "axios";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { fileURLToPath } from "url";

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

/* ------------------------------------------------------------------ */
/*  NEW: post song / audio                                             */
/*                                                                     */
/*  1) yt-dlp downloads the post's audio to backend/cache/ig-audio     */
/*  2) if yt-dlp fails, fall back to scraping the public embed page    */
/* ------------------------------------------------------------------ */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.resolve(__dirname, "../../cache/ig-audio");
fs.mkdirSync(CACHE_DIR, { recursive: true });

const BUNDLED_YTDLP_PATH = path.resolve(
  __dirname,
  `../../.bin/yt-dlp${process.platform === "win32" ? ".exe" : ""}`
);
const YTDLP_PATH =
  process.env.YTDLP_PATH ||
  (fs.existsSync(BUNDLED_YTDLP_PATH) ? BUNDLED_YTDLP_PATH : "yt-dlp");
// Netscape-format cookies.txt exported from a logged-in Instagram session.
const COOKIES_FILE = process.env.IG_COOKIES_FILE || "";

const filePathFor = (code) => path.join(CACHE_DIR, `${code}.mp3`);
const metaPathFor = (code) => path.join(CACHE_DIR, `${code}.json`);

const readMeta = (code) => {
  try {
    return JSON.parse(fs.readFileSync(metaPathFor(code), "utf8"));
  } catch {
    return {};
  }
};

const inflight = new Map(); // shortcode -> Promise
const failCache = new Map(); // shortcode -> { at, reason }
const FAIL_TTL = 5 * 60 * 1000;

const runYtDlp = (shortcode) =>
  new Promise((resolve, reject) => {
    const args = [
      "--no-playlist",
      "--no-warnings",
      "-x",
      "--audio-format",
      "mp3",
      "--audio-quality",
      "5",
      "-o",
      path.join(CACHE_DIR, `${shortcode}.%(ext)s`),
      "--no-simulate",
      "--print",
      "%(track|)s\t%(artist|)s\t%(title|)s",
      ...(COOKIES_FILE ? ["--cookies", COOKIES_FILE] : []),
      `https://www.instagram.com/p/${shortcode}/`,
    ];

    execFile(
      YTDLP_PATH,
      args,
      { timeout: 90000, maxBuffer: 5 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const reason =
            error.code === "ENOENT"
              ? "yt-dlp is not installed (or YTDLP_PATH is wrong)"
              : (stderr || error.message).trim().split("\n").pop();
          return reject(new Error(reason));
        }
        if (!fs.existsSync(filePathFor(shortcode))) {
          return reject(new Error("yt-dlp finished but no mp3 was produced (is ffmpeg installed?)"));
        }
        const [track, artist, title] = stdout.trim().split("\n")[0].split("\t");
        const meta = {
          title: track || title || null,
          artist: artist || null,
        };
        fs.writeFileSync(metaPathFor(shortcode), JSON.stringify(meta));
        resolve(meta);
      }
    );
  });

const getAudioViaYtDlp = (shortcode) => {
  if (fs.existsSync(filePathFor(shortcode))) {
    return Promise.resolve(readMeta(shortcode));
  }
  if (inflight.has(shortcode)) return inflight.get(shortcode);

  const p = runYtDlp(shortcode).finally(() => inflight.delete(shortcode));
  inflight.set(shortcode, p);
  return p;
};

/* ---------- fallback: scrape the public embed page ---------- */
const embedCache = new Map(); // shortcode -> { at, ttl, data }

const decodeEscapes = (s) =>
  s
    .replace(/\\+\//g, "/")
    .replace(/\\+u0026/gi, "&")
    .replace(/\\+u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

const pickUrl = (text, keys) => {
  for (const key of keys) {
    const m = text.match(new RegExp(`"${key}":"(https:[^"]+)"`));
    if (m) return decodeEscapes(m[1]);
  }
  return null;
};

const pickText = (text, key) => {
  const m = text.match(new RegExp(`"${key}":"([^"]*)"`));
  return m ? decodeEscapes(m[1]) : null;
};

const resolveFromEmbed = async (shortcode) => {
  const cached = embedCache.get(shortcode);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.data;

  let data = null;
  try {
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
    const sourceUrl = pickUrl(text, [
      "progressive_download_url",
      "fast_start_progressive_download_url",
      "audio_src",
      "video_url",
    ]);
    if (sourceUrl && ALLOWED_MEDIA_HOST.test(new URL(sourceUrl).hostname)) {
      data = {
        sourceUrl,
        title: pickText(text, "song_name") || pickText(text, "audio_title"),
        artist: pickText(text, "artist_name"),
      };
    }
  } catch (error) {
    console.error("resolveFromEmbed error:", error.message);
  }

  embedCache.set(shortcode, { at: Date.now(), ttl: data ? 30 * 60 * 1000 : FAIL_TTL, data });
  return data;
};

/* ---------- routes ---------- */

// GET /api/upload/instagram-audio/:shortcode -> metadata (downloads if needed)
export const getInstagramPostAudio = async (req, res) => {
  const { shortcode } = req.params;

  if (!SHORTCODE_RE.test(shortcode)) {
    return res.status(400).json({ message: "Invalid Instagram post ID" });
  }

  const streamPath = `/upload/instagram-audio/${encodeURIComponent(shortcode)}/stream`;

  const failed = failCache.get(shortcode);
  if (failed && Date.now() - failed.at < FAIL_TTL) {
    return res.status(200).json({ available: false, reason: failed.reason });
  }

  try {
    const meta = await getAudioViaYtDlp(shortcode);
    return res.status(200).json({ available: true, ...meta, streamPath });
  } catch (ytError) {
    console.error(`[ig-audio ${shortcode}] yt-dlp failed:`, ytError.message);

    const embed = await resolveFromEmbed(shortcode);
    if (embed) {
      return res.status(200).json({
        available: true,
        title: embed.title,
        artist: embed.artist,
        streamPath,
      });
    }

    failCache.set(shortcode, { at: Date.now(), reason: ytError.message });
    return res.status(200).json({ available: false, reason: ytError.message });
  }
};

// GET /api/upload/instagram-audio/:shortcode/stream -> audio bytes (Range ok)
export const streamInstagramPostAudio = async (req, res) => {
  const { shortcode } = req.params;

  if (!SHORTCODE_RE.test(shortcode)) {
    return res.status(400).json({ message: "Invalid Instagram post ID" });
  }

  // Downloaded copy on disk (sendFile handles Range requests for us).
  if (fs.existsSync(filePathFor(shortcode))) {
    res.set("Cache-Control", "private, max-age=3600");
    res.set("Content-Type", "audio/mpeg");
    return res.sendFile(filePathFor(shortcode));
  }

  // Fallback: proxy the CDN link found in the embed page.
  const info = await resolveFromEmbed(shortcode);
  if (!info) return res.status(404).json({ message: "No audio found" });

  try {
    const upstream = await axios.get(info.sourceUrl, {
      responseType: "stream",
      timeout: 15000,
      maxRedirects: 3,
      headers: {
        "User-Agent": UA,
        ...(req.headers.range ? { Range: req.headers.range } : {}),
      },
      validateStatus: (s) => s < 400,
    });

    res.status(upstream.status);
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      if (upstream.headers[h]) res.set(h, upstream.headers[h]);
    }
    res.set("Cache-Control", "private, max-age=1800");
    req.on("close", () => upstream.data.destroy());
    upstream.data.on("error", () => res.end());
    upstream.data.pipe(res);
  } catch (error) {
    embedCache.delete(shortcode);
    console.error("streamInstagramPostAudio error:", error.message);
    if (!res.headersSent) res.status(502).json({ message: "Unable to stream Instagram audio" });
  }
};