const CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyJ', 'KeyK', 'KeyL', 'KeyU', 'KeyI', 'KeyM', 'KeyC', 'KeyT', 'Tab', 'Space', 'ShiftLeft', 'ShiftRight']);

export function createInput() {
  const down = new Set();
  const pressed = new Set();
  const downAt = new Map();
  const released = new Map();

  window.addEventListener('keydown', (event) => {
    if (!CODES.has(event.code)) return;
    event.preventDefault();
    if (!down.has(event.code)) {
      pressed.add(event.code);
      downAt.set(event.code, performance.now());
    }
    down.add(event.code);
  });

  window.addEventListener('keyup', (event) => {
    if (!CODES.has(event.code)) return;
    event.preventDefault();
    const start = downAt.get(event.code);
    if (start !== undefined) {
      released.set(event.code, (performance.now() - start) / 1000);
      downAt.delete(event.code);
    }
    down.delete(event.code);
  });

  window.addEventListener('blur', () => {
    down.clear();
    pressed.clear();
    downAt.clear();
    released.clear();
  });

  return {
    isDown(code) {
      return down.has(code);
    },
    consume(code) {
      if (!pressed.has(code)) return false;
      pressed.delete(code);
      return true;
    },
    // 返回本次松键的按住时长（秒），并清除记录；没有松键返回 0
    consumeRelease(code) {
      const duration = released.get(code);
      if (duration === undefined) return 0;
      released.delete(code);
      return duration;
    },
    clearReleases() {
      released.clear();
    },
    endFrame() {
      pressed.clear();
    },
  };
}
