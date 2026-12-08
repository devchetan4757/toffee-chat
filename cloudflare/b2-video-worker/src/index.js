const VIDEO_KEY_PATTERN =
  /^large-videos-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CACHE_TTL_SECONDS = 60 * 60 * 24;
const MAX_CACHEABLE_VIDEO_BYTES = 512_000_000;
const CACHE_PRIME_HEADER = "X-Video-Cache-Prime";
const CACHEABLE_HEADERS = [
  "accept-ranges",
  "content-length",
  "content-range",
  "content-type",
  "etag",
  "last-modified",
];

const jsonResponse = (status, message, extraHeaders = {}) =>
  new Response(JSON.stringify({ message }), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      ...extraHeaders,
    },
  });

const getBackendApiBaseUrl = (value) => {
  if (!value) throw new Error("BACKEND_API_BASE_URL is not configured");

  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("BACKEND_API_BASE_URL must be an HTTPS URL");
  }

  return url.href.replace(/\/+$/, "");
};

const getB2OriginUrl = async (backendApiBaseUrl, key) => {
  const response = await fetch(
    `${backendApiBaseUrl}/upload/video/b2-origin/${encodeURIComponent(key)}`,
    { redirect: "manual" }
  );
  if (response.status !== 302) return { response };

  const location = response.headers.get("Location");
  if (!location) return { response: jsonResponse(502, "B2 origin URL was missing") };

  const originUrl = new URL(location);
  if (
    originUrl.protocol !== "https:" ||
    !originUrl.hostname.endsWith(".backblazeb2.com")
  ) {
    return { response: jsonResponse(502, "Invalid B2 origin URL") };
  }

  return { originUrl };
};

const copyVideoHeaders = (originHeaders) => {
  const headers = new Headers();
  for (const name of CACHEABLE_HEADERS) {
    const value = originHeaders.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Cache-Control", `public, max-age=${CACHE_TTL_SECONDS}`);
  return headers;
};

export default {
  async fetch(request, env) {
    const requestUrl = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Range, If-Range, If-None-Match",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    if (request.method !== "GET") {
      return jsonResponse(405, "Only GET requests are supported");
    }

    const videoKey = requestUrl.pathname.match(/^\/video\/(.+)$/)?.[1];
    const primeKey = requestUrl.pathname.match(/^\/prime\/(.+)$/)?.[1];
    const key = videoKey || primeKey;
    if (!key || !VIDEO_KEY_PATTERN.test(key)) {
      return jsonResponse(404, "Video not found");
    }

    if (primeKey) {
      let response;
      try {
        response = await fetch(
          new Request(`${requestUrl.origin}/video/${key}`, {
            headers: { [CACHE_PRIME_HEADER]: "1" },
          })
        );
      } catch (error) {
        console.error("B2 video cache preparation failed:", error.message);
        return jsonResponse(502, "Unable to prepare the video cache");
      }

      if (response.status !== 200) {
        const result = await response.json().catch(() => ({}));
        return jsonResponse(
          response.status,
          result.message || "Video could not be cached"
        );
      }

      const contentLength = Number(response.headers.get("Content-Length"));
      if (
        Number.isFinite(contentLength) &&
        contentLength > MAX_CACHEABLE_VIDEO_BYTES
      ) {
        await response.body?.cancel();
        return jsonResponse(
          413,
          "This video exceeds Cloudflare's per-file cache limit"
        );
      }

      try {
        const reader = response.body?.getReader();
        if (!reader) {
          return jsonResponse(502, "Storage returned an empty video");
        }

        while (!(await reader.read()).done) {
          // Consume the complete response so Cloudflare can finish caching it.
        }
      } catch (error) {
        console.error("B2 video cache fill failed:", error.message);
        return jsonResponse(502, "The video cache fill did not complete");
      }

      return jsonResponse(200, "Video prepared");
    }

    let backendApiBaseUrl;
    try {
      backendApiBaseUrl = getBackendApiBaseUrl(env.BACKEND_API_BASE_URL);
    } catch (error) {
      return jsonResponse(503, error.message);
    }

    let originUrl;
    let originResponse;
    try {
      const result = await getB2OriginUrl(backendApiBaseUrl, key);
      if (result.response) {
        return new Response(result.response.body, {
          status: result.response.status,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store",
            "Content-Type":
              result.response.headers.get("Content-Type") || "application/json",
          },
        });
      }

      originUrl = result.originUrl;
      const rangeHeaders = new Headers();
      for (const name of ["Range", "If-Range", "If-None-Match"]) {
        const value = request.headers.get(name);
        if (value) rangeHeaders.set(name, value);
      }

      originResponse = await fetch(originUrl, {
        headers: rangeHeaders,
      });
    } catch (error) {
      console.error("B2 video proxy request failed:", error.message);
      return jsonResponse(502, "Unable to fetch video from B2");
    }

    const headers = copyVideoHeaders(originResponse.headers);
    const isCachePrimeRequest =
      request.headers.get(CACHE_PRIME_HEADER) === "1";
    const fullSize = Number(
      originResponse.headers.get("Content-Range")?.split("/")[1] ||
        originResponse.headers.get("Content-Length")
    );

    if (
      Number.isFinite(fullSize) &&
      fullSize > MAX_CACHEABLE_VIDEO_BYTES
    ) {
      if (isCachePrimeRequest) {
        await originResponse.body?.cancel();
        return jsonResponse(
          413,
          "This video exceeds Cloudflare's per-file cache limit"
        );
      }
      headers.set("Cache-Control", "no-store");
    }

    if (isCachePrimeRequest && originResponse.status !== 200) {
      await originResponse.body?.cancel();
      return jsonResponse(502, "Storage did not return the complete video");
    }

    if (originResponse.status !== 200 && originResponse.status !== 206) {
      headers.set("Cache-Control", "no-store");
    }

    return new Response(originResponse.body, {
      status: originResponse.status,
      headers,
    });
  },
};
