'use strict';

const { createHash } = require('node:crypto');
const { deflateSync } = require('node:zlib');

const crcTable = Uint32Array.from({ length:256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});

function chunk(name, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length);
  out.write(name, 4);
  data.copy(out, 8);
  let crc = 0xffffffff;
  for (const byte of out.subarray(4, -4)) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, out.length - 4);
  return out;
}

function solidGraphic(width, height, seed = '') {
  const digest = createHash('sha256').update(seed).digest();
  const stride = width * 3 + 1;
  const pixels = Buffer.alloc(stride * height);
  const ridge = [[0,.76],[.19,.52],[.29,.66],[.48,.32],[.61,.55],[.74,.41],[1,.75]];
  const foreground = [[0,.88],[.25,.68],[.43,.81],[.64,.62],[.79,.77],[1,.6]];
  function interpolate(points, x) {
    const i = points.findIndex(item => item[0] >= x);
    if (i <= 0) return points[0][1];
    const [x0,y0] = points[i-1];
    const [x1,y1] = points[i];
    return y0 + (y1-y0) * (x-x0) / (x1-x0);
  }
  for (let x = 0; x < width; x++) {
    const u = x / width;
    const crest = interpolate(ridge, u);
    const hills = interpolate(foreground, u);
    for (let y = 0; y < height; y++) {
      const v = y / height;
      const sun = ((u-.7-(digest[0]%8)/100)*width)**2 + ((v-.29)*height)**2 < (height*.09)**2;
      let rgb = [27 + (digest[1] % 16),52 + (digest[2] % 17),43 + (digest[3] % 15)];
      if (sun) rgb = [205,165,108];
      if (v > crest) rgb = [53,76,61];
      if (Math.abs(v - crest) < .006) rgb = [196,159,109];
      if (v > hills) rgb = [17,37,30];
      const index = y * stride + 1 + x*3;
      pixels[index] = rgb[0];
      pixels[index+1] = rgb[1];
      pixels[index+2] = rgb[2];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR',header), chunk('IDAT',deflateSync(pixels)), chunk('IEND',Buffer.alloc(0))]);
}

const icon192 = solidGraphic(192,192);
const icon512 = solidGraphic(512,512);

module.exports = { solidGraphic, icon192, icon512 };
