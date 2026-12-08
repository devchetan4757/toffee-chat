import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/index.js";

const videoKey =
  "large-videos-123e4567-e89b-42d3-a456-426614174000";
const workerOrigin = "https://worker.example";
const env = { BACKEND_API_BASE_URL: "https://backend.example/api" };

test("prime fills a complete response before returning and later ranges avoid B2", async (t) => {
  const cachedResponses = new Map();
  const originalFetch = globalThis.fetch;
  let b2FetchCount = 0;

  const cacheResponse = async (request, response) => {
    if (
      response.status === 200 &&
      response.headers.get("Cache-Control")?.includes("max-age=")
    ) {
      cachedResponses.set(
        new URL(request.url).pathname,
        new Response(await response.clone().arrayBuffer(), {
          status: response.status,
          headers: response.headers,
        })
      );
    }
    return response;
  };

  const serveCachedRange = async (cached, range) => {
    if (!range) return cached.clone();

    const [, startValue, endValue] = range.match(/^bytes=(\d+)-(\d*)$/) || [];
    if (startValue === undefined) return cached.clone();

    const body = new Uint8Array(await cached.clone().arrayBuffer());
    const start = Number(startValue);
    const end = endValue
      ? Math.min(Number(endValue), body.length - 1)
      : body.length - 1;
    const headers = new Headers(cached.headers);
    headers.set("Content-Length", String(end - start + 1));
    headers.set("Content-Range", `bytes ${start}-${end}/${body.length}`);
    return new Response(body.slice(start, end + 1), { status: 206, headers });
  };

  const dispatchAtEdge = async (request) => {
    const path = new URL(request.url).pathname;
    const cached = cachedResponses.get(path);
    if (cached) {
      return serveCachedRange(cached, request.headers.get("Range"));
    }

    const response = await worker.fetch(request, env);
    return cacheResponse(request, response);
  };

  globalThis.fetch = async (input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;

    if (url.startsWith(`${workerOrigin}/video/`)) {
      return dispatchAtEdge(input instanceof Request ? input : new Request(input));
    }

    if (url.startsWith("https://backend.example/api/")) {
      return new Response(null, {
        status: 302,
        headers: {
          Location:
            "https://f000.backblazeb2.com/file/video-bucket/video.mp4?signature=test",
        },
      });
    }

    if (url.startsWith("https://f000.backblazeb2.com/")) {
      b2FetchCount += 1;
      return new Response(new Uint8Array([0, 1, 2, 3, 4]), {
        status: 200,
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Length": "5",
          "Content-Type": "video/mp4",
        },
      });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const primeResponse = await worker.fetch(
    new Request(`${workerOrigin}/prime/${videoKey}`),
    env
  );
  assert.equal(primeResponse.status, 200);
  assert.equal((await primeResponse.json()).message, "Video prepared");
  assert.equal(b2FetchCount, 1);
  assert.equal(cachedResponses.size, 1);

  const rangeResponse = await dispatchAtEdge(
    new Request(`${workerOrigin}/video/${videoKey}`, {
      headers: { Range: "bytes=1-3" },
    })
  );
  assert.equal(rangeResponse.status, 206);
  assert.deepEqual(
    [...new Uint8Array(await rangeResponse.arrayBuffer())],
    [1, 2, 3]
  );
  assert.equal(b2FetchCount, 1);
});

test("prime rejects files above Cloudflare's cacheable-size limit", async (t) => {
  const originalFetch = globalThis.fetch;
  const oversizedBytes = 512_000_001;

  globalThis.fetch = async (input) => {
    const url = input instanceof Request ? input.url : String(input);

    if (url.startsWith(`${workerOrigin}/video/`)) {
      return worker.fetch(input, env);
    }

    if (url.startsWith("https://backend.example/api/")) {
      return new Response(null, {
        status: 302,
        headers: {
          Location:
            "https://f000.backblazeb2.com/file/video-bucket/video.mp4?signature=test",
        },
      });
    }

    if (url.startsWith("https://f000.backblazeb2.com/")) {
      return new Response(new Uint8Array([0]), {
        status: 200,
        headers: {
          "Content-Length": String(oversizedBytes),
          "Content-Type": "video/mp4",
        },
      });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const response = await worker.fetch(
    new Request(`${workerOrigin}/prime/${videoKey}`),
    env
  );
  assert.equal(response.status, 413);
  assert.match((await response.json()).message, /cache limit/i);
});
