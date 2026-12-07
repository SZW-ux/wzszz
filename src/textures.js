import * as THREE from 'three';

function pixelTexture(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  draw(ctx, size);
  const texture = new THREE.CanvasTexture(canvas);
  // 放大用最近邻（保持像素块的硬边），缩小用 mipmap（避免远处闪烁）
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function seededRandom(seed) {
  let value = seed;
  return () => {
    value = (value * 1664525 + 1013904223) % 4294967296;
    return value / 4294967296;
  };
}

// 明暗微调：amount > 0 提亮，< 0 压暗
export function adjustColor(hex, amount) {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  const mix = (channel) => Math.round(amount >= 0 ? channel + (255 - channel) * amount : channel * (1 + amount));
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

const partCache = new Map();

// 5x7 像素数字字模：球衣号码用，保持和整体像素风一致
const PIXEL_DIGITS = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

// 在 32px 贴图正中画一个带暗底的号码，远看也能把球员一个个认出来
function drawNumber(ctx, size, number) {
  const digits = String(number).split('');
  const scale = digits.length > 1 ? 2 : 4;
  const gw = 5;
  const gh = 7;
  const gap = scale;
  const totalW = digits.length * gw * scale + (digits.length - 1) * gap;
  const startX = (size - totalW) / 2;
  const startY = (size - gh * scale) / 2;
  // 不透明深色底板把球衣白横条截断，号码才不会被同色的条纹糊掉
  ctx.fillStyle = 'rgba(10, 12, 18, 0.94)';
  ctx.fillRect(startX - 2, startY - 2, totalW + 4, gh * scale + 4);
  ctx.fillStyle = 'rgba(255, 255, 250, 0.98)';
  digits.forEach((digit, i) => {
    const rows = PIXEL_DIGITS[digit] || PIXEL_DIGITS[0];
    const ox = startX + i * (gw * scale + gap);
    rows.forEach((row, ry) => {
      for (let rx = 0; rx < gw; rx += 1) {
        if (row[rx] === '1') ctx.fillRect(ox + rx * scale, startY + ry * scale, scale, scale);
      }
    });
  });
}

/**
 * 角色/道具用的像素色块贴图：一圈深色描边 + 顶部高光 + 底部暗边。
 * 32px 精度，贴到方块上仍然是清晰的像素块，但细节比 16px 版本多一倍。
 * number 传入时在正中画球衣号码，每个球员因此有自己的号码。
 */
export function partTexture(color, variant = 'solid', number = null) {
  const key = `${color}|${variant}|${number === null ? '' : number}`;
  if (partCache.has(key)) return partCache.get(key);

  const texture = pixelTexture(32, (ctx, size) => {
    const border = 2;
    ctx.fillStyle = adjustColor(color, -0.5);
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = adjustColor(color, 0);
    ctx.fillRect(border, border, size - border * 2, size - border * 2);
    // 顶部高光
    ctx.fillStyle = adjustColor(color, 0.22);
    ctx.fillRect(border, border, size - border * 2, 3);
    // 底部暗边
    ctx.fillStyle = adjustColor(color, -0.2);
    ctx.fillRect(border, size - border - 3, size - border * 2, 3);

    if (variant === 'stripe') {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fillRect(size / 2 - 4, border, 8, size - border * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
      ctx.fillRect(size / 2 - 6, border, 2, size - border * 2);
      ctx.fillRect(size / 2 + 4, border, 2, size - border * 2);
    } else if (variant === 'band') {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fillRect(border, size / 2 - 3, size - border * 2, 6);
    } else if (variant === 'keeper') {
      ctx.fillStyle = adjustColor(color, -0.32);
      for (let i = border; i < size - border; i += 8) ctx.fillRect(i, border, 4, size - border * 2);
    } else if (variant === 'skin') {
      ctx.fillStyle = adjustColor(color, 0.14);
      ctx.fillRect(4, 3, 10, 5);
    } else if (variant === 'sleeve') {
      // 短袖：下半截露出手臂
      ctx.fillStyle = adjustColor(0xf2c79a, 0);
      ctx.fillRect(border, size * 0.62, size - border * 2, size * 0.38 - border);
      ctx.fillStyle = adjustColor(0xf2c79a, -0.16);
      ctx.fillRect(border, size * 0.78, size - border * 2, size * 0.22 - border);
    }

    if (number !== null) drawNumber(ctx, size, number);
  });

  partCache.set(key, texture);
  return texture;
}

// ---------------- 头部贴图 ----------------
// 方块头六个面各用一张不同的贴图：正面画五官，两侧是耳廓与鬓角，后面整片头发，
// 顶面是发旋，底面是皮肤。转身时看到的是后脑勺，不再是"四面都是脸"。
const HEAD_STYLES = {
  bowl: { cap: 9, burn: 7, fringe: [0, 1, 2, 2, 1, 0, 1, 1, 2, 2, 2, 1, 0, 1, 2, 1] },
  crop: { cap: 7, burn: 4, fringe: [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1] },
  part: { cap: 8, burn: 5, fringe: [2, 1, 0, 1, 2, 1, 0, 1, 1, 0, 1, 2, 1, 0, 1, 2] },
  buzz: { cap: 7, burn: 3, fringe: [0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0] },
  curly: { cap: 8, burn: 5, fringe: [1, 2, 1, 3, 2, 1, 2, 1, 3, 1, 2, 1, 1, 3, 2, 1] },
  fade: { cap: 6, burn: 2, fringe: [0, 0, 0, 0, 0, 0, 0, 0] },
  long: { cap: 8, burn: 11, fringe: [2, 2, 2, 1, 1, 1, 2, 2] },
  mohawk: { cap: 4, burn: 1, fringe: [0, 0, 2, 3, 3, 2, 0, 0] },
  pony: { cap: 9, burn: 8, fringe: [2, 2, 1, 1, 1, 1, 2, 2] },
  wave: { cap: 8, burn: 6, fringe: [1, 2, 2, 1, 1, 2, 2, 1] },
};

function styleOf(style) {
  return HEAD_STYLES[style] || HEAD_STYLES.bowl;
}

// 正脸：刘海 + 眉毛 + 眼睛 + 鼻子 + 嘴。五官留出空隙，不糊成一块
function drawFace(ctx, size, skin, hair, style) {
  const st = styleOf(style);
  const cap = st.cap;
  const mid = size / 2;

  ctx.fillStyle = adjustColor(skin, 0);
  ctx.fillRect(0, 0, size, size);

  // 两颊与下颚压暗，方块头也有体积
  ctx.fillStyle = adjustColor(skin, -0.12);
  ctx.fillRect(0, cap, 2, size - cap);
  ctx.fillRect(size - 2, cap, 2, size - cap);
  ctx.fillStyle = adjustColor(skin, -0.22);
  ctx.fillRect(0, size - 2, size, 2);

  // 头发：整块刘海 + 左右对称的锯齿下缘 + 两鬓
  ctx.fillStyle = adjustColor(hair, 0);
  ctx.fillRect(0, 0, size, cap);
  for (let x = 0; x < size; x += 1) {
    // 每 2 列共用一档，刘海是成绺的，不是一根根 1px 的梳齿
    const extra = st.fringe[Math.floor(Math.min(x, size - 1 - x) / 2)];
    if (extra > 0) ctx.fillRect(x, cap, 1, extra);
  }
  ctx.fillRect(0, cap, 2, st.burn);
  ctx.fillRect(size - 2, cap, 2, st.burn);
  ctx.fillStyle = adjustColor(hair, -0.3);
  ctx.fillRect(0, 0, size, 1);
  // 发丝高光：细细几道，别让小人有"白牙"一样的亮点
  ctx.fillStyle = adjustColor(hair, 0.15);
  for (let i = 0; i < 2; i += 1) ctx.fillRect(9 + i * 9, 3, 4, 1);

  // 刘海在额头上投一层 1px 阴影，头发和皮肤不会糊成一片
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  for (let x = 0; x < size; x += 1) {
    const extra = st.fringe[Math.floor(Math.min(x, size - 1 - x) / 2)];
    ctx.fillRect(x, cap + extra, 1, 1);
  }

  // 眉毛：外高内低的一道斜线，两段错一格连起来，不会像两道分开的短线
  ctx.fillStyle = adjustColor(hair, -0.04);
  ctx.fillRect(5, 13, 4, 1);
  ctx.fillRect(8, 14, 3, 1);
  ctx.fillRect(size - 9, 13, 4, 1);
  ctx.fillRect(size - 11, 14, 3, 1);

  // 眼睛：眼白 + 瞳孔 + 高光。眼白别太大，不然像戴了副眼镜
  const eyeW = 7;
  const eyeY = 17;
  const eyeL = 5;
  const eyeR = size - 5 - eyeW;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(eyeL, eyeY, eyeW, 4);
  ctx.fillRect(eyeR, eyeY, eyeW, 4);
  ctx.fillStyle = '#1b1a1f';
  ctx.fillRect(eyeL + 2, eyeY + 1, 3, 3);
  ctx.fillRect(eyeR + 2, eyeY + 1, 3, 3);
  // 瞳孔保持实心：点一格高光会把它变成"0"字环，反而不像眼睛


  // 鼻子：一道很窄的鼻影加一个小鼻头，别做成贴上去的方块
  ctx.fillStyle = adjustColor(skin, -0.22);
  ctx.fillRect(mid - 1, 21, 1, 3);
  ctx.fillStyle = adjustColor(skin, -0.34);
  ctx.fillRect(mid, 23, 2, 1);

  // 嘴：紧抿的一条线，短一点才不像胡子
  ctx.fillStyle = adjustColor(skin, -0.5);
  ctx.fillRect(mid - 3, 26, 6, 1);
  ctx.fillStyle = adjustColor(skin, -0.24);
  ctx.fillRect(mid - 2, 27, 4, 1);

}

// 侧脸：头发盖住头顶、两鬓垂到耳前，中间一只清楚的耳朵
function drawSide(ctx, size, skin, hair, style) {
  const st = styleOf(style);
  const cap = st.cap + 1;
  const nape = size - 12 - Math.min(6, st.burn);

  ctx.fillStyle = adjustColor(skin, 0);
  ctx.fillRect(0, 0, size, size);
  // 侧面比正面略暗，光从正面偏上打过来
  ctx.fillStyle = adjustColor(skin, -0.1);
  ctx.fillRect(0, cap, size, size - cap);

  // 头发：整块盖住头顶，两端顺着耳前耳后垂下来（左右镜像都成立）
  ctx.fillStyle = adjustColor(hair, 0);
  ctx.fillRect(0, 0, size, cap);
  for (let i = 0; i < Math.max(4, st.burn); i += 1) {
    const w = i < 2 ? 4 : i < 4 ? 3 : 2;
    ctx.fillRect(0, cap + i, w, 1);
    ctx.fillRect(size - w, cap + i, w, 1);
  }
  ctx.fillStyle = adjustColor(hair, -0.3);
  ctx.fillRect(0, 0, size, 1);
  ctx.fillStyle = adjustColor(hair, 0.15);
  for (let i = 0; i < 2; i += 1) ctx.fillRect(9 + i * 9, 3, 4, 1);

  // 耳朵：只做一层很淡的轮廓和耳窝，低对比才不会变成脸上的一个"符号"
  ctx.fillStyle = adjustColor(skin, -0.11);
  ctx.fillRect(14, 15, 4, 1);
  ctx.fillRect(13, 16, 6, 5);
  ctx.fillRect(14, 21, 4, 1);
  ctx.fillStyle = adjustColor(skin, -0.05);
  ctx.fillRect(14, 16, 4, 4);
  ctx.fillStyle = adjustColor(skin, -0.19);
  ctx.fillRect(16, 17, 1, 3);

  // 颧骨到下颌的过渡
  ctx.fillStyle = adjustColor(skin, -0.16);
  ctx.fillRect(0, nape + 6, size, 4);
  ctx.fillStyle = adjustColor(skin, -0.24);
  ctx.fillRect(0, size - 2, size, 2);
}

// 后脑：整片头发一直盖到脖颈，发丝是竖着往下走的
function drawBack(ctx, size, skin, hair, style) {
  const st = styleOf(style);
  const nape = size - 6 - Math.min(3, Math.max(0, st.burn - 4));

  ctx.fillStyle = adjustColor(skin, 0);
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = adjustColor(hair, 0);
  ctx.fillRect(0, 0, size, nape);

  // 8 段很淡的明暗过渡，模拟头顶受光往下渐暗，避免出现明显的横条纹
  for (let i = 0; i < 8; i += 1) {
    ctx.fillStyle = adjustColor(hair, 0.07 - i * 0.02);
    ctx.fillRect(0, Math.floor((i * nape) / 8), size, Math.ceil(nape / 8));
  }
  // 发脚只留 1px 的参差，不要像梳子
  for (let x = 0; x < size; x += 1) {
    if (x % 4 === 0) ctx.fillRect(x, nape, 1, 1);
  }
  ctx.fillStyle = adjustColor(hair, -0.32);
  ctx.fillRect(0, 0, size, 1);

  // 后颈整体压暗，发际线再补一道投影
  ctx.fillStyle = adjustColor(skin, -0.2);
  ctx.fillRect(0, nape, size, size - nape);
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(0, nape, size, 1);
  ctx.fillStyle = adjustColor(skin, -0.34);
  ctx.fillRect(0, size - 2, size, 2);
}

// 头顶：斜俯视镜头下这块面积最大，所以只做很淡的明暗，不画任何图案
// （在 20-30px 的屏幕上，任何有形状的细节都会变成一个"符号"）
function drawTop(ctx, size, hair) {
  ctx.fillStyle = adjustColor(hair, 0);
  ctx.fillRect(0, 0, size, size);
  // 四周一圈略深，头顶不是一张平贴片
  ctx.fillStyle = adjustColor(hair, -0.3);
  ctx.fillRect(0, 0, size, 2);
  ctx.fillRect(0, size - 2, size, 2);
  ctx.fillRect(0, 0, 2, size);
  ctx.fillRect(size - 2, 0, 2, size);
  ctx.fillStyle = adjustColor(hair, -0.12);
  ctx.fillRect(2, 2, size - 4, 2);
  ctx.fillRect(2, size - 4, size - 4, 2);
  ctx.fillRect(2, 2, 2, size - 4);
  ctx.fillRect(size - 4, 2, 2, size - 4);

  // 顶部受光：中间一大片极淡的提亮，边缘自然过渡
  ctx.fillStyle = adjustColor(hair, 0.07);
  ctx.fillRect(6, 6, size - 12, size - 12);
  ctx.fillStyle = adjustColor(hair, 0.06);
  ctx.fillRect(9, 9, size - 18, size - 18);
}

const headCache = new Map();

/**
 * 一颗头的四张可选贴图：front（正脸）/ side（左右侧共用）/ back（后脑）/ top（头顶）。
 * style 决定刘海形状，只有正脸和两侧需要它。
 */
export function headTextures(skin = 0xf2c79a, hair = 0x241a12, style = 'bowl') {
  const key = `${skin}|${hair}|${style}`;
  if (headCache.has(key)) return headCache.get(key);

  const pack = {
    front: pixelTexture(32, (ctx, size) => drawFace(ctx, size, skin, hair, style)),
    side: pixelTexture(32, (ctx, size) => drawSide(ctx, size, skin, hair, style)),
    back: pixelTexture(32, (ctx, size) => drawBack(ctx, size, skin, hair, style)),
    top: pixelTexture(32, (ctx, size) => drawTop(ctx, size, hair)),
  };
  headCache.set(key, pack);
  return pack;
}

// 草坪：上下两色交替，配上 RepeatWrapping 就是经典的割草条纹
export const pitchTexture = pixelTexture(64, (ctx, size) => {
  ctx.fillStyle = '#3d8730';
  ctx.fillRect(0, 0, size, size);
  const random = seededRandom(11);
  // 草地噪声：1-2px 的小草簇，保证横向纵向都被打散，不会变成条纹
  for (let i = 0; i < 420; i++) {
    const dark = random() > 0.5;
    ctx.fillStyle = dark ? 'rgba(0,0,0,0.11)' : 'rgba(255,255,255,0.08)';
    ctx.fillRect(Math.floor(random() * size), Math.floor(random() * size), 1, 1 + Math.floor(random() * 2));
  }
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = 'rgba(0,0,0,0.07)';
    ctx.fillRect(Math.floor(random() * size), Math.floor(random() * size), 2, 2);
  }
});

// 场外草地
export const surroundTexture = pixelTexture(64, (ctx, size) => {
  ctx.fillStyle = '#20401a';
  ctx.fillRect(0, 0, size, size);
  const random = seededRandom(3);
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = random() > 0.5 ? '#26491e' : '#1a3215';
    ctx.fillRect(Math.floor(random() * size), Math.floor(random() * size), 3, 2);
  }
});

// 经典黑白足球：等距圆柱投影贴图（宽高 2:1）。
// 黑色五边形错行铺在几条纬线上，贴回球面就是「黑白相间、接缝错开」的真球排布。
export const ballTexture = (() => {
  const width = 128;
  const height = 64;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // 底色不纯白：太白的球在斜俯视的强光下会糊成一团
  ctx.fillStyle = '#f2f2ea';
  ctx.fillRect(0, 0, width, height);

  // 一点脏迹与明暗斑，转起来才有细节
  const rand = seededRandom(23);
  for (let i = 0; i < 240; i++) {
    ctx.fillStyle = rand() > 0.55 ? 'rgba(198, 198, 188, 0.5)' : 'rgba(255, 255, 255, 0.85)';
    ctx.fillRect(Math.floor(rand() * width), Math.floor(rand() * height), 2, 2);
  }

  // 球面上的五边形画到平面贴图上会被横向压扁，按 1/sin(纬度) 反向拉宽补回来
  const pentagon = (cx, cy, radius, latSin) => {
    const rx = Math.min(width * 0.2, radius / Math.max(latSin, 0.3));
    const ry = radius;
    for (const dx of [-width, 0, width]) {
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i / 5) * Math.PI * 2;
        const x = cx + dx + Math.cos(a) * rx;
        const y = cy + Math.sin(a) * ry;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
    }
  };

  // 深色块带一点点蓝，和纯黑比更耐看；先铺一圈浅灰缝线，再填深色块
  const rings = [
    { v: 0.2, offset: 0.1 },
    { v: 0.5, offset: 0.0 },
    { v: 0.8, offset: 0.1 },
  ];
  for (const ring of rings) {
    const cy = ring.v * height;
    const latSin = Math.sin(ring.v * Math.PI);
    for (let i = 0; i < 5; i++) {
      const cx = ((i / 5 + ring.offset) % 1) * width;
      ctx.fillStyle = 'rgba(180, 182, 178, 0.55)';
      pentagon(cx, cy, 9.6, latSin);
    }
  }
  ctx.fillStyle = '#1a1c22';
  for (const ring of rings) {
    const cy = ring.v * height;
    const latSin = Math.sin(ring.v * Math.PI);
    for (let i = 0; i < 5; i++) {
      const cx = ((i / 5 + ring.offset) % 1) * width;
      pentagon(cx, cy, 8.2, latSin);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
})();

export const netTexture = pixelTexture(16, (ctx, size) => {
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(242, 246, 242, 0.85)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= size; i += 4) {
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, size);
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(size, i + 0.5);
  }
  ctx.stroke();
});

// 看台：深色底座 + 成排小点，远看是一片观众
export const crowdTexture = pixelTexture(64, (ctx, size) => {
  ctx.fillStyle = '#1b2230';
  ctx.fillRect(0, 0, size, size);
  const random = seededRandom(29);
  const shirts = ['#7d4438', '#8a7538', '#41597f', '#8a8c88', '#3a6b4c', '#6b4f7d'];
  const skins = ['#d9b48c', '#c39a72', '#edd3b3'];
  for (let row = 0; row < 8; row++) {
    const y = 2 + row * 8;
    ctx.fillStyle = 'rgba(180, 200, 225, 0.08)';
    ctx.fillRect(0, y + 6, size, 1);
    for (let col = 0; col < 16; col++) {
      if (random() > 0.62) continue;
      const x = col * 4;
      ctx.fillStyle = skins[Math.floor(random() * skins.length)];
      ctx.fillRect(x, y, 2, 2);
      ctx.fillStyle = shirts[Math.floor(random() * shirts.length)];
      ctx.fillRect(x, y + 3, 3, 3);
    }
  }
});
