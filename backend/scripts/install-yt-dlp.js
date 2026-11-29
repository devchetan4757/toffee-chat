import { execFileSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const assets = {
  darwin: "yt-dlp_macos",
  linux: {
    x64: "yt-dlp_linux",
    arm64: "yt-dlp_linux_aarch64",
  },
  win32: "yt-dlp.exe",
};

const platformAsset =
  typeof assets[process.platform] === "string"
    ? assets[process.platform]
    : assets[process.platform]?.[os.arch()];

if (!platformAsset) {
  throw new Error(`No yt-dlp release binary for ${process.platform}/${os.arch()}`);
}

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.bin");
const outputPath = path.join(
  directory,
  `yt-dlp${process.platform === "win32" ? ".exe" : ""}`
);
const temporaryPath = `${outputPath}.download`;

await mkdir(directory, { recursive: true });

try {
  const response = await fetch(
    `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${platformAsset}`
  );
  if (!response.ok || !response.body) {
    throw new Error(`yt-dlp download failed with HTTP ${response.status}`);
  }

  await pipeline(Readable.fromWeb(response.body), createWriteStream(temporaryPath));
  if (process.platform !== "win32") await chmod(temporaryPath, 0o755);
  await rm(outputPath, { force: true });
  await rename(temporaryPath, outputPath);

  const version = execFileSync(outputPath, ["--version"], { encoding: "utf8" }).trim();
  console.log(`Installed yt-dlp ${version} to ${outputPath}`);
} finally {
  await rm(temporaryPath, { force: true });
}
