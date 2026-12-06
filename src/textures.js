import * as THREE from 'three';

function pixelTexture(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  draw(ctx, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function seededRandom(seed) {
  let value = seed;
  return () => {
    value = (value * 1664525 + 1013904223) % 4294967296;
    return value / 4294967296;
  };
}

export const grassTexture = pixelTexture(16, (ctx, size) => {
  ctx.fillStyle = '#4f8f3b';
  ctx.fillRect(0, 0, size, size);
  const random = seededRandom(7);
  const shades = ['#468033', '#559a40', '#5aa345', '#42782f'];
  for (let i = 0; i < 36; i++) {
    ctx.fillStyle = shades[Math.floor(random() * shades.length)];
    ctx.fillRect(Math.floor(random() * size), Math.floor(random() * size), 1, 1);
  }
});

export const ballTexture = pixelTexture(8, (ctx, size) => {
  ctx.fillStyle = '#f4f4f4';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#202020';
  ctx.fillRect(1, 1, 2, 2);
  ctx.fillRect(5, 5, 2, 2);
  ctx.fillRect(5, 1, 2, 2);
  ctx.fillRect(1, 5, 2, 2);
});

export const netTexture = pixelTexture(8, (ctx, size) => {
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(230, 230, 230, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= size; i += 4) {
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
  }
  ctx.stroke();
});
