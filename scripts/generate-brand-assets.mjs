import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const assets = new URL("../assets/", import.meta.url);
const source = (name) => fileURLToPath(new URL(name, assets));
const render = async (name, width, height, output) => {
  await sharp(source(name), { density: 384 })
    .resize(width, height, { fit: "fill" })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(source(output));
};

await render("logo.svg", 512, 512, "logo.png");
await render("logo.svg", 1080, 1080, "logo-1080.png");
await render("logo.svg", 16, 16, "favicon-16x16.png");
await render("logo.svg", 32, 32, "favicon-32x32.png");
await render("logo.svg", 180, 180, "apple-touch-icon.png");
await render("banner.svg", 1600, 420, "banner.png");
await render("social-preview.svg", 1600, 840, "social-preview.png");

const icoSizes = [16, 32, 48];
const pngs = await Promise.all(icoSizes.map(async (size) =>
  sharp(source("logo.svg"), { density: 384 })
    .resize(size, size, { fit: "fill" })
    .png({ compressionLevel: 9 })
    .toBuffer()));
const headerSize = 6 + icoSizes.length * 16;
let offset = headerSize;
const directory = Buffer.alloc(icoSizes.length * 16);
for (let index = 0; index < icoSizes.length; index += 1) {
  const size = icoSizes[index];
  const entry = index * 16;
  directory.writeUInt8(size === 256 ? 0 : size, entry);
  directory.writeUInt8(size === 256 ? 0 : size, entry + 1);
  directory.writeUInt8(0, entry + 2);
  directory.writeUInt8(0, entry + 3);
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(pngs[index].length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += pngs[index].length;
}
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(icoSizes.length, 4);
await writeFile(source("favicon.ico"), Buffer.concat([icoHeader, directory, ...pngs]));
console.log("Brand assets generated from logo.svg, banner.svg, and social-preview.svg.");
