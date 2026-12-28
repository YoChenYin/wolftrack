/**
 * 產生PWA圖示（public/icons/*.png）：深色底＋琥珀色狼爪印，跟/tw頁面的琥珀色系一致。
 * 不依賴任何影像套件，直接算像素（4×4超取樣反鋸齒）再用zlib包成PNG。
 *
 *   npx tsx scripts/generate-pwa-icons.ts
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

type RGBA = [number, number, number, number];

const BG: RGBA = [24, 20, 17, 255]; // 接近 stone-950
const BG_GLOW: RGBA = [64, 42, 18, 255]; // 中心微微的琥珀暖光
const PAW: RGBA = [245, 158, 11, 255]; // amber-500

/** 爪印：一個大肉墊＋四個趾墊，座標是0~1的單位正方形 */
const SHAPES = [
  { cx: 0.5, cy: 0.64, rx: 0.2, ry: 0.165, rot: 0 },
  { cx: 0.29, cy: 0.42, rx: 0.07, ry: 0.095, rot: -0.35 },
  { cx: 0.42, cy: 0.3, rx: 0.075, ry: 0.1, rot: -0.12 },
  { cx: 0.58, cy: 0.3, rx: 0.075, ry: 0.1, rot: 0.12 },
  { cx: 0.71, cy: 0.42, rx: 0.07, ry: 0.095, rot: 0.35 },
];

function insidePaw(x: number, y: number, scale: number): boolean {
  // scale<1 時把爪印縮到中央（maskable圖示要留安全區）
  const ux = (x - 0.5) / scale + 0.5;
  const uy = (y - 0.5) / scale + 0.5;
  for (const s of SHAPES) {
    const dx = ux - s.cx;
    const dy = uy - s.cy;
    const c = Math.cos(s.rot);
    const sn = Math.sin(s.rot);
    const rx = (dx * c + dy * sn) / s.rx;
    const ry = (-dx * sn + dy * c) / s.ry;
    if (rx * rx + ry * ry <= 1) return true;
  }
  return false;
}

function render(size: number, opts: { scale: number; rounded: boolean; mono: boolean }): Buffer {
  const SS = 4;
  const px = Buffer.alloc(size * size * 4);
  const radius = 0.22; // 圓角比例（只有非maskable才切圓角，maskable由系統自己裁）
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let pawHits = 0;
      let shapeHits = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const fx = (x + (sx + 0.5) / SS) / size;
          const fy = (y + (sy + 0.5) / SS) / size;
          let inShape = true;
          if (opts.rounded) {
            const qx = Math.max(Math.abs(fx - 0.5) - (0.5 - radius), 0);
            const qy = Math.max(Math.abs(fy - 0.5) - (0.5 - radius), 0);
            inShape = qx * qx + qy * qy <= radius * radius;
          }
          if (inShape) shapeHits++;
          if (insidePaw(fx, fy, opts.scale)) pawHits++;
        }
      }
      const total = SS * SS;
      const i = (y * size + x) * 4;
      if (opts.mono) {
        // Android通知列的badge只看alpha，白色剪影
        px[i] = px[i + 1] = px[i + 2] = 255;
        px[i + 3] = Math.round((pawHits / total) * 255);
        continue;
      }
      const fx = (x + 0.5) / size - 0.5;
      const fy = (y + 0.5) / size - 0.55;
      const glow = Math.max(0, 1 - Math.sqrt(fx * fx + fy * fy) / 0.55);
      const bg = BG.map((v, k) => Math.round(v + (BG_GLOW[k] - v) * glow * 0.6)) as RGBA;
      const a = pawHits / total;
      for (let k = 0; k < 3; k++) px[i + k] = Math.round(bg[k] + (PAW[k] - bg[k]) * a);
      px[i + 3] = Math.round((shapeHits / total) * 255);
    }
  }
  return px;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(size: number, rgba: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const outDir = path.join(process.cwd(), "public", "icons");
mkdirSync(outDir, { recursive: true });
const targets: { file: string; size: number; scale: number; rounded: boolean; mono: boolean }[] = [
  { file: "icon-192.png", size: 192, scale: 1, rounded: true, mono: false },
  { file: "icon-512.png", size: 512, scale: 1, rounded: true, mono: false },
  // maskable：系統會裁成圓形/方形，爪印縮到中央80%安全區內、背景鋪滿
  { file: "icon-maskable-512.png", size: 512, scale: 0.78, rounded: false, mono: false },
  // iOS主畫面圖示：系統自己加圓角，給滿版方形
  { file: "apple-touch-icon.png", size: 180, scale: 0.9, rounded: false, mono: false },
  { file: "badge-72.png", size: 72, scale: 1.1, rounded: false, mono: true },
];
for (const t of targets) {
  writeFileSync(path.join(outDir, t.file), encodePng(t.size, render(t.size, t)));
  console.log(`wrote public/icons/${t.file}`);
}
