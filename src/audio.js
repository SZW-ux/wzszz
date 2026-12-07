// 8-bit 音效：全部用方波/噪声实时合成，不依赖任何音频素材
let ctx = null;
let master = null;
let noiseBuffer = null;
let muted = false;

export function initAudio() {
  if (!ctx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = new AudioCtx();
    master = ctx.createGain();
    master.gain.value = 0.2;
    master.connect(ctx.destination);

    const length = Math.floor(ctx.sampleRate * 0.4);
    noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.2;
  return muted;
}

export function isMuted() {
  return muted;
}

function blip({ freq = 440, to = null, type = 'square', dur = 0.08, vol = 0.5, delay = 0 }) {
  if (!ctx || muted) return;
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (to !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(30, to), start + dur);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(vol, start + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain);
  gain.connect(master);
  osc.start(start);
  osc.stop(start + dur + 0.03);
}

function noise({ dur = 0.1, vol = 0.4, cutoff = 1400, delay = 0 }) {
  if (!ctx || muted || !noiseBuffer) return;
  const start = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff, start);
  filter.frequency.exponentialRampToValueAtTime(Math.max(120, cutoff * 0.3), start + dur);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(vol, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(master);
  src.start(start);
  src.stop(start + dur + 0.02);
}

export function sfx(name) {
  if (!ctx || muted) return;
  switch (name) {
    case 'kick':
      blip({ freq: 260, to: 120, dur: 0.06, vol: 0.45 });
      noise({ dur: 0.04, vol: 0.18, cutoff: 2200 });
      break;
    case 'pass':
      blip({ freq: 420, to: 300, dur: 0.05, vol: 0.32 });
      break;
    case 'shoot':
      blip({ freq: 210, to: 70, dur: 0.13, vol: 0.55 });
      noise({ dur: 0.08, vol: 0.3, cutoff: 1800 });
      break;
    case 'header':
      blip({ freq: 320, to: 180, dur: 0.08, vol: 0.4 });
      break;
    case 'tackle':
      noise({ dur: 0.14, vol: 0.32, cutoff: 900 });
      blip({ freq: 140, to: 90, dur: 0.08, vol: 0.25 });
      break;
    case 'catch':
      blip({ freq: 640, to: 460, dur: 0.07, vol: 0.35 });
      break;
    case 'trap':
      blip({ freq: 300, to: 210, dur: 0.07, vol: 0.24 });
      break;
    case 'touch':
      blip({ freq: 520, to: 420, dur: 0.04, vol: 0.16 });
      break;
    case 'jump':
      blip({ freq: 460, to: 700, dur: 0.08, vol: 0.14 });
      break;
    case 'parry':
      blip({ freq: 520, to: 880, dur: 0.07, vol: 0.35 });
      noise({ dur: 0.05, vol: 0.16, cutoff: 2600 });
      break;
    // 打在门柱/横梁上的金属声：高频三角波 + 短噪声，和踢球声明显区分
    case 'post':
      blip({ freq: 1180, to: 720, type: 'triangle', dur: 0.22, vol: 0.34 });
      blip({ freq: 1760, to: 1240, type: 'triangle', dur: 0.12, vol: 0.2 });
      noise({ dur: 0.05, vol: 0.12, cutoff: 3200 });
      break;
    // 球落地：低频闷响，力度跟着落地速度走
    case 'bounce':
      blip({ freq: 190, to: 120, dur: 0.05, vol: 0.2 });
      noise({ dur: 0.03, vol: 0.1, cutoff: 900 });
      break;
    case 'whistle':
      blip({ freq: 1560, to: 1480, type: 'triangle', dur: 0.16, vol: 0.3 });
      blip({ freq: 1560, to: 1420, type: 'triangle', dur: 0.16, vol: 0.3, delay: 0.2 });
      break;
    case 'goal': {
      const notes = [523, 659, 784, 1047];
      notes.forEach((freq, index) => {
        blip({ freq, dur: 0.14, vol: 0.4, delay: index * 0.1 });
      });
      blip({ freq: 1047, to: 1568, dur: 0.3, vol: 0.32, delay: 0.44 });
      break;
    }
    case 'ui':
      blip({ freq: 660, dur: 0.04, vol: 0.3 });
      break;
    default:
      break;
  }
}
