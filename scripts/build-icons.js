/* Builds extension/icons/*.png from the brand artwork.
 *
 * Small sizes get the crowned phone alone — the full scene turns to mush at
 * 16px — while 128 keeps both characters. Downscaling is an alpha-premultiplied
 * box filter, so the dark outlines don't halo against transparency.
 *
 * Exports buildIcons() so CI can rebuild in memory and assert the committed
 * PNGs still match the artwork. Run directly to write them:
 *   node scripts/build-icons.js
 */
const fs = require('fs');
const path = require('path');
const { readPNG } = require('./png-read.js');
const { encodePNG } = require('./icons.js');

const SOURCE = path.join(__dirname, '..', 'boy-its-mobile.png');
const OUT = path.join(__dirname, '..', 'extension', 'icons');
const SIZES = [16, 32, 48, 128];
// Below this the scene turns to mush, and even the whole phone is too tall and
// thin to fill a square — so small sizes get the crowned face alone.
const FACE_ONLY_UPTO = 48;

/* Tightest box containing pixels above an alpha threshold. */
function contentBox(img, x0 = 0, y0 = 0, x1 = img.width - 1, y1 = img.height - 1) {
  let l = 1e9, t = 1e9, r = -1, b = -1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (img.data[(y * img.width + x) * 4 + 3] > 16) {
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        if (y > b) b = y;
      }
    }
  }
  return { x: l, y: t, w: r - l + 1, h: b - t + 1 };
}

/* Box-filter downscale of a source rectangle into a square canvas, preserving
   aspect and centring, with a little breathing room at the edges. */
function resample(img, box, size, pad = 0.04) {
  const out = Buffer.alloc(size * size * 4);
  const inner = Math.round(size * (1 - pad * 2));
  const scale = Math.min(inner / box.w, inner / box.h);
  const dw = Math.max(1, Math.round(box.w * scale));
  const dh = Math.max(1, Math.round(box.h * scale));
  const ox = Math.floor((size - dw) / 2);
  const oy = Math.floor((size - dh) / 2);

  for (let dy = 0; dy < dh; dy++) {
    for (let dx = 0; dx < dw; dx++) {
      const sx0 = box.x + (dx / dw) * box.w;
      const sx1 = box.x + ((dx + 1) / dw) * box.w;
      const sy0 = box.y + (dy / dh) * box.h;
      const sy1 = box.y + ((dy + 1) / dh) * box.h;

      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = Math.floor(sy0); sy < Math.ceil(sy1); sy++) {
        for (let sx = Math.floor(sx0); sx < Math.ceil(sx1); sx++) {
          if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue;
          const i = (sy * img.width + sx) * 4;
          const al = img.data[i + 3] / 255;
          // Premultiplied, or transparent pixels drag the edges toward black.
          r += img.data[i] * al;
          g += img.data[i + 1] * al;
          b += img.data[i + 2] * al;
          a += al;
          n++;
        }
      }
      if (!n) continue;
      const alpha = a / n;
      const o = ((dy + oy) * size + (dx + ox)) * 4;
      out[o] = alpha ? Math.round(r / n / alpha) : 0;
      out[o + 1] = alpha ? Math.round(g / n / alpha) : 0;
      out[o + 2] = alpha ? Math.round(b / n / alpha) : 0;
      out[o + 3] = Math.round(alpha * 255);
    }
  }
  return out;
}

/* The off state: drained of colour and dimmed, so the toolbar reads at a
   glance without the icon changing shape. */
function desaturate(rgba, keep = 0.12, dim = 0.55) {
  const out = Buffer.from(rgba);
  for (let i = 0; i < out.length; i += 4) {
    const lum = 0.2126 * out[i] + 0.7152 * out[i + 1] + 0.0722 * out[i + 2];
    out[i] = Math.round(out[i] * keep + lum * (1 - keep));
    out[i + 1] = Math.round(out[i + 1] * keep + lum * (1 - keep));
    out[i + 2] = Math.round(out[i + 2] * keep + lum * (1 - keep));
    out[i + 3] = Math.round(out[i + 3] * dim);
  }
  return out;
}

function buildIcons() {
  const img = readPNG(SOURCE);
  const full = contentBox(img);
  // The crowned phone occupies the left of the frame, the monitor the right.
  const hero = contentBox(img, full.x, full.y, full.x + Math.round(full.w * 0.60), full.y + full.h);
  // A near-square from the top of the hero: crown, eyes, smirk.
  const face = { x: hero.x, y: hero.y, w: hero.w, h: Math.round(hero.w * 1.15) };

  const out = new Map();
  for (const size of SIZES) {
    const box = size <= FACE_ONLY_UPTO ? face : full;
    const on = resample(img, box, size);
    out.set(`icon-on-${size}.png`, encodePNG(size, on));
    out.set(`icon-off-${size}.png`, encodePNG(size, desaturate(on)));
  }
  return { icons: out, meta: { source: `${img.width}x${img.height}`, scene: `${full.w}x${full.h}`, face: `${face.w}x${face.h}` } };
}

module.exports = { buildIcons, OUT };

if (require.main === module) {
  const { icons, meta } = buildIcons();
  fs.mkdirSync(OUT, { recursive: true });
  console.log(`source ${meta.source}  scene ${meta.scene}  face ${meta.face}`);
  for (const [name, buf] of icons) {
    fs.writeFileSync(path.join(OUT, name), buf);
    console.log(`  ${name}`);
  }
}
