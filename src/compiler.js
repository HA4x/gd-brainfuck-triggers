/* Compilador de pseudocódigo sencillo -> Brainfuck (8 bits, con wrap).
 *
 * Disposición de la cinta:
 *   [0 .. V-1]   variables declaradas con `var`
 *   [V .. V+2]   tres celdas temporales (siempre valen 0 entre instrucciones)
 *   [V+3 ..]     celdas de control (banderas de if/else/while, contadores de repeat)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.GDBF = root.GDBF || {}; Object.assign(root.GDBF, factory()); }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class CompileError extends Error {
    constructor(msg, line) {
      super(line ? 'Línea ' + line + ': ' + msg : msg);
      this.name = 'CompileError';
      this.line = line || 0;
    }
  }

  const KW = {
    var: 'var', variable: 'var',
    print: 'print', imprimir: 'print',
    out: 'out', texto: 'out',
    read: 'read', leer: 'read',
    while: 'while', mientras: 'while',
    if: 'if', si: 'if',
    else: 'else', sino: 'else',
    repeat: 'repeat', repetir: 'repeat',
    end: 'end', fin: 'end'
  };
  const IDENT = /^[A-Za-z_\u00C0-\u024F][A-Za-z0-9_\u00C0-\u024F]*$/;
  const ESC = { n: 10, t: 9, r: 13, '0': 0, '\\': 92, '"': 34, "'": 39 };
  const mod256 = (n) => ((n % 256) + 256) % 256;

  /* ---------------------------------------------------------------- parser */

  function stripComment(line) {
    let q = null;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = null; }
      else if (c === '"' || c === "'") q = c;
      else if (c === '#') return line.slice(0, i);
      else if (c === '/' && line[i + 1] === '/') return line.slice(0, i);
    }
    return line;
  }

  function splitTop(s, sep) {
    const parts = []; let q = null, cur = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { cur += c; if (c === '\\') { cur += s[++i] || ''; } else if (c === q) q = null; }
      else if (c === '"' || c === "'") { q = c; cur += c; }
      else if (c === sep) { parts.push(cur); cur = ''; }
      else cur += c;
    }
    parts.push(cur);
    return parts;
  }

  function parseOperand(t, line) {
    t = t.trim();
    if (/^[+-]?\d+$/.test(t) || /^0x[0-9a-f]+$/i.test(t)) {
      const n = /^0x/i.test(t) ? parseInt(t, 16) : parseInt(t, 10);
      if (n > 255 || n < -128) throw new CompileError('El número ' + t + ' está fuera del rango de 8 bits (-128..255)', line);
      return { k: 'num', v: mod256(n) };
    }
    const m = /^'(\\.|[^\\'])'$/.exec(t);
    if (m) {
      const s = m[1];
      const code = s.length === 2 ? (ESC[s[1]] !== undefined ? ESC[s[1]] : s.charCodeAt(1)) : s.charCodeAt(0);
      if (code > 127) throw new CompileError("El carácter " + t + " no es ASCII; usa out \"...\" para texto con acentos", line);
      return { k: 'num', v: code };
    }
    if (IDENT.test(t)) {
      if (KW[t]) throw new CompileError("«" + t + "» es una palabra reservada", line);
      return { k: 'var', name: t };
    }
    return null;
  }

  function parseExpr(t, line) {
    t = t.trim();
    const single = parseOperand(t, line);
    if (single) return { kind: 'op', o: single };
    let q = null;
    for (let i = 1; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      if (c === '+' || c === '-' || c === '*') {
        const l = parseOperand(t.slice(0, i), line), r = parseOperand(t.slice(i + 1), line);
        if (l && r) return { kind: 'bin', op: c, l, r };
      }
    }
    throw new CompileError('Expresión no válida: «' + t + '». Usa un valor, una variable o «a + b», «a - b», «a * b»', line);
  }

  function parseCond(t, line) {
    t = t.trim();
    const m = /^(.+?)\s*(==|!=)\s*(.+)$/.exec(t);
    if (m) {
      const l = parseOperand(m[1], line), r = parseOperand(m[3], line);
      if (!l || l.k !== 'var' || !r) throw new CompileError('Condición no válida: «' + t + '»', line);
      return { name: l.name, op: m[2], rhs: r };
    }
    const l = parseOperand(t, line);
    if (!l || l.k !== 'var') throw new CompileError('La condición debe ser «x», «x == y» o «x != y» (x es una variable)', line);
    return { name: l.name, op: '!=', rhs: null };
  }

  function parseStringLiteral(arg, line) {
    const m = /^"((?:\\.|[^"\\])*)"$/.exec(arg.trim());
    if (!m) throw new CompileError('Se esperaba un texto entre comillas dobles, p. ej. out "Hola"', line);
    let s = '';
    const body = m[1];
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '\\' && i + 1 < body.length) {
        const e = body[++i];
        s += ESC[e] !== undefined ? String.fromCharCode(ESC[e]) : e;
      } else s += body[i];
    }
    const bytes = unescape(encodeURIComponent(s));
    const out = [];
    for (let i = 0; i < bytes.length; i++) out.push(bytes.charCodeAt(i));
    return out;
  }

  function parse(src) {
    const lines = src.split(/\r?\n/);
    let pos = 0;

    function block(terms, openLine) {
      const body = [];
      while (pos < lines.length) {
        const line = pos + 1;
        const text = stripComment(lines[pos]).trim();
        pos++;
        if (!text) continue;
        const wm = /^[A-Za-z_\u00C0-\u024F][A-Za-z0-9_\u00C0-\u024F]*/.exec(text);
        const word = wm ? wm[0] : '';
        const rest = text.slice(word.length);
        const kw = KW[word];
        if (kw && (rest === '' || /^\s/.test(rest))) {
          const arg = rest.trim();
          switch (kw) {
            case 'end':
              if (terms.indexOf('end') >= 0) return { body, term: 'end' };
              throw new CompileError('«' + word + '» sin ningún bloque abierto', line);
            case 'else':
              if (terms.indexOf('else') >= 0) return { body, term: 'else' };
              throw new CompileError('«' + word + '» solo puede usarse dentro de un if', line);
            case 'var':
              if (!arg) throw new CompileError('Falta el nombre de la variable', line);
              for (const part of splitTop(arg, ',')) {
                const m = /^\s*([^=\s]+)\s*(?:=\s*(.+?))?\s*$/.exec(part);
                if (!m || !IDENT.test(m[1]) || KW[m[1]]) throw new CompileError('Nombre de variable no válido: «' + part.trim() + '»', line);
                body.push({ type: 'var', name: m[1], init: m[2] ? parseExpr(m[2], line) : null, line });
              }
              break;
            case 'print': {
              const o = parseOperand(arg, line);
              if (!o) throw new CompileError('print necesita una variable o un valor', line);
              body.push({ type: 'print', o, line });
              break;
            }
            case 'out':
              body.push({ type: 'out', bytes: parseStringLiteral(arg, line), line });
              break;
            case 'read': {
              const o = parseOperand(arg, line);
              if (!o || o.k !== 'var') throw new CompileError('read necesita una variable', line);
              body.push({ type: 'read', name: o.name, line });
              break;
            }
            case 'while': {
              const cond = parseCond(arg, line);
              const r = block(['end'], line);
              body.push({ type: 'while', cond, body: r.body, line });
              break;
            }
            case 'if': {
              const cond = parseCond(arg, line);
              const r = block(['end', 'else'], line);
              let elseBody = null;
              if (r.term === 'else') elseBody = block(['end'], line).body;
              body.push({ type: 'if', cond, body: r.body, elseBody, line });
              break;
            }
            case 'repeat': {
              const o = parseOperand(arg, line);
              if (!o || o.k !== 'num') throw new CompileError('repeat necesita un número fijo (0-255), p. ej. repeat 10', line);
              const r = block(['end'], line);
              body.push({ type: 'repeat', n: o.v, body: r.body, line });
              break;
            }
          }
          continue;
        }
        const am = word && !kw ? /^\s*(\+\+|--|\+=|-=|\*=|=)\s*(.*)$/.exec(rest) : null;
        if (am) {
          if (!IDENT.test(word)) throw new CompileError('Nombre no válido: «' + word + '»', line);
          const op = am[1];
          if (op === '++' || op === '--') {
            if (am[2]) throw new CompileError('Texto inesperado tras «' + op + '»', line);
            body.push({ type: 'assign', name: word, op, line });
          } else if (op === '=') {
            body.push({ type: 'assign', name: word, op, expr: parseExpr(am[2], line), line });
          } else {
            const o = parseOperand(am[2], line);
            if (!o) throw new CompileError('Tras «' + op + '» debe ir un valor o una variable', line);
            body.push({ type: 'assign', name: word, op, o, line });
          }
          continue;
        }
        throw new CompileError('No entiendo la instrucción: «' + text + '»', line);
      }
      if (terms.length) throw new CompileError('Falta «fin» para cerrar el bloque abierto en la línea ' + openLine, openLine);
      return { body, term: null };
    }
    return block([], 0).body;
  }

  /* --------------------------------------------------------------- emisor */

  class Emitter {
    constructor() { this.out = []; this.ptr = 0; }
    to(c) {
      if (c > this.ptr) this.out.push('>'.repeat(c - this.ptr));
      else if (c < this.ptr) this.out.push('<'.repeat(this.ptr - c));
      this.ptr = c;
    }
    put(s) { this.out.push(s); }
    clear(c) { this.to(c); this.put('[-]'); }

    /* c += n (n con signo, módulo 256). Con `tmp` (celda a cero) usa bucles factorizados. */
    addConst(c, n, tmp) {
      n = mod256(n); if (n > 128) n -= 256;
      if (n === 0) return;
      const ch = n > 0 ? '+' : '-', opp = n > 0 ? '-' : '+', abs = Math.abs(n);
      let best = null, bestCost = abs;
      if (tmp !== undefined && abs >= 8) {
        const d = Math.abs(c - tmp);
        for (let a = 2; a <= 24; a++) {
          for (const b of [Math.floor(abs / a), Math.ceil(abs / a)]) {
            if (b < 2) continue;
            const prod = a * b, r = Math.abs(abs - prod);
            const cost = a + 3 + 3 * d + b + (r ? d + r : 0);
            if (cost < bestCost) { bestCost = cost; best = { a, b, r, over: prod > abs }; }
          }
        }
      }
      if (!best) { this.to(c); this.put(ch.repeat(abs)); return; }
      this.to(tmp); this.put('+'.repeat(best.a)); this.put('[-');
      this.to(c); this.put(ch.repeat(best.b));
      this.to(tmp); this.put(']');
      if (best.r) { this.to(c); this.put((best.over ? opp : ch).repeat(best.r)); }
    }
    setConst(c, n, tmp) { this.clear(c); this.addConst(c, n, tmp); }

    copy(dst, src, tmp) {
      if (dst === src) return;
      this.clear(dst);
      this.to(src); this.put('[-'); this.to(dst); this.put('+'); this.to(tmp); this.put('+'); this.to(src); this.put(']');
      this.to(tmp); this.put('[-'); this.to(src); this.put('+'); this.to(tmp); this.put(']');
    }
    addVar(dst, src, tmp, sign) {
      this.to(src); this.put('[-'); this.to(dst); this.put(sign); this.to(tmp); this.put('+'); this.to(src); this.put(']');
      this.to(tmp); this.put('[-'); this.to(src); this.put('+'); this.to(tmp); this.put(']');
    }
    move(dst, src) { // dst += src ; src = 0
      this.to(src); this.put('[-'); this.to(dst); this.put('+'); this.to(src); this.put(']');
    }
    mulConst(dst, n, cnt, tmp) {
      n = mod256(n);
      if (n === 0) { this.clear(dst); return; }
      if (n === 1) return;
      this.move(cnt, dst);
      this.to(cnt); this.put('[-');
      this.addConst(dst, n, tmp);
      this.to(cnt); this.put(']');
    }
    mulVar(dst, src, cnt, tmp) {
      this.move(cnt, dst);
      this.to(cnt); this.put('[-');
      this.addVar(dst, src, tmp, '+');
      this.to(cnt); this.put(']');
    }
  }

  /* ------------------------------------------------------------ generador */

  function compile(src) {
    const ast = parse(src);
    const names = [], cellOf = new Map();
    (function collect(nodes) {
      for (const n of nodes) {
        if (n.type === 'var') {
          if (cellOf.has(n.name)) throw new CompileError("La variable «" + n.name + "» ya está declarada", n.line);
          cellOf.set(n.name, names.length); names.push(n.name);
        }
        if (n.body) collect(n.body);
        if (n.elseBody) collect(n.elseBody);
      }
    })(ast);

    const V = names.length, T0 = V, T1 = V + 1, T2 = V + 2, CTL = V + 3;
    const em = new Emitter();
    const declared = new Set();
    let ctlDepth = 0, ctlMax = 0;

    const allocCtl = () => { const c = CTL + ctlDepth++; if (ctlDepth > ctlMax) ctlMax = ctlDepth; return c; };
    const freeCtl = (k) => { ctlDepth -= k; };
    function cell(name, line) {
      if (!cellOf.has(name)) throw new CompileError("La variable «" + name + "» no está declarada (usa: var " + name + ")", line);
      if (!declared.has(name)) throw new CompileError("La variable «" + name + "» se usa antes de declararla", line);
      return cellOf.get(name);
    }
    const opCell = (o, line) => cell(o.name, line);

    function setOperand(dst, o, line) {
      if (o.k === 'num') em.setConst(dst, o.v, T0);
      else em.copy(dst, opCell(o, line), T0);
    }
    function applyOp(dst, op, o, line) {
      const isNum = o.k === 'num', c = isNum ? -1 : opCell(o, line);
      if (op === '+') {
        if (isNum) em.addConst(dst, o.v, T0);
        else if (c === dst) em.mulConst(dst, 2, T0, T1);
        else em.addVar(dst, c, T0, '+');
      } else if (op === '-') {
        if (isNum) em.addConst(dst, -o.v, T0);
        else if (c === dst) em.clear(dst);
        else em.addVar(dst, c, T0, '-');
      } else { // '*'
        if (isNum) em.mulConst(dst, o.v, T0, T1);
        else if (c === dst) { em.copy(T2, dst, T0); em.mulVar(dst, T2, T0, T1); em.clear(T2); }
        else em.mulVar(dst, c, T0, T1);
      }
    }
    function assign(dst, expr, line) {
      if (expr.kind === 'op') { setOperand(dst, expr.o, line); return; }
      let { op, l, r } = expr;
      const rIsDst = r.k === 'var' && opCell(r, line) === dst;
      if (rIsDst && op !== '-') { const t = l; l = r; r = t; }
      if (rIsDst && op === '-') {
        setOperand(T2, l, line);
        applyOp(T2, '-', r, line);
        em.clear(dst);
        em.move(dst, T2);
        return;
      }
      if (!(l.k === 'var' && opCell(l, line) === dst)) setOperand(dst, l, line);
      applyOp(dst, op, r, line);
    }
    /* deja en f un valor distinto de 0 si y solo si la condición es verdadera */
    function condInto(f, cond, line) {
      em.copy(f, cell(cond.name, line), T0);
      if (cond.rhs) {
        if (cond.rhs.k === 'num') em.addConst(f, -cond.rhs.v, T0);
        else em.addVar(f, opCell(cond.rhs, line), T0, '-');
      }
      if (cond.op === '==') {
        const h = allocCtl();
        em.to(h); em.put('+');
        em.to(f); em.put('['); em.put('[-]'); em.to(h); em.put('-'); em.to(f); em.put(']');
        em.move(f, h);
        freeCtl(1);
      }
    }
    function outBytes(bytes) {
      let cur = 0;
      for (const b of bytes) {
        em.addConst(T0, b - cur, T1);
        em.to(T0); em.put('.');
        cur = b;
      }
      if (cur !== 0) em.clear(T0);
    }

    function stmts(nodes) { for (const n of nodes) stmt(n); }
    function stmt(n) {
      switch (n.type) {
        case 'var':
          declared.add(n.name);
          if (n.init) assign(cellOf.get(n.name), n.init, n.line);
          break;
        case 'assign': {
          const d = cell(n.name, n.line);
          if (n.op === '=') assign(d, n.expr, n.line);
          else if (n.op === '++') em.addConst(d, 1, T0);
          else if (n.op === '--') em.addConst(d, -1, T0);
          else applyOp(d, n.op[0], n.o, n.line);
          break;
        }
        case 'print':
          if (n.o.k === 'var') { em.to(opCell(n.o, n.line)); em.put('.'); }
          else outBytes([n.o.v]);
          break;
        case 'out': outBytes(n.bytes); break;
        case 'read': em.to(cell(n.name, n.line)); em.put(','); break;
        case 'while': {
          if (!n.cond.rhs && n.cond.op === '!=') {
            const x = cell(n.cond.name, n.line);
            em.to(x); em.put('['); stmts(n.body); em.to(x); em.put(']');
          } else {
            const f = allocCtl();
            condInto(f, n.cond, n.line);
            em.to(f); em.put('[');
            stmts(n.body);
            condInto(f, n.cond, n.line);
            em.to(f); em.put(']');
            freeCtl(1);
          }
          break;
        }
        case 'if': {
          const f = allocCtl();
          const g = n.elseBody ? allocCtl() : -1;
          if (g >= 0) { em.to(g); em.put('+'); }
          condInto(f, n.cond, n.line);
          em.to(f); em.put('['); em.put('[-]');
          if (g >= 0) { em.to(g); em.put('-'); }
          stmts(n.body);
          em.to(f); em.put(']');
          if (g >= 0) {
            em.to(g); em.put('[-');
            stmts(n.elseBody);
            em.to(g); em.put(']');
          }
          freeCtl(g >= 0 ? 2 : 1);
          break;
        }
        case 'repeat': {
          if (n.n === 0) { stmts(n.body.filter((b) => b.type === 'var')); break; }
          const c = allocCtl();
          em.setConst(c, n.n, T0);
          em.to(c); em.put('[-');
          stmts(n.body);
          em.to(c); em.put(']');
          freeCtl(1);
          break;
        }
      }
    }
    stmts(ast);

    const size = CTL + ctlMax;
    const labels = {};
    names.forEach((nm, i) => { labels[i] = nm; });
    labels[T0] = 'tmp0'; labels[T1] = 'tmp1'; labels[T2] = 'tmp2';
    for (let k = 0; k < ctlMax; k++) labels[CTL + k] = 'ctl' + k;
    return { raw: em.out.join(''), vars: names, tapeSize: size, labels };
  }

  return { compile, CompileError, parsePseudo: parse };
}));
