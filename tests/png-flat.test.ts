import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { pngIsFlat } from "../src/main/embedded/png";

/**
 * A minimal PNG writer for the two shapes the flat-capture check has to tell
 * apart. Building the bytes here rather than checking in fixtures keeps the
 * test readable: the interesting part is which colours are present, and that is
 * visible in the constructor arguments.
 */
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** An 8-bit RGBA PNG whose pixels come from `pixel(x, y)`. */
function png(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (stride + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("flat-capture detection", () => {
  /*
   * 缺陷背景（2026-11-28）：最小化窗口之后打开的页面从未 raster，guest 把
   * 一个尺寸正确、整片同色的帧当截图交回来。调用方拿到路径与字节数、没有
   * 报错，打开却是空白图——比超时更危险，因为超时至少会被看出来。这个判定
   * 是那条失败路径的唯一哨兵，所以正反两个方向都要钉住。
   */
  it("treats a single-colour frame as a blank capture", () => {
    expect(pngIsFlat(png(64, 48, () => [255, 255, 255, 255]))).toBe(true);
    // 全透明同样算空白：RGB 字节可能都是 0，但没有任何内容。
    expect(pngIsFlat(png(64, 48, () => [0, 0, 0, 0]))).toBe(true);
    expect(pngIsFlat(png(64, 48, () => [32, 32, 32, 255]))).toBe(true);
  });

  it("does not call a frame with any content blank", () => {
    // 一小块内容就够：真实页面几乎总有第二个颜色。
    const withBlock = png(64, 48, (x, y) => (x > 8 && x < 24 && y > 8 && y < 24 ? [220, 40, 40, 255] : [255, 255, 255, 255]));
    expect(pngIsFlat(withBlock)).toBe(false);
    // 抗锯齿边这样的稀薄差异也要认出来。
    const withEdge = png(64, 48, (x) => (x === 31 ? [254, 255, 255, 255] : [255, 255, 255, 255]));
    expect(pngIsFlat(withEdge)).toBe(false);
  });

  it("leaves an unreadable buffer alone rather than calling it blank", () => {
    /*
      解析不了不等于画面空白。把它判成空白会拒掉一张正常截图，代价比放过一张
      空白图大得多——MCP 层据此返回的是失败，调用方会以为工具坏了。
    */
    expect(pngIsFlat(Buffer.from("not a png"))).toBe(false);
    expect(pngIsFlat(Buffer.alloc(0))).toBe(false);
    expect(pngIsFlat(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
  });
});
