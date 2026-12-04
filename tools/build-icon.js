/* 把 assets/icon-*.png 合成 Windows 多尺寸 ICO（PNG 压缩条目） */
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'assets');
const sizes = [16, 32, 48, 64, 128, 256];
const files = sizes.map((s) => ({ size: s, file: path.join(dir, `icon-${s}.png`) }));

for (const f of files) {
  if (!fs.existsSync(f.file)) throw new Error(`缺少 ${f.file}，请先运行 ffmpeg 裁剪脚本`);
}

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(files.length, 4);

const entries = [];
const images = [];
let offset = header.length + files.length * 16;

for (const { size, file } of files) {
  const png = fs.readFileSync(file);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size === 256 ? 0 : size, 0);
  entry.writeUInt8(size === 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2); // palette
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(offset, 12);
  entries.push(entry);
  images.push(png);
  offset += png.length;
}

const out = path.join(dir, 'aimate.ico');
fs.writeFileSync(out, Buffer.concat([header, ...entries, ...images]));
console.log('写入', out, fs.statSync(out).size, 'bytes');
