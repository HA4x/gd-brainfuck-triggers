/* Traductor de Brainfuck a triggers de Geometry Dash (Pickup, Count, Spawn + Item IDs).
 *
 * Modelo:
 *   - Cada celda i de la cinta es el Item ID  (itemBase + i).
 *   - El puntero se resuelve en compilación (direccionamiento estático), así que no
 *     hace falta ningún Item ID de puntero: los bucles de este compilador siempre
 *     devuelven el puntero a la celda de partida.
 *   - Cada paso del programa es un Grupo. Un trigger Spawn al final del grupo lanza el siguiente.
 *   - +/-  -> Pickup (suma/resta)       [-]  -> Pickup en modo Override (= 0)
 *   - [ ]  -> grupo con dos Count: (Item > 0) lanza el cuerpo, (Item = 0) lanza la salida
 *   - Wrap de 8 bits (opcional): Count(>255) -> Pickup -256 ; Count(<0) -> Pickup +256
 *   - .    -> Item Display ligado al Item ID (byte ASCII)      ,  -> Pickup override (entrada externa)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.GDBF = root.GDBF || {}; Object.assign(root.GDBF, factory()); }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const r3 = (x) => Math.round(x * 1000) / 1000;
  const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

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

  function buildIR(code) {
    const match = bracketMatch(code);
    let ptr = 0;

    function finalize(run) {
      run.effects = [];
      run.cells.forEach((e, cell) => {
        if (e.set) run.effects.push({ cell, set: true, v: e.v & 255 });
        else {
          let v = ((e.v % 256) + 256) % 256; if (v > 128) v -= 256;
          if (v !== 0) run.effects.push({ cell, set: false, v });
        }
      });
      run.type = run.effects.length ? 'ops' : 'move';
      delete run.cells;
    }

    function seq(i, end) {
      const nodes = [];
      let run = null;
      const flush = () => { if (run) { finalize(run); nodes.push(run); run = null; } };
      const touch = () => { if (!run) run = { type: 'ops', cells: new Map(), src: '' }; };
      while (i < end) {
        const c = code[i];
        if (c === '+' || c === '-' || c === '>' || c === '<') {
          touch(); run.src += c;
          if (c === '>') ptr++;
          else if (c === '<') { ptr--; if (ptr < 0) throw new Error('El puntero sale por la izquierda de la cinta'); }
          else {
            let e = run.cells.get(ptr);
            if (!e) { e = { set: false, v: 0 }; run.cells.set(ptr, e); }
            if (e.set) e.v = (e.v + (c === '+' ? 1 : 255)) & 255; else e.v += c === '+' ? 1 : -1;
          }
          i++;
        } else if (c === '[') {
          const j = match[i], body = code.slice(i + 1, j);
          if (body === '-' || body === '+') {
            touch(); run.src += code.slice(i, j + 1);
            run.cells.set(ptr, { set: true, v: 0 });
            i = j + 1; continue;
          }
          flush();
          const start = ptr;
          const inner = seq(i + 1, j);
          if (ptr !== start) throw new Error('Un bucle termina en otra celda que la de partida: no se puede resolver el puntero de forma estática (los bucles generados por el compilador sí son válidos)');
          nodes.push({ type: 'loop', cell: start, body: inner, src: code.slice(i, j + 1) });
          i = j + 1;
        } else if (c === '.') { flush(); nodes.push({ type: 'out', cell: ptr, src: '.' }); i++; }
        else if (c === ',') { flush(); nodes.push({ type: 'in', cell: ptr, src: ',' }); i++; }
        else i++;
      }
      flush();
      return nodes;
    }
    return seq(0, code.length);
  }

  function translate(bf, opts) {
    opts = Object.assign({ itemBase: 1, groupBase: 1, wrap8: true, tick: 0.02, labels: {} }, opts || {});
    const code = (bf || '').replace(/[^+\-<>\[\].,]/g, '');
    const res = { ok: false, error: null, warnings: [], rows: [], triggers: [], groups: [], items: [], stats: null, entryGroup: null, opts, cellCount: 0 };
    let ir;
    try { ir = buildIR(code); } catch (e) { res.error = e.message; return res; }

    const item = (cell) => opts.itemBase + cell;
    const nameOf = (cell) => opts.labels[cell] || ('c' + cell);
    const usedCells = new Set();
    let gid = opts.groupBase;
    const groupNotes = new Map();

    (function assign(nodes) {
      for (const n of nodes) {
        if (n.type === 'move') continue;
        n.gid = gid++;
        if (n.type === 'loop') assign(n.body);
      }
    })(ir);

    const trig = (t) => { t.id = res.triggers.length + 1; res.triggers.push(t); return t.id; };
    const wrapGroups = new Map();
    function wrapGroup(cell) {
      if (wrapGroups.has(cell)) return wrapGroups.get(cell);
      const w = gid++, dn = gid++, up = gid++;
      wrapGroups.set(cell, w);
      const it = item(cell);
      groupNotes.set(w, 'Wrap 8 bits de «' + nameOf(cell) + '» (Item ' + it + ')');
      groupNotes.set(dn, 'Desbordamiento: -256 a Item ' + it);
      groupNotes.set(up, 'Subdesbordamiento: +256 a Item ' + it);
      trig({ type: 'Count', group: w, item: it, target: 255, mode: 'larger', spawn: dn, multi: true, note: 'Item ' + it + ' > 255' });
      trig({ type: 'Count', group: w, item: it, target: 0, mode: 'smaller', spawn: up, multi: true, note: 'Item ' + it + ' < 0' });
      trig({ type: 'Pickup', group: dn, item: it, count: -256, override: false, note: 'Item ' + it + ' -= 256' });
      trig({ type: 'Pickup', group: up, item: it, count: 256, override: false, note: 'Item ' + it + ' += 256' });
      return w;
    }

    const entryOf = (nodes, fallback) => {
      for (const n of nodes) if (n.type !== 'move') return n.gid;
      return fallback;
    };

    function emitSeq(nodes, exit) {
      const real = nodes.filter((n) => n.type !== 'move');
      nodes.forEach((n) => {
        if (n.type === 'move') {
          res.rows.push({ bf: trunc(n.src, 40), desc: 'Mover el puntero: sin trigger (la celda se resuelve en compilación)', group: null, triggers: [] });
          return;
        }
        const k = real.indexOf(n);
        emitNode(n, k + 1 < real.length ? real[k + 1].gid : exit);
      });
    }

    function emitNode(n, next) {
      const ids = [], g = n.gid;
      const row = { bf: trunc(n.src, 40), desc: '', group: g, triggers: ids };
      res.rows.push(row);
      if (n.type === 'ops') {
        const parts = [];
        let wraps = 0;
        for (const e of n.effects) {
          usedCells.add(e.cell);
          const it = item(e.cell);
          ids.push(trig({ type: 'Pickup', group: g, item: it, count: e.v, override: e.set, note: e.set ? 'Item ' + it + ' = ' + e.v : 'Item ' + it + ' ' + (e.v > 0 ? '+= ' : '-= ') + Math.abs(e.v) }));
          parts.push(e.set ? 'Pickup(override) Item ' + it + ' = ' + e.v : 'Pickup Item ' + it + ' ' + (e.v > 0 ? '+' : '') + e.v);
        }
        if (opts.wrap8) {
          for (const e of n.effects) {
            if (e.set) continue;
            wraps++;
            ids.push(trig({ type: 'Spawn', group: g, target: wrapGroup(e.cell), delay: r3(opts.tick), note: 'Comprobar wrap de Item ' + item(e.cell) }));
          }
        }
        if (next !== null) ids.push(trig({ type: 'Spawn', group: g, target: next, delay: r3(opts.tick * (wraps ? 2 : 1)), note: 'Siguiente paso' }));
        row.desc = parts.join(' · ') + (wraps ? ' · + comprobación de wrap' : '');
      } else if (n.type === 'loop') {
        usedCells.add(n.cell);
        const it = item(n.cell), bodyEntry = entryOf(n.body, g);
        ids.push(trig({ type: 'Count', group: g, item: it, target: 0, mode: 'larger', spawn: bodyEntry, multi: true, note: 'Item ' + it + ' > 0 → cuerpo' }));
        if (!opts.wrap8) ids.push(trig({ type: 'Count', group: g, item: it, target: 0, mode: 'smaller', spawn: bodyEntry, multi: true, note: 'Item ' + it + ' < 0 → cuerpo' }));
        if (next !== null) ids.push(trig({ type: 'Count', group: g, item: it, target: 0, mode: 'equals', spawn: next, multi: true, note: 'Item ' + it + ' = 0 → salir' }));
        row.desc = 'Count Item ' + it + ': > 0 → Spawn G' + bodyEntry + (next !== null ? ' · = 0 → Spawn G' + next : ' · = 0 → fin del programa');
        groupNotes.set(g, 'Prueba del bucle sobre «' + nameOf(n.cell) + '» (Item ' + it + ')');
        emitSeq(n.body, g);
      } else if (n.type === 'out') {
        usedCells.add(n.cell);
        const it = item(n.cell);
        groupNotes.set(g, 'Salida: Item Display del Item ' + it);
        if (next !== null) ids.push(trig({ type: 'Spawn', group: g, target: next, delay: r3(opts.tick), note: 'Siguiente paso' }));
        row.desc = 'Salida: el Item Display (Counter) ligado al Item ID ' + it + ' muestra el byte ASCII' + (next !== null ? ' · Spawn G' + next : '');
      } else if (n.type === 'in') {
        usedCells.add(n.cell);
        const it = item(n.cell);
        ids.push(trig({ type: 'Pickup', group: g, item: it, count: 0, override: true, note: 'Item ' + it + ' = entrada externa (0 por defecto)' }));
        if (next !== null) ids.push(trig({ type: 'Spawn', group: g, target: next, delay: r3(opts.tick), note: 'Siguiente paso' }));
        row.desc = 'Entrada: Pickup(override) Item ' + it + ' ← valor externo (sustituye el 0 por tu fuente de entrada)';
        res.warnings.push('La instrucción «,» no tiene equivalente puro con Pickup/Count/Spawn: se deja un Pickup(override) de marcador.');
      }
    }

    emitSeq(ir, null);
    res.entryGroup = entryOf(ir, null);
    if (res.entryGroup === null) res.warnings.push('El programa no produce ningún trigger.');

    // grupos y notas
    const groupMap = new Map();
    res.triggers.forEach((t) => {
      if (!groupMap.has(t.group)) groupMap.set(t.group, []);
      groupMap.get(t.group).push(t.id);
    });
    [...groupMap.keys()].sort((a, b) => a - b).forEach((g) => res.groups.push({ id: g, note: groupNotes.get(g) || '', triggers: groupMap.get(g) }));

    const cells = [...usedCells].sort((a, b) => a - b);
    cells.forEach((c) => res.items.push({ cell: c, item: item(c), name: nameOf(c) }));
    res.cellCount = cells.length ? cells[cells.length - 1] + 1 : 0;

    const count = (type) => res.triggers.filter((t) => t.type === type).length;
    res.stats = { triggers: res.triggers.length, pickup: count('Pickup'), count: count('Count'), spawn: count('Spawn'), groups: res.groups.length, items: res.items.length };
    const maxGroup = gid - 1;
    if (maxGroup > 9999) res.warnings.push('Se usan Group IDs por encima de 9999 (máximo ' + maxGroup + '): baja la base o reduce el programa.');
    if (cells.length && item(cells[cells.length - 1]) > 9999) res.warnings.push('Hay Item IDs por encima de 9999: baja la base de Item IDs.');
    res.ok = true;
    return res;
  }

  /* Simulador mínimo de los triggers generados (para verificar la traducción). */
  function simulate(res, sopts) {
    sopts = sopts || {};
    const limit = sopts.limit || 2000000;
    const byGroup = new Map();
    res.triggers.forEach((t) => { if (!byGroup.has(t.group)) byGroup.set(t.group, []); byGroup.get(t.group).push(t); });
    const items = new Map();
    const get = (id) => items.get(id) || 0;
    const queue = [];
    let seq = 0, events = 0;
    const push = (t, g) => {
      const ev = { t, s: seq++, g };
      let lo = 0, hi = queue.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; const q = queue[mid]; if (q.t > ev.t || (q.t === ev.t && q.s > ev.s)) hi = mid; else lo = mid + 1; }
      queue.splice(lo, 0, ev);
    };
    if (res.entryGroup !== null) push(0, res.entryGroup);
    while (queue.length && events < limit) {
      const ev = queue.shift(); events++;
      for (const t of byGroup.get(ev.g) || []) {
        if (t.type === 'Pickup') items.set(t.item, t.override ? t.count : get(t.item) + t.count);
        else if (t.type === 'Count') {
          const v = get(t.item);
          if (t.mode === 'equals' ? v === t.target : t.mode === 'larger' ? v > t.target : v < t.target) push(ev.t, t.spawn);
        } else if (t.type === 'Spawn') push(Math.round((ev.t + t.delay) * 1e6) / 1e6, t.target);
      }
    }
    return { items, events, finished: queue.length === 0 };
  }

  function formatText(res) {
    const lines = [];
    const o = res.opts;
    lines.push('// Triggers de Geometry Dash · Item base ' + o.itemBase + ' · Group base ' + o.groupBase);
    lines.push('// Grupo de entrada: ' + (res.entryGroup === null ? '—' : res.entryGroup) + ' (lánzalo con un Spawn/Touch/On Start)');
    lines.push('');
    lines.push('// Item IDs');
    res.items.forEach((it) => lines.push('Item ' + it.item + '  ←  celda ' + it.cell + ' (' + it.name + ')'));
    lines.push('');
    const byId = new Map(res.triggers.map((t) => [t.id, t]));
    res.groups.forEach((g) => {
      lines.push('Grupo ' + g.id + (g.note ? '   // ' + g.note : ''));
      g.triggers.forEach((id) => {
        const t = byId.get(id);
        if (t.type === 'Pickup') lines.push('  Pickup  Item ' + t.item + '  ' + (t.override ? 'Override = ' + t.count : 'Count ' + (t.count > 0 ? '+' : '') + t.count));
        else if (t.type === 'Count') lines.push('  Count   Item ' + t.item + '  ' + ({ equals: '=', larger: '>', smaller: '<' }[t.mode]) + ' ' + t.target + '  → Spawn grupo ' + t.spawn + '  (Multi Activate, Activate Group: OFF)');
        else lines.push('  Spawn   grupo ' + t.target + '  delay ' + t.delay + 's');
      });
      lines.push('');
    });
    return lines.join('\n');
  }

  return { translate, simulate, formatText };
}));
