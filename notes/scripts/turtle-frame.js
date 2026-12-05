// Runs once in a sandboxed, opaque-origin iframe. All feedback stays in this document.
(() => {
  'use strict';
  const canvas = document.getElementById('canvas');
  const status = document.getElementById('status');
  const output = document.getElementById('output');
  const maxOutput = 12000;
  const modules = new Set(['turtle', 'random', 'math', 'sys']);
  let ready = false;
  let failed = false;

  function showError(reason) {
    failed = true;
    ready = false;
    canvas.inert = true;
    status.textContent = String(reason).slice(0, 1000);
  }

  function showOutput(value) {
    const room = maxOutput - output.textContent.length;
    if (room > 0) output.append(String(value).slice(0, room));
  }

  async function run(source, rgb255) {
    status.textContent = 'Программа выполняется…';
    const width = Math.max(100, Math.min(500, canvas.clientWidth));
    const height = Math.min(350, width);
    canvas.style.height = height + 'px';
    Sk.configure({
      __future__: Sk.python3,
      execLimit: 1600,
      timeoutMsg: () => 'Превышено время выполнения графической программы.',
      // A synchronous Python loop must hit Skulpt's instruction time limit.
      // Turtle's normal input handlers run as separate browser events.
      yieldLimit: Infinity,
      uncaughtException: showError,
      output: showOutput,
      read(name) {
        if (!Object.hasOwn(Sk.builtinFiles.files, name)) {
          throw new Sk.builtin.IOError('Файл недоступен.');
        }
        if (name !== 'src/builtin/sys.js' && !/^src\/lib\/(?:turtle|random|math)\.js$/.test(name)) {
          throw new Sk.builtin.IOError('Файл недоступен.');
        }
        return Sk.builtinFiles.files[name];
      },
    });
    Sk.onBeforeImport = name => modules.has(name);
    // Skulpt's print() imports sys for its stdout. Its non-Python clock controls
    // are intended for the host, so leave them outside this graphical kernel.
    Sk.onAfterImport = name => {
      if (name !== 'sys') return;
      const sys = Sk.sysmodules.mp$subscript(new Sk.builtin.str('sys')).$d;
      for (const key of ['setExecutionLimit', 'resetTimeout', 'setYieldLimit', 'debug']) delete sys[key];
    };
    delete Sk.builtins.jseval;
    Sk.TurtleGraphics = {target: canvas, width, height, animate: false};
    for (const eventName of ['keydown', 'keyup', 'mousedown', 'mouseup']) {
      canvas.addEventListener(eventName, () => {
        if (ready && !failed) Sk.execStart = Date.now();
      }, true);
    }
    const prelude = rgb255 ? 'import turtle\nturtle.colormode(255)\n' : '';
    await Sk.misceval.asyncToPromise(() => Sk.importMainWithBody('<turtle>', false, prelude + source, true));
    if (failed) return;
    ready = true;
    canvas.addEventListener('pointerdown', () => canvas.focus({preventScroll: true}));
    status.textContent = 'Полотно готово. Для управления клавиатурой щёлкни по нему.';
  }

  function receive(event) {
    if (window.parent === window || event.source !== window.parent || event.ports.length) return;
    const message = event.data;
    if (!message || typeof message !== 'object' || Array.isArray(message) ||
        Object.keys(message).length !== 3 || message.type !== 'polya-turtle-run' ||
        typeof message.source !== 'string' || typeof message.rgb255 !== 'boolean') return;
    window.removeEventListener('message', receive);
    if (message.source.length > 131072) {
      showError('Исходный текст превышает 128 тысяч символов.');
      return;
    }
    run(message.source, message.rgb255).catch(showError);
  }
  window.addEventListener('message', receive);
})();
