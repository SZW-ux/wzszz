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

/**
 * 角色/道具用的像素色块贴图：一圈深色描边 + 顶部高光 + 底部暗边。
 * 32px 精度，贴到方块上仍然是清晰的像素块，但细节比 16px 版本多一倍。
 */
export function partTexture(color, variant = 'solid') {
  const key = `${color}|${variant}`;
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
  });

  partCache.set(key, texture);
  return texture;
}

// 正脸：刘海 + 眉毛 + 眼睛 + 嘴，让像素小人有表情
const faceCache = new Map();
export function faceTexture(skin = 0xf2c79a, hair = 0x241a12) {
  const key = `face|${skin}|${hair}`;
  if (faceCache.has(key)) return faceCache.get(key);

  const texture = pixelTexture(32, (ctx, size) => {
    ctx.fillStyle = adjustColor(skin, 0);
    ctx.fillRect(0, 0, size, size);

    // 描边
    ctx.fillStyle = adjustColor(skin, -0.55);
    ctx.fillRect(0, 0, size, 2);
    ctx.fillRect(0, size - 2, size, 2);
    ctx.fillRect(0, 0, 2, size);
    ctx.fillRect(size - 2, 0, 2, size);

    // 刘海：齐额 + 两撮垂到眼角
    ctx.fillStyle = adjustColor(hair, 0);
    ctx.fillRect(2, 2, size - 4, 8);
    ctx.fillRect(2, 10, 4, 4);
    ctx.fillRect(size - 6, 10, 4, 4);
    ctx.fillStyle = adjustColor(hair, 0.22);
    ctx.fillRect(6, 3, 8, 2);
    ctx.fillRect(18, 3, 6, 2);

    // 眉毛
    ctx.fillStyle = adjustColor(hair, -0.25);
    ctx.fillRect(6, 15, 7, 2);
    ctx.fillRect(19, 15, 7, 2);

    // 眼睛：眼白 + 黑瞳 + 高光点
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(6, 18, 7, 6);
    ctx.fillRect(19, 18, 7, 6);
    ctx.fillStyle = '#17171a';
    ctx.fillRect(9, 19, 4, 5);
    ctx.fillRect(20, 19, 4, 5);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillRect(9, 19, 1, 1);
    ctx.fillRect(20, 19, 1, 1);

    // 嘴
    ctx.fillStyle = adjustColor(skin, -0.4);
    ctx.fillRect(13, 26, 6, 2);
  });

  faceCache.set(key, texture);
  return texture;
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

export const ballTexture = pixelTexture(24, (ctx, size) => {
  ctx.fillStyle = '#f8f8f4';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#d8d8d0';
  ctx.fillRect(0, size - 6, size, 6);
  ctx.fillStyle = '#1b1b1b';
  ctx.fillRect(2, 2, 6, 6);
  ctx.fillRect(16, 2, 6, 6);
  ctx.fillRect(8, 9, 8, 7);
  ctx.fillRect(2, 16, 6, 6);
  ctx.fillRect(16, 16, 6, 6);
});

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
