/* Intérprete de Brainfuck por pasos (celdas de 8 bits con wrap). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.GDBF = root.GDBF || {}; Object.assign(root.GDBF, factory()); }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_OUTPUT = 2000000;

  function toBytes(str) {
    const b = unescape(encodeURIComponent(str || ''));
    const out = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
    return out;
  }

  class BFMachine {
    constructor(code, opts) {
      opts = opts || {};
      this.tapeSize = opts.tapeSize || 30000;
      this.setProgram(code || '');
      this.setInput(opts.input || '');
      this.reset();
    }

    setProgram(code) {
      const cleaned = [], pos = [];
      for (let i = 0; i < code.length; i++) {
        if ('+-<>[].,'.indexOf(code[i]) >= 0) { cleaned.push(code[i]); pos.push(i); }
      }
      this.prog = cleaned.join('');
      this.srcPos = pos;
      this.match = new Int32Array(this.prog.length).fill(-1);
      this.programError = null;
      const st = [];
      for (let i = 0; i < this.prog.length; i++) {
        if (this.prog[i] === '[') st.push(i);
        else if (this.prog[i] === ']') {
          if (!st.length) { this.programError = 'Corchetes desbalanceados: sobra un «]»'; break; }
          const j = st.pop(); this.match[i] = j; this.match[j] = i;
        }
      }
      if (!this.programError && st.length) this.programError = 'Corchetes desbalanceados: falta cerrar un «[»';
    }

    setInput(str) { this.input = toBytes(str); }

    reset() {
      this.tape = new Uint8Array(this.tapeSize);
      this.ip = 0; this.ptr = 0; this.steps = 0; this.inPos = 0;
      this.output = [];
      this.maxPtr = 0; this.lastChanged = -1;
      this.error = this.programError;
      this.halted = !!this.error;
    }

    run(maxSteps) {
      if (this.halted) return 0;
      const prog = this.prog, match = this.match, tape = this.tape, len = prog.length, size = tape.length;
      let ip = this.ip, ptr = this.ptr, steps = 0, maxPtr = this.maxPtr, last = this.lastChanged;
      while (steps < maxSteps && ip < len) {
        switch (prog.charCodeAt(ip)) {
          case 43: tape[ptr]++; last = ptr; break;
          case 45: tape[ptr]--; last = ptr; break;
          case 62:
            ptr++;
            if (ptr >= size) { this.error = 'El puntero salió por la derecha de la cinta (celda ' + ptr + ')'; }
            else if (ptr > maxPtr) maxPtr = ptr;
            break;
          case 60:
            ptr--;
            if (ptr < 0) this.error = 'El puntero salió por la izquierda de la cinta';
            break;
          case 91: if (tape[ptr] === 0) ip = match[ip]; break;
          case 93: if (tape[ptr] !== 0) ip = match[ip]; break;
          case 46:
            if (this.output.length < MAX_OUTPUT) this.output.push(tape[ptr]);
            break;
          case 44:
            tape[ptr] = this.inPos < this.input.length ? this.input[this.inPos++] : 0;
            last = ptr;
            break;
        }
        if (this.error) break;
        ip++; steps++;
      }
      this.ip = ip; this.ptr = Math.max(0, Math.min(ptr, size - 1)); this.steps += steps;
      this.maxPtr = maxPtr; this.lastChanged = last;
      if (this.error || ip >= len) this.halted = true;
      return steps;
    }

    step() { return this.run(1); }
    currentChar() { return this.ip < this.prog.length ? this.prog[this.ip] : ''; }
    outputText() {
      try { return new TextDecoder('utf-8').decode(Uint8Array.from(this.output)); }
      catch (e) { return String.fromCharCode.apply(null, this.output); }
    }
  }

  return { BFMachine };
}));
