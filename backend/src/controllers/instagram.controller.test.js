import assert from "node:assert/strict";
import axios from "axios";
import { test } from "node:test";
import {
  extractInstagramImageUrls,
  getInstagramPostImage,
  getInstagramReelEmbedStatus,
} from "./instagram.controller.js";

test("prefers the post image over profile images in Instagram embed markup", () => {
  const postImage =
    "https://instagram.fbom49-1.fna.fbcdn.net/post-image.jpg?width=1080&amp;quality=90";
  const profileImage =
    "https://scontent.cdninstagram.com/profile-image.jpg";
  const html = `
    <img alt="profile picture" src="${profileImage}">
    <img alt="Instagram post shared by @person" src="${postImage}">
  `;

  assert.deepEqual(extractInstagramImageUrls(html), [
    postImage.replace(/&amp;/g, "&"),
    profileImage,
  ]);
});

test("ignores image URLs outside Instagram's CDN hosts", () => {
  const html =
    '<img alt="Instagram post shared by @person" src="https://example.com/image.jpg">';

  assert.deepEqual(extractInstagramImageUrls(html), []);
});

test("extracts the preview image from a canonical post page's Open Graph metadata", () => {
  const imageUrl =
    "https://scontent.cdninstagram.com/photo.jpg?width=640&amp;quality=90";
  const html = `<meta property="og:image" content="${imageUrl}">`;

  assert.deepEqual(extractInstagramImageUrls(html), [
    imageUrl.replace(/&amp;/g, "&"),
  ]);
});

test("extracts an Instagram CDN thumbnail URL from JSON metadata", () => {
  const thumbnailUrl =
    "https://instagram.fbom49-1.fna.fbcdn.net/photo.jpg?width=640";

  assert.deepEqual(
    extractInstagramImageUrls(JSON.stringify({ thumbnail_url: thumbnailUrl })),
    [thumbnailUrl]
  );
});

test("prefers an uncropped Instagram embed image over its square thumbnail", () => {
  const uncropped =
    "https://instagram.fbom49-1.fna.fbcdn.net/photo.jpg?stp=dst-jpg_e35_tt6";
  const cropped =
    "https://scontent.cdninstagram.com/photo.jpg?stp=c193.0.582.581a_dst-jpg_e35_s640x640_tt6";
  const html = `
    <meta property="og:image" content="${cropped}">
    <img src="${cropped}">
    <img src="${uncropped}">
  `;

  const urls = extractInstagramImageUrls(html);
  assert.equal(urls[0], uncropped);
  assert.ok(urls.includes(cropped));
});

test("fetches previews from the public post page without relying on blocked oEmbed", async (t) => {
  const imageUrl = "https://scontent.cdninstagram.com/post-image.jpg";
  const imageBytes = Buffer.from("image");
  const requestedUrls = [];

  t.mock.method(axios, "get", async (url, options) => {
    requestedUrls.push(url);
    if (url === "https://www.instagram.com/p/shortcode/") {
      assert.equal(options.headers["User-Agent"], "facebookexternalhit/1.1");
      return {
        data: `<meta property="og:image" content="${imageUrl}">`,
      };
    }

    return {
      data: imageBytes,
      headers: { "content-type": "image/jpeg" },
    };
  });

  let statusCode;
  let responseBody;
  const response = {
    set() {
      return this;
    },
    status(code) {
      statusCode = code;
      return this;
    },
    send(body) {
      responseBody = body;
      return this;
    },
  };

  await getInstagramPostImage(
    { params: { shortcode: "shortcode" }, query: { type: "post" } },
    response
  );

  assert.deepEqual(requestedUrls, [
    "https://www.instagram.com/p/shortcode/",
    imageUrl,
  ]);
  assert.equal(statusCode, 200);
  assert.deepEqual(responseBody, imageBytes);
});

test("marks an Instagram reel as unavailable when its embed says it is broken", async (t) => {
  const requestedUrls = [];
  t.mock.method(axios, "get", async (url, options) => {
    assert.equal(options.headers["User-Agent"], "facebookexternalhit/1.1");
    requestedUrls.push(url);
    return {
      data: "The link to this photo or video may be broken, or the post may have been removed.",
    };
  });

  let responseBody;
  const response = {
    status(code) {
      assert.equal(code, 200);
      return this;
    },
    json(body) {
      responseBody = body;
      return this;
    },
  };

  await getInstagramReelEmbedStatus(
    { params: { shortcode: "shortcode" } },
    response
  );

  assert.deepEqual(requestedUrls, [
    "https://www.instagram.com/reel/shortcode/embed/",
  ]);
  assert.deepEqual(responseBody, { embeddable: false });
});

test("does not mistake Instagram's generic route metadata for a blocked embed", async (t) => {
  t.mock.method(axios, "get", async (_url, options) => {
    assert.equal(options.headers["User-Agent"], "facebookexternalhit/1.1");
    return {
      data: '{"page_type":"EMBEDS","pageID":"httpErrorPage"}',
    };
  });

  let responseBody;
  const response = {
    status() {
      return this;
    },
    json(body) {
      responseBody = body;
      return this;
    },
  };

  await getInstagramReelEmbedStatus(
    { params: { shortcode: "shortcode" } },
    response
  );

  assert.deepEqual(responseBody, { embeddable: true });
});
