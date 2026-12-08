import assert from "node:assert/strict";
import { test } from "node:test";
import { extractInstagramImageUrls } from "./instagram.controller.js";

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

test("extracts Instagram's oEmbed thumbnail URL", () => {
  const thumbnailUrl =
    "https://instagram.fbom49-1.fna.fbcdn.net/photo.jpg?width=640";

  assert.deepEqual(
    extractInstagramImageUrls(JSON.stringify({ thumbnail_url: thumbnailUrl })),
    [thumbnailUrl]
  );
});
