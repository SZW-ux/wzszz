const CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyJ', 'KeyK', 'KeyL', 'KeyU', 'KeyI', 'Tab', 'Space', 'ShiftLeft', 'ShiftRight']);

export function createInput() {
  const down = new Set();
  const pressed = new Set();

  window.addEventListener('keydown', (event) => {
    if (!CODES.has(event.code)) return;
    event.preventDefault();
    if (!down.has(event.code)) pressed.add(event.code);
    down.add(event.code);
  });

  window.addEventListener('keyup', (event) => {
    if (!CODES.has(event.code)) return;
    event.preventDefault();
    down.delete(event.code);
  });

  window.addEventListener('blur', () => {
    down.clear();
    pressed.clear();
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
    endFrame() {
      pressed.clear();
    },
  };
}
