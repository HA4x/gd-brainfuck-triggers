/* Optimizador de Brainfuck (celdas de 8 bits con wrap, cinta inicial a cero).
 *
 *  1. Cancela pares inversos (+-, <>) y reescribe rachas largas (200 "+" -> 56 "-").
 *  2. Interpretación abstracta: sigue el valor conocido de cada celda para
 *       - eliminar bucles muertos (celda conocida = 0, p. ej. [-] sobre una celda limpia),
 *       - sustituir [-] por unos pocos "-" cuando el valor es conocido y pequeño.
 *  3. Recorta lo que viene después de la última salida (si no hay más lecturas).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.GDBF = root.GDBF || {}; Object.assign(root.GDBF, factory()); }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function bracketMatch(s) {
    const m = new Int32Array(s.length).fill(-1), st = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '[') st.push(i);
      else if (s[i] === ']') {
        if (!st.length) throw new Error('Corchetes desbalanceados: sobra un «]»');
        const j = st.pop(); m[i] = j; m[j] = i;
      }
    }
    if (st.length) throw new Error('Corchetes desbalanceados: falta cerrar un «[»');
    return m;
  }

  function cancel(s) {
    let prev;
    do {
      prev = s;
      s = s.replace(/\+-|-\+|<>|></g, '');
      s = s.replace(/\++|-+/g, (r) => {
        const n = r.length % 256;
        if (r[0] === '+') return n > 128 ? '-'.repeat(256 - n) : '+'.repeat(n);
        return n > 128 ? '+'.repeat(256 - n) : '-'.repeat(n);
      });
    } while (s !== prev);
    return s;
  }

  function analyzeLoop(body) {
    let off = 0, balanced = true;
    const touched = new Set(), stack = [];
    for (let k = 0; k < body.length; k++) {
      const ch = body[k];
      if (ch === '>') off++;
      else if (ch === '<') off--;
      else if (ch === '+' || ch === '-' || ch === ',') touched.add(off);
      else if (ch === '[') stack.push(off);
      else if (ch === ']') { if (stack.pop() !== off) { balanced = false; break; } }
    }
    if (off !== 0) balanced = false;
    return { balanced, touched };
  }

  class State {
    constructor(ptr, known) { this.ptr = ptr; this.known = known; }
    get(c) { return this.known.has(c) ? this.known.get(c) : 0; } // celdas nunca tocadas valen 0
    set(c, v) { this.known.set(c, v); }
    forget(c) { this.known.set(c, null); }
    clone() { return new State(this.ptr, new Map(this.known)); }
  }

  function absOpt(src) {
    const match = bracketMatch(src);
    const out = [];
    function run(i, end, st) {
      while (i < end) {
        const c = src[i];
        if (c === '+' || c === '-') {
          out.push(c);
          const v = st.get(st.ptr);
          if (v !== null) st.set(st.ptr, (v + (c === '+' ? 1 : 255)) & 255);
          i++;
        } else if (c === '>') { st.ptr++; out.push(c); i++; }
        else if (c === '<') { st.ptr--; out.push(c); i++; }
        else if (c === '.') { out.push(c); i++; }
        else if (c === ',') { st.forget(st.ptr); out.push(c); i++; }
        else if (c === '[') {
          const j = match[i];
          const v = st.get(st.ptr);
          if (v === 0) { i = j + 1; continue; } // bucle muerto
          const body = src.slice(i + 1, j);
          if (body === '-' || body === '+') {
            if (v === null) out.push('[-]');
            else if (v <= 2) out.push('-'.repeat(v));
            else if (256 - v <= 2) out.push('+'.repeat(256 - v));
            else out.push('[-]');
            st.set(st.ptr, 0);
            i = j + 1; continue;
          }
          const info = analyzeLoop(body);
          if (!info.balanced) { out.push(src.slice(i, end)); return; } // puntero desconocido a partir de aquí
          out.push('[');
          const inner = st.clone();
          for (const o of info.touched) inner.forget(st.ptr + o);
          inner.forget(st.ptr);
          run(i + 1, j, inner);
          out.push(']');
          for (const o of info.touched) st.forget(st.ptr + o);
          st.set(st.ptr, 0);
          i = j + 1;
        } else { i++; }
      }
    }
    run(0, src.length, new State(0, new Map()));
    return out.join('');
  }

  function trimTail(s) {
    const last = s.lastIndexOf('.');
    if (last >= 0 && s.indexOf(',', last) < 0) {
      // si la última salida está dentro de un bucle, se conserva el bucle completo
      const match = bracketMatch(s);
      let cut = last, depth = 0, outerOpen = -1;
      for (let i = 0; i < last; i++) {
        if (s[i] === '[') { if (depth === 0) outerOpen = i; depth++; }
        else if (s[i] === ']') depth--;
      }
      if (depth > 0) cut = match[outerOpen];
      return s.slice(0, cut + 1);
    }
    return s.replace(/[<>]+$/, '');
  }

  function optimize(code) {
    const orig = code.replace(/[^+\-<>\[\].,]/g, '');
    bracketMatch(orig);
    let s = cancel(orig), passes = 0;
    for (let k = 0; k < 12; k++) {
      const t = cancel(absOpt(s));
      passes++;
      if (t === s) break;
      s = t;
    }
    s = cancel(trimTail(s));
    return { code: s, before: orig.length, after: s.length, passes };
  }

  return { optimize, bracketMatch };
}));
