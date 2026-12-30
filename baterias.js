/* ===================================================================
   baterias.js · Baterías — seguimiento de bancos de UPS, fotovoltaicos
   y rectificadores con las mediciones del Fluke BT521.

   Idea central: la POSICIÓN (el lugar del banco, con su TAG) no cambia;
   la BATERÍA física sí, cuando se reemplaza. Cada lectura queda amarrada
   a las dos: se puede seguir la historia de la posición 3 y, aparte, la
   vida de cada batería.

   Se apoya en lo que expone app.js (window.APP) y usa el esquema
   `baterias` de la misma base de Supabase.
   =================================================================== */
(function () {
'use strict';

const ESQ = 'baterias';
const BUCKET = 'baterias';
const FOTOS_MAX = 4;

/* ===================================================================
   1 · LÓGICA PURA (sin pantalla: se puede probar en Node)
   =================================================================== */

// Una línea del CSV del BT521: campos entre comillas, separados por coma.
function campos(linea) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i];
    if (q) {
      if (ch === '"' && linea[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim());
}

/* Algunas versiones del Fluke Battery Management exportan cada linea entera
   entre comillas y con las de adentro duplicadas. Es el mismo archivo, solo
   envuelto una vez mas. Si al partir queda UN solo campo y ese campo todavia
   tiene comas, venia envuelto: se desenvuelve y se parte otra vez. Una linea
   normal nunca cae en ese caso. */
function partirLinea(linea) {
  const c = campos(linea);
  if (c.length === 1 && c[0].includes(',')) return campos(c[0]);
  return c;
}

const aNum = t => {
  if (t === null || t === undefined) return null;
  const s = String(t).trim().replace(',', '.');
  if (!s || s === '-' || s === '--') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/* Lee el CSV que exporta el Fluke Battery Management.
   Devuelve el perfil (lo que se configuró en el tester), todas las tablas
   y las lecturas de la Tabla 1 (mΩ, V, °C). El bloque codificado del final
   no se interpreta: queda en el archivo original, que se guarda tal cual. */
function leerCSVFluke(texto) {
  const lineas = String(texto).replace(/^﻿/, '').split(/\r?\n/);
  const perfil = {}; const tablas = {}; const avisos = [];
  let tabla = null;
  for (const l of lineas) {
    if (/Below is for import data back/i.test(l)) break;
    if (!l.trim()) continue;
    const c = partirLinea(l);
    if (/^-{5,}$/.test(c[0])) continue;
    if (/^Table\d+$/i.test(c[0])) {
      tabla = { clave: c[0], nombre: c[1] || c[0], cols: null, filas: [] };
      tablas[c[0]] = tabla; continue;
    }
    if (!tabla) { if (c[0]) perfil[c[0]] = c[1] ?? ''; continue; }
    if (!tabla.cols) { tabla.cols = c.filter(x => x !== ''); continue; }
    if (c.every(x => x === '')) continue;
    const fila = {};
    tabla.cols.forEach((k, i) => { fila[k] = c[i] ?? ''; });
    tabla.filas.push(fila);
  }

  const t1 = tablas.Table1;
  if (!t1 || !t1.cols) throw new Error('El archivo no parece una exportación del Fluke BT521 (falta la tabla de mΩ-Volt).');
  const col = re => t1.cols.find(k => re.test(k));
  const cId = col(/^id$/i), cR = col(/resist/i), cV = col(/^vdc/i), cT = col(/temp/i), cH = col(/time|hora/i);
  const lecturas = t1.filas.map((f, i) => ({
    i,
    csv_id: f[cId] ?? String(i + 1).padStart(3, '0'),
    r_mohm: aNum(f[cR]), vdc: aNum(f[cV]), temp_c: aNum(f[cT]),
    hora: f[cH] || null
  })).filter(x => x.r_mohm !== null || x.vdc !== null);

  if (!lecturas.length) avisos.push('El archivo no trae lecturas de resistencia ni de voltaje.');
  if (lecturas.length && lecturas.every(x => x.temp_c === null))
    avisos.push('La columna de temperatura vino vacía: el tester no la registró en esta secuencia.');

  // Otras tablas con datos (VDC, VAC, ripple, descarga…): se guardan aparte.
  const extra = {};
  for (const [k, t] of Object.entries(tablas))
    if (k !== 'Table1' && t.filas.length) extra[k] = { nombre: t.nombre, cols: t.cols, filas: t.filas };

  const capacidad = aNum(String(perfil['Capacity'] || '').replace(/[^\d.,]/g, ''));
  return {
    perfil, lecturas, extra, avisos,
    resumenPerfil: {
      sitio: perfil['Location'] || '', equipo: perfil['Device Name'] || '',
      equipoId: perfil['Device ID'] || '', cadena: perfil['Battery Series'] || '',
      cantidad: aNum(perfil['Battery Number']), inicio: aNum(perfil['Battery Start ID']),
      tipo: perfil['Battery Type'] || '', capacidadAh: capacidad,
      creado: perfil['Time Created'] || '', modificado: perfil['Time Modified'] || ''
    }
  };
}

// "2026-11-26 10:49:36" (hora local del tester) → ISO
function horaTesterAISO(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(t || ''));
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).toISOString();
}

const mediana = xs => {
  const a = xs.filter(x => Number.isFinite(x)).sort((p, q) => p - q);
  if (!a.length) return null;
  const k = Math.floor(a.length / 2);
  return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2;
};
const promedio = xs => { const a = xs.filter(Number.isFinite); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
const desvEst = xs => {
  const a = xs.filter(Number.isFinite); if (a.length < 2) return null;
  const m = promedio(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};

const GRAVEDAD = { ok: 0, sin_dato: 0, aviso: 1, revisar: 2, falla: 3 };
const ESTADO_TXT = { ok: 'Bien', aviso: 'Vigilar', falla: 'Reemplazar', revisar: 'Re-medir', sin_dato: 'Sin dato' };
const ESTADO_CLASE = { ok: 'ok', aviso: 'warn', falla: 'bad', revisar: 'bad', sin_dato: 'neutro' };
const peor = (a, b) => (GRAVEDAD[b] > GRAVEDAD[a] ? b : a);

/* Analiza una sesión.
   filas: [{ orden, cadena, r_mohm, vdc, temp_c, descartada, base_r }]
     base_r = línea base de ESA batería (su primera medición) o null.
   banco: { v_unidad, r_ref_mohm, v_flot_ref, umbral_aviso_pct, umbral_falla_pct }
   condicion: flotacion | reposo | carga | descarga | desconocida
   Criterio: cada batería se compara con el resto del banco (mediana) y con
   su propia historia. Los umbrales son del banco y se pueden ajustar. */
function analizarSesion(filas, banco = {}, condicion = 'desconocida') {
  const ua = (banco.umbral_aviso_pct ?? 20) / 100, uf = (banco.umbral_falla_pct ?? 40) / 100;
  const k = (Number(banco.v_unidad) || 12) / 12;   // escala: 2 V, 6 V, 12 V…
  const validas = filas.filter(f => !f.descartada);
  const rsTodas = validas.map(f => f.r_mohm).filter(Number.isFinite);
  // Un valor disparado (mal contacto) no debe mover la referencia del banco:
  // la mediana se calcula de nuevo sin los que superan 3× la primera.
  const med0 = mediana(rsTodas);
  const rs = rsTodas.length >= 3 ? rsTodas.filter(r => r <= 3 * med0) : rsTodas;
  const vs = validas.map(f => f.vdc).filter(Number.isFinite);
  const rMed = mediana(rs), vProm = promedio(vs);
  const usaBanco = rs.length >= 2;

  const salida = filas.map(f => {
    const o = { ...f, motivos: [], nota: { r: '', v: '', t: '' }, estado: 'ok', dev_banco: null, incr_base: null, dv: null };
    // `motivos` explica el criterio completo (se ve al pasar el mouse por el estado); `nota` es
    // lo que se lee en la tabla y en el informe: una frase corta, sin fórmulas.
    if (f.descartada) { o.estado = 'sin_dato'; o.motivos.push('Lectura descartada'); o.nota.r = 'Lectura descartada'; return o; }
    const r = f.r_mohm, v = f.vdc;
    if (!Number.isFinite(r) && !Number.isFinite(v)) { o.estado = 'sin_dato'; return o; }

    // --- fin de descarga: 1,75 V por celda es el piso de un plomo-ácido.
    // Por debajo de eso la batería no está en servicio, mida lo que mida el
    // resto del banco. No se aplica si se está midiendo en plena descarga.
    if (Number.isFinite(v) && condicion !== 'descarga' && v < 10.5 * k) {
      o.estado = peor(o.estado, 'falla');
      o.nota.v = 'Voltaje muy bajo';
      o.motivos.push(`${dec(v)} V: bajo la tensión de fin de descarga (${dec(10.5 * k, 1)} V). La batería no está en servicio`);
    }
    // --- techo de resistencia. Si el banco declara su referencia de fábrica,
    // el techo son 5 veces ese valor; si no, 100 mΩ por cada 12 V de bloque,
    // que es holgado hasta para una batería chica al final de su vida.
    if (Number.isFinite(r)) {
      const tope = Number(banco.r_ref_mohm) > 0 ? Number(banco.r_ref_mohm) * 5 : 100 * k;
      if (r > tope) {
        o.estado = peor(o.estado, 'falla');
        o.nota.r = 'Resistencia muy alta';
        o.motivos.push(`${dec(r)} mΩ: sobre el máximo admisible (${dec(tope, 0)} mΩ). Celda abierta o seca, no es un problema de contacto`);
      }
    }

    if (Number.isFinite(r)) {
      // Las comparaciones relativas (contra el banco y contra la propia base) solo valen
      // cuando la resistencia ya es alta en términos absolutos. Una batería nueva de 9,8 mΩ
      // en un banco de 8 mΩ está "+21 %", pero 1,7 mΩ es ruido de contacto, no desgaste.
      // Bajo la referencia no se alarma; hasta 3 veces la referencia solo se vigila;
      // sobre eso rige el criterio completo (y el techo absoluto de más arriba).
      const rRef = Number(banco.r_ref_mohm) > 0 ? Number(banco.r_ref_mohm) : (Number.isFinite(f.base_r) && f.base_r > 0 ? f.base_r : 20 * k);
      const techoRel = r < rRef ? 'ok' : r <= 3 * rRef ? 'aviso' : 'falla';
      const rel = (est, txt) => {
        const e = GRAVEDAD[est] > GRAVEDAD[techoRel] ? techoRel : est;
        o.estado = peor(o.estado, e);
        if (e === 'falla') o.nota.r ||= 'Resistencia alta';
        else if (e === 'aviso') o.nota.r ||= 'Resistencia algo elevada';
        o.motivos.push(e === est ? txt
          : e === 'ok' ? `${txt}, pero ${dec(r)} mΩ está bajo la referencia (${dec(rRef, 0)} mΩ): no se toma como criterio`
          : `${txt}, pero ${dec(r)} mΩ aún es bajo (reemplazo desde ${dec(3 * rRef, 0)} mΩ): solo se vigila`);
      };
      if (usaBanco && rMed > 0) {
        o.dev_banco = r / rMed - 1;
        if (rsTodas.length >= 3 && r > 3 * rMed) {
          o.estado = peor(o.estado, 'revisar');
          o.nota.r ||= 'Resistencia muy distinta al resto';
          o.motivos.push(`${(r / rMed).toFixed(0)} veces la mediana del banco: lo más probable es un mal contacto de la punta; si se repite, celda abierta`);
        } else if (o.dev_banco >= uf) rel('falla', `+${pct(o.dev_banco)} sobre la mediana del banco`);
        else if (o.dev_banco >= ua) rel('aviso', `+${pct(o.dev_banco)} sobre la mediana del banco`);
      }
      const base = Number.isFinite(f.base_r) && f.base_r > 0 ? f.base_r : (Number.isFinite(Number(banco.r_ref_mohm)) && Number(banco.r_ref_mohm) > 0 ? Number(banco.r_ref_mohm) : null);
      if (base && o.estado !== 'revisar') {
        o.incr_base = r / base - 1;
        o.base_usada = base; o.base_origen = Number.isFinite(f.base_r) ? 'propia' : 'fabricante';
        const de = o.base_origen === 'propia' ? 'su primera medición' : 'la referencia del fabricante';
        if (o.incr_base >= uf) rel('falla', `+${pct(o.incr_base)} sobre ${de}`);
        else if (o.incr_base >= ua) rel('aviso', `+${pct(o.incr_base)} sobre ${de}`);
      }
    }

    if (Number.isFinite(v)) {
      // El voltaje solo dice algo del estado de una batería cuando todas están
      // en la misma situación eléctrica: en flotación estabilizada o en reposo.
      // Con el cargador recuperando el banco, o en descarga, cada batería toma
      // la carga a su ritmo y la dispersión es normal: juzgarla ahí marca como
      // falla a baterías sanas, sobre todo en un banco recién instalado.
      const vJuzga = condicion === 'flotacion' || condicion === 'reposo';
      if (vs.length >= 2 && vProm) {
        o.dv = v - vProm;
        const a = Math.abs(o.dv);
        if (!vJuzga) {
          if (a > 0.6 * k) o.motivos.push(`${signo(o.dv)}${dec(a)} V respecto del promedio del banco, pero el banco no estaba en flotación estabilizada: no se toma como criterio`);
        }
        else if (a > 0.6 * k) { o.nota.v ||= o.dv < 0 ? 'Voltaje bajo' : 'Voltaje alto'; o.estado = peor(o.estado, 'falla'); o.motivos.push(`${signo(o.dv)}${dec(a)} V respecto del promedio del banco`); }
        else if (a > 0.3 * k) { o.nota.v ||= o.dv < 0 ? 'Voltaje algo bajo' : 'Voltaje algo alto'; o.estado = peor(o.estado, 'aviso'); o.motivos.push(`${signo(o.dv)}${dec(a)} V respecto del promedio del banco`); }
      }
      if (condicion === 'reposo') {
        if (v < 11.8 * k) { if (o.nota.v !== 'Voltaje muy bajo') o.nota.v = 'Descargada'; o.estado = peor(o.estado, 'falla'); o.motivos.push(`${dec(v)} V en reposo: descarga profunda`); }
        else if (v < 12.3 * k) { o.nota.v ||= 'Carga incompleta'; o.estado = peor(o.estado, 'aviso'); o.motivos.push(`${dec(v)} V en reposo: no está completamente cargada`); }
      }
      if (condicion === 'flotacion' && Number(banco.v_flot_ref) > 0) {
        const ref = Number(banco.v_flot_ref);
        if (v < ref - 0.3 * k) { o.nota.v ||= 'Voltaje algo bajo'; o.estado = peor(o.estado, 'aviso'); o.motivos.push(`${dec(v)} V, bajo la flotación esperada (${dec(ref, 1)} V)`); }
        if (v > ref + 0.4 * k) { o.nota.v ||= 'Voltaje algo alto'; o.estado = peor(o.estado, 'aviso'); o.motivos.push(`${dec(v)} V, sobre la flotación esperada (${dec(ref, 1)} V)`); }
      }
    }

    if (Number.isFinite(f.temp_c)) {
      if (f.temp_c > 35) { o.nota.t = 'Temperatura alta'; o.estado = peor(o.estado, 'falla'); o.motivos.push(`${dec(f.temp_c, 1)} °C: el calor acorta mucho la vida`); }
      else if (f.temp_c > 30) { o.nota.t = 'Temperatura algo alta'; o.estado = peor(o.estado, 'aviso'); o.motivos.push(`${dec(f.temp_c, 1)} °C, sobre los 25 °C de diseño`); }
    }
    return o;
  });

  // Voltaje por cadena (las baterías en serie se suman)
  const cadenas = {};
  for (const f of validas) if (Number.isFinite(f.vdc)) {
    const c = f.cadena || 1; cadenas[c] = (cadenas[c] || 0) + f.vdc;
  }
  const estado = salida.reduce((e, f) => peor(e, f.estado), 'ok');
  const cuenta = { ok: 0, aviso: 0, falla: 0, revisar: 0, sin_dato: 0 };
  for (const f of salida) cuenta[f.estado]++;
  const rProm = promedio(rs);
  return {
    filas: salida,
    resumen: {
      n: validas.length, rProm, rMed, rMax: rs.length ? Math.max(...rs) : null, rMin: rs.length ? Math.min(...rs) : null,
      cv: rs.length >= 3 && rProm ? desvEst(rs) / rProm : null,
      vProm, vMax: vs.length ? Math.max(...vs) : null, vMin: vs.length ? Math.min(...vs) : null,
      vCadenas: cadenas, estado, cuenta
    }
  };
}

// "Resistencia muy alta · descargada"
const notaCorta = f => ['r', 'v', 't'].map(c => f.nota?.[c]).filter(Boolean)
  .map((t, i) => i ? t[0].toLowerCase() + t.slice(1) : t).join(' · ');
const pct = x => `${Math.round(x * 100)} %`;
const dec = (x, d = 2) => Number(x).toFixed(d).replace('.', ',');
const signo = x => (x > 0 ? '+' : x < 0 ? '−' : '');

/* Tendencia lineal (mínimos cuadrados) de la resistencia de una batería.
   puntos: [{ t: ms, r }] · Devuelve mΩ por año y, si va subiendo, la fecha
   en que cruzaría el límite (base × (1 + umbral de falla)). */
function tendencia(puntos, limite) {
  const p = puntos.filter(x => Number.isFinite(x.r) && Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
  if (p.length < 3) return null;
  const span = p[p.length - 1].t - p[0].t;
  if (span < 45 * 86400e3) return null;               // menos de mes y medio no dice nada
  const año = 365.25 * 86400e3;
  const xs = p.map(x => (x.t - p[0].t) / año), ys = p.map(x => x.r);
  const mx = promedio(xs), my = promedio(ys);
  let sxy = 0, sxx = 0;
  xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; });
  if (!sxx) return null;
  const pend = sxy / sxx, b0 = my - pend * mx;
  const out = { mohmPorAño: pend, n: p.length };
  if (limite && pend > 0) {
    const xL = (limite - b0) / pend;
    const tL = p[0].t + xL * año;
    if (tL > Date.now()) out.cruceLimite = new Date(tL).toISOString();
    else out.yaCruzo = true;
  }
  return out;
}

const banco = {
  qty: b => (b.n_serie || 1) * (b.n_paralelo || 1),
  vNom: b => (b.n_serie || 1) * (Number(b.v_unidad) || 0),
  ahNom: b => (b.n_paralelo || 1) * (Number(b.ah_unidad) || 0),
  kwh: b => banco.vNom(b) * banco.ahNom(b) / 1000,
  config: b => `${b.n_serie}S × ${b.n_paralelo}P`
};

// Para Node (pruebas): se exporta la lógica pura y se termina aquí.
if (typeof window === 'undefined') {
  module.exports = { partirLinea, campos, leerCSVFluke, analizarSesion, notaCorta, tendencia, mediana, banco, horaTesterAISO };
  return;
}

/* ===================================================================
   2 · ENLACE CON LA APP
   =================================================================== */
let A, el, $, $$, esc, toast, modal, cerrarModal, poner, ir, render, tabla, kpi, num, sb, S, DB;
let acceso = { ver: false, editar: false, admin: false };
const st = { sistemaId: null, sesionId: null, unidadId: null, rotulosDe: null };   // qué ficha está abierta

function enlazar() {
  A = window.APP;
  ({ el, $, $$, esc, toast, modal, cerrarModal, poner, ir, render, tabla, kpi, num, sb, S, DB } = A);
}
const q = t => sb.schema(ESQ).from(t);
const rpc = (f, args) => sb.schema(ESQ).rpc(f, args);

async function alIniciar() {
  enlazar();
  try {
    const { data, error } = await rpc('mi_acceso');
    if (error) throw error;
    acceso = { ver: !!data?.ver, editar: !!data?.editar, admin: !!data?.admin };
  } catch (e) { console.warn('baterias: sin acceso', e); acceso = { ver: false, editar: false, admin: false }; }
  return acceso.ver;
}

/* ===================================================================
   3 · FORMATO
   =================================================================== */
const INSTRUMENTO_POR_DEFECTO = 'Fluke BT521';   // el único tester del taller
const TIPOS = { ups: 'UPS', fv: 'Fotovoltaico', rectificador: 'Rectificador / cargador', banco_dc: 'Banco DC', otro: 'Otro' };
const QUIMICAS = { vrla_agm: 'Plomo-ácido sellada AGM', vrla_gel: 'Plomo-ácido sellada gel', plomo_abierto: 'Plomo-ácido abierta (inundada)', litio: 'Litio (LiFePO₄)', nicd: 'Níquel-cadmio', otro: 'Otra' };
const CONDICIONES = {
  flotacion: ['En flotación', 'Cargador conectado, banco cargado: la condición normal de un UPS'],
  reposo: ['En reposo', 'Sin cargador ni carga, después de reposar: el voltaje indica el estado de carga'],
  carga: ['Cargando', 'Recuperándose de una descarga'],
  descarga: ['Descargando', 'Alimentando la carga, sin red'],
  desconocida: ['No se registró', 'Los voltajes no se podrán comparar con otras mediciones']
};
const CRITICIDAD = { alta: 'Alta', media: 'Media', baja: 'Baja' };
const EVENTOS = { mantencion: 'Mantención', reemplazo: 'Reemplazo', falla: 'Falla', alarma: 'Alarma del equipo', inspeccion: 'Inspección', otro: 'Otro' };

const n1 = v => (v === null || v === undefined || !Number.isFinite(Number(v))) ? '—' : Number(v).toLocaleString('es-CL', { maximumFractionDigits: 2 });
const nD = (v, d) => (v === null || v === undefined || !Number.isFinite(Number(v))) ? '—' : Number(v).toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
const fFecha = iso => iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
const fFechaHora = iso => iso ? new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const fMes = iso => iso ? new Date(iso).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', month: 'short', year: 'numeric' }) : '—';
/* Nombre con que sale el PDF: TAG primero para que los de un mismo equipo
   queden juntos, y fecha en AAAA-MM-DD para que se ordenen por sí solos. */
const selloDia = iso => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const selloHora = iso => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago',
  hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)).replace(':', '');
const nombreInforme = (...partes) => partes.filter(Boolean).join(' ')
  .replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim();

const hoyISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
/* Bajo el 100 % va con un decimal: redondeando, un +19,8 % se veía como
   "+20 %" al lado de un "Bien", justo en el umbral de vigilancia, y parecía
   una contradicción. Arriba del 100 % el decimal no aporta. */
const pctTxt = x => {
  if (x === null || x === undefined) return '—';
  const a = Math.abs(x * 100);
  return `${x >= 0 ? '+' : '−'}${a < 100 ? nD(a, 1) : Math.round(a)} %`;
};
// En el informe impreso el estado va en texto de color, no en pastilla: una
// pastilla con fondo se pierde si la impresora no imprime fondos.
const estadoInf = estado => el('b', { class: 'est-' + (ESTADO_CLASE[estado] || 'neutro'), text: ESTADO_TXT[estado] || estado });
const pill = (estado, txt) => el('span', { class: 'pill ' + (ESTADO_CLASE[estado] || 'neutro'), text: txt || ESTADO_TXT[estado] || estado });
// desde puede venir como día suelto ('2025-01-12') o con hora: las
// instalaciones ahora guardan el momento del cambio, no solo el día.
const aFecha = v => new Date(String(v).length === 10 ? v + 'T12:00:00' : v);
// Un control de pantalla da hora local o solo el día; a la base va siempre ISO.
const aMomentoISO = v => (v ? new Date(String(v).length === 10 ? v + 'T00:00:00' : v) : new Date()).toISOString();
// Ayuda del campo fecha y hora en reemplazar, instalar y retirar.
const AYUDA = 'Con hora: lo medido antes queda con la batería que sale y lo medido después, con la que entra.';
// Una instalación con fecha futura bloquea los reemplazos y deja las mediciones sin batería.
const esFutura = v => { if (!v || new Date(aMomentoISO(v)) <= new Date()) return false;
  toast('Esa fecha todavía no llega: revisa el día, el mes y el año', true); return true; };
const ahoraLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const lapsoTxt = dias => {
  if (dias < 1) return 'hoy';
  if (dias < 45) return dias === 1 ? '1 día' : `${dias} días`;
  const m = Math.round(dias / 30.44);
  return m < 12 ? `${m} meses` : `${(m / 12).toLocaleString('es-CL', { maximumFractionDigits: 1 })} años`;
};
const edadTxt = desde => desde ? lapsoTxt(Math.floor((Date.now() - aFecha(desde)) / 86400e3)) : '—';
// mismo día en los dos extremos → la hora es lo único que los distingue
const fMomento = (iso, otro) => (otro && fFecha(iso) === fFecha(otro)) ? fFechaHora(iso) : fFecha(iso);
const duracionTxt = (desde, hasta) => lapsoTxt(Math.round((new Date(hasta) - aFecha(desde)) / 86400e3));
/* Un equipo con un solo banco no necesita numerarlo: decir "Banco 1" al lado
   de la tabla "bancos que ha tenido este equipo" confunde dos cosas distintas
   (el rack, que no cambia, y los juegos de baterías, que se reemplazan). */
const nombreBanco = (sis, b) => (sis?.bancos?.length === 1 && /^Banco 1$/i.test(b.nombre || ''))
  ? 'Banco de baterías' : (b.nombre || 'Banco');
const descripcionBanco = b => [
  banco.config(b), b.v_unidad ? `${n1(b.v_unidad)} V` : null, b.ah_unidad ? `${n1(b.ah_unidad)} Ah por batería` : null
].filter(Boolean).join(' · ');
const nominalBanco = b => [
  `${n1(banco.vNom(b))} V`, b.ah_unidad ? `${n1(banco.ahNom(b))} Ah` : null,
  b.ah_unidad ? `${nD(banco.kwh(b), 1)} kWh` : null
].filter(Boolean).join(' · ');

function proximaMedicion(sis, ultima) {
  if (!ultima) return { vencida: true, txt: 'Sin mediciones' };
  const prox = new Date(new Date(ultima).getTime() + (sis.frecuencia_dias || 90) * 86400e3);
  const dias = Math.round((prox - Date.now()) / 86400e3);
  return { fecha: prox.toISOString(), vencida: dias < 0, dias,
           txt: dias < 0 ? `Vencida hace ${-dias} días` : dias === 0 ? 'Hoy' : `En ${dias} días` };
}

async function sha256Hex(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const nombreSeguro = s => String(s || 'archivo').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^\w.\-]+/g, '_').slice(-80);

/* ===================================================================
   4 · DATOS
   =================================================================== */
async function traerSistemas() {
  const { data, error } = await q('sistemas')
    .select('*, bancos(*, posiciones(id, orden, cadena, lugar, tag))')
    .order('tag');
  if (error) throw error;
  for (const s of data) {
    s.bancos = (s.bancos || []).filter(b => b.activo !== false).sort((a, b) => a.id - b.id);
    for (const b of s.bancos) b.posiciones = (b.posiciones || []).sort((a, c) => a.orden - c.orden);
  }
  return data;
}

// Sesiones con sus lecturas de un conjunto de bancos (para análisis y tendencias)
async function traerSesiones(bancoIds, { conLecturas = true } = {}) {
  if (!bancoIds.length) return [];
  const sel = conLecturas
    ? '*, lecturas(id, posicion_id, unidad_id, csv_id, r_mohm, vdc, temp_c, medido_en, descartada, motivo), archivos(id, nombre, sha256, bytes, storage_path, subido_en, tipo, descripcion), fotos(id, storage_path, orden)'
    : '*';
  const out = []; const paso = 1000;
  for (let i = 0; ; i += paso) {
    const { data, error } = await q('sesiones').select(sel).in('banco_id', bancoIds)
      .order('fecha', { ascending: true }).range(i, i + paso - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < paso) break;
  }
  return out;
}

async function traerInstalaciones(posIds) {
  if (!posIds.length) return [];
  const { data, error } = await q('instalaciones')
    .select('id, posicion_id, desde, hasta, motivo_retiro, unidad:unidades(*)')
    .in('posicion_id', posIds).order('desde');
  if (error) throw error;
  return data;
}

/* Prepara el análisis de una sesión: le pone a cada lectura su posición y la
   línea base de la batería que estaba instalada (su primera lectura válida). */
function analizarConHistoria(ses, b, todasLasSesiones) {
  const posById = new Map(b.posiciones.map(p => [p.id, p]));
  const primeras = new Map();   // unidad_id → primera r válida
  for (const s of todasLasSesiones.filter(x => !x.anulada && x.banco_id === b.id).sort((x, y) => new Date(x.fecha) - new Date(y.fecha)))
  {
    // un valor disparado (mal contacto) nunca puede ser la línea base de una batería
    const val = (s.lecturas || []).filter(l => !l.descartada && l.r_mohm !== null).map(l => Number(l.r_mohm));
    const med = val.length >= 3 ? mediana(val) : null;
    for (const l of s.lecturas || [])
      if (!l.descartada && l.unidad_id && l.r_mohm !== null && Number.isFinite(Number(l.r_mohm)) && !primeras.has(l.unidad_id)
          && !(med && Number(l.r_mohm) > 3 * med))
        primeras.set(l.unidad_id, { r: Number(l.r_mohm), sesion_id: s.id });
  }
  const filas = (ses.lecturas || []).map(l => {
    const p = posById.get(l.posicion_id) || {};
    const pr = l.unidad_id ? primeras.get(l.unidad_id) : null;
    return {
      id: l.id, posicion_id: l.posicion_id, unidad_id: l.unidad_id, orden: p.orden, cadena: p.cadena, lugar: p.lugar, tag: p.tag,
      csv_id: l.csv_id, r_mohm: l.r_mohm === null ? null : Number(l.r_mohm), vdc: l.vdc === null ? null : Number(l.vdc),
      temp_c: l.temp_c === null ? null : Number(l.temp_c), descartada: l.descartada, motivo: l.motivo,
      // si esta ES la primera medición de la batería, no hay contra qué comparar
      base_r: pr && pr.sesion_id !== ses.id ? pr.r : null
    };
  }).sort((x, y) => (x.orden ?? 999) - (y.orden ?? 999));
  return analizarSesion(filas, b, ses.condicion);
}

/* ===================================================================
   5 · DIBUJOS (SVG)
   =================================================================== */
const svgNS = 'http://www.w3.org/2000/svg';
const S_ = (tag, attrs = {}, hijos = []) => {
  const n = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
  for (const h of [].concat(hijos)) if (h) n.append(h);
  return n;
};
const COLOR = { ok: '#2e7150', aviso: '#c48a1c', falla: '#a53728', revisar: '#a53728', sin_dato: '#9aa8a6' };

/* El banco dibujado: una fila por cadena en paralelo, las baterías en serie
   unidas por su conexión, cada una pintada según su estado. */
function dibujoBanco(b, analisis, { compacto = false } = {}) {
  const porPos = new Map((analisis?.filas || []).map(f => [f.posicion_id, f]));
  const ns = b.n_serie, np = b.n_paralelo;
  const porFila = Math.min(ns, compacto ? 12 : 10);
  const filasPorCadena = Math.ceil(ns / porFila);
  const w = 74, h = 62, gx = 18, gy = 16, padX = 34, padY = 10;
  const ancho = padX * 2 + porFila * w + (porFila - 1) * gx;
  const altoCadena = filasPorCadena * h + (filasPorCadena - 1) * gy;
  const alto = padY * 2 + np * altoCadena + (np - 1) * 26 + 4;
  const svg = S_('svg', { viewBox: `0 0 ${ancho} ${alto}`, class: 'bat-dibujo', role: 'img',
    style: `max-width:${Math.round(ancho * (compacto ? 1.25 : 1.6))}px`,
    'aria-label': `Banco ${banco.config(b)}` });
  for (let c = 1; c <= np; c++) {
    const y0 = padY + (c - 1) * (altoCadena + 26);
    if (np > 1) svg.append(S_('text', { x: 2, y: y0 + h / 2 + 4, class: 'bat-cad' }, [document.createTextNode(`C${c}`)]));
    for (let l = 1; l <= ns; l++) {
      const pos = b.posiciones.find(p => p.cadena === c && p.lugar === l);
      const fr = Math.floor((l - 1) / porFila), col = (l - 1) % porFila;
      const x = padX + col * (w + gx), y = y0 + fr * (h + gy);
      const f = pos ? porPos.get(pos.id) : null;
      const est = f ? f.estado : 'sin_dato';
      if (col > 0) svg.append(S_('line', { x1: x - gx, y1: y + h / 2, x2: x, y2: y + h / 2, class: 'bat-con' }));
      const g = S_('g', { class: 'bat-celda' });
      g.append(
        S_('rect', { x, y: y + 6, width: w, height: h - 6, rx: 6, fill: COLOR[est], 'fill-opacity': f ? 0.16 : 0.06, stroke: COLOR[est], 'stroke-width': 1.6 }),
        S_('rect', { x: x + 12, y: y + 1, width: 12, height: 6, rx: 1.5, fill: COLOR[est] }),
        S_('rect', { x: x + w - 24, y: y + 1, width: 12, height: 6, rx: 1.5, fill: COLOR[est] }),
        S_('text', { x: x + w / 2, y: y + 22, class: 'bat-pos' }, [document.createTextNode(pos ? String(pos.orden) : '?')]),
        S_('text', { x: x + w / 2, y: y + 38, class: 'bat-val' }, [document.createTextNode(f && Number.isFinite(f.r_mohm) ? `${nD(f.r_mohm, f.r_mohm >= 100 ? 0 : 2)} mΩ` : '—')]),
        S_('text', { x: x + w / 2, y: y + 52, class: 'bat-val2' }, [document.createTextNode(f && Number.isFinite(f.vdc) ? `${nD(f.vdc, 2)} V` : '')])
      );
      if (f?.motivos?.length) g.append(S_('title', {}, [document.createTextNode(`Posición ${pos.orden}: ${f.motivos.join('; ')}`)]));
      svg.append(g);
    }
    // bornes del banco
    const yb = y0 + h / 2 + 3;
    svg.append(S_('text', { x: padX - 12, y: yb + 1, class: 'bat-borne' }, [document.createTextNode('−')]));
    const ultCol = (Math.min(ns, porFila) - 1);
    svg.append(S_('text', { x: padX + ultCol * (w + gx) + w + 6, y: yb + 1, class: 'bat-borne' }, [document.createTextNode('+')]));
  }
  return svg;
}

/* Gráfico de líneas de la resistencia en el tiempo, una línea por posición.
   series: [{ nombre, puntos: [{ t, r, estado }] }] */
function graficoTendencia(series, { titulo = 'Resistencia interna en el tiempo', limite = null, alto = 260, unidad = 'mΩ', cortes = [], ancho = 760, clase = null } = {}) {
  const pts = series.flatMap(s => s.puntos).filter(p => Number.isFinite(p.r));
  if (!pts.length) return el('p', { class: 'vacio', text: 'Todavía no hay mediciones para graficar.' });
  const W = ancho, H = alto, ml = 46, mr = 16, mt = 14, mb = 30;
  const t0 = Math.min(...pts.map(p => p.t)), t1 = Math.max(...pts.map(p => p.t));
  // los valores "re-medir" (mal contacto) aplastan el gráfico: el eje se corta en 3× la mediana
  const med = mediana(pts.map(p => p.r));
  let yMax = Math.max(...pts.map(p => p.r).filter(r => r <= med * 3), limite || 0) * 1.12;
  const yMin = 0;
  // Una ranura por medición, repartidas parejo. Con visitas muy espaciadas y
  // dos del mismo día, un eje proporcional al tiempo amontona todo contra el
  // borde derecho y el cambio de banco no se ve. Acá cada medición se lee.
  const fechasT = [...new Set(pts.map(p => p.t))].sort((a, b) => a - b);
  const N = fechasT.length;
  const ranura = N > 1 ? (W - ml - mr) / (N - 1) : 0;
  const idx = new Map(fechasT.map((t, i) => [t, i]));
  const X = t => N === 1 ? ml + (W - ml - mr) / 2 : ml + (idx.get(t) ?? 0) * ranura;
  // Un corte va ENTRE dos mediciones: a media ranura de la primera posterior.
  const Xcorte = t => {
    if (N < 2) return null;
    const i = fechasT.findIndex(f => f >= t);
    if (i <= 0) return null;
    return ml + (i - 0.5) * ranura;
  };
  const Y = r => mt + (1 - (Math.min(r, yMax) - yMin) / (yMax - yMin)) * (H - mt - mb);
  const svg = S_('svg', { viewBox: `0 0 ${W} ${H}`, class: 'grafico bat-graf' });
  for (let i = 0; i <= 4; i++) {
    const v = yMin + (yMax - yMin) * i / 4, y = Y(v);
    svg.append(S_('line', { x1: ml, x2: W - mr, y1: y, y2: y, class: 'grid' }),
      S_('text', { x: ml - 6, y: y + 3.5, class: 'ejeY' }, [document.createTextNode(nD(v, v < 10 ? 1 : 0))]));
  }
  const fechas = fechasT;
  // dos mediciones del mismo día quedan una encima de otra si el eje dice el
  // mes: cuando hay fechas que comparten mes se rotula con el día.
  const porDia = t => new Date(t).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: 'short' });
  const porHora = t => porDia(t) + ' ' + new Date(t).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit' });
  const unicos = f => new Set(fechas.map(f)).size === fechas.length;
  const rotulo = unicos(t => fMes(new Date(t).toISOString())) ? (t => fMes(new Date(t).toISOString()))
    : unicos(porDia) ? porDia : porHora;
  const paso = Math.max(1, Math.ceil(fechas.length / 7));
  let ultimoX = -1e9;
  fechas.forEach((t, i) => {
    if (i % paso !== 0 && i !== fechas.length - 1) return;
    // dos mediciones del mismo día quedan a milímetros: se rotula una
    if (i !== fechas.length - 1 && X(t) - ultimoX < 70) return;
    ultimoX = X(t);
    svg.append(S_('text', { x: X(t), y: H - 10, class: 'ejeX', style: fechas.length > 1 && i === fechas.length - 1 ? 'text-anchor:end' : (i === 0 && fechas.length > 1 ? 'text-anchor:start' : null) },
      [document.createTextNode(rotulo(t))]));
  });

  // Marca de reemplazo: lo que hay antes y lo que hay después son baterías
  // distintas, así que la línea no debe cruzarla ni parecer una tendencia.
  // Para partir las series vale cualquier corte dentro del rango, incluido el
  // que cae junto a la última medición: es el caso de medir y cambiar el mismo
  // día, y si se descartaba la curva volvía a unir dos bancos distintos.
  const cs = [...new Set(cortes.map(c => new Date(c).getTime()))].filter(t => t > t0 && t <= t1).sort((a, b) => a - b);
  for (const t of cs) {
    const xc = Xcorte(t);
    if (xc === null) continue;
    svg.append(S_('line', { x1: xc, x2: xc, y1: mt, y2: H - mb, class: 'bat-corte' }));
    // si el corte cae junto al borde derecho el rótulo se escribe hacia adentro
    const pegado = xc > W - mr - 110;
    const tx = S_('text', { x: xc + (pegado ? -5 : 5), y: mt + 10, class: 'bat-corte-txt',
      style: pegado ? 'text-anchor:end' : 'text-anchor:start' }, [document.createTextNode('cambio de banco')]);
    tx.append(S_('title', {}, [document.createTextNode(`Reemplazo · ${fFechaHora(new Date(t).toISOString())}`)]));
    svg.append(tx);
  }
  svg.append(S_('text', { x: 4, y: 10, class: 'ejeY', style: 'text-anchor:start' }, [document.createTextNode(unidad)]));
  if (limite) svg.append(S_('line', { x1: ml, x2: W - mr, y1: Y(limite), y2: Y(limite), class: 'bat-limite' }),
    S_('text', { x: W - mr - 2, y: Y(limite) - 4, class: 'bat-limite-txt' }, [document.createTextNode('límite')]));
  const paleta = ['#0e6f68', '#2b5ea7', '#8a5cc2', '#c0612b', '#4f8a2e', '#b23a6b', '#5a6b6e', '#c48a1c'];
  series.forEach((s, i) => {
    const p = s.puntos.filter(x => Number.isFinite(x.r)).sort((a, b) => a.t - b.t);
    if (!p.length) return;
    const color = s.color || paleta[i % paleta.length];
    // un tramo por período entre reemplazos: así no se dibuja una pendiente
    // entre la batería que salió y la que entró, que no significa nada
    const tramos = [[]];
    for (const x of p) {
      if (tramos[tramos.length - 1].length && cs.some(t => tramos[tramos.length - 1][tramos[tramos.length - 1].length - 1].t < t && t <= x.t)) tramos.push([]);
      tramos[tramos.length - 1].push(x);
    }
    for (const tr of tramos) if (tr.length > 1)
      svg.append(S_('polyline', { points: tr.map(x => `${X(x.t)},${Y(x.r)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    for (const x of p) {
      const c = S_('circle', { cx: X(x.t), cy: Y(x.r), r: x.r > yMax ? 5 : 3.5, fill: x.r > yMax ? COLOR.revisar : color });
      c.append(S_('title', {}, [document.createTextNode(`${s.nombre} · ${fFechaHora(new Date(x.t).toISOString())} · ${nD(x.r, 2)} ${unidad}`
        + (x.bateria ? ` · ${x.bateria}` : ''))]));
      svg.append(c);
    }
  });
  const conDatos = series.filter(s => s.puntos.length);
  const nota = N > 1 ? 'Las mediciones van repartidas parejo, no a escala de tiempo: cada ranura es una visita. La velocidad de deterioro en mΩ por año está en la columna Tendencia.' : null;
  // con muchas posiciones la leyenda ocupa más que el gráfico y no se usa:
  // para identificar una línea está el tooltip de cada punto.
  const ley = conDatos.length > 8
    // el "pasa el cursor" solo sirve en pantalla: en el informe se esconde
    ? el('p', { class: 'bat-leyenda-nota' }, [
        document.createTextNode(`Una línea por posición (${conDatos.length} en total). `),
        el('span', { class: 'solo-pantalla', text: 'Pasa el cursor sobre un punto para ver de qué posición y batería es.' })])
    : el('div', { class: 'bat-leyenda' }, conDatos.map((s, i) =>
        el('span', {}, [el('i', { style: `background:${s.color || paleta[i % paleta.length]}` }), document.createTextNode(s.nombre)])));
  return el('figure', { class: 'figura' + (clase ? ' ' + clase : '') }, [el('figcaption', { text: titulo }), svg,
    series.length > 1 ? ley : null, nota ? el('p', { class: 'bat-leyenda-nota', text: nota }) : null]);
}

/* ===================================================================
   6 · VISTA · ESTADO GENERAL
   =================================================================== */
async function vistaEstado(c) {
  const cab = el('div', { class: 'fila entre seccion' }, [
    el('p', { class: 'ayuda crece', text: 'UPS, sistemas fotovoltaicos y bancos de baterías. Cada equipo muestra el estado de su última medición y cuándo toca la próxima.' }),
    acceso.editar ? el('button', { class: 'btn', text: '+ Equipo nuevo', onclick: () => editarSistema(null) }) : null,
    acceso.editar ? el('button', { class: 'btn', text: 'Importar varios CSV', title: 'Para subir de una vez los CSV de varios equipos', onclick: () => { st.importarPara = null; ir('bat_importar'); } }) : null
  ]);
  const btnInforme = el('button', { class: 'btn', text: 'Informe de estado general', disabled: true });
  cab.append(btnInforme);
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando equipos…' })]);
  c.append(cab, zona);

  let sistemas, sesiones;
  try {
    sistemas = await traerSistemas();
    sesiones = await traerSesiones(sistemas.flatMap(s => s.bancos.map(b => b.id)));
  } catch (e) { poner(zona, el('p', { class: 'error', text: 'No se pudo cargar: ' + e.message })); return; }

  if (!sistemas.length) {
    poner(zona, el('div', { class: 'vacio' }, [
      el('p', { text: 'Todavía no hay equipos cargados.' }),
      el('p', { class: 'ayuda', text: 'Parte creando el UPS o sistema fotovoltaico con su banco: cuántas baterías en serie y en paralelo, y de qué capacidad. Después, desde la ficha del equipo, cargas las mediciones.' }),
      acceso.editar ? el('button', { class: 'btn primario', style: 'margin-top:14px', text: '+ Crear el primer equipo', onclick: () => editarSistema(null) }) : null
    ]));
    return;
  }

  const filas = sistemas.filter(s => s.activo !== false).map(s => resumenSistema(s, sesiones));
  const filtro = el('input', { type: 'search', placeholder: 'Buscar por TAG, nombre o ubicación…' });
  const selTipo = selectDe(TIPOS, '', 'Todos los tipos');
  const selEstado = selectDe({ ...ESTADO_TXT, vencida: 'Medición vencida' }, '', 'Todos los estados');
  const lista = el('div');
  let visibles = filas;
  const textoFiltro = () => [selTipo.value && TIPOS[selTipo.value], selEstado.value && ESTADO_TXT[selEstado.value] || (selEstado.value === 'vencida' ? 'medición vencida' : ''),
    filtro.value.trim() && `"${filtro.value.trim()}"`].filter(Boolean).join(' · ');
  const pintar = () => {
    const f = (filtro.value || '').toLowerCase();
    const vis = filas.filter(x => !f || `${x.s.tag} ${x.s.nombre} ${x.s.ubicacion || ''}`.toLowerCase().includes(f))
      .filter(x => !selTipo.value || x.s.tipo === selTipo.value)
      .filter(x => !selEstado.value || (selEstado.value === 'vencida' ? x.prox.vencida : x.estado === selEstado.value))
      .sort((a, b) => GRAVEDAD[b.estado] - GRAVEDAD[a.estado] || (b.prox.vencida - a.prox.vencida) || a.s.tag.localeCompare(b.s.tag));
    visibles = vis;
    btnInforme.textContent = textoFiltro() ? `Informe de lo filtrado (${vis.length})` : 'Informe de estado general';
    if (!vis.length) return poner(lista, el('p', { class: 'vacio', text: 'Ningún equipo con ese filtro.' }));
    poner(lista, tabla(['TAG', 'Equipo', 'Ubicación', 'Tipo', 'Banco', 'Última medición', 'Estado', 'Próxima'],
      vis.map(x => [
        el('b', { text: x.s.tag }),
        x.s.nombre,
        x.s.ubicacion || '—',
        TIPOS[x.s.tipo] || x.s.tipo,
        x.s.bancos.map(b => descripcionBanco(b)).join(' / ') || el('span', { class: 'pill warn', text: 'sin banco' }),
        x.ultimaSes
          ? el('button', { class: 'btn-bat', title: 'Abrir esa medición', onclick: () => abrirSesion(x.ultimaSes.id) },
              [el('b', { text: fFecha(x.ultima) }),
               (x.ultimaSes.fotos || []).length ? null : el('small', { class: 'falta', text: 'sin fotos' })])
          : '—',
        x.ultima ? el('span', {}, [pill(x.estado), x.detalle ? el('small', { class: 'bat-sub', text: x.detalle }) : null]) : pill('sin_dato', 'Sin medir'),
        el('span', { class: 'pill ' + (x.prox.vencida ? 'bad' : x.prox.dias <= 14 ? 'warn' : 'neutro'), text: x.prox.txt })
      ]), { etiquetas: true, alFila: i => abrirSistema(vis[i].s.id) }));
  };
  filtro.addEventListener('input', pintar); selTipo.addEventListener('change', pintar); selEstado.addEventListener('change', pintar);

  const n = { equipos: filas.length, bat: sistemas.flatMap(s => s.bancos).reduce((t, b) => t + banco.qty(b), 0),
    falla: filas.filter(x => GRAVEDAD[x.estado] >= 2).length, aviso: filas.filter(x => x.estado === 'aviso').length,
    vencidas: filas.filter(x => x.prox.vencida).length };
  poner(zona,
    el('div', { class: 'kpis seccion' }, [
      kpi(n.equipos, 'equipos'), kpi(n.bat, 'baterías en servicio'),
      kpi(n.falla, 'con baterías para reemplazar o re-medir', n.falla ? 'alerta' : ''),
      kpi(n.aviso, 'para vigilar', n.aviso ? 'aviso' : ''),
      kpi(n.vencidas, 'mediciones vencidas o pendientes', n.vencidas ? 'aviso' : '')
    ]),
    el('div', { class: 'buscador fila' }, [filtro, selTipo, selEstado]),
    lista);
  btnInforme.disabled = false;
  btnInforme.onclick = () => informeFlota(visibles, textoFiltro());
  pintar();
}

function resumenSistema(s, sesiones) {
  let estado = 'ok', ultima = null, ultimaSes = null, detalle = '';
  for (const b of s.bancos) {
    const ses = sesiones.filter(x => x.banco_id === b.id && !x.anulada && x.tipo === 'resistencia');
    const u = ses[ses.length - 1];
    if (!u) continue;
    if (!ultima || u.fecha > ultima) { ultima = u.fecha; ultimaSes = u; }
    const an = analizarConHistoria(u, b, sesiones);
    estado = peor(estado, an.resumen.estado);
    const cu = an.resumen.cuenta;
    const partes = [cu.falla && `${cu.falla} para reemplazar`, cu.revisar && `${cu.revisar} para re-medir`, cu.aviso && `${cu.aviso} para vigilar`].filter(Boolean);
    if (partes.length) detalle = partes.join(' · ');
  }
  return { s, estado: ultima ? estado : 'sin_dato', ultima, ultimaSes, detalle, prox: proximaMedicion(s, ultima) };
}

/* Quién más ve Baterías. Los admin de Cierre de Mes lo ven siempre;
   al resto se le da acceso aquí (de solo lectura o para cargar mediciones). */
async function gestionarAccesos(alGuardar) {
  const [{ data: gente, error }, { data: acc }] = await Promise.all([
    sb.from('usuarios').select('id, nombre, correo, rol, activo').eq('activo', true).order('nombre'),
    q('acceso').select('*')
  ]);
  if (error) return toast(error.message, true);
  const mapa = new Map((acc || []).map(a => [a.usuario_id, a]));
  const filas = gente.filter(u => !/@cierre\.test$/i.test(u.correo || '')).map(u => {
    const a = mapa.get(u.id);
    const esAdm = u.rol === 'admin';
    const ver = el('input', { type: 'checkbox', checked: esAdm || !!a || null, disabled: esAdm || null });
    const edi = el('input', { type: 'checkbox', checked: esAdm || !!a?.puede_editar || null, disabled: esAdm || null });
    return { u, a, ver, edi, esAdm };
  });
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:14px', text: 'Guardar accesos', onclick: async () => {
    btn.disabled = true;
    for (const f of filas.filter(x => !x.esAdm)) {
      let r = null;
      if (f.ver.checked) r = await q('acceso').upsert({ usuario_id: f.u.id, puede_editar: f.edi.checked }, { onConflict: 'usuario_id' });
      else if (f.a) r = await q('acceso').delete().eq('usuario_id', f.u.id);
      if (r?.error) { btn.disabled = false; return toast(`${f.u.nombre}: ${r.error.message}`, true); }
    }
    cerrarModal(); toast('Accesos guardados'); if (alGuardar) alGuardar();
  } });
  modal('Accesos a Baterías y UPS', [
    el('p', { class: 'ayuda', text: 'Los administradores ven y editan todo. Al resto márcalo aquí: "ve" es solo lectura e informes; "carga" permite importar mediciones, registrar reemplazos y editar equipos.' }),
    tabla(['Persona', 'Rol', 'Ve', 'Carga'], filas.map(f => [el('span', {}, [document.createTextNode(f.u.nombre), el('small', { class: 'bat-sub', text: f.u.correo || '' })]), f.u.rol, f.ver, f.edi])),
    btn]);
}

/* ===================================================================
   7 · EQUIPO Y BANCO (crear / editar)
   =================================================================== */
function campo(titulo, control, ayuda) {
  return el('label', { text: titulo }, [control, ayuda ? el('small', { class: 'ayuda', text: ayuda }) : null]);
}
function selectDe(opciones, valor, vacio) {
  const s = el('select');
  if (vacio) s.append(el('option', { value: '', text: vacio }));
  for (const [k, t] of Object.entries(opciones)) s.append(el('option', { value: k, text: t, selected: String(valor) === String(k) || null }));
  return s;
}
const numInput = (v, extra = {}) => el('input', { type: 'text', inputmode: 'decimal', value: v ?? '', ...extra });

async function editarSistema(sis, alGuardar) {
  const nuevo = !sis;
  // Los TAG no se pueden repetir: el de un equipo nuevo se propone libre.
  // Las ubicaciones ya escritas se ofrecen como sugerencia: si no, el mismo
  // lugar termina escrito de tres maneras y nada se puede agrupar después.
  let usados = [], lugares = [];
  {
    const { data } = await q('sistemas').select('tag, ubicacion');
    if (nuevo) usados = (data || []).map(x => x.tag);
    lugares = [...new Set((data || []).map(x => x.ubicacion).filter(Boolean))].sort();
  }
  const listaLugares = el('datalist', { id: 'bat-lugares' }, lugares.map(x => el('option', { value: x })));
  const f = {
    tag: el('input', { value: sis?.tag || '', placeholder: 'Ej.: UPS-001' }),
    nombre: el('input', { value: sis?.nombre || '', placeholder: 'Ej.: UPS Repetidora cerro' }),
    tipo: selectDe(TIPOS, sis?.tipo || 'ups'),
    ubicacion: el('input', { value: sis?.ubicacion || '', placeholder: 'Sala, contenedor, cerro…',
      list: 'bat-lugares', autocomplete: 'off' }),
    marca: el('input', { value: sis?.marca || '' }), modelo: el('input', { value: sis?.modelo || '' }),
    serie: el('input', { value: sis?.n_serie || '' }),
    kva: numInput(sis?.potencia_kva), vdc: numInput(sis?.v_dc_nominal),
    cargas: el('input', { value: sis?.cargas || '', placeholder: 'Qué queda sin energía si este equipo falla' }),
    crit: selectDe(CRITICIDAD, sis?.criticidad || 'media'),
    frec: numInput(sis?.frecuencia_dias ?? 90),
    notas: el('textarea', { rows: 2, value: sis?.notas || '' })
  };
  const cuerpo = el('div', { class: 'bat-form' }, [
    el('div', { class: 'bat-2col' }, [campo('TAG *', f.tag, 'Código corto y único. Las posiciones del banco lo usan: UPS-001-B03'), campo('Nombre *', f.nombre)]),
    // Baterías no usa el catálogo de sitios de Cierre de Mes: los lugares donde
    // hay UPS y paneles son otros. La ubicación se escribe libre y se propone
    // lo ya usado, para que el mismo lugar no quede escrito de tres maneras.
    el('div', { class: 'bat-2col' }, [campo('Tipo', f.tipo)]),
    campo('Ubicación', f.ubicacion, lugares.length
      ? `Empieza a escribir y te propone las que ya usaste: ${lugares.slice(0, 3).join(' · ')}${lugares.length > 3 ? '…' : ''}. Repetir la misma forma permite agrupar después.`
      : 'Escríbela siempre igual: es lo que permite agrupar los equipos de un mismo lugar.'),
    listaLugares,
    el('div', { class: 'bat-3col' }, [campo('Marca', f.marca), campo('Modelo', f.modelo), campo('N° de serie', f.serie)]),
    el('div', { class: 'bat-2col' }, [campo('Potencia (kVA)', f.kva), campo('Voltaje DC nominal del equipo (V)', f.vdc, 'Lo que espera el inversor o el controlador: 24, 48, 192…')]),
    campo('Qué respalda', f.cargas),
    el('div', { class: 'bat-2col' }, [campo('Criticidad', f.crit), campo('Medir cada (días)', f.frec, '90 días es lo habitual para baterías selladas en UPS')]),
    campo('Notas', f.notas)
  ]);

  // El TAG se propone solo según el tipo, y se mantiene al día mientras nadie
  // lo escriba a mano: dos equipos con el mismo TAG dejarían dos QR iguales.
  if (nuevo) {
    let aMano = false;
    f.tag.value = sugerirTagSistema(f.tipo.value, usados);
    f.tag.addEventListener('input', () => { aMano = true; });
    f.tipo.addEventListener('change', () => { if (!aMano) f.tag.value = sugerirTagSistema(f.tipo.value, usados); });
  }
  f.tag.addEventListener('blur', () => {
    const v = f.tag.value.trim().toUpperCase();
    const choca = usados.some(x => String(x).toUpperCase() === v) && v !== String(sis?.tag || '').toUpperCase();
    f.tag.classList.toggle('malo', choca);
    if (choca) toast(`Ya existe un equipo con el TAG ${v}`, true);
  });

  let fb = null;
  if (nuevo) { fb = formBanco(null); cuerpo.append(el('h3', { text: 'Banco de baterías', style: 'margin-top:22px' }), fb.nodo); }

  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: nuevo ? 'Crear equipo y banco' : 'Guardar', onclick: guardar });
  cuerpo.append(btn);
  modal(nuevo ? 'Equipo nuevo' : `Editar ${sis.tag}`, cuerpo);

  async function guardar() {
    const tag = f.tag.value.trim().toUpperCase(), nombre = f.nombre.value.trim();
    if (!tag || !nombre) return toast('Falta el TAG o el nombre', true);
    const frec = Math.round(aNum(f.frec.value) || 90);
    const fila = {
      tag, nombre, tipo: f.tipo.value,
      ubicacion: f.ubicacion.value.trim() || null, marca: f.marca.value.trim() || null, modelo: f.modelo.value.trim() || null,
      n_serie: f.serie.value.trim() || null, potencia_kva: aNum(f.kva.value), v_dc_nominal: aNum(f.vdc.value),
      cargas: f.cargas.value.trim() || null, criticidad: f.crit.value, frecuencia_dias: Math.min(730, Math.max(7, frec)),
      notas: f.notas.value.trim() || null
    };
    let datosBanco = null;
    if (nuevo) { datosBanco = fb.leer(); if (!datosBanco) return; }
    btn.disabled = true;
    try {
      let id = sis?.id;
      if (nuevo) {
        const r = await q('sistemas').insert(fila).select('id').single();
        if (r.error) throw r.error;
        id = r.data.id;
        const rb = await rpc('crear_banco', { p_sistema: id, p: datosBanco.banco, p_crear_unidades: datosBanco.crearUnidades, p_desde: datosBanco.desde });
        if (rb.error) throw rb.error;
      } else {
        const r = await q('sistemas').update(fila).eq('id', id);
        if (r.error) throw r.error;
      }
      cerrarModal(); toast(nuevo ? 'Equipo creado' : 'Cambios guardados');
      if (alGuardar) alGuardar(id); else abrirSistema(id);
    } catch (e) {
      btn.disabled = false;
      toast('No se pudo guardar: ' + (/duplicate|unique/i.test(e.message) ? 'ese TAG ya existe' : e.message), true);
    }
  }
}

/* Formulario del banco. La configuración serie × paralelo define las
   posiciones; con eso la app calcula el voltaje, los Ah y la energía. */
function formBanco(b, { estructuraFija = false } = {}) {
  const f = {
    nombre: el('input', { value: b?.nombre || 'Banco 1' }),
    ns: numInput(b?.n_serie ?? 4, { inputmode: 'numeric', disabled: estructuraFija || null }),
    np: numInput(b?.n_paralelo ?? 1, { inputmode: 'numeric', disabled: estructuraFija || null }),
    v: numInput(b?.v_unidad ?? 12), ah: numInput(b?.ah_unidad ?? ''),
    quim: selectDe(QUIMICAS, b?.quimica || 'vrla_agm'),
    marca: el('input', { value: b?.marca || '' }), modelo: el('input', { value: b?.modelo || '' }),
    rref: numInput(b?.r_ref_mohm ?? '', { placeholder: 'De la ficha técnica' }),
    vflot: numInput(b?.v_flot_ref ?? '', { placeholder: 'Ej.: 13,6' }),
    ua: numInput(b?.umbral_aviso_pct ?? 20), uf: numInput(b?.umbral_falla_pct ?? 40),
    crear: el('input', { type: 'checkbox', checked: true }),
    desde: el('input', { type: 'date', value: hoyISO() }),
    notas: el('textarea', { rows: 2, value: b?.notas || '' })
  };
  const calc = el('p', { class: 'banda acento' });
  const recalcular = () => {
    const x = { n_serie: Math.max(1, Math.round(aNum(f.ns.value) || 1)), n_paralelo: Math.max(1, Math.round(aNum(f.np.value) || 1)),
      v_unidad: aNum(f.v.value) || 0, ah_unidad: aNum(f.ah.value) || 0 };
    calc.textContent = `${banco.qty(x)} baterías · ${banco.config(x)} → ${nominalBanco(x)} nominal` +
      (x.n_paralelo > 1 ? '  (en serie se suma el voltaje; en paralelo, los Ah)' : '');
  };
  [f.ns, f.np, f.v, f.ah].forEach(i => i.addEventListener('input', recalcular));
  recalcular();
  const nodo = el('div', { class: 'bat-form' }, [
    campo('Nombre del banco', f.nombre),
    el('div', { class: 'bat-2col' }, [
      campo('Baterías en serie', f.ns, estructuraFija ? 'No se cambia con mediciones cargadas' : 'Cuántas forman una cadena'),
      campo('Cadenas en paralelo', f.np, '1 si es una sola cadena')]),
    el('div', { class: 'bat-2col' }, [campo('Voltaje de cada batería (V)', f.v), campo('Capacidad de cada batería (Ah)', f.ah)]),
    calc,
    el('div', { class: 'bat-3col' }, [campo('Tecnología', f.quim), campo('Marca de las baterías', f.marca), campo('Modelo', f.modelo)]),
    el('details', { class: 'bat-det' }, [
      el('summary', { text: 'Referencias y criterios (opcional)' }),
      el('div', { class: 'bat-2col' }, [
        campo('Resistencia interna de referencia (mΩ)', f.rref, 'Valor nuevo según el fabricante. Si no hay, se usa la primera medición de cada batería'),
        campo('Voltaje de flotación esperado por batería (V)', f.vflot, 'Para revisar el cargador cuando se mide en flotación')]),
      el('div', { class: 'bat-2col' }, [
        campo('Vigilar desde (+% de resistencia)', f.ua, 'Sobre su línea base o sobre la mediana del banco'),
        campo('Reemplazar desde (+%)', f.uf, 'Criterio habitual en baterías selladas: 20 % vigilar, 40 % reemplazar')])
    ]),
    !b ? el('div', { class: 'bat-2col' }, [
      el('label', { class: 'fila' }, [f.crear, el('span', { text: 'Registrar las baterías que están instaladas hoy (los números de serie se completan después)' })]),
      campo('Instaladas desde (aprox.)', f.desde)]) : null,
    campo('Notas del banco', f.notas)
  ]);
  return {
    nodo,
    leer() {
      const ns = Math.round(aNum(f.ns.value) || 0), np = Math.round(aNum(f.np.value) || 0);
      if (ns < 1 || np < 1) { toast('Indica cuántas baterías en serie y cuántas cadenas', true); return null; }
      if (ns * np > 400) { toast('Más de 400 baterías en un banco: revisa los números', true); return null; }
      const ua = aNum(f.ua.value) ?? 20, uf = aNum(f.uf.value) ?? 40;
      if (!b && f.crear.checked && esFutura(f.desde.value)) return null;
      if (uf <= ua) { toast('El umbral de reemplazo debe ser mayor que el de vigilancia', true); return null; }
      return {
        banco: { nombre: f.nombre.value.trim() || 'Banco 1', n_serie: ns, n_paralelo: np, v_unidad: aNum(f.v.value) ?? 12,
          ah_unidad: aNum(f.ah.value), quimica: f.quim.value, marca: f.marca.value.trim() || null, modelo: f.modelo.value.trim() || null,
          r_ref_mohm: aNum(f.rref.value), v_flot_ref: aNum(f.vflot.value), umbral_aviso_pct: ua, umbral_falla_pct: uf,
          notas: f.notas.value.trim() || null },
        crearUnidades: f.crear.checked, desde: f.desde.value || hoyISO()
      };
    }
  };
}

function editarBanco(b, sis, conMediciones) {
  const fb = formBanco(b, { estructuraFija: !!b && conMediciones });
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: b ? 'Guardar banco' : 'Crear banco', onclick: async () => {
    const d = fb.leer(); if (!d) return;
    btn.disabled = true;
    try {
      if (!b) {
        const r = await rpc('crear_banco', { p_sistema: sis.id, p: d.banco, p_crear_unidades: d.crearUnidades, p_desde: d.desde });
        if (r.error) throw r.error;
      } else {
        const r = await rpc('editar_banco', { p_banco: b.id, p: d.banco });
        if (r.error) throw r.error;
      }
      cerrarModal(); toast('Banco guardado'); abrirSistema(sis.id);
    } catch (e) { btn.disabled = false; return toast('No se pudo guardar: ' + e.message, true); }
    // Al agrandar el banco se crean las posiciones, pero vacías: sin batería registrada no hay
    // QR en el rótulo ni historia. Se ofrece registrarlas al tiro, que es lo que casi siempre falta.
    if (b && d.banco.n_serie * d.banco.n_paralelo > b.posiciones.length) completarBanco(sis.id, b.id);
  } });
  modal(b ? `Banco · ${sis.tag}` : `Banco nuevo · ${sis.tag}`, [fb.nodo, btn]);
}

/* ===================================================================
   8 · FICHA DEL EQUIPO
   =================================================================== */
function abrirSistema(id) { st.sistemaId = id; ir('bat_ficha'); }
function abrirSesion(id) { st.sesionId = id; ir('bat_sesion'); }

// Todo lo que necesita la ficha de un equipo (y su informe) en una sola carga.
async function cargarFicha(id) {
  const { data, error } = await q('sistemas').select('*, bancos(*, posiciones(id, orden, cadena, lugar, tag))').eq('id', id).single();
  if (error) throw error;
  const sis = data;
  sis.bancos = (sis.bancos || []).filter(b => b.activo !== false).sort((a, b) => a.id - b.id);
  for (const b of sis.bancos) b.posiciones = (b.posiciones || []).sort((a, x) => a.orden - x.orden);
  const [sesiones, inst, ev] = await Promise.all([
    traerSesiones(sis.bancos.map(b => b.id)),
    traerInstalaciones(sis.bancos.flatMap(b => b.posiciones.map(p => p.id))),
    q('eventos').select('*').eq('sistema_id', id).order('fecha', { ascending: false })
  ]);
  return { sis, sesiones, inst, eventos: ev.data || [] };
}

async function vistaFicha(c) {
  const id = st.sistemaId;
  if (!id) { ir('bat_estado'); return; }
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando el equipo…' })]);
  c.append(zona);
  let sis, sesiones, inst, eventos;
  try { ({ sis, sesiones, inst, eventos } = await cargarFicha(id)); }
  catch (e) { poner(zona, el('p', { class: 'error', text: 'No se pudo cargar el equipo: ' + e.message })); return; }
  $('#titulo-vista').textContent = `${sis.tag} · ${sis.nombre}`;
  $('#subtitulo-vista').textContent = TIPOS[sis.tipo] || '';

  const datos = el('div', { class: 'bat-datos' }, [
    ['Tipo', TIPOS[sis.tipo]], ['Ubicación', sis.ubicacion], ['Marca / modelo', [sis.marca, sis.modelo].filter(Boolean).join(' ')],
    ['N° de serie', sis.n_serie], ['Potencia', sis.potencia_kva ? `${n1(sis.potencia_kva)} kVA` : null],
    ['DC nominal', sis.v_dc_nominal ? `${n1(sis.v_dc_nominal)} V` : null], ['Respalda', sis.cargas],
    ['Criticidad', CRITICIDAD[sis.criticidad]], ['Medir cada', `${sis.frecuencia_dias} días`]
  ].filter(([, v]) => v).map(([k, v]) => el('div', {}, [el('small', { text: k }), el('b', { text: v })])));

  const acciones = el('div', { class: 'fila seccion' }, [
    el('button', { class: 'btn chico', text: '← Todos los equipos', onclick: () => ir('bat_estado') }),
    acceso.editar ? el('button', { class: 'btn chico', text: 'Editar datos', onclick: () => editarSistema(sis) }) : null,
    acceso.editar ? el('button', { class: 'btn chico', text: '+ Banco', onclick: () => editarBanco(null, sis, false) }) : null,
    acceso.editar ? el('button', { class: 'btn chico', text: '+ Evento o mantención', onclick: () => nuevoEvento(sis) }) : null,
    acceso.editar ? el('button', { class: 'btn chico primario', text: '+ Nueva medición', onclick: () => nuevaMedicion(sis) }) : null,
    (() => { const btnInfEq = el('button', { class: 'btn chico', text: 'Informe del equipo', onclick: async () => {
      btnInfEq.disabled = true; btnInfEq.textContent = 'Generando…';
      try { await informeEquipo(sis, sesiones, inst, eventos || []); }
      finally { btnInfEq.disabled = false; btnInfEq.textContent = 'Informe del equipo'; }
    } }); return btnInfEq; })(),
    el('button', { class: 'btn chico', text: 'Exportar lecturas (CSV)', onclick: () => exportarLecturas(sis, sesiones) }),
    el('button', { class: 'btn chico', text: 'Escanear una batería', onclick: escanearBateria }),
    el('button', { class: 'btn chico', text: 'Etiqueta QR', onclick: () => modalEtiquetas([etiquetaDeSistema(sis)], sis.tag, 'Se pega en el gabinete del equipo. Imprímela con el QR a 1,7 cm de lado o más') })
  ]);

  const bloques = [];
  for (const b of sis.bancos) bloques.push(bloqueBanco(sis, b, sesiones, inst));
  if (!sis.bancos.length) bloques.push(el('p', { class: 'banda warn', text: 'Este equipo no tiene banco. Agrégalo con "+ Banco".' }));

  // Mediciones
  const ses = [...sesiones].sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
  const tablaSes = ses.length ? tabla(['Fecha', 'Banco', 'Condición', 'Origen', 'Lecturas', 'Estado'], ses.map(s => {
    const b = sis.bancos.find(x => x.id === s.banco_id);
    const an = b && !s.anulada ? analizarConHistoria(s, b, sesiones) : null;
    return [fFechaHora(s.fecha), b?.nombre || '—', CONDICIONES[s.condicion]?.[0] || s.condicion,
      s.origen === 'csv' ? 'CSV del tester' : 'Manual', String((s.lecturas || []).filter(l => !l.descartada).length),
      s.anulada ? el('span', { class: 'pill neutro', text: 'Anulada' }) : pill(an?.resumen.estado || 'sin_dato')];
  }), { alFila: i => abrirSesion(ses[i].id) }) : el('p', { class: 'vacio', text: 'Sin mediciones todavía. Cárgalas con "+ Nueva medición": del CSV del tester o escritas a mano.' });

  const evVista = agruparEventos(eventos || []);
  const tablaEv = evVista.length ? tabla(['Fecha', 'Tipo', 'Qué pasó', ''], evVista.map(e => [
    fFecha(e.fecha), EVENTOS[e.tipo] || e.tipo,
    e.agrupado ? el('span', {}, [document.createTextNode(e.descripcion),
      el('small', { class: 'bat-sub', text: `${e.agrupado} movimientos agrupados` })]) : e.descripcion,
    acceso.editar && !e.agrupado && !['reemplazo', 'instalacion', 'retiro'].includes(e.tipo) ? el('button', { class: 'btn chico', text: 'Borrar', onclick: async () => {
      if (!confirm('¿Borrar este evento?')) return;
      const r = await q('eventos').delete().eq('id', e.id);
      if (r.error) return toast(r.error.message, true);
      abrirSistema(sis.id);
    } }) : ''
  ])) : el('p', { class: 'ayuda', text: 'Sin eventos registrados. Aquí quedan los reemplazos, mantenciones, alarmas y fallas.' });

  poner(zona, acciones, el('section', { class: 'seccion' }, [datos]), ...bloques,
    el('section', { class: 'seccion' }, [el('div', { class: 'fila entre' }, [el('h2', { text: 'Mediciones' }),
      acceso.editar && sis.bancos.length ? el('button', { class: 'btn chico', text: '+ Nueva medición', onclick: () => nuevaMedicion(sis) }) : null]), tablaSes]),
    el('section', { class: 'seccion' }, [el('h2', { text: 'Historial del equipo' }), tablaEv]),
    sis.notas ? el('p', { class: 'ayuda', text: 'Notas: ' + sis.notas }) : null);
}

function bloqueBanco(sis, b, sesiones, inst) {
  const delBanco = sesiones.filter(s => s.banco_id === b.id && !s.anulada && s.tipo === 'resistencia');
  const ult = delBanco[delBanco.length - 1];
  const an = ult ? analizarConHistoria(ult, b, sesiones) : null;
  const actual = new Map(inst.filter(i => !i.hasta).map(i => [i.posicion_id, i]));
  const vacias = b.posiciones.filter(p => !actual.has(p.id));

  const lim = Number(b.r_ref_mohm) > 0 ? Number(b.r_ref_mohm) * (1 + b.umbral_falla_pct / 100) : null;
  const tagDe = new Map(inst.map(i => [i.unidad?.id, i.unidad?.tag]).filter(([k]) => k));
  // cada retiro es un corte: lo medido antes y lo medido después son baterías
  // distintas y el gráfico no las puede unir con una línea
  const cortes = inst.filter(i => i.hasta).map(i => i.hasta);
  const series = b.posiciones.map(p => ({
    nombre: `Pos. ${p.orden}`,
    puntos: delBanco.flatMap(s => (s.lecturas || []).filter(l => l.posicion_id === p.id && !l.descartada && l.r_mohm !== null)
      .map(l => ({ t: new Date(s.fecha).getTime(), r: Number(l.r_mohm), bateria: tagDe.get(l.unidad_id) })))
  }));

  // tabla de posiciones con la batería instalada y su tendencia
  const filas = b.posiciones.map(p => {
    const i = actual.get(p.id);
    const u = i?.unidad;
    const f = an?.filas.find(x => x.posicion_id === p.id);
    const misLect = sesiones.filter(s => s.banco_id === b.id && !s.anulada).flatMap(s => (s.lecturas || [])
      .filter(l => !l.descartada && u && l.unidad_id === u.id && l.r_mohm !== null).map(l => ({ t: new Date(s.fecha).getTime(), r: Number(l.r_mohm) })));
    const base = misLect.length ? misLect.sort((x, y) => x.t - y.t)[0].r : (Number(b.r_ref_mohm) || null);
    const tend = tendencia(misLect.filter(x => x.r <= (mediana(misLect.map(m => m.r)) || 0) * 3), base ? base * (1 + b.umbral_falla_pct / 100) : null);
    return [
      el('b', { text: String(p.orden) }), p.tag,
      b.n_paralelo > 1 ? `C${p.cadena} · ${p.lugar}` : String(p.lugar),
      u ? el('button', { class: 'btn-bat', title: 'Ver la historia de esta batería', onclick: () => abrirUnidad(u.id) },
            [el('b', { text: u.tag }), u.n_serie ? el('small', { text: u.n_serie }) : null])
        : el('span', { class: 'pill bad', text: 'vacía' }),
      i ? `${fFecha(i.desde)} (${edadTxt(i.desde)})` : '—',
      f && Number.isFinite(f.r_mohm) ? `${nD(f.r_mohm, 2)} mΩ` : '—',
      f && Number.isFinite(f.vdc) ? `${nD(f.vdc, 2)} V` : '—',
      f ? el('span', { title: f.motivos.join('\n') }, [pill(f.estado)]) : '—',
      tend ? `${tend.mohmPorAño >= 0 ? '+' : ''}${nD(tend.mohmPorAño, 2)} mΩ/año` + (tend.cruceLimite ? ` · límite ~${fMes(tend.cruceLimite)}` : tend.yaCruzo ? ' · sobre el límite' : '') : '—',
      acceso.editar ? el('div', { class: 'fila' }, [
        el('button', { class: 'btn chico', text: 'Reemplazar', onclick: () => reemplazar(sis, b, p, i) }),
        u ? el('button', { class: 'btn chico', title: 'Sacarla sin poner otra', text: 'Retirar',
              onclick: () => retirarPosicion(p.id, u, () => abrirSistema(sis.id)) }) : null
      ]) : ''
    ];
  });

  return el('section', { class: 'seccion bat-banco' }, [
    el('div', { class: 'fila entre' }, [
      el('div', {}, [el('h2', { text: nombreBanco(sis, b) }), el('p', { class: 'ayuda', text: `${descripcionBanco(b)} → ${nominalBanco(b)} · ${QUIMICAS[b.quimica] || b.quimica}${b.marca ? ' · ' + [b.marca, b.modelo].filter(Boolean).join(' ') : ''}` })]),
      el('div', { class: 'fila' }, [
        acceso.editar && vacias.length ? el('button', { class: 'btn chico primario',
          text: vacias.length === b.posiciones.length ? 'Registrar las baterías instaladas' : `Completar ${vacias.length} ${vacias.length === 1 ? 'posición vacía' : 'posiciones vacías'}`,
          onclick: () => poblarBanco(sis, b, inst) }) : null,
        acceso.editar ? el('button', { class: 'btn chico', text: 'Editar banco', onclick: () => editarBanco(b, sis, sesiones.some(s => s.banco_id === b.id)) }) : null,
        acceso.editar && vacias.length < b.posiciones.length ? el('button', { class: 'btn chico', text: 'Reemplazo del banco completo', onclick: () => reemplazarTodo(sis, b) }) : null,
        acceso.editar ? el('button', { class: 'btn chico', text: 'Rótulos del rack', onclick: () => { st.rotulosDe = sis.id; ir('bat_etiquetas'); } }) : null
      ])
    ]),
    vacias.length ? el('p', { class: 'banda warn', text: vacias.length === b.posiciones.length
        ? `Las ${b.posiciones.length} posiciones de este banco están vacías: el rack existe, pero sus baterías todavía no están en el inventario. Mientras no se registren, las lecturas quedan sin batería asociada y no se puede seguir la historia de cada una.`
        : `${vacias.length} ${vacias.length === 1 ? 'posición vacía' : 'posiciones vacías'} (${vacias.map(p => p.orden).join(', ')}). Las lecturas de esas posiciones quedan sin batería asociada.` }) : null,
    ult ? el('p', { class: 'ayuda', html: `Última medición: <b>${esc(fFechaHora(ult.fecha))}</b> · ${esc(CONDICIONES[ult.condicion]?.[0] || '')} · estado ${esc(ESTADO_TXT[an.resumen.estado])}` })
        : el('p', { class: 'banda warn', text: 'Este banco todavía no tiene mediciones.' }),
    el('div', { class: 'bat-dibujo-caja' }, [dibujoBanco(b, an)]),
    series.some(s => s.puntos.length) ? graficoTendencia(series, { limite: lim, cortes, ancho: 1280, alto: 300, clase: 'bat-graf-ancho' }) : null,
    tabla(['Pos.', 'TAG', b.n_paralelo > 1 ? 'Cadena · lugar' : 'Lugar', 'Batería (serie)', 'Instalada', 'Última R', 'Último V', 'Estado', 'Tendencia', ''], filas, { etiquetas: true })
  ]);
}

/* ===================================================================
   9 · REEMPLAZOS Y EVENTOS
   =================================================================== */
function formUnidad(b, { conSerie = true } = {}) {
  const f = {
    serie: el('input', { placeholder: 'Número de serie de la batería nueva' }),
    marca: el('input', { value: b.marca || '' }), modelo: el('input', { value: b.modelo || '' }),
    ah: numInput(b.ah_unidad ?? ''), fab: el('input', { type: 'date' })
  };
  return {
    nodo: el('div', { class: 'bat-form' }, [
      conSerie ? campo('N° de serie', f.serie) : null,
      el('div', { class: 'bat-3col' }, [campo('Marca', f.marca), campo('Modelo', f.modelo), campo('Ah', f.ah)]),
      campo('Fecha de fabricación', f.fab, 'Viene impresa en la batería; sirve para saber cuánto estuvo en bodega')
    ]),
    leer: () => ({ n_serie: f.serie.value.trim() || null, marca: f.marca.value.trim() || null, modelo: f.modelo.value.trim() || null,
      ah: aNum(f.ah.value), v_nominal: Number(b.v_unidad) || null, quimica: b.quimica, fecha_fabricacion: f.fab.value || null })
  };
}

async function reemplazar(sis, b, p, inst) {
  const fecha = el('input', { type: 'datetime-local', value: ahoraLocal() });
  const motivo = el('input', { placeholder: 'Ej.: resistencia +55 % sobre su base, hinchada…' });
  const destino = selectDe({ taller: 'Vuelve al taller', baja: 'Se da de baja' }, 'baja');
  const origen = selectDe({ taller: 'Una batería que está en el taller', nueva: 'Una batería nueva, que cargo ahora' }, 'taller');
  const selU = el('select');
  const fu = formUnidad(b);
  const zonaOrigen = el('div');

  const { data: dispo } = await q('v_unidades').select('*').eq('estado', 'taller').order('tag');
  const hay = (dispo || []).length;
  if (!hay) origen.value = 'nueva';
  poner(selU, ...(dispo || []).map(u => el('option', { value: u.id,
    text: `${u.tag}${u.n_serie ? ' · ' + u.n_serie : ''} — ${descUnidad(u) || 'sin datos'}${u.ubicacion ? ' · ' + u.ubicacion : ''}` })));
  const pintarOrigen = () => poner(zonaOrigen, origen.value === 'taller'
    ? el('div', {}, [campo('¿Cuál?', selU, hay === 1 ? '1 batería disponible en el taller' : `${hay} baterías disponibles en el taller`),
        el('p', { class: 'ayuda', text: 'Si la batería todavía no está cargada, créala en Inventario → “Baterías que llegaron”.' })])
    : fu.nodo);
  origen.addEventListener('change', pintarOrigen); pintarOrigen();

  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Registrar reemplazo', onclick: async () => {
    if (origen.value === 'taller' && !selU.value) return toast('Elige la batería que entra', true);
    if (esFutura(fecha.value)) return;
    if (inst && new Date(aMomentoISO(fecha.value)) < new Date(inst.desde))
      return toast(`La batería que sale figura instalada el ${fFechaHora(inst.desde)}: el cambio no puede ser anterior`, true);
    btn.disabled = true;
    const fallar = m => { btn.disabled = false; toast('No se pudo registrar: ' + m, true); };
    let unidad = Number(selU.value);
    if (origen.value === 'nueva') {
      // Se crea con el siguiente código libre: el contador de la base no conoce los códigos
      // que se cargaron a mano y puede repetir uno.
      const { data: ya, error } = await q('unidades').select('tag');
      if (error) return fallar(error.message);
      const { n_serie, ...datos } = fu.leer();
      const c = await rpc('crear_unidades', { p_tags: [sugerirTagUnidad(ya.map(x => x.tag))], p_series: n_serie ? [n_serie] : null, p_n: 1,
        p: { ...datos, ingreso: String(fecha.value).slice(0, 10) || hoyISO(), ubicacion: null, notas: null } });
      if (c.error) return fallar(c.error.message);
      unidad = (c.data || []).map(x => typeof x === 'object' ? x.crear_unidades : x)[0];
    }
    const r = await rpc('instalar', { p_posicion: p.id, p_fecha: aMomentoISO(fecha.value),
      p_motivo: motivo.value.trim() || null, p_destino: destino.value, p_unidad: unidad });
    if (r.error) return fallar(r.error.message + (origen.value === 'nueva' ? ' La batería nueva quedó creada en el taller: elígela desde ahí.' : ''));
    cerrarModal(); toast('Reemplazo registrado'); abrirSistema(sis.id);
  } });
  modal(`Reemplazar posición ${p.orden} · ${p.tag}`, [
    inst ? el('div', { class: 'anterior' }, [
      el('span', { html: `Sale<br><b>${esc(inst.unidad?.tag || inst.unidad?.n_serie || 'sin código')}</b>` }),
      el('span', { html: `instalada<br><b>${esc(fFecha(inst.desde))}</b>` }),
      el('span', { html: `en servicio<br><b>${esc(edadTxt(inst.desde))}</b>` })
    ]) : el('p', { class: 'banda warn', text: 'La posición está vacía: solo se instala la nueva.' }),
    el('div', { class: 'bat-3col' }, [campo('Fecha y hora del cambio', fecha, AYUDA), campo('Motivo del retiro', motivo),
      inst ? campo('La que sale', destino) : null]),
    el('h3', { text: 'Batería que entra', style: 'margin-top:14px' }),
    campo('De dónde sale', origen), zonaOrigen, btn
  ], { completo: true });
}

/* Abre "registrar las baterías" con los datos recién leídos de la base. */
async function completarBanco(sistemaId, bancoId) {
  try {
    const { sis, inst } = await cargarFicha(sistemaId);
    const b = sis.bancos.find(x => x.id === bancoId);
    if (b) await poblarBanco(sis, b, inst);
  } catch (e) { toast('No se pudieron cargar las posiciones: ' + e.message, true); }
}

/* Registra de una vez las baterías que ya están puestas en las posiciones
   vacías de un banco. Es la salida para el banco que se cargó sin marcar
   "registrar las baterías instaladas": sin esto habría que crearlas una por una
   en el inventario y después instalarlas de a una. */
async function poblarBanco(sis, b, inst) {
  const puestas = new Set(inst.filter(i => !i.hasta).map(i => i.posicion_id));
  const vacias = b.posiciones.filter(p => !puestas.has(p.id)).sort((x, y) => x.orden - y.orden);
  if (!vacias.length) return toast('Todas las posiciones de este banco ya tienen batería', true);

  const { data: ya } = await q('unidades').select('tag');
  const usados = (ya || []).map(x => x.tag);

  const fecha = el('input', { type: 'date', value: hoyISO() });
  const tag0 = el('input', { value: sugerirTagUnidad(usados), placeholder: 'Ej.: BAT-061' });
  const fu = formUnidad(b, { conSerie: false });
  const ubic = el('input', { value: [sis.tag, sis.ubicacion].filter(Boolean).join(' · ') });
  const series = el('textarea', { rows: Math.min(8, vacias.length),
    placeholder: `Un número de serie por línea, en orden de posición (${vacias.map(p => p.orden).join(', ')}). Se puede dejar vacío.` });

  const previa = el('p', { class: 'ayuda' });
  const pintarPrevia = () => {
    const c = tagsCorrelativos(tag0.value, vacias.length);
    if (!c) { previa.className = 'banda bad'; previa.textContent = 'El código inicial tiene que terminar en número, como BAT-061.'; return; }
    const choca = c.filter(x => usados.some(u => String(u).toUpperCase() === x));
    previa.className = choca.length ? 'banda bad' : 'banda ok';
    previa.textContent = choca.length
      ? `Ya existe${choca.length > 1 ? 'n' : ''}: ${choca.slice(0, 5).join(', ')}${choca.length > 5 ? '…' : ''}. Cambia el código inicial.`
      : `Se crean ${c.length} baterías, de ${c[0]} a ${c[c.length - 1]}, instaladas en ${vacias.length === b.posiciones.length
          ? `las ${b.posiciones.length} posiciones` : 'las posiciones ' + vacias.map(p => p.orden).join(', ')}.`;
  };
  tag0.addEventListener('input', pintarPrevia); pintarPrevia();

  const rotulo = `Registrar las ${vacias.length} ${vacias.length === 1 ? 'batería' : 'baterías'}`;
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: rotulo, onclick: async () => {
    const tags = tagsCorrelativos(tag0.value, vacias.length);
    if (!tags) return toast('Revisa el código inicial', true);
    if (esFutura(fecha.value)) return;
    const f = fecha.value || hoyISO();
    const lista = series.value.split(/\r?\n/).map(x => x.trim());
    const base = fu.leer();
    const fallar = m => { btn.disabled = false; btn.textContent = rotulo; toast(m, true); };
    btn.disabled = true; btn.textContent = 'Registrando…';

    const r = await rpc('crear_unidades', {
      p_tags: tags,
      p_series: lista.some(Boolean) ? vacias.map((_, i) => lista[i] || '') : null,
      p_n: vacias.length,
      p: { marca: base.marca, modelo: base.modelo, ah: base.ah, v_nominal: base.v_nominal, quimica: base.quimica,
           fecha_fabricacion: base.fecha_fabricacion, ingreso: f, ubicacion: ubic.value.trim() || null,
           notas: `Ya instalada en terreno al registrarla: ${sis.tag} · ${b.nombre}.` }
    });
    if (r.error) return fallar(/duplicate key|unidades_tag_uq/i.test(r.error.message)
      ? 'Alguno de esos códigos ya existe. Cambia el código inicial.' : 'No se pudo crear: ' + r.error.message);

    const ids = (r.data || []).map(x => typeof x === 'object' ? x.crear_unidades : x);
    if (ids.length !== vacias.length) return fallar('Se crearon las baterías pero no se pudo leer su código. Revisa el inventario antes de repetir.');
    for (let i = 0; i < vacias.length; i++) {
      const ri = await rpc('instalar', { p_posicion: vacias[i].id, p_unidad: ids[i], p_fecha: aMomentoISO(f) });
      if (ri.error) return fallar(`Quedó a medias en la posición ${vacias[i].orden}: ${ri.error.message}. Las que alcanzaron a instalarse ya están; vuelve a entrar para completar el resto.`);
    }
    cerrarModal(); toast(`${vacias.length} baterías registradas`); abrirSistema(sis.id);
  } });

  modal(`Baterías ya instaladas · ${b.nombre}`, [
    el('p', { class: 'ayuda', text: 'Para un banco que ya está armado en terreno pero cuyas baterías todavía no están en el inventario. Se crean con su código y quedan instaladas en las posiciones vacías.' }),
    el('p', { class: 'banda acento', text: 'Pon la fecha real en que se instalaron, no la de hoy. Cada lectura se amarra a la batería que estaba puesta ese día: si cargas una medición anterior a esta fecha, queda sin batería asociada.' }),
    el('div', { class: 'bat-2col' }, [campo('Instaladas desde', fecha), campo('Código de la primera', tag0, 'Las demás siguen la numeración')]),
    previa,
    el('h3', { text: 'Datos de las baterías', style: 'margin-top:14px' }), fu.nodo,
    campo('Dónde están', ubic),
    campo('Números de serie (opcional)', series, 'Si los tienes, van en orden de posición. Si no, se los pones después a cada una.'),
    btn
  ], { completo: true });
}

/* Única puerta de entrada a una medición nueva: desde acá se elige si las
   lecturas vienen del CSV del tester o se escriben a mano. Antes el CSV era una
   sección del menú y lo escrito a mano vivía escondido dentro de ella. */
function nuevaMedicion(sis) {
  if (!sis.bancos?.length) return toast('Este equipo todavía no tiene banco: agrégalo primero con "+ Banco"', true);
  const elegir = (titulo, detalle, fn) => el('button', { class: 'bat-opcion', type: 'button', onclick: () => { cerrarModal(); fn(); } },
    [el('b', { text: titulo }), el('small', { text: detalle })]);
  modal(`Nueva medición · ${sis.tag}`, [
    el('p', { class: 'ayuda', text: '¿De dónde salen las lecturas?' }),
    el('div', { class: 'bat-opciones' }, [
      elegir('Del CSV del tester', 'El archivo que exporta el Fluke Battery Management. Se asigna cada lectura a su posición y el CSV queda guardado tal cual, con su huella SHA-256, como respaldo.',
        () => { st.importarPara = sis.id; ir('bat_importar'); }),
      elegir('Escribirlas a mano', 'Para las mediciones que solo existen en papel o en PDF, las antiguas, las de otro instrumento, o cuando el tester no se dejó descargar. Se puede adjuntar el informe como respaldo.',
        () => medicionManual(sis))
    ])
  ]);
}

async function reemplazarTodo(sis, b) {
  const { data: ya } = await q('unidades').select('tag');
  const usados = (ya || []).map(x => x.tag);
  const n = banco.qty(b);

  const fecha = el('input', { type: 'datetime-local', value: ahoraLocal() });
  const motivo = el('input', { value: 'Reemplazo del banco completo' });
  const destino = selectDe({ baja: 'Se dan de baja', taller: 'Vuelven al taller' }, 'baja');
  const tag0 = el('input', { value: sugerirTagUnidad(usados), placeholder: 'Ej.: BAT-061' });
  const fu = formUnidad(b, { conSerie: false });
  const series = el('textarea', { rows: 6, placeholder: `Un número de serie por línea, en orden de posición (1 a ${n}). Se puede dejar vacío.` });

  const previa = el('p', { class: 'ayuda' });
  const pintarPrevia = () => {
    const c = tagsCorrelativos(tag0.value, n);
    if (!c) { previa.className = 'banda bad'; previa.textContent = 'El código inicial tiene que terminar en número, como BAT-061.'; return; }
    const choca = c.filter(x => usados.some(u => String(u).toUpperCase() === x));
    previa.className = choca.length ? 'banda bad' : 'banda ok';
    previa.textContent = choca.length
      ? `Ya existe${choca.length > 1 ? 'n' : ''}: ${choca.slice(0, 5).join(', ')}${choca.length > 5 ? '…' : ''}. Cambia el código inicial.`
      : `Las que entran quedan como ${c[0]} a ${c[c.length - 1]}.`;
  };
  tag0.addEventListener('input', pintarPrevia); pintarPrevia();

  const rotulo = `Reemplazar las ${n} baterías`;
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: rotulo, onclick: async () => {
    const tags = tagsCorrelativos(tag0.value, n);
    if (!tags) return toast('Revisa el código inicial', true);
    if (esFutura(fecha.value)) return;
    const f = aMomentoISO(fecha.value);
    const base = fu.leer();
    if (!confirm(`Se retiran las ${n} baterías actuales el ${fFechaHora(f)} y se instalan las nuevas. ¿Seguir?`)) return;
    const lista = series.value.split(/\r?\n/).map(x => x.trim());
    const orden = [...b.posiciones].sort((x, y) => x.orden - y.orden);
    const fallar = m => { btn.disabled = false; btn.textContent = rotulo; toast(m, true); };
    btn.disabled = true; btn.textContent = 'Reemplazando…';

    const r = await rpc('crear_unidades', {
      p_tags: tags,
      p_series: lista.some(Boolean) ? orden.map((_, i) => lista[i] || '') : null,
      p_n: n,
      p: { marca: base.marca, modelo: base.modelo, ah: base.ah, v_nominal: base.v_nominal, quimica: base.quimica,
           fecha_fabricacion: base.fecha_fabricacion, ingreso: f, ubicacion: [sis.tag, sis.ubicacion].filter(Boolean).join(' · '),
           notas: `Banco completo instalado el ${fFecha(f)} en ${sis.tag} · ${b.nombre}.` }
    });
    if (r.error) return fallar(/duplicate key|unidades_tag_uq/i.test(r.error.message)
      ? 'Alguno de esos códigos ya existe. Cambia el código inicial.' : 'No se pudo crear: ' + r.error.message);
    const ids = (r.data || []).map(x => typeof x === 'object' ? x.crear_unidades : x);
    if (ids.length !== n) return fallar('Se crearon las baterías pero no se pudo leer su código. Revisa el inventario antes de repetir.');

    for (let i = 0; i < orden.length; i++) {
      const ri = await rpc('instalar', { p_posicion: orden[i].id, p_unidad: ids[i], p_fecha: f,
        p_motivo: motivo.value.trim() || null, p_destino: destino.value });
      if (ri.error) return fallar(`Quedó a medias en la posición ${orden[i].orden}: ${ri.error.message}`);
    }

    // Si el banco nuevo es de otra marca o modelo, el banco deja de ser el de
    // antes: se actualiza la ficha y la marca anterior pasa a las notas, para
    // que el encabezado no siga diciendo el nombre del banco que ya salió.
    const cambia = (base.marca || null) !== (b.marca || null) || (base.modelo || null) !== (b.modelo || null);
    if (cambia) {
      const antes = [b.marca, b.modelo].filter(Boolean).join(' ');
      const nota = antes ? `Banco anterior ${antes}, retirado el ${fFecha(f)}.` : null;
      const ru = await q('bancos').update({ marca: base.marca, modelo: base.modelo,
        notas: [b.notas, nota].filter(Boolean).join(' ') || null }).eq('id', b.id);
      if (ru.error) toast('Las baterías se cambiaron, pero la marca del banco no se pudo actualizar: ' + ru.error.message, true);
    }
    cerrarModal(); toast('Banco reemplazado'); abrirSistema(sis.id);
  } });

  modal(`Reemplazo completo · ${b.nombre}`, [
    el('p', { class: 'ayuda', text: 'Las mediciones anteriores se conservan amarradas a las baterías que salen. Las nuevas parten con su propia línea base en la primera medición.' }),
    el('p', { class: 'banda acento', text: 'El momento del cambio ordena todo lo demás: una lectura anterior queda con el banco que sale y una posterior, con el que entra. Lo normal es medir en la mañana y cambiar en la tarde: por eso va con hora. Si la medición que motivó el cambio todavía no está cargada, cárgala antes con su fecha y hora reales.' }),
    el('div', { class: 'bat-3col' }, [campo('Fecha y hora del cambio', fecha, AYUDA), campo('Motivo', motivo), campo('Las que salen', destino)]),
    el('h3', { text: 'Baterías que entran', style: 'margin-top:14px' }), fu.nodo,
    campo('Código de la primera', tag0, 'Las demás siguen la numeración'), previa,
    campo('Números de serie', series), btn
  ], { completo: true });
}

function nuevoEvento(sis) {
  const fecha = el('input', { type: 'date', value: hoyISO() });
  const tipos = { ...EVENTOS }; delete tipos.reemplazo;
  const tipo = selectDe(tipos, 'mantencion');
  const desc = el('textarea', { rows: 3, placeholder: 'Ej.: limpieza y reapriete de bornes; alarma de batería baja en el UPS; corte de red de 40 min…' });
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Guardar', onclick: async () => {
    if (!desc.value.trim()) return toast('Escribe qué pasó', true);
    btn.disabled = true;
    const r = await q('eventos').insert({ sistema_id: sis.id, fecha: fecha.value || hoyISO(), tipo: tipo.value, descripcion: desc.value.trim() });
    if (r.error) { btn.disabled = false; return toast(r.error.message, true); }
    cerrarModal(); toast('Evento guardado'); abrirSistema(sis.id);
  } });
  modal(`Evento · ${sis.tag}`, [el('div', { class: 'bat-2col' }, [campo('Fecha', fecha), campo('Tipo', tipo)]), campo('Descripción', desc), btn]);
}

/* ===================================================================
   10 · IMPORTAR CSV
   =================================================================== */
async function vistaImportar(c) {
  if (!acceso.editar) { c.append(el('p', { class: 'banda warn', text: 'Tu cuenta puede ver las baterías, pero no cargar mediciones.' })); return; }
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando equipos…' })]);
  c.append(zona);
  let sistemas;
  try { sistemas = (await traerSistemas()).filter(s => s.activo !== false && s.bancos.length); }
  catch (e) { poner(zona, el('p', { class: 'error', text: e.message })); return; }

  const entrada = el('input', { type: 'file', accept: '.csv,text/csv', multiple: true, hidden: true });
  const caja = el('div', { class: 'bat-drop', tabindex: 0 }, [
    el('b', { text: 'Arrastra aquí los CSV del tester' }),
    el('span', { text: 'o toca para elegirlos. Son los que exporta el Fluke Battery Management (Export → CSV). Puedes subir varios a la vez.' })
  ]);
  caja.addEventListener('click', () => entrada.click());
  caja.addEventListener('dragover', e => { e.preventDefault(); caja.classList.add('sobre'); });
  caja.addEventListener('dragleave', () => caja.classList.remove('sobre'));
  caja.addEventListener('drop', e => { e.preventDefault(); caja.classList.remove('sobre'); recibir([...e.dataTransfer.files]); });
  entrada.addEventListener('change', () => { recibir([...entrada.files]); entrada.value = ''; });

  const lista = el('div');
  const para = st.importarPara; st.importarPara = null;
  const vuelta = para ? (sistemas.find(s => s.id === para) || null) : null;

  poner(zona,
    vuelta ? el('div', { class: 'fila seccion' }, [
      el('button', { class: 'btn chico', text: `← Volver a ${vuelta.tag}`, onclick: () => abrirSistema(vuelta.id) })
    ]) : null,
    el('p', { class: 'ayuda seccion', text: 'Cada archivo se asigna a un equipo y cada lectura a su posición en el banco. El CSV original se guarda sin cambios, con su huella SHA-256, como respaldo. Puedes soltar acá los CSV de varios equipos a la vez.' }),
    !sistemas.length ? el('p', { class: 'banda warn', html: 'Primero crea el equipo y su banco en <b>Baterías → Equipos</b>.' }) : null,
    caja, entrada, lista);

  async function recibir(archivos) {
    for (const file of archivos) {
      if (!/\.csv$/i.test(file.name)) { toast(`${file.name}: no es un CSV`, true); continue; }
      const tarjeta = el('div', { class: 'bat-import' }, [el('p', { class: 'cargando', text: `Leyendo ${file.name}…` })]);
      lista.prepend(tarjeta);
      try {
        const buf = await file.arrayBuffer();
        const texto = new TextDecoder('utf-8').decode(buf);
        const datos = leerCSVFluke(texto);
        const sha = await sha256Hex(buf);
        const { data: dup } = await q('archivos').select('id, sesion:sesiones(id, fecha, anulada, banco:bancos(nombre, sistema:sistemas(tag)))').eq('sha256', sha);
        const vigente = (dup || []).find(d => d.sesion && !d.sesion.anulada);
        pintarImport(tarjeta, { file, buf, datos, sha, vigente }, sistemas, para);
      } catch (e) {
        poner(tarjeta, el('p', { class: 'error', text: `${file.name}: ${e.message}` }));
      }
    }
  }
}

function pintarImport(tarjeta, x, sistemas, para) {
  const { file, datos, sha, vigente } = x;
  const pf = datos.resumenPerfil;
  const lect = datos.lecturas;
  const med0 = mediana(lect.map(l => l.r_mohm));
  const rMed = mediana(lect.map(l => l.r_mohm).filter(r => r <= 3 * med0));

  if (vigente) {
    poner(tarjeta, el('div', { class: 'fila entre' }, [
      el('div', {}, [el('b', { text: file.name }),
        el('p', { class: 'banda warn', text: `Este mismo archivo ya está cargado en ${vigente.sesion.banco?.sistema?.tag || ''} · ${vigente.sesion.banco?.nombre || ''} (${fFechaHora(vigente.sesion.fecha)}).` })]),
      el('button', { class: 'btn chico', text: 'Ver esa medición', onclick: () => abrirSesion(vigente.sesion.id) })
    ]));
    return;
  }

  // ---- equipo y banco
  const selSis = el('select');
  selSis.append(el('option', { value: '', text: '— elegir equipo —' }));
  for (const s of sistemas) for (const b of s.bancos)
    selSis.append(el('option', { value: b.id, text: `${s.tag} · ${s.nombre} · ${b.nombre} (${banco.qty(b)} bat.)` }));
  // sugerencia: si se vino desde la ficha de un equipo, o por nombre del archivo
  const pre = para ? sistemas.find(s => s.id === para) : null;
  const sug = pre || sistemas.find(s => {
    const n = file.name.toLowerCase();
    return [s.tag, s.nombre, s.ubicacion].filter(Boolean).some(t => t.length > 3 && n.includes(t.toLowerCase().split(/\s+/).pop()));
  });
  if (sug?.bancos?.length) selSis.value = String(sug.bancos[0].id);

  // ---- datos de la sesión
  const primera = lect.find(l => l.hora)?.hora;
  const fecha = el('input', { type: 'datetime-local', value: (primera || pf.creado || '').replace(' ', 'T').slice(0, 16) });
  const cond = selectDe(Object.fromEntries(Object.entries(CONDICIONES).map(([k, v]) => [k, v[0]])), '', '— elegir (obligatorio) —');
  const condAyuda = el('small', { class: 'ayuda' });
  cond.addEventListener('change', () => { condAyuda.textContent = CONDICIONES[cond.value]?.[1] || ''; });
  const tecnico = el('input', { value: S.usuario?.nombre || '' });
  const instrumento = el('input', { value: INSTRUMENTO_POR_DEFECTO, placeholder: 'Con qué se midió' });
  const tamb = numInput('', { placeholder: '°C' });
  const vbanco = numInput('', { placeholder: 'V en la entrada DC del inversor' });
  const icarga = numInput('', { placeholder: 'A de salida del UPS' });
  const iflot = numInput('', { placeholder: 'A por las baterías (pinza DC)' });
  const obs = el('textarea', { rows: 2, placeholder: 'Estado visual, bornes, ventilación, alarmas…' });
  const fotos = selectorFotos();

  // ---- asignación lectura → posición
  const mapa = el('div');
  const desfase = numInput(1, { inputmode: 'numeric', style: 'max-width:80px' });
  const invertir = el('input', { type: 'checkbox' });
  let filasMapa = [];

  const avisosZona = el('div');
  function bancoSel() {
    for (const s of sistemas) for (const b of s.bancos) if (String(b.id) === selSis.value) return { s, b };
    return null;
  }
  function armarMapa() {
    const sel = bancoSel();
    const av = [...datos.avisos];
    if (!sel) { poner(mapa, el('p', { class: 'ayuda', text: 'Elige el equipo para asignar las lecturas a sus posiciones.' })); poner(avisosZona); return; }
    const { b } = sel;
    const n = banco.qty(b);
    if (lect.length !== n) av.push(`El archivo trae ${lect.length} lecturas y el banco tiene ${n} posiciones. Revisa la asignación.`);
    if (pf.capacidadAh && b.ah_unidad && Math.abs(pf.capacidadAh - b.ah_unidad) > 0.5)
      av.push(`En el tester quedó configurado ${pf.capacidadAh} Ah y el banco es de ${n1(b.ah_unidad)} Ah por batería. ¿Es el equipo correcto?`);
    if (/unnamed/i.test(pf.sitio)) av.push('En el tester no se configuró el sitio ("Unnamed site"): confirma bien a qué equipo pertenece.');
    poner(avisosZona, av.map(t => el('p', { class: 'banda warn', text: t })));

    const ini = Math.max(1, Math.round(aNum(desfase.value) || 1));
    const ordenes = lect.map((_, i) => invertir.checked ? ini + (lect.length - 1 - i) : ini + i);
    filasMapa = lect.map((l, i) => {
      const sel2 = el('select');
      sel2.append(el('option', { value: '', text: '— no asignar —' }));
      for (const p of b.posiciones) sel2.append(el('option', { value: p.id, text: `${p.orden} · ${p.tag}`, selected: p.orden === ordenes[i] || null }));
      const sospechosa = rMed && l.r_mohm > rMed * 3 && lect.length >= 3;
      const desc = el('input', { type: 'checkbox', checked: null });
      const motivo = el('input', { placeholder: 'motivo', value: sospechosa ? 'Mal contacto: se re-midió' : '', style: 'max-width:200px' });
      return { l, sel: sel2, desc, motivo, sospechosa };
    });
    poner(mapa, tabla(['Lectura del tester', 'mΩ', 'V', '°C', 'Hora', 'Va a la posición', 'Descartar', ''], filasMapa.map(f => [
      f.l.csv_id, el('span', { class: f.sospechosa ? 'bat-malo' : '' , text: nD(f.l.r_mohm, 2) }), nD(f.l.vdc, 2), n1(f.l.temp_c),
      (f.l.hora || '').slice(11, 19), f.sel, f.desc,
      el('span', { class: 'fila', style: 'gap:6px' }, [
        f.sospechosa ? el('span', { class: 'pill bad', title: 'Más de 3 veces la mediana del resto. Si en terreno se volvió a medir, descártala; si no, vuelve a medir esa batería.', text: `${Math.round(f.l.r_mohm / rMed)}× la mediana` }) : null,
        f.motivo])
    ])));
  }
  selSis.addEventListener('change', armarMapa);
  desfase.addEventListener('input', armarMapa);
  invertir.addEventListener('change', armarMapa);

  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:14px', text: 'Guardar medición', onclick: guardar });
  poner(tarjeta,
    el('div', { class: 'fila entre' }, [el('div', {}, [el('b', { text: file.name }), el('small', { class: 'bat-sub', text: `SHA-256 ${sha.slice(0, 16)}…  ·  ${file.size} bytes` })]),
      el('button', { class: 'btn chico', text: 'Quitar', onclick: () => tarjeta.remove() })]),
    el('div', { class: 'bat-datos chico' }, [
      ['Sitio en el tester', pf.sitio], ['Equipo en el tester', `${pf.equipo} · ID ${pf.equipoId}`], ['Cantidad', pf.cantidad],
      ['Tipo', pf.tipo || '—'], ['Capacidad', pf.capacidadAh ? `${pf.capacidadAh} Ah` : '—'], ['Creado', pf.creado]
    ].map(([k, v]) => el('div', {}, [el('small', { text: k }), el('b', { text: String(v ?? '—') })]))),
    campo('¿De qué equipo es?', selSis),
    avisosZona,
    el('div', { class: 'fila', style: 'margin:8px 0' }, [el('span', { text: 'La primera lectura es la posición' }), desfase,
      el('label', { class: 'fila', style: 'margin:0' }, [invertir, el('span', { text: 'Se midió en orden inverso' })])]),
    mapa,
    el('h3', { text: 'Condición de la medición', style: 'margin-top:18px' }),
    el('div', { class: 'bat-2col' }, [campo('Fecha y hora', fecha), el('label', { text: 'Condición del banco *' }, [cond, condAyuda])]),
    el('div', { class: 'bat-2col' }, [campo('Técnico', tecnico), campo('Temperatura ambiente (°C)', tamb)]),
    el('details', { class: 'bat-det' }, [el('summary', { text: 'Voltaje total y corrientes (opcional)' }),
      el('div', { class: 'bat-3col' }, [campo('Voltaje del banco (V)', vbanco), campo('Corriente de la carga (A)', icarga), campo('Corriente de flotación (A)', iflot)]),
      el('p', { class: 'ayuda', text: 'La corriente de la carga sirve para estimar la autonomía. La de flotación, si sube con el tiempo, suele anunciar una batería que está fallando.' })]),
    campo('Observaciones', obs),
    el('h3', { text: 'Fotos (hasta 4)', style: 'margin-top:14px' }), fotos.nodo,
    btn);
  armarMapa();

  async function guardar() {
    const sel = bancoSel();
    if (!sel) return toast('Elige a qué equipo pertenece', true);
    if (!cond.value) return toast('Indica la condición del banco: sin eso los voltajes no se pueden comparar', true);
    const asign = filasMapa.map(f => ({ ...f.l, posicion_id: f.sel.value ? Number(f.sel.value) : null, descartada: f.desc.checked, motivo: f.desc.checked ? (f.motivo.value.trim() || 'Descartada') : null }));
    const usadas = asign.filter(a => a.posicion_id && !a.descartada).map(a => a.posicion_id);
    if (new Set(usadas).size !== usadas.length) return toast('Hay dos lecturas válidas en la misma posición: descarta una', true);
    const sinPos = asign.filter(a => !a.posicion_id);
    if (sinPos.length && !confirm(`${sinPos.length} lectura(s) quedan sin posición y no se guardan (el CSV completo igual queda respaldado). ¿Seguir?`)) return;
    const fechaISO = fecha.value ? new Date(fecha.value).toISOString() : horaTesterAISO(primera) || new Date().toISOString();

    btn.disabled = true; btn.textContent = 'Guardando…';
    let sesionId = null;
    try {
      const rs = await q('sesiones').insert({
        banco_id: sel.b.id, fecha: fechaISO, tipo: 'resistencia', condicion: cond.value, origen: 'csv',
        instrumento: instrumento.value.trim() || null,
        tecnico: tecnico.value.trim() || null, temp_ambiente: aNum(tamb.value), v_banco: aNum(vbanco.value),
        i_carga: aNum(icarga.value), i_flotacion: aNum(iflot.value), observaciones: obs.value.trim() || null,
        tablas_extra: Object.keys(datos.extra).length ? datos.extra : null
      }).select('id').single();
      if (rs.error) throw rs.error;
      sesionId = rs.data.id;

      // 1) el CSV tal cual, como respaldo
      const ruta = `${sel.s.id}/${sesionId}/csv/${sha.slice(0, 12)}_${nombreSeguro(file.name)}`;
      const up = await sb.storage.from(BUCKET).upload(ruta, new Blob([x.buf], { type: 'text/csv' }), { contentType: 'text/csv', upsert: false });
      if (up.error) throw up.error;
      const ra = await q('archivos').insert({ sesion_id: sesionId, nombre: file.name, storage_path: ruta, sha256: sha, bytes: file.size, perfil: datos.perfil });
      if (ra.error) throw ra.error;

      // 2) las lecturas asignadas
      const filas = asign.filter(a => a.posicion_id).map(a => ({
        sesion_id: sesionId, posicion_id: a.posicion_id, csv_id: a.csv_id, r_mohm: a.r_mohm, vdc: a.vdc, temp_c: a.temp_c,
        medido_en: horaTesterAISO(a.hora), descartada: a.descartada, motivo: a.motivo
      }));
      if (filas.length) { const rl = await q('lecturas').insert(filas); if (rl.error) throw rl.error; }

      // 3) fotos
      await subirFotos(sel.s.id, sesionId, fotos.leer());
      toast('Medición guardada');
      abrirSesion(sesionId);
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Guardar medición';
      if (sesionId) await q('sesiones').update({ anulada: true, anulada_motivo: 'Error al guardar: ' + e.message }).eq('id', sesionId);
      toast('No se pudo guardar: ' + e.message, true);
    }
  }
}

function selectorFotos(max = FOTOS_MAX) {
  const blobs = [];
  const prev = el('div', { class: 'bat-fotos' });
  const inp = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const cam = el('input', { type: 'file', accept: 'image/*', hidden: true });
  cam.setAttribute('capture', 'environment');   // en el celular abre la cámara directo
  const pintar = () => poner(prev, blobs.map((b, i) => el('div', { class: 'bat-foto' }, [
    el('img', { src: URL.createObjectURL(b), alt: '' }),
    el('button', { class: 'icono', type: 'button', text: '✕', onclick: () => { blobs.splice(i, 1); pintar(); } })
  ])));
  const alElegir = async e => {
    const origen = e.target;
    for (const f of [...origen.files]) {
      if (blobs.length >= max) { toast(`Máximo ${max} fotos`, true); break; }
      try { blobs.push(await DB.comprimirFoto(f)); } catch { toast('No se pudo leer ' + f.name, true); }
    }
    origen.value = ''; pintar();
  };
  inp.addEventListener('change', alElegir);
  cam.addEventListener('change', alElegir);
  return {
    nodo: el('div', {}, [prev, el('div', { class: 'fila' }, [
      el('button', { class: 'btn chico', type: 'button', text: 'Tomar foto', onclick: () => cam.click() }),
      el('button', { class: 'btn chico', type: 'button', text: 'Elegir de la galería', onclick: () => inp.click() })
    ]), inp, cam]),
    leer: () => blobs
  };
}

/* Respaldo de una medición que no viene del tester: el informe en PDF, el
   correo donde la mandaron, la foto de la planilla de papel. Va a la misma
   tabla append-only que el CSV, así que una vez subido no se puede cambiar. */
const EVID_MAX_MB = 8;
function selectorEvidencia() {
  let file = null, esCSV = false;
  const desc = el('input', { placeholder: 'Ej.: informe de estado SAAM-EB1, correo del 12-01-2025…' });
  const nombre = el('p', { class: 'ayuda' });
  const inp = el('input', { type: 'file', accept: '.pdf,application/pdf,image/*,.csv,text/csv', hidden: true });
  const quitar = el('button', { class: 'btn chico', type: 'button', text: 'Quitar', hidden: true,
    onclick: () => { file = null; inp.value = ''; pintar(); } });
  const pintar = () => {
    quitar.hidden = !file;
    nombre.className = file ? 'banda ok' : 'ayuda';
    nombre.textContent = file
      ? `${file.name} · ${(file.size / 1048576).toLocaleString('es-CL', { maximumFractionDigits: 2 })} MB`
        + (esCSV ? ' · CSV del tester: se guarda como el archivo original de la medición' : '')
      : 'Sin archivo. Es opcional, pero deja la medición respaldada por si alguien la cuestiona después. Vale el PDF de un informe, un correo escaneado, una foto de la planilla o el CSV del tester.';
  };
  inp.addEventListener('change', async () => {
    const f = inp.files[0];
    if (!f) return;
    if (f.size > EVID_MAX_MB * 1048576) { inp.value = ''; return toast(`El archivo pesa más de ${EVID_MAX_MB} MB. Comprímelo antes de subirlo.`, true); }
    // Un CSV del tester no es "evidencia": es el archivo original de la
    // medición. Se guarda como tal para que quede con su huella y se pueda
    // volver a leer. Se valida antes de aceptarlo.
    esCSV = false;
    if (/\.csv$/i.test(f.name)) {
      try {
        leerCSVFluke(await f.text());
        esCSV = true;
      } catch (e) { inp.value = ''; return toast('Ese CSV no se pudo leer como exportación del Fluke: ' + e.message, true); }
      file = f; pintar(); return;
    }
    // las fotos se recomprimen; el PDF se sube tal cual para no romper la huella
    if (/^image\//.test(f.type)) {
      try { const b = await DB.comprimirFoto(f); file = new File([b], nombreSeguro(f.name).replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }); }
      catch { file = f; }
    } else file = f;
    pintar();
  });
  pintar();
  return {
    nodo: el('div', {}, [
      el('div', { class: 'fila' }, [
        el('button', { class: 'btn chico', type: 'button', text: 'Elegir archivo (PDF o imagen)', onclick: () => inp.click() }),
        quitar
      ]), nombre, inp,
      campo('¿Qué es?', desc)
    ]),
    leer: () => file ? { file, descripcion: desc.value.trim() || null, tipo: esCSV ? 'csv' : 'evidencia' } : null
  };
}

async function subirEvidencia(sistemaId, sesionId, ev) {
  if (!ev) return;
  try {
    const buf = await ev.file.arrayBuffer();
    const sha = await sha256Hex(buf);
    const carpeta = ev.tipo === 'csv' ? 'csv' : 'evidencia';
    const ruta = `${sistemaId}/${sesionId}/${carpeta}/${sha.slice(0, 12)}_${nombreSeguro(ev.file.name)}`;
    const up = await sb.storage.from(BUCKET).upload(ruta, ev.file,
      { contentType: ev.tipo === 'csv' ? 'text/csv' : (ev.file.type || 'application/octet-stream'), upsert: false });
    if (up.error) throw up.error;
    const r = await q('archivos').insert({ sesion_id: sesionId, nombre: ev.file.name, storage_path: ruta,
      sha256: sha, bytes: ev.file.size, tipo: ev.tipo || 'evidencia', descripcion: ev.descripcion });
    if (r.error) throw r.error;
  } catch (e) {
    toast('La medición se guardó, pero el respaldo no se pudo subir: ' + e.message, true);
  }
}

async function subirFotos(sistemaId, sesionId, blobs, desde = 0) {
  for (let i = 0; i < blobs.length; i++) {
    const ruta = `${sistemaId}/${sesionId}/fotos/${Date.now()}_${desde + i + 1}.jpg`;
    const up = await sb.storage.from(BUCKET).upload(ruta, blobs[i], { contentType: 'image/jpeg' });
    if (up.error) { toast('Una foto no se pudo subir: ' + up.error.message, true); continue; }
    await q('fotos').insert({ sesion_id: sesionId, storage_path: ruta, orden: desde + i + 1, bytes: blobs[i].size });
  }
}

/* Medición a mano: cuando no hay CSV (multímetro, otro tester). */
function medicionManual(sis) {
  const selB = el('select');
  for (const b of sis.bancos) selB.append(el('option', { value: b.id, text: `${b.nombre} (${banco.qty(b)} bat.)` }));
  const fecha = el('input', { type: 'datetime-local', value: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) });
  const cond = selectDe(Object.fromEntries(Object.entries(CONDICIONES).map(([k, v]) => [k, v[0]])), '', '— elegir —');
  const tecnico = el('input', { value: S.usuario?.nombre || '' });
  const instrumento = el('input', { value: INSTRUMENTO_POR_DEFECTO, placeholder: 'Con qué se midió' });
  const obs = el('textarea', { rows: 2 });
  const vbanco = numInput('');
  const fotos = selectorFotos();
  const evid = selectorEvidencia();
  const zona = el('div');
  let campos = [];
  const armar = async () => {
    const b = sis.bancos.find(x => String(x.id) === selB.value);
    campos = b.posiciones.map(p => ({ p, r: numInput('', { placeholder: 'mΩ' }), v: numInput('', { placeholder: 'V' }), t: numInput('', { placeholder: '°C' }) }));
    poner(zona, el('p', { class: 'cargando', text: 'Viendo qué batería hay en cada posición…' }));
    let actual = new Map();
    try {
      const inst = await traerInstalaciones(b.posiciones.map(p => p.id));
      actual = new Map(inst.filter(i => !i.hasta).map(i => [i.posicion_id, i.unidad]));
    } catch { /* si falla, igual se puede escribir sin ver la batería */ }
    poner(zona, tabla(['Pos.', 'TAG', 'Batería', 'mΩ', 'V', '°C'], campos.map(c => {
      const u = actual.get(c.p.id);
      return [String(c.p.orden), c.p.tag,
        u ? el('button', { class: 'btn-bat', type: 'button', title: 'Abrir esa batería', onclick: () => abrirUnidad(u.id) },
            [el('b', { text: u.tag }), u.n_serie ? el('small', { text: u.n_serie }) : null])
          : el('small', { class: 'ayuda', text: 'sin batería instalada' }),
        c.r, c.v, c.t];
    })));
  };
  selB.addEventListener('change', armar); armar();
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:14px', text: 'Guardar medición', onclick: async () => {
    if (!cond.value) return toast('Indica la condición del banco', true);
    const filas = campos.map(c => ({ posicion_id: c.p.id, r_mohm: aNum(c.r.value), vdc: aNum(c.v.value), temp_c: aNum(c.t.value) }))
      .filter(f => f.r_mohm !== null || f.vdc !== null);
    if (!filas.length) return toast('No hay lecturas', true);
    btn.disabled = true;
    const rs = await q('sesiones').insert({ banco_id: Number(selB.value), fecha: new Date(fecha.value).toISOString(), tipo: 'resistencia',
      condicion: cond.value, origen: 'manual', tecnico: tecnico.value.trim() || null,
      instrumento: instrumento.value.trim() || null, v_banco: aNum(vbanco.value), observaciones: obs.value.trim() || null })
      .select('id').single();
    if (rs.error) { btn.disabled = false; return toast(rs.error.message, true); }
    const rl = await q('lecturas').insert(filas.map(f => ({ ...f, sesion_id: rs.data.id })));
    if (rl.error) { btn.disabled = false; return toast(rl.error.message, true); }
    await subirEvidencia(sis.id, rs.data.id, evid.leer());
    await subirFotos(sis.id, rs.data.id, fotos.leer());
    cerrarModal(); toast('Medición guardada'); abrirSesion(rs.data.id);
  } });
  modal(`Medición a mano · ${sis.tag}`, [
    el('p', { class: 'ayuda', text: 'Para mediciones sin CSV: las de papel, las viejas o las de otro instrumento. Pon la fecha en que se hizo la medición, no la de hoy: los informes y las tendencias la usan tal cual.' }),
    el('div', { class: 'bat-2col' }, [campo('Banco', selB), campo('Fecha y hora de la medición', fecha)]),
    el('div', { class: 'bat-3col' }, [campo('Condición *', cond), campo('Técnico', tecnico),
      campo('Instrumento', instrumento, 'Con qué se midió. Si la lectura viene de un informe viejo de otro equipo, cámbialo.')]),
    el('div', { class: 'bat-2col' }, [campo('Voltaje del banco (V)', vbanco)]),
    zona, campo('Observaciones', obs),
    el('h3', { text: 'Respaldo de dónde salió esta medición' }), evid.nodo,
    el('h3', { text: 'Fotos' }), fotos.nodo, btn
  ], { completo: true });
}

/* ===================================================================
   11 · DETALLE DE UNA MEDICIÓN
   =================================================================== */
async function cargarContextoSesion(id) {
  const { data: ses, error } = await q('sesiones')
    .select('*, lecturas(*), archivos(*), fotos(*), banco:bancos(*, posiciones(id, orden, cadena, lugar, tag), sistema:sistemas(*))')
    .eq('id', id).single();
  if (error) throw error;
  const b = ses.banco; b.posiciones.sort((x, y) => x.orden - y.orden);
  const sis = b.sistema;
  const todas = await traerSesiones([b.id]);
  const inst = await traerInstalaciones(b.posiciones.map(p => p.id));
  const an = analizarConHistoria(ses, b, todas);
  const previas = todas.filter(s => !s.anulada && s.tipo === 'resistencia' && new Date(s.fecha) < new Date(ses.fecha));
  const anterior = previas[previas.length - 1] || null;
  const anAnt = anterior ? analizarConHistoria(anterior, b, todas) : null;
  const unidades = new Map(inst.map(i => [i.unidad?.id, i.unidad]).filter(([k]) => k));
  return { ses, b, sis, todas, inst, an, anterior, anAnt, unidades };
}

async function vistaSesion(c) {
  const id = st.sesionId;
  if (!id) { ir('bat_estado'); return; }
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando la medición…' })]);
  c.append(zona);
  let ctx;
  try { ctx = await cargarContextoSesion(id); }
  catch (e) { poner(zona, el('p', { class: 'error', text: 'No se pudo cargar: ' + e.message })); return; }
  const { ses, b, sis, an, anterior, anAnt, unidades } = ctx;
  st.sistemaId = sis.id;
  $('#titulo-vista').textContent = `${sis.tag} · Medición del ${fFecha(ses.fecha)}`;
  $('#subtitulo-vista').textContent = b.nombre;

  const r = an.resumen;
  const urlFotos = await Promise.all((ses.fotos || []).sort((x, y) => x.orden - y.orden).map(async f => {
    const { data } = await sb.storage.from(BUCKET).createSignedUrl(f.storage_path, 900);
    return { url: data?.signedUrl, id: f.id, storage_path: f.storage_path };
  }));

  // la comparación con la medición anterior sigue a la batería, no al lugar
  const filaAnt = new Map((anAnt?.filas || []).filter(f => f.unidad_id).map(f => [f.unidad_id, f]));
  const filas = an.filas.map(f => {
    const pa = f.unidad_id ? filaAnt.get(f.unidad_id) : null;
    const u = unidades.get(f.unidad_id);
    const delta = pa && Number.isFinite(pa.r_mohm) && Number.isFinite(f.r_mohm) && pa.estado !== 'revisar' ? f.r_mohm / pa.r_mohm - 1 : null;
    return [
      el('b', { text: f.orden ?? '?' }), f.tag || '—', u?.n_serie || '—', f.csv_id || '—',
      el('span', { class: f.estado === 'revisar' ? 'bat-malo' : '', text: nD(f.r_mohm, 2) }),
      f.estado === 'revisar' ? `${Math.round(f.r_mohm / r.rMed)}×` : pctTxt(f.dev_banco),
      f.estado === 'revisar' ? '—' : f.incr_base === null ? (f.base_r === null && !f.descartada ? el('small', { class: 'ayuda', text: 'línea base' }) : '—') : pctTxt(f.incr_base),
      f.estado === 'revisar' ? '—'
        : delta !== null ? pctTxt(delta)
        : anterior ? el('small', { class: 'ayuda', text: 'no estaba' }) : '—',
      nD(f.vdc, 2), n1(f.temp_c),
      el('span', { title: f.motivos.join('\n') }, [pill(f.estado), notaCorta(f) ? el('small', { class: 'bat-sub', text: notaCorta(f) }) : null])
    ];
  });

  const conclusiones = el('textarea', { rows: 4, value: ses.conclusiones || '', placeholder: 'Conclusión y recomendación para el informe. Ej.: Banco en buen estado; repetir medición de la posición 1 por mal contacto.' });
  const sugerencia = sugerirConclusion(ctx);

  const acciones = el('div', { class: 'fila seccion' }, [
    el('button', { class: 'btn chico', text: '← Equipo', onclick: () => abrirSistema(sis.id) }),
    el('button', { class: 'btn chico primario', text: 'Informe PDF', onclick: () => informeSesion(ctx, urlFotos, conclusiones.value) }),
    ...(ses.archivos || []).map(a => el('button', { class: 'btn chico',
      text: a.tipo === 'evidencia' ? (a.descripcion ? `Respaldo: ${a.descripcion}` : 'Respaldo adjunto') : 'CSV original',
      title: `${a.nombre} · SHA-256 ${a.sha256}`, onclick: async () => {
      const { data, error } = await sb.storage.from(BUCKET).download(a.storage_path);
      if (error) return toast(error.message, true);
      A.descargar(data, a.nombre);
    } })),
    acceso.editar && !ses.anulada ? el('button', { class: 'btn chico', text: 'Editar datos', onclick: () => editarSesion(ctx) }) : null,
    acceso.editar && !ses.anulada ? el('button', { class: 'btn chico', text: 'Adjuntar respaldo', onclick: () => adjuntarRespaldo(ctx) }) : null,
    acceso.editar && !ses.anulada ? el('button', { class: 'btn chico', text: 'Corregir asignación', onclick: () => corregirAsignacion(ctx) }) : null,
    acceso.editar && !ses.anulada ? el('button', { class: 'btn chico peligro', text: 'Anular', onclick: () => anularSesion(ctx) }) : null
  ]);

  const fotosZona = el('div', { class: 'bat-fotos' }, urlFotos.map((f, i) => el('div', { class: 'bat-foto' }, [
    el('img', { src: f.url, alt: 'Foto de la medición', onclick: () => A.abrirVisorFoto(urlFotos, i) }),
    acceso.editar ? el('button', { class: 'icono', type: 'button', text: '✕', title: 'Quitar la foto', onclick: async () => {
      if (!confirm('¿Quitar esta foto?')) return;
      await sb.storage.from(BUCKET).remove([f.storage_path]).catch(() => {});
      await q('fotos').delete().eq('id', f.id);
      render();
    } }) : null
  ])));
  const masFotos = acceso.editar && urlFotos.length < FOTOS_MAX ? selectorFotos(FOTOS_MAX - urlFotos.length) : null;

  poner(zona,
    acciones,
    ses.anulada ? el('p', { class: 'banda bad', text: `Medición anulada: ${ses.anulada_motivo || 'sin motivo'}. No entra en el análisis.` }) : null,
    el('div', { class: 'bat-datos seccion' }, [
      ['Equipo', `${sis.tag} · ${sis.nombre}`], ['Banco', `${b.nombre} · ${descripcionBanco(b)}`], ['Fecha', fFechaHora(ses.fecha)],
      ['Condición', CONDICIONES[ses.condicion]?.[0]], ['Técnico', ses.tecnico], ['Origen', ses.origen === 'csv' ? 'CSV del tester' : 'Manual'],
      ['T. ambiente', ses.temp_ambiente !== null ? `${n1(ses.temp_ambiente)} °C` : null], ['V del banco', ses.v_banco !== null ? `${n1(ses.v_banco)} V` : null],
      ['I de la carga', ses.i_carga !== null ? `${n1(ses.i_carga)} A` : null], ['I de flotación', ses.i_flotacion !== null ? `${n1(ses.i_flotacion)} A` : null]
    ].filter(([, v]) => v).map(([k, v]) => el('div', {}, [el('small', { text: k }), el('b', { text: v })]))),
    el('div', { class: 'kpis seccion' }, [
      kpi(ESTADO_TXT[r.estado], 'estado del banco', GRAVEDAD[r.estado] >= 2 ? 'alerta' : r.estado === 'aviso' ? 'aviso' : ''),
      kpi(`${nD(r.rMed, 2)} mΩ`, 'resistencia mediana'),
      kpi(r.cv === null ? '—' : `${Math.round(r.cv * 100)} %`, 'dispersión entre baterías', r.cv > 0.25 ? 'aviso' : ''),
      kpi(`${nD(r.vMin, 2)}–${nD(r.vMax, 2)} V`, 'rango de voltaje'),
      ...Object.entries(r.vCadenas).map(([cad, v]) => kpi(`${nD(v, 2)} V`, b.n_paralelo > 1 ? `suma cadena ${cad}` : 'suma de la cadena'))
    ]),
    el('div', { class: 'bat-dibujo-caja seccion' }, [dibujoBanco(b, an)]),
    el('section', { class: 'seccion' }, [
      el('h2', { text: 'Lecturas' }),
      el('p', { class: 'ayuda', text: `Δ banco: contra la mediana de esta medición. Δ base: contra la primera medición de esa batería${Number(b.r_ref_mohm) > 0 ? ' (o la referencia del fabricante, ' + n1(b.r_ref_mohm) + ' mΩ)' : ''}. Δ anterior: contra ${anterior ? 'la medición del ' + fFecha(anterior.fecha) : 'la medición anterior (no hay)'}. Vigilar desde +${b.umbral_aviso_pct} %, reemplazar desde +${b.umbral_falla_pct} %.` }),
      tabla(['Pos.', 'TAG', 'Batería', 'Lect.', 'mΩ', 'Δ banco', 'Δ base', 'Δ anterior', 'V', '°C', 'Estado'], filas, { etiquetas: true })
    ]),
    ses.observaciones ? el('section', { class: 'seccion' }, [el('h2', { text: 'Observaciones' }), el('p', { text: ses.observaciones })]) : null,
    el('section', { class: 'seccion' }, [
      el('h2', { text: 'Conclusión' }),
      sugerencia ? el('p', { class: 'banda acento', text: 'Sugerencia: ' + sugerencia }) : null,
      conclusiones,
      acceso.editar ? el('div', { class: 'fila', style: 'margin-top:8px' }, [
        sugerencia ? el('button', { class: 'btn chico', text: 'Usar la sugerencia', onclick: () => { conclusiones.value = sugerencia; } }) : null,
        el('button', { class: 'btn chico guardar', text: 'Guardar conclusión', onclick: async () => {
          const rr = await q('sesiones').update({ conclusiones: conclusiones.value.trim() || null }).eq('id', ses.id);
          if (rr.error) return toast(rr.error.message, true);
          toast('Conclusión guardada');
        } })
      ]) : null
    ]),
    el('section', { class: 'seccion' }, [el('h2', { text: 'Fotos' }),
      urlFotos.length ? fotosZona : el('p', { class: 'ayuda', text: 'Sin fotos.' }),
      masFotos ? el('div', { style: 'margin-top:8px' }, [masFotos.nodo,
        el('button', { class: 'btn chico guardar', style: 'margin-top:6px', text: 'Subir fotos', onclick: async () => {
          const bl = masFotos.leer(); if (!bl.length) return toast('Elige fotos primero', true);
          await subirFotos(sis.id, ses.id, bl, urlFotos.length); toast('Fotos subidas'); render();
        } })]) : null]),
    ses.tablas_extra ? el('section', { class: 'seccion' }, [el('h2', { text: 'Otras tablas del tester' }),
      ...Object.values(ses.tablas_extra).map(t => el('div', {}, [el('h3', { text: t.nombre }),
        tabla(t.cols, t.filas.map(f => t.cols.map(k => f[k])))]))]) : null,
    (ses.archivos || []).length ? el('p', { class: 'ayuda', text: (ses.archivos || []).map(a =>
      `${a.tipo === 'evidencia' ? 'Respaldo adjunto' : 'CSV del tester'}: ${a.nombre}`
      + (a.descripcion ? ` (${a.descripcion})` : '')
      + ` · SHA-256 ${a.sha256} · subido ${fFechaHora(a.subido_en)}`).join('\n') }) : null
  );
}

function sugerirConclusion({ an, b, ses, anterior }) {
  const f = an.filas;
  const pos = est => f.filter(x => x.estado === est).map(x => x.orden).join(', ');
  const partes = [];
  const r = an.resumen;
  if (ses.condicion === 'desconocida') partes.push('No se registró la condición del banco, por lo que los voltajes no son comparables con otras mediciones.');
  if (r.cuenta.revisar) partes.push(`Repetir la medición de la(s) posición(es) ${pos('revisar')}: el valor es varias veces el del resto del banco, típico de mal contacto de la punta; si se confirma, la batería tiene una celda abierta y el banco no respalda.`);
  if (r.cuenta.falla) partes.push(`Reemplazar la(s) batería(s) de la(s) posición(es) ${pos('falla')} (sobre el +${b.umbral_falla_pct} % de resistencia o fuera de rango de voltaje/temperatura).`);
  if (r.cuenta.aviso) partes.push(`Vigilar la(s) posición(es) ${pos('aviso')}; adelantar la próxima medición.`);
  if (!r.cuenta.falla && !r.cuenta.revisar && !r.cuenta.aviso) partes.push(`Banco en buen estado: resistencias parejas (dispersión ${r.cv === null ? '—' : Math.round(r.cv * 100) + ' %'}) y voltajes dentro de rango.`);
  if (!anterior) partes.push('Es la primera medición registrada de este banco: queda como línea base para las siguientes.');
  if (b.n_paralelo === 1 && (r.cuenta.falla || r.cuenta.revisar)) partes.push('Al ser una sola cadena en serie, una batería mala compromete la autonomía de todo el banco.');
  return partes.join(' ');
}

/* Sube un informe, correo o escaneo como respaldo de una medición ya cargada.
   El archivo no se puede quitar después: la tabla es solo de inserción, a
   propósito, para que el respaldo valga como tal. */
function adjuntarRespaldo({ ses, sis }) {
  const evid = selectorEvidencia();
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Subir el respaldo', onclick: async () => {
    const ev = evid.leer();
    if (!ev) return toast('Elige el archivo primero', true);
    btn.disabled = true; btn.textContent = 'Subiendo…';
    await subirEvidencia(sis.id, ses.id, ev);
    cerrarModal(); toast('Respaldo adjuntado'); render();
  } });
  modal(`Respaldo · medición del ${fFecha(ses.fecha)}`, [
    el('p', { class: 'ayuda', text: 'El informe en PDF, el correo donde llegó la medición, la foto de la planilla de papel o el CSV del tester si lo conseguiste después. Queda guardado con su huella SHA-256 y aparece en el informe de la medición.' }),
    el('p', { class: 'banda acento', text: 'Una vez subido no se puede borrar ni reemplazar, para que sirva como respaldo. Revisa que sea el archivo correcto.' }),
    evid.nodo, btn
  ], { completo: true });
}

function editarSesion({ ses }) {
  const fecha = el('input', { type: 'datetime-local', value: new Date(new Date(ses.fecha).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) });
  const cond = selectDe(Object.fromEntries(Object.entries(CONDICIONES).map(([k, v]) => [k, v[0]])), ses.condicion);
  const tecnico = el('input', { value: ses.tecnico || '' });
  const instrumento = el('input', { value: ses.instrumento || '' , placeholder: INSTRUMENTO_POR_DEFECTO });
  const tamb = numInput(ses.temp_ambiente), vb = numInput(ses.v_banco), ic = numInput(ses.i_carga), ifl = numInput(ses.i_flotacion);
  const obs = el('textarea', { rows: 3, value: ses.observaciones || '' });
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:14px', text: 'Guardar', onclick: async () => {
    const r = await q('sesiones').update({ fecha: new Date(fecha.value).toISOString(), condicion: cond.value, tecnico: tecnico.value.trim() || null,
      instrumento: instrumento.value.trim() || null,
      temp_ambiente: aNum(tamb.value), v_banco: aNum(vb.value), i_carga: aNum(ic.value), i_flotacion: aNum(ifl.value), observaciones: obs.value.trim() || null }).eq('id', ses.id);
    if (r.error) return toast(r.error.message, true);
    cerrarModal(); toast('Guardado'); render();
  } });
  modal('Datos de la medición', [el('div', { class: 'bat-2col' }, [campo('Fecha y hora', fecha), campo('Condición', cond)]),
    el('div', { class: 'bat-3col' }, [campo('Técnico', tecnico), campo('Instrumento', instrumento), campo('T. ambiente (°C)', tamb)]),
    el('div', { class: 'bat-3col' }, [campo('V del banco', vb), campo('I de la carga (A)', ic), campo('I de flotación (A)', ifl)]),
    campo('Observaciones', obs), btn]);
}

function corregirAsignacion({ ses, b }) {
  const filas = (ses.lecturas || []).sort((x, y) => String(x.csv_id).localeCompare(String(y.csv_id))).map(l => {
    const sel = el('select');
    for (const p of b.posiciones) sel.append(el('option', { value: p.id, text: `${p.orden} · ${p.tag}`, selected: p.id === l.posicion_id || null }));
    const desc = el('input', { type: 'checkbox', checked: l.descartada || null });
    const mot = el('input', { value: l.motivo || '', placeholder: 'motivo' });
    return { l, sel, desc, mot };
  });
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:14px', text: 'Guardar asignación', onclick: async () => {
    const val = filas.filter(f => !f.desc.checked).map(f => f.sel.value);
    if (new Set(val).size !== val.length) return toast('Hay dos lecturas válidas en la misma posición', true);
    btn.disabled = true;
    // primero se liberan las posiciones (índice único) y después se reasignan
    const r0 = await rpc('reasignar_lecturas', { p_sesion: ses.id, p: filas.map(f => ({ id: f.l.id, posicion_id: Number(f.sel.value), descartada: f.desc.checked, motivo: f.desc.checked ? (f.mot.value.trim() || 'Descartada') : null })) });
    if (r0.error) { btn.disabled = false; return toast(r0.error.message, true); }
    cerrarModal(); toast('Asignación corregida'); render();
  } });
  modal('Corregir asignación', [
    el('p', { class: 'ayuda', text: 'Si en el tester las baterías se midieron en otro orden, aquí se corrige a qué posición va cada lectura. La batería asociada se recalcula sola.' }),
    tabla(['Lect.', 'mΩ', 'V', 'Posición', 'Descartar', 'Motivo'], filas.map(f => [f.l.csv_id || '—', nD(f.l.r_mohm, 2), nD(f.l.vdc, 2), f.sel, f.desc, f.mot])),
    btn]);
}

function anularSesion({ ses, sis }) {
  const motivo = el('input', { placeholder: 'Ej.: se asignó al equipo equivocado; se reimporta' });
  const btn = el('button', { class: 'btn peligro grande', style: 'margin-top:14px', text: 'Anular la medición', onclick: async () => {
    if (!motivo.value.trim()) return toast('Escribe el motivo', true);
    const r = await q('sesiones').update({ anulada: true, anulada_motivo: motivo.value.trim() }).eq('id', ses.id);
    if (r.error) return toast(r.error.message, true);
    cerrarModal(); toast('Medición anulada'); abrirSistema(sis.id);
  } });
  modal('Anular medición', [
    el('p', { class: 'ayuda', text: 'Nada se borra: el CSV original y las lecturas quedan guardados para la trazabilidad, pero la medición sale del análisis. Después puedes volver a importar el mismo archivo y asignarlo bien.' }),
    campo('Motivo', motivo), btn]);
}

/* ===================================================================
   12 · INFORMES (se imprimen con el navegador → "Guardar como PDF")
   =================================================================== */
function cabecera(titulo, sub) {
  return el('table', { class: 'cab-informe' }, [el('tbody', {}, [el('tr', {}, [
    el('td', {}, [el('h1', { text: titulo }), el('p', { text: sub })]),
    el('td', { class: 'num', html: `Algorta Norte · Instrumentación<br>${esc(S.usuario?.nombre || '')}<br>Emitido ${esc(fFecha(new Date().toISOString()))}` })
  ])])]);
}
/* `grupos` arma una fila de encabezado por encima: [['Resistencia (mΩ)', 4]]
   agrupa cuatro columnas bajo un mismo título. Sirve para que no se confunda
   qué columnas hablan de resistencia y cuáles de voltaje. */
const tablaInf = (cab, filas, num = [], grupos = null) => el('table', { class: 'planilla' + (grupos ? ' con-grupos' : '') }, [
  el('thead', {}, [
    grupos ? el('tr', { class: 'grupo-cab' }, grupos.map(([t, n]) => el('th', { colspan: n, class: t ? 'g' : 'g vacio', text: t }))) : null,
    el('tr', {}, cab.map((h, i) => el('th', { class: num.includes(i) ? 'num' : null, text: h })))].filter(Boolean)),
  el('tbody', {}, filas.map(f => el('tr', {}, f.map((v, i) => v instanceof Node ? el('td', {}, [v]) : el('td', { class: num.includes(i) ? 'num' : null, text: v ?? '—' })))))
]);
const datosInf = pares => el('table', { class: 'planilla bat-inf-datos' }, [el('tbody', {},
  chunk(pares.filter(([, v]) => v !== null && v !== undefined && v !== ''), 2).map(par => el('tr', {}, par.flatMap(([k, v]) => [el('th', { text: k }), el('td', { text: String(v) })]))))]);
const chunk = (a, n) => a.reduce((o, x, i) => (i % n ? o[o.length - 1].push(x) : o.push([x]), o), []);

async function fotosDataUrl(fotos) {
  const ordenadas = [...(fotos || [])].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
  const urls = await Promise.all(ordenadas.map(async f => {
    const { data } = await sb.storage.from(BUCKET).createSignedUrl(f.storage_path, 900);
    return data?.signedUrl;
  }));
  const datas = await Promise.all(urls.filter(Boolean).map(url => fetch(url).then(r => r.blob()).then(bl => new Promise(ok => {
    const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(bl);
  })).catch(() => null)));
  return datas.filter(Boolean);
}

/* Una franja arriba con el veredicto: lo primero que ve quien recibe el
   informe tiene que ser si hay algo que hacer, no los datos administrativos. */
function franjaVeredicto(estado, titulo, detalle) {
  return el('div', { class: 'bat-veredicto ' + (ESTADO_CLASE[estado] || 'neutro') }, [
    el('b', { text: titulo }), detalle ? el('span', { text: detalle }) : null
  ]);
}

/* El cambio de un banco completo deja un evento por posición: veinte líneas
   que dicen lo mismo. Para leer se juntan en una. */
function agruparEventos(eventos) {
  const sueltos = [], grupos = new Map();
  for (const e of eventos) {
    const agrupable = e.posicion_id && ['reemplazo', 'instalacion', 'retiro'].includes(e.tipo);
    if (!agrupable) { sueltos.push(e); continue; }
    const k = `${e.fecha}|${e.tipo}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(e);
  }
  const rango = a => !a.length ? null : a.length === 1 ? a[0] : `${a[0]} a ${a[a.length - 1]}`;
  const saca = (lista, re) => [...new Set(lista.flatMap(e => [...String(e.descripcion).matchAll(re)].map(m => m[1])))].sort();
  for (const [k, lista] of grupos) {
    if (lista.length < 3) { sueltos.push(...lista); continue; }
    const [fecha, tipo] = k.split('|');
    const pos = lista.map(e => Number((String(e.descripcion).match(/^Posición (\d+)/) || [])[1])).filter(Boolean).sort((a, b) => a - b);
    const donde = pos.length ? ` (posiciones ${pos[0]} a ${pos[pos.length - 1]})` : '';
    const salen = saca(lista, /sale (BAT-\d+)/g), entran = saca(lista, /entra (BAT-\d+)/g);
    const todas = saca(lista, /(BAT-\d+)/g);
    const motivo = (String(lista[0].descripcion).match(/Motivo: (.+?)\.?$/) || [])[1];
    const txt = tipo === 'reemplazo'
      ? `Reemplazo de ${lista.length} baterías${donde}: salen ${rango(salen) || '—'}, entran ${rango(entran) || '—'}.`
      : tipo === 'instalacion'
        ? `Instalación de ${lista.length} baterías${donde}: ${rango(todas) || '—'}.`
        : `Retiro de ${lista.length} baterías${donde}: ${rango(todas) || '—'}.`;
    sueltos.push({ id: 'g' + k, fecha, tipo, agrupado: lista.length,
      descripcion: txt + (motivo ? ` Motivo: ${motivo}.` : '') });
  }
  return sueltos.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
}

/* Los bancos que ha tenido este equipo, uno por tanda de instalación.
   Es la pregunta que más se hace jefatura: cuánto me duró el banco anterior. */
function generacionesBanco(b, inst) {
  const mias = inst.filter(i => b.posiciones.some(p => p.id === i.posicion_id));
  const porDesde = new Map();
  for (const i of mias) {
    const k = new Date(i.desde).toISOString();
    if (!porDesde.has(k)) porDesde.set(k, []);
    porDesde.get(k).push(i);
  }
  return [...porDesde.entries()].sort((x, y) => new Date(x[0]) - new Date(y[0])).map(([desde, lista]) => {
    const u = lista[0].unidad || {};
    const cerradas = lista.filter(i => i.hasta);
    const hasta = cerradas.length === lista.length ? cerradas.map(i => i.hasta).sort().pop() : null;
    const tags = lista.map(i => i.unidad?.tag).filter(Boolean).sort();
    return { desde, hasta, n: lista.length,
      bateria: [u.marca, u.modelo].filter(Boolean).join(' ') || '—',
      tags: !tags.length ? '—' : tags.length === 1 ? tags[0] : `${tags[0]} a ${tags[tags.length - 1]}`,
      motivo: lista.find(i => i.motivo_retiro)?.motivo_retiro || null };
  });
}

/* ---------------------------------------------- informe de levantamiento */
function partesSesion(ctx, imgs, conclusionTxt) {
  const { ses, b, sis, an, anterior, anAnt, unidades } = ctx;
  const r = an.resumen;
  // Δ base y Δ anterior siguen a la BATERÍA, no al lugar: tras un reemplazo,
  // comparar por posición enfrenta la batería nueva con la que salió.
  const filaAnt = new Map((anAnt?.filas || []).filter(f => f.unidad_id).map(f => [f.unidad_id, f]));
  const c = r.cuenta;
  const aAtender = c.falla + c.revisar;
  const titulo = aAtender ? `${aAtender} ${aAtender === 1 ? 'batería' : 'baterías'} para reemplazar o re-medir`
    : c.aviso ? `${c.aviso} ${c.aviso === 1 ? 'batería' : 'baterías'} para vigilar`
    : 'Banco conforme';
  const detalle = [`${c.ok} de ${r.n + c.sin_dato} bien`, `mediana ${nD(r.rMed, 2)} mΩ`,
    c.sin_dato ? `${c.sin_dato} sin dato` : null].filter(Boolean).join(' · ');

  const conFotos = imgs.filter(Boolean).length > 0;
  const pie = el('div', { class: 'pie-informe pie-criterio' }, [
    el('p', { text: [`${sis.tag} · ${sis.nombre}`, TIPOS[sis.tipo],
      // el nombre del equipo suele traer ya la ubicación: no se repite
      sis.ubicacion && !String(sis.nombre || '').toLowerCase().includes(String(sis.ubicacion).toLowerCase()) ? sis.ubicacion : null,
      [sis.marca, sis.modelo].filter(Boolean).join(' ') || null,
      sis.n_serie ? `N° de serie ${sis.n_serie}` : null,
      sis.potencia_kva ? `${n1(sis.potencia_kva)} kVA` : null,
      sis.v_dc_nominal ? `${n1(sis.v_dc_nominal)} V DC` : null,
      sis.cargas ? `respalda: ${sis.cargas}` : null,
      `criticidad ${(CRITICIDAD[sis.criticidad] || '').toLowerCase()}`].filter(Boolean).join(' · ') }),
    el('p', { text: [`${b.nombre}: ${descripcionBanco(b)} → ${nominalBanco(b)}`, QUIMICAS[b.quimica],
      [b.marca, b.modelo].filter(Boolean).join(' ') || null].filter(Boolean).join(' · ') }),
    el('p', { text: [
      ses.temp_ambiente !== null ? `T. ambiente ${n1(ses.temp_ambiente)} °C` : null,
      ses.v_banco !== null ? `V del banco ${n1(ses.v_banco)} V` : null,
      ses.i_carga !== null ? `I de carga ${n1(ses.i_carga)} A` : null,
      ses.i_flotacion !== null ? `I de flotación ${n1(ses.i_flotacion)} A` : null].filter(Boolean).join(' · ') }),
    el('p', { text: `Criterio: cada batería se compara con la mediana del banco y con su propia primera medición${Number(b.r_ref_mohm) > 0 ? ` (o la referencia del fabricante, ${n1(b.r_ref_mohm)} mΩ)` : ''}. Vigilar desde +${b.umbral_aviso_pct} % de resistencia; reemplazar desde +${b.umbral_falla_pct} %. El voltaje solo se usa como criterio con el banco en flotación estabilizada o en reposo. Medición anterior: ${anterior ? fFechaHora(anterior.fecha) : 'no hay, esta queda como línea base'}. Las columnas Δ base y Δ anterior siguen a cada batería, no a la posición: una batería instalada después de la medición anterior no tiene con qué compararse y aparece como "no estaba".` }),
    ...(ses.archivos || []).map(a => el('p', { text: `${a.tipo === 'evidencia' ? 'Respaldo adjunto' : 'CSV del tester'}: ${a.nombre}`
      + (a.descripcion ? ` (${a.descripcion})` : '') + ` · SHA-256 ${a.sha256}` })),
    el('p', { text: ses.origen === 'csv'
      ? 'Generado con Volta · Baterías. Los valores son los registrados por el instrumento; el CSV original se conserva sin modificar.'
      : 'Generado con Volta · Baterías. Las lecturas se cargaron a mano desde el respaldo indicado y se conservan sin modificar.' })
  ]);

  return [
    cabecera('Levantamiento de banco de baterías', `${sis.tag} · ${sis.nombre} — ${nombreBanco(sis, b)} — ${fFechaHora(ses.fecha)}`),
    franjaVeredicto(r.estado, titulo, detalle),
    // quién midió y en qué condición: es lo que da valor al dato, no puede
    // estar en la letra chica del pie
    el('p', { class: 'bat-inf-meta', text: [
      `Realizó: ${ses.tecnico || 'no registrado'}`,
      `Condición del banco: ${CONDICIONES[ses.condicion]?.[0] || ses.condicion}`,
      `Instrumento: ${ses.instrumento || 'no registrado'}`,
      `Ingreso: ${ses.origen === 'csv' ? 'CSV del tester' : 'a mano'}`
    ].join('   ·   ') }),
    el('div', { class: 'kpis' }, [
      kpi(`${nD(r.rMed, 2)} mΩ`, 'resistencia mediana'), kpi(`${nD(r.rMin, 2)}–${nD(r.rMax, 2)} mΩ`, 'mínima–máxima'),
      kpi(r.cv === null ? '—' : `${Math.round(r.cv * 100)} %`, 'dispersión'),
      ...Object.entries(r.vCadenas).map(([cad, v]) => kpi(`${nD(v, 2)} V`, b.n_paralelo > 1 ? `cadena ${cad}` : 'suma de la cadena'))
    ]),
    el('div', { class: 'bat-inf-dibujo' }, [dibujoBanco(b, an, { compacto: true })]),
    el('h2', { text: 'Lecturas por posición' }),
    tablaInf(['Pos.', 'TAG', 'Batería', 'N° de serie', 'mΩ', 'Δ banco', 'Δ base', 'Δ anterior', 'V', 'Estado', 'Observación'], an.filas.map(f => {
      const pa = f.unidad_id ? filaAnt.get(f.unidad_id) : null;
      const d = pa && Number.isFinite(pa.r_mohm) && Number.isFinite(f.r_mohm) && pa.estado !== 'revisar' ? f.r_mohm / pa.r_mohm - 1 : null;
      const rv = f.estado === 'revisar';
      const u = unidades.get(f.unidad_id);
      return [String(f.orden ?? '?'), f.tag, u?.tag || '—', u?.n_serie || '—', nD(f.r_mohm, 2),
        rv ? `${Math.round(f.r_mohm / r.rMed)}×` : pctTxt(f.dev_banco),
        rv || f.incr_base === null ? '—' : pctTxt(f.incr_base),
        rv ? '—' : d !== null ? pctTxt(d) : (anterior ? 'no estaba' : '—'), nD(f.vdc, 2),
        estadoInf(f.estado), notaCorta(f)];
    }), [4, 5, 6, 7, 8], [['', 4], ['Resistencia interna (mΩ)', 4], ['Voltaje', 1], ['Resultado', 2]]),
    ses.observaciones ? el('div', { class: 'bat-inf-obs' }, [el('h2', { text: 'Observaciones del trabajo' }), el('p', { text: ses.observaciones })]) : null,
    el('h2', { text: 'Conclusión y recomendación' }),
    el('p', { class: 'bat-inf-concl', text: conclusionTxt || ses.conclusiones || sugerirConclusion(ctx) }),
    el('table', { class: 'bat-firmas' }, [el('tbody', {}, [el('tr', {}, [
      el('td', { html: `${esc(ses.tecnico || '')}<br><small>Realizó</small>` }), el('td', { html: '<br><small>Revisó</small>' })])])]),
    // Sin fotos el pie cierra la única hoja. Con fotos se va al final del
    // registro fotográfico: si no, estas cinco líneas de letra chica no caben
    // bajo la tabla de 20 lecturas y se llevan una hoja entera para ellas.
    conFotos ? null : pie,
    conFotos ? el('div', { class: 'salto bat-inf-fotos' }, [
      cabecera('Registro fotográfico', `${sis.tag} · ${sis.nombre} — ${fFechaHora(ses.fecha)}`),
      el('div', { class: 'bat-inf-rejilla grande' }, imgs.filter(Boolean).map(src => el('img', { src }))),
      pie
    ]) : null
  ].filter(Boolean);
}

async function informeSesion(ctx, urlFotos, conclusionTxt) {
  const imgs = await Promise.all(urlFotos.filter(f => f.url).map(f => fetch(f.url).then(r => r.blob()).then(bl => new Promise(ok => {
    const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(bl);
  })).catch(() => null)));
  A.imprimirHoja(el('div', { class: 'hoja-informe bat-informe' }, partesSesion(ctx, imgs, conclusionTxt)), false,
    nombreInforme(ctx.sis.tag, 'levantamiento', selloDia(ctx.ses.fecha), selloHora(ctx.ses.fecha)));
}

/* ------------------------------------------------- informe del equipo */
async function partesEquipo(sis, sesiones, inst, eventos) {
  let peor_ = 'sin_dato', ultima = null;
  for (const b of sis.bancos) {
    const ses = sesiones.filter(s => s.banco_id === b.id && !s.anulada && s.tipo === 'resistencia');
    const u = ses[ses.length - 1];
    if (!u) continue;
    if (!ultima || u.fecha > ultima) ultima = u.fecha;
    peor_ = peor(peor_ === 'sin_dato' ? 'ok' : peor_, analizarConHistoria(u, b, sesiones).resumen.estado);
  }
  const prox = proximaMedicion(sis, ultima);
  const titulo = peor_ === 'falla' ? 'Hay baterías para reemplazar'
    : peor_ === 'revisar' ? 'Hay baterías para re-medir'
    : peor_ === 'aviso' ? 'Hay baterías para vigilar'
    : peor_ === 'sin_dato' ? 'Sin mediciones registradas' : 'Equipo conforme';
  const detalle = [ultima ? `última medición ${fFecha(ultima)}` : null,
    `próxima ${prox.txt.toLowerCase()}`, `cada ${sis.frecuencia_dias} días`].filter(Boolean).join(' · ');

  // ---- página 1: en qué está parado el equipo hoy
  const p1 = [
    cabecera('Informe de equipo · baterías de respaldo', `${sis.tag} · ${sis.nombre}`),
    franjaVeredicto(prox.vencida && peor_ === 'ok' ? 'aviso' : peor_, titulo, detalle),
    datosInf([['Equipo', `${sis.tag} · ${sis.nombre}`], ['Tipo', TIPOS[sis.tipo]],
      ['Ubicación', sis.ubicacion], ['Marca / modelo', [sis.marca, sis.modelo].filter(Boolean).join(' ')],
      ['N° de serie', sis.n_serie], ['Potencia', sis.potencia_kva ? `${n1(sis.potencia_kva)} kVA` : null],
      ['DC nominal', sis.v_dc_nominal ? `${n1(sis.v_dc_nominal)} V` : null],
      ['Criticidad', CRITICIDAD[sis.criticidad]], ['Medir cada', `${sis.frecuencia_dias} días`],
      ['Respalda', sis.cargas]])
  ];
  const p2 = [];

  for (const b of sis.bancos) {
    const ses = sesiones.filter(s => s.banco_id === b.id && !s.anulada && s.tipo === 'resistencia');
    const ult = ses[ses.length - 1];
    const an = ult ? analizarConHistoria(ult, b, sesiones) : null;
    const lim = Number(b.r_ref_mohm) > 0 ? Number(b.r_ref_mohm) * (1 + b.umbral_falla_pct / 100) : null;
    const gens = generacionesBanco(b, inst);
    const actual = new Map(inst.filter(i => !i.hasta).map(i => [i.posicion_id, i]));
    const cortes = inst.filter(i => i.hasta && b.posiciones.some(p => p.id === i.posicion_id)).map(i => i.hasta);
    const series = b.posiciones.map(p => ({ nombre: `Pos. ${p.orden}`, puntos: ses.flatMap(s => (s.lecturas || [])
      .filter(l => l.posicion_id === p.id && !l.descartada && l.r_mohm !== null).map(l => ({ t: new Date(s.fecha).getTime(), r: Number(l.r_mohm) }))) }));

    p1.push(
      el('h2', { text: `${nombreBanco(sis, b)} — ${descripcionBanco(b)} → ${nominalBanco(b)}` }),
      el('p', { text: an
        ? `${QUIMICAS[b.quimica] || b.quimica}${b.marca ? ' · ' + [b.marca, b.modelo].filter(Boolean).join(' ') : ''}. Última medición ${fFechaHora(ult.fecha)} en ${(CONDICIONES[ult.condicion]?.[0] || '').toLowerCase()}: estado ${ESTADO_TXT[an.resumen.estado].toLowerCase()}, mediana ${nD(an.resumen.rMed, 2)} mΩ (${nD(an.resumen.rMin, 2)}–${nD(an.resumen.rMax, 2)}). ${ses.length} ${ses.length === 1 ? 'medición registrada' : 'mediciones registradas'}.`
        : 'Sin mediciones registradas.' }),
      el('div', { class: 'bat-inf-dibujo' }, [dibujoBanco(b, an, { compacto: true })]),
      series.some(x => x.puntos.length) ? graficoTendencia(series, { limite: lim, alto: 230, cortes, ancho: 980 }) : null,
      gens.length ? el('div', {}, [
        el('h2', { text: 'Juegos de baterías que ha tenido este banco' }),
        tablaInf(['Baterías', 'Modelo', 'Códigos', 'Instalado', 'Retirado', 'Duró', 'Por qué salió'],
          gens.map(g => [String(g.n), g.bateria, g.tags, fMomento(g.desde, g.hasta),
            g.hasta ? fMomento(g.hasta, g.desde) : 'en servicio',
            duracionTxt(g.desde, g.hasta || new Date().toISOString()), g.motivo || '—']), [0])
      ]) : null
    );

    // ---- página 2: la trazabilidad
    p2.push(
      el('h2', { text: `${nombreBanco(sis, b)} · posiciones y baterías instaladas` }),
      tablaInf(['Pos.', 'TAG', 'Batería', 'N° de serie', 'Instalada', 'Antigüedad', 'Última R', 'Estado'],
        b.posiciones.map(p => {
          const i = actual.get(p.id);
          const f = an?.filas.find(x => x.posicion_id === p.id);
          return [String(p.orden), p.tag, i?.unidad?.tag || '—', i?.unidad?.n_serie || '—',
            i ? fMomento(i.desde) : '—', i ? edadTxt(i.desde) : '—',
            f && Number.isFinite(f.r_mohm) ? nD(f.r_mohm, 2) : '—', f ? estadoInf(f.estado) : '—'];
        }), [0, 6]),
      ses.length ? el('div', {}, [
        el('h2', { text: `${nombreBanco(sis, b)} · historial de mediciones` }),
        tablaInf(['Fecha', 'Condición', 'Tomada por', 'Baterías', 'Lecturas', 'Mediana mΩ', 'Mín–máx', 'Disp.', 'Estado'],
          [...ses].reverse().map(s => {
            const a = analizarConHistoria(s, b, sesiones);
            const tg = [...new Set((s.lecturas || []).map(l => inst.find(i => i.unidad?.id === l.unidad_id)?.unidad?.tag).filter(Boolean))].sort();
            return [fFechaHora(s.fecha), CONDICIONES[s.condicion]?.[0] || s.condicion,
              el('span', {}, [document.createTextNode(s.tecnico || '—'),
                el('small', { class: 'bat-sub', text: [s.instrumento, s.origen === 'csv' ? 'CSV' : 'a mano'].filter(Boolean).join(' · ') })]),
              !tg.length ? '—' : tg.length === 1 ? tg[0] : `${tg[0]} a ${tg[tg.length - 1]}`,
              String((s.lecturas || []).filter(l => !l.descartada).length),
              nD(a.resumen.rMed, 2), `${nD(a.resumen.rMin, 2)}–${nD(a.resumen.rMax, 2)}`,
              a.resumen.cv === null ? '—' : `${Math.round(a.resumen.cv * 100)} %`, estadoInf(a.resumen.estado)];
          }), [4, 5, 6, 7])
      ]) : null
    );

    const retiradas = inst.filter(i => i.hasta && b.posiciones.some(p => p.id === i.posicion_id));
    if (retiradas.length) {
      const lotes = new Map();
      for (const i of retiradas) {
        const k = `${new Date(i.desde).toISOString()}|${new Date(i.hasta).toISOString()}|${i.motivo_retiro || ''}`;
        if (!lotes.has(k)) lotes.set(k, []);
        lotes.get(k).push(i);
      }
      const filasRet = [];
      for (const lote of [...lotes.values()].sort((x, y) => new Date(y[0].hasta) - new Date(x[0].hasta))) {
        const i0 = lote[0];
        if (lote.length < 3) {
          for (const i of lote) filasRet.push([String(b.posiciones.find(p => p.id === i.posicion_id)?.orden),
            i.unidad?.tag || '—', i.unidad?.n_serie || '—', fMomento(i.desde, i.hasta), fMomento(i.hasta, i.desde),
            duracionTxt(i.desde, i.hasta), i.motivo_retiro || '—']);
          continue;
        }
        const pos = lote.map(i => b.posiciones.find(p => p.id === i.posicion_id)?.orden).filter(Boolean).sort((x, y) => x - y);
        const tags = lote.map(i => i.unidad?.tag).filter(Boolean).sort();
        const series = lote.map(i => i.unidad?.n_serie).filter(Boolean);
        filasRet.push([`${pos[0]} a ${pos[pos.length - 1]}`,
          tags.length ? `${tags[0]} a ${tags[tags.length - 1]} (${lote.length})` : `${lote.length} baterías`,
          series.length ? `${series.length} con serie` : '—',
          fMomento(i0.desde, i0.hasta), fMomento(i0.hasta, i0.desde),
          duracionTxt(i0.desde, i0.hasta), i0.motivo_retiro || '—']);
      }
      p2.push(el('h2', { text: `${nombreBanco(sis, b)} · baterías retiradas` }),
        tablaInf(['Pos.', 'Baterías', 'N° de serie', 'Instaladas', 'Retiradas', 'Duraron', 'Motivo'], filasRet));
    }
  }

  const ev = agruparEventos(eventos || []);
  if (ev.length) p2.push(el('h2', { text: 'Historial del equipo' }),
    tablaInf(['Fecha', 'Tipo', 'Qué pasó'], ev.map(e => [fFecha(e.fecha), EVENTOS[e.tipo] || e.tipo, e.descripcion])));

  p2.push(el('div', { class: 'pie-informe pie-criterio' }, [
    el('p', { text: `Criterio: cada batería se compara con la mediana de su banco y con su propia primera medición. Vigilar desde +${sis.bancos[0]?.umbral_aviso_pct ?? 20} % de resistencia; reemplazar desde +${sis.bancos[0]?.umbral_falla_pct ?? 40} %. El voltaje solo se usa como criterio con el banco en flotación estabilizada o en reposo.` }),
    el('p', { text: 'Generado con Volta · Baterías. El detalle batería por batería de cada fecha está en el informe de levantamiento de esa visita y en la exportación CSV.' })
  ]));

  return [...p1, el('div', { class: 'salto' }, p2)];
}

async function informeEquipo(sis, sesiones, inst, eventos) {
  A.imprimirHoja(el('div', { class: 'hoja-informe bat-informe' }, await partesEquipo(sis, sesiones, inst, eventos)), false,
    nombreInforme(sis.tag, 'informe de equipo', selloDia(new Date().toISOString())));
}

function informeFlota(filas, filtroTxt = '') {
  const orden = [...filas].sort((a, b) => GRAVEDAD[b.estado] - GRAVEDAD[a.estado] || a.s.tag.localeCompare(b.s.tag));
  A.imprimirHoja(el('div', { class: 'hoja-informe bat-informe' }, [
    cabecera('Estado general de baterías y respaldo', `${filas.length} equipos${filtroTxt ? ' — filtro: ' + filtroTxt : ''}`),
    el('div', { class: 'kpis' }, [
      kpi(filas.filter(x => GRAVEDAD[x.estado] >= 2).length, 'con baterías para reemplazar o re-medir'),
      kpi(filas.filter(x => x.estado === 'aviso').length, 'para vigilar'),
      kpi(filas.filter(x => x.estado === 'ok').length, 'en buen estado'),
      kpi(filas.filter(x => x.prox.vencida).length, 'medición vencida o pendiente')
    ]),
    tablaInf(['TAG', 'Equipo', 'Tipo', 'Ubicación', 'Banco', 'Última medición', 'Estado', 'Detalle', 'Próxima'], orden.map(x => [
      x.s.tag, x.s.nombre, TIPOS[x.s.tipo], x.s.ubicacion || '—', x.s.bancos.map(b => `${descripcionBanco(b)} (${nominalBanco(b)})`).join(' / '),
      x.ultima ? fFecha(x.ultima) : '—', x.ultima ? ESTADO_TXT[x.estado] : 'Sin medir', x.detalle || '', x.prox.txt]))
  ]), true, nombreInforme('Baterias estado general', selloDia(new Date().toISOString())));
}

function exportarLecturas(sis, sesiones) {
  const cab = ['equipo', 'banco', 'fecha', 'condicion', 'origen', 'anulada', 'posicion', 'tag', 'unidad_id', 'lectura_tester', 'r_mohm', 'vdc', 'temp_c', 'descartada', 'motivo'];
  const lin = [cab.join(';')];
  for (const s of sesiones) {
    const b = sis.bancos.find(x => x.id === s.banco_id); if (!b) continue;
    for (const l of s.lecturas || []) {
      const p = b.posiciones.find(x => x.id === l.posicion_id) || {};
      lin.push([sis.tag, b.nombre, s.fecha, s.condicion, s.origen, s.anulada ? 'si' : 'no', p.orden, p.tag, l.unidad_id, l.csv_id,
        l.r_mohm, l.vdc, l.temp_c, l.descartada ? 'si' : 'no', l.motivo]
        .map(v => v === null || v === undefined ? '' : String(v).replace('.', ',').replace(/;/g, ',')).join(';'));
    }
  }
  A.descargar(new Blob(['﻿' + lin.join('\r\n')], { type: 'text/csv' }), `${sis.tag}_lecturas_${hoyISO()}.csv`);
}


/* ===================================================================
   12b · RESPALDO COMPLETO
   Un ZIP con todo: los datos en CSV para poder rehacer la base, y un árbol
   de carpetas por equipo con el CSV del tester, los respaldos y las fotos
   de cada medición, para poder buscar a mano sin la app.
   =================================================================== */
const csvCampo = v => {
  if (v === null || v === undefined) return '';
  const t = String(v);
  return /[";\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
};
// Excel en español abre bien el punto y coma; el BOM evita que se coma los acentos.
const aCSV = (cab, filas) => '\ufeff' + [cab, ...filas].map(f => f.map(csvCampo).join(';')).join('\r\n');

const carpetaFecha = iso => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
  .format(new Date(iso)).replace(' ', ' ').replace(':', '');

async function respaldoBaterias(paso, op = {}) {
  const { sistemaId = null, datos = true, archivos: conArch = true, fotos: conFotos = true } = op;
  const L = window.RESPALDO.limpio;
  await A.cargarScript('jszip.js', () => typeof JSZip !== 'undefined');
  const zip = new JSZip();
  const hoy = selloDia(new Date().toISOString());

  paso('Leyendo los equipos…');
  let sistemas = await traerSistemas();
  if (sistemaId) sistemas = sistemas.filter(x => x.id === sistemaId);
  if (!sistemas.length) throw new Error('No hay equipos que respaldar');
  const bancoIds = sistemas.flatMap(x => x.bancos.map(b => b.id));
  const posIds = sistemas.flatMap(x => x.bancos.flatMap(b => b.posiciones.map(pp => pp.id)));
  paso('Leyendo las mediciones…');
  const sesiones = await traerSesiones(bancoIds);
  const inst = await traerInstalaciones(posIds);
  const unidades = await traerUnidades();
  const { data: eventos } = await q('eventos').select('*').order('fecha');
  const { data: archivos } = await q('archivos').select('*').order('id');

  // índices para no recorrer listas dentro de los bucles
  const sisDe = new Map(), bancoDe = new Map(), posDe = new Map();
  for (const x of sistemas) for (const b of x.bancos) {
    bancoDe.set(b.id, { sis: x, b });
    for (const pp of b.posiciones) posDe.set(pp.id, { sis: x, b, p: pp });
  }
  for (const x of sistemas) sisDe.set(x.id, x);
  const uniDe = new Map(unidades.map(u => [u.id, u]));
  const sesDe = new Map(sesiones.map(x => [x.id, x]));

  // ---------------- datos/ : lo que permite rehacer la base
  paso('Armando las tablas…');
  const D = 'datos/';
  if (datos) {
  zip.file(D + 'equipos.csv', aCSV(
    ['tag', 'nombre', 'tipo', 'ubicacion', 'marca', 'modelo', 'n_serie', 'potencia_kva', 'v_dc_nominal', 'respalda', 'criticidad', 'medir_cada_dias', 'notas'],
    sistemas.map(x => [x.tag, x.nombre, TIPOS[x.tipo] || x.tipo, x.ubicacion, x.marca, x.modelo, x.n_serie,
      x.potencia_kva, x.v_dc_nominal, x.cargas, CRITICIDAD[x.criticidad], x.frecuencia_dias, x.notas])));

  zip.file(D + 'bancos.csv', aCSV(
    ['equipo', 'banco', 'en_serie', 'en_paralelo', 'v_por_bateria', 'ah_por_bateria', 'quimica', 'marca', 'modelo',
     'r_ref_mohm', 'v_flotacion_ref', 'umbral_aviso_pct', 'umbral_falla_pct', 'notas'],
    sistemas.flatMap(x => x.bancos.map(b => [x.tag, b.nombre, b.n_serie, b.n_paralelo, b.v_unidad, b.ah_unidad,
      QUIMICAS[b.quimica] || b.quimica, b.marca, b.modelo, b.r_ref_mohm, b.v_flot_ref, b.umbral_aviso_pct, b.umbral_falla_pct, b.notas]))));

  zip.file(D + 'posiciones.csv', aCSV(['equipo', 'banco', 'orden', 'tag', 'cadena', 'lugar'],
    sistemas.flatMap(x => x.bancos.flatMap(b => b.posiciones.map(pp => [x.tag, b.nombre, pp.orden, pp.tag, pp.cadena, pp.lugar])))));

  zip.file(D + 'baterias.csv', aCSV(
    ['codigo', 'n_serie', 'marca', 'modelo', 'ah', 'v_nominal', 'quimica', 'fabricacion', 'ingreso', 'estado',
     'donde_esta', 'instalada_desde', 'baja', 'motivo_baja', 'notas'],
    unidades.map(u => [u.tag, u.n_serie, u.marca, u.modelo, u.ah, u.v_nominal, QUIMICAS[u.quimica] || u.quimica,
      u.fecha_fabricacion, u.ingreso, EST_UNI[u.estado]?.[0] || u.estado,
      u.estado === 'instalada' ? `${u.sistema_tag} · ${u.posicion_tag}` : u.ubicacion,
      u.instalada_desde, u.baja, u.baja_motivo, u.notas])));

  zip.file(D + 'instalaciones.csv', aCSV(['equipo', 'banco', 'posicion', 'bateria', 'n_serie', 'desde', 'hasta', 'duro', 'motivo_retiro'],
    inst.map(i => {
      const c = posDe.get(i.posicion_id) || {};
      return [c.sis?.tag, c.b?.nombre, c.p?.tag, i.unidad?.tag, i.unidad?.n_serie, i.desde, i.hasta || '',
        duracionTxt(i.desde, i.hasta || new Date().toISOString()), i.motivo_retiro];
    })));

  zip.file(D + 'mediciones.csv', aCSV(
    ['id', 'equipo', 'banco', 'fecha', 'condicion', 'tecnico', 'instrumento', 'ingreso', 'lecturas', 'mediana_mohm',
     'min_mohm', 'max_mohm', 'estado', 'anulada', 'observaciones', 'conclusiones'],
    sesiones.map(x => {
      const c = bancoDe.get(x.banco_id) || {};
      const an = c.b && !x.anulada ? analizarConHistoria(x, c.b, sesiones) : null;
      return [x.id, c.sis?.tag, c.b?.nombre, x.fecha, CONDICIONES[x.condicion]?.[0] || x.condicion,
        x.tecnico, x.instrumento, x.origen === 'csv' ? 'CSV del tester' : 'a mano',
        (x.lecturas || []).filter(l => !l.descartada).length,
        an ? nD(an.resumen.rMed, 2) : '', an ? nD(an.resumen.rMin, 2) : '', an ? nD(an.resumen.rMax, 2) : '',
        an ? ESTADO_TXT[an.resumen.estado] : '', x.anulada ? 'si' : 'no', x.observaciones, x.conclusiones];
    })));

  zip.file(D + 'lecturas.csv', aCSV(
    ['medicion_id', 'equipo', 'banco', 'fecha', 'posicion', 'posicion_tag', 'bateria', 'n_serie',
     'id_en_el_tester', 'r_mohm', 'vdc', 'temp_c', 'medido_en', 'descartada', 'motivo'],
    sesiones.flatMap(x => (x.lecturas || []).map(l => {
      const c = posDe.get(l.posicion_id) || {};
      const u = uniDe.get(l.unidad_id);
      return [x.id, c.sis?.tag, c.b?.nombre, x.fecha, c.p?.orden, c.p?.tag, u?.tag, u?.n_serie,
        l.csv_id, l.r_mohm, l.vdc, l.temp_c, l.medido_en, l.descartada ? 'si' : 'no', l.motivo];
    })).sort((a, b) => String(a[3]).localeCompare(String(b[3])) || (a[4] - b[4]))));

  zip.file(D + 'eventos.csv', aCSV(['equipo', 'fecha', 'tipo', 'descripcion'],
    (eventos || []).map(e => [sisDe.get(e.sistema_id)?.tag, e.fecha, EVENTOS[e.tipo] || e.tipo, e.descripcion])));

  zip.file(D + 'archivos.csv', aCSV(['medicion_id', 'equipo', 'fecha_medicion', 'tipo', 'nombre', 'descripcion', 'bytes', 'sha256', 'ruta_en_el_zip'],
    (archivos || []).map(a => {
      const x = sesDe.get(a.sesion_id); const c = x ? bancoDe.get(x.banco_id) : null;
      return [a.sesion_id, c?.sis?.tag, x?.fecha, a.tipo, a.nombre, a.descripcion, a.bytes, a.sha256, ''];
    })));
  }

  // ---------------- equipos/ : el árbol para mirar a mano
  const bajar = async ruta => {
    const { data } = await sb.storage.from(BUCKET).createSignedUrl(ruta, 900);
    if (!data?.signedUrl) throw new Error('sin enlace');
    return (await fetch(data.signedUrl)).blob();
  };
  const archPorSes = new Map();
  for (const a of archivos || []) {
    if (!archPorSes.has(a.sesion_id)) archPorSes.set(a.sesion_id, []);
    archPorSes.get(a.sesion_id).push(a);
  }

  let bajados = 0, fallidos = 0;
  const totalArch = (conArch ? (archivos || []).length : 0)
    + (conFotos ? sesiones.reduce((t, x) => t + (x.fotos || []).length, 0) : 0);
  for (const x of sistemas) {
    const cEq = `equipos/${L(x.tag + ' - ' + x.nombre)}/`;
    zip.file(cEq + 'ficha.txt', [
      `${x.tag} · ${x.nombre}`, ''.padEnd(40, '='), '',
      `Tipo:            ${TIPOS[x.tipo] || x.tipo}`,
      `Ubicación:       ${x.ubicacion || '—'}`,
      `Marca / modelo:  ${[x.marca, x.modelo].filter(Boolean).join(' ') || '—'}`,
      `N° de serie:     ${x.n_serie || '—'}`,
      `Potencia:        ${x.potencia_kva ? n1(x.potencia_kva) + ' kVA' : '—'}`,
      `DC nominal:      ${x.v_dc_nominal ? n1(x.v_dc_nominal) + ' V' : '—'}`,
      `Respalda:        ${x.cargas || '—'}`,
      `Criticidad:      ${CRITICIDAD[x.criticidad] || '—'}`,
      `Medir cada:      ${x.frecuencia_dias} días`, '',
      ...x.bancos.flatMap(b => [`${nombreBanco(x, b)}: ${descripcionBanco(b)} → ${nominalBanco(b)}`,
        `  ${QUIMICAS[b.quimica] || b.quimica}${b.marca ? ' · ' + [b.marca, b.modelo].filter(Boolean).join(' ') : ''}`,
        ...generacionesBanco(b, inst).map(g =>
          `  · ${g.n} × ${g.bateria} (${g.tags}): ${fFecha(g.desde)} → ${g.hasta ? fFecha(g.hasta) : 'en servicio'}, ${duracionTxt(g.desde, g.hasta || new Date().toISOString())}`)]),
      '', x.notas ? 'Notas: ' + x.notas : ''
    ].join('\n'));

    for (const ses of sesiones.filter(y => x.bancos.some(b => b.id === y.banco_id))) {
      const c = bancoDe.get(ses.banco_id);
      const cSes = `${cEq}mediciones/${carpetaFecha(ses.fecha)} - ${L(CONDICIONES[ses.condicion]?.[0] || ses.condicion)}${ses.anulada ? ' (ANULADA)' : ''}/`;
      const an = c?.b && !ses.anulada ? analizarConHistoria(ses, c.b, sesiones) : null;

      zip.file(cSes + 'medicion.txt', [
        `${x.tag} · ${x.nombre} — ${nombreBanco(x, c.b)}`,
        `Medición del ${fFechaHora(ses.fecha)}`, ''.padEnd(40, '='), '',
        `Condición:    ${CONDICIONES[ses.condicion]?.[0] || ses.condicion}`,
        `Realizó:      ${ses.tecnico || '—'}`,
        `Instrumento:  ${ses.instrumento || '—'}`,
        `Ingreso:      ${ses.origen === 'csv' ? 'CSV del tester' : 'a mano'}`,
        an ? `Resultado:    ${ESTADO_TXT[an.resumen.estado]} · mediana ${nD(an.resumen.rMed, 2)} mΩ (${nD(an.resumen.rMin, 2)}–${nD(an.resumen.rMax, 2)})` : '',
        ses.anulada ? `ANULADA: ${ses.anulada_motivo || ''}` : '', '',
        ses.observaciones ? 'Observaciones:\n' + ses.observaciones + '\n' : '',
        ses.conclusiones ? 'Conclusión:\n' + ses.conclusiones : ''
      ].filter(x2 => x2 !== '').join('\n'));

      zip.file(cSes + 'lecturas.csv', aCSV(
        ['posicion', 'posicion_tag', 'bateria', 'n_serie', 'id_en_el_tester', 'r_mohm', 'vdc', 'temp_c', 'estado', 'descartada', 'motivo'],
        (an ? an.filas : (ses.lecturas || [])).map(l => {
          const cc = posDe.get(l.posicion_id) || {};
          const u = uniDe.get(l.unidad_id);
          return [cc.p?.orden, cc.p?.tag, u?.tag, u?.n_serie, l.csv_id, l.r_mohm, l.vdc, l.temp_c,
            an ? ESTADO_TXT[l.estado] : '', l.descartada ? 'si' : 'no', l.motivo];
        })));

      if (conArch) for (const a of archPorSes.get(ses.id) || []) {
        paso(`Descargando archivos… ${bajados + fallidos + 1} de ${totalArch}`);
        const sub = a.tipo === 'csv' ? 'tester/' : 'respaldos/';
        try { zip.file(cSes + sub + L(a.nombre), await bajar(a.storage_path)); bajados++; }
        catch { fallidos++; }
      }
      const fotos = conFotos ? [...(ses.fotos || [])].sort((f1, f2) => (f1.orden ?? 0) - (f2.orden ?? 0)) : [];
      for (const f of fotos) {
        paso(`Descargando archivos… ${bajados + fallidos + 1} de ${totalArch}`);
        try { zip.file(cSes + `fotos/${String(f.orden ?? 1).padStart(2, '0')}.jpg`, await bajar(f.storage_path)); bajados++; }
        catch { fallidos++; }
      }
    }
  }

  zip.file('manifiesto.json', JSON.stringify({
    generado_en: new Date().toISOString(), generado_por: S.usuario?.nombre || null,
    version_app: window.CONFIG?.VERSION || null,
    alcance: sistemaId ? sistemas[0].tag : 'todos los equipos',
    incluye: [datos ? 'datos' : null, conArch ? 'archivos' : null, conFotos ? 'fotos' : null].filter(Boolean),
    equipos: sistemas.length, bancos: bancoIds.length, baterias: unidades.length,
    mediciones: sesiones.length, lecturas: sesiones.reduce((t, x) => t + (x.lecturas || []).length, 0),
    archivos_descargados: bajados, archivos_fallidos: fallidos
  }, null, 2));

  zip.file('leeme.txt', [
    `RESPALDO DEL MÓDULO BATERÍAS · ${fFecha(new Date().toISOString())}`,
    ''.padEnd(60, '='), '',
    'datos/      Todas las tablas en CSV, separadas por punto y coma. Es lo que',
    '            permite rehacer la base si hiciera falta, y lo que se abre en',
    '            Excel para cruzar datos.',
    '              equipos.csv        las UPS, paneles y rectificadores',
    '              bancos.csv         la estructura de cada banco (serie × paralelo)',
    '              posiciones.csv     los lugares del rack, con su TAG',
    '              baterias.csv       el inventario: cada batería y dónde está',
    '              instalaciones.csv  qué batería estuvo en qué lugar y cuánto duró',
    '              mediciones.csv     una fila por visita, con su resultado',
    '              lecturas.csv       cada lectura de cada batería de cada visita',
    '              eventos.csv        reemplazos, mantenciones, fallas',
    '              archivos.csv       índice de los CSV del tester y los respaldos',
    '',
    'equipos/    Un árbol para buscar a mano, sin la app. Una carpeta por equipo,',
    '            y dentro una por cada medición, con el nombre en AAAA-MM-DD HHMM',
    '            para que queden en orden.',
    '              ficha.txt          el equipo y los bancos que ha tenido',
    '              mediciones/<fecha> - <condición>/',
    '                  medicion.txt   quién midió, con qué, el resultado y la conclusión',
    '                  lecturas.csv   las lecturas de esa visita',
    '                  tester/        el CSV original del instrumento, sin modificar',
    '                  respaldos/     informes, correos o escaneos adjuntos',
    '                  fotos/         el registro fotográfico',
    '',
    'manifiesto.json   cuándo se generó, con qué versión y cuántos archivos trae.',
    '',
    'Las huellas SHA-256 de cada archivo están en datos/archivos.csv: sirven para',
    'comprobar que el CSV del tester no se modificó desde que se cargó.',
    '',
    bajados || fallidos ? `Archivos descargados: ${bajados}${fallidos ? ` · no se pudieron bajar: ${fallidos}` : ''}` : ''
  ].filter(Boolean).join('\n'));

  paso('Comprimiendo…');
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  A.descargar(blob, nombreInforme('Baterias respaldo', sistemaId ? sistemas[0].tag : null, hoy) + '.zip');
  return { bajados, fallidos, equipos: sistemas.length, mediciones: sesiones.length };
}

/* ===================================================================
   VISTAS DE MENÚ · Informes, Etiquetas QR, Accesos
   =================================================================== */
async function vistaInformes(c) {
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando equipos…' })]);
  c.append(el('p', { class: 'ayuda', style: 'margin-bottom:14px', text: 'Los informes se abren en una hoja lista para imprimir o guardar como PDF. Cada parte empieza en una página nueva, así que puedes armar un solo archivo con todo lo que quieras enviar.' }), zona);
  let sistemas, sesiones;
  try {
    sistemas = await traerSistemas();
    sesiones = await traerSesiones(sistemas.flatMap(s => s.bancos.map(b => b.id)));
  } catch (e) { poner(zona, el('p', { class: 'error', text: 'No se pudo cargar: ' + e.message })); return; }
  const filas = sistemas.filter(s => s.activo !== false).map(s => resumenSistema(s, sesiones));

  // ---------------- armador: equipo + qué levantamientos van adentro
  // la ubicación va en el desplegable: con varios equipos parecidos es lo que
  // distingue cuál es cuál sin tener que abrirlos
  const selEq = selectDe(Object.fromEntries(filas.map(x =>
    [x.s.id, `${x.s.tag} · ${x.s.nombre}${x.s.ubicacion ? ' — ' + x.s.ubicacion : ''}`])), filas[0]?.s.id);
  const conGeneral = el('input', { type: 'checkbox', checked: true });
  const listaLev = el('div', { class: 'bat-lev' });
  const resumenSel = el('p', { class: 'ayuda' });
  const btnGen = el('button', { class: 'btn primario grande', text: 'Generar informe' });
  let cajas = [];

  const pintarResumen = () => {
    const n = cajas.filter(x => x.caja.checked).length;
    const partes = [conGeneral.checked ? 'informe de equipo (2 páginas)' : null,
      n ? `${n} ${n === 1 ? 'levantamiento' : 'levantamientos'} (${n * 2} páginas con fotos)` : null].filter(Boolean);
    resumenSel.textContent = partes.length ? 'Va a salir un PDF con: ' + partes.join(' + ') + '.' : 'Marca al menos una parte.';
    btnGen.disabled = !partes.length;
  };

  const pintarLev = () => {
    const x = filas.find(f => String(f.s.id) === selEq.value);
    const ses = sesiones.filter(s => x.s.bancos.some(b => b.id === s.banco_id) && !s.anulada && s.tipo === 'resistencia')
      .sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
    cajas = ses.map((s, i) => {
      const b = x.s.bancos.find(y => y.id === s.banco_id);
      const an = b ? analizarConHistoria(s, b, sesiones) : null;
      const caja = el('input', { type: 'checkbox', checked: i === 0 || null });
      caja.addEventListener('change', pintarResumen);
      return { s, caja, nodo: el('label', { class: 'bat-lev-item' }, [caja,
        el('span', {}, [
          el('b', { text: fFechaHora(s.fecha) }),
          el('small', { text: [b?.nombre, CONDICIONES[s.condicion]?.[0], s.origen === 'csv' ? 'CSV del tester' : 'manual',
            (s.fotos || []).length ? `${(s.fotos || []).length} fotos` : 'sin fotos'].filter(Boolean).join(' · ') })
        ]),
        an ? pill(an.resumen.estado) : pill('sin_dato')]) };
    });
    poner(listaLev, cajas.length ? el('div', {}, cajas.map(x => x.nodo))
      : el('p', { class: 'vacio', text: 'Este equipo todavía no tiene mediciones.' }));
    pintarResumen();
  };
  selEq.addEventListener('change', pintarLev);
  conGeneral.addEventListener('change', pintarResumen);

  btnGen.onclick = async () => {
    const x = filas.find(f => String(f.s.id) === selEq.value);
    const elegidas = cajas.filter(y => y.caja.checked).map(y => y.s).sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
    btnGen.disabled = true; btnGen.textContent = 'Armando el informe…';
    try {
      const partes = [];
      if (conGeneral.checked) {
        const d = await cargarFicha(x.s.id);
        partes.push(...await partesEquipo(d.sis, d.sesiones, d.inst, d.eventos));
      }
      for (const s of elegidas) {
        const ctx = await cargarContextoSesion(s.id);
        const imgs = await fotosDataUrl(ctx.ses.fotos);
        const bloque = partesSesion(ctx, imgs, null);
        // cada levantamiento parte en página nueva, salvo que sea lo primero
        partes.push(el('div', { class: partes.length ? 'salto' : null }, bloque));
      }
      // el nombre dice qué trae: así en la carpeta se distingue de un vistazo
      const nom = conGeneral.checked
        ? nombreInforme(x.s.tag, 'informe', elegidas.length ? `con ${elegidas.length} ${elegidas.length === 1 ? 'levantamiento' : 'levantamientos'}` : null, selloDia(new Date().toISOString()))
        : elegidas.length === 1
          ? nombreInforme(x.s.tag, 'levantamiento', selloDia(elegidas[0].fecha), selloHora(elegidas[0].fecha))
          : nombreInforme(x.s.tag, `${elegidas.length} levantamientos`, selloDia(new Date().toISOString()));
      A.imprimirHoja(el('div', { class: 'hoja-informe bat-informe' }, partes), false, nom);
    } catch (e) { toast('No se pudo generar: ' + e.message, true); }
    finally { btnGen.disabled = false; btnGen.textContent = 'Generar informe'; pintarResumen(); }
  };

  poner(zona,
    el('section', { class: 'seccion' }, [
      el('h2', { text: 'Informe de un equipo' }),
      el('p', { class: 'ayuda', text: 'El informe de equipo abre con el veredicto y la vida de los bancos, y deja la trazabilidad en la segunda página. Cada levantamiento que marques se agrega como una hoja aparte con sus lecturas, su conclusión y sus fotos.' }),
      el('div', { class: 'bat-2col' }, [campo('Equipo', selEq)]),
      el('label', { class: 'fila' }, [conGeneral, el('span', { text: 'Incluir el informe de equipo (estado actual, vida de los bancos y trazabilidad)' })]),
      el('h3', { text: 'Levantamientos', style: 'margin-top:16px' }),
      el('p', { class: 'ayuda', text: 'Marca las visitas que quieras adjuntar. Por ejemplo, la medición que motivó un cambio y la del banco nuevo.' }),
      listaLev, resumenSel, btnGen
    ]),
    el('section', { class: 'seccion' }, [
      el('h2', { text: 'Estado general de todos los equipos' }),
      el('p', { class: 'ayuda', text: 'Una hoja con el estado de cada equipo: cuáles tienen baterías para vigilar o reemplazar y cuáles tienen la medición vencida.' }),
      el('button', { class: 'btn', text: 'Generar informe de estado general', disabled: !filas.length || null, onclick: () => informeFlota(filas) })
    ]));
  if (filas.length) pintarLev();
}

async function vistaRespaldo(c) {
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando equipos…' })]);
  c.append(el('p', { class: 'ayuda', style: 'margin-bottom:14px', text: 'Un ZIP con el módulo Baterías: los datos en CSV para poder rehacer la base, y un árbol de carpetas por equipo y por medición con el CSV original del tester, los respaldos adjuntos y las fotos. Adentro va un leeme.txt que explica qué hay en cada carpeta.' }), zona);
  let sistemas;
  try { sistemas = (await traerSistemas()).filter(x => x.activo !== false); }
  catch (e) { poner(zona, el('p', { class: 'error', text: 'No se pudo cargar: ' + e.message })); return; }

  const selEq = selectDe(Object.fromEntries(sistemas.map(x => [x.id, `${x.tag} · ${x.nombre}`])), '', 'Todos los equipos');
  const cDatos = el('input', { type: 'checkbox', checked: true });
  const cArch = el('input', { type: 'checkbox', checked: true });
  const cFotos = el('input', { type: 'checkbox', checked: true });
  const estado = el('p', { class: 'ayuda' });
  const paso = t => { estado.textContent = t; };
  const aviso = el('p', { class: 'ayuda' });

  const pintarAviso = () => {
    const partes = [cDatos.checked ? 'los datos en CSV' : null,
      cArch.checked ? 'los CSV del tester y los respaldos' : null,
      cFotos.checked ? 'las fotos' : null].filter(Boolean);
    const eq = selEq.value ? sistemas.find(x => String(x.id) === selEq.value)?.tag : 'todos los equipos';
    aviso.textContent = partes.length
      ? `Va a bajar ${partes.join(', ')} de ${eq}.`
      : 'Marca al menos una cosa para incluir.';
    btn.disabled = !partes.length;
  };

  const btn = el('button', { class: 'btn primario grande', text: 'Descargar respaldo', onclick: async () => {
    btn.disabled = true;
    try {
      const r = await respaldoBaterias(paso, {
        sistemaId: selEq.value ? Number(selEq.value) : null,
        datos: cDatos.checked, archivos: cArch.checked, fotos: cFotos.checked
      });
      paso('');
      toast(`Respaldo listo: ${r.equipos} ${r.equipos === 1 ? 'equipo' : 'equipos'}, ${r.mediciones} mediciones y ${r.bajados} archivos`
        + (r.fallidos ? ` · ${r.fallidos} no se pudieron bajar` : ''), !!r.fallidos);
    } catch (e) { paso(''); toast('No se pudo armar el respaldo: ' + (e.message || e), true); }
    finally { btn.disabled = false; pintarAviso(); }
  } });

  for (const x of [selEq, cDatos, cArch, cFotos]) x.addEventListener('change', pintarAviso);

  poner(zona,
    el('section', { class: 'seccion' }, [
      el('h2', { text: 'Qué respaldar' }),
      el('div', { class: 'bat-2col' }, [campo('Equipos', selEq, 'Todo el módulo, o un solo equipo para enviárselo a alguien')]),
      el('div', { class: 'bat-respaldo-op' }, [
        el('label', { class: 'fila' }, [cDatos, el('span', {}, [el('b', { text: 'Los datos en CSV' }),
          el('small', { class: 'bat-sub', text: 'equipos, bancos, posiciones, inventario, instalaciones, mediciones, lecturas y eventos' })])]),
        el('label', { class: 'fila' }, [cArch, el('span', {}, [el('b', { text: 'CSV del tester y respaldos' }),
          el('small', { class: 'bat-sub', text: 'los archivos originales de cada medición, con su huella SHA-256' })])]),
        el('label', { class: 'fila' }, [cFotos, el('span', {}, [el('b', { text: 'Fotos' }),
          el('small', { class: 'bat-sub', text: 'el registro fotográfico de cada visita. Es lo que más pesa y lo que más demora' })])])
      ]),
      aviso, btn, estado
    ]),
    el('section', { class: 'seccion' }, [
      el('h2', { text: 'Cómo queda ordenado' }),
      el('pre', { class: 'bat-arbol', text: [
        'Baterias_respaldo_2026-12-13.zip',
        '├─ leeme.txt            qué hay en cada carpeta',
        '├─ manifiesto.json      cuándo se generó y cuánto trae',
        '├─ datos/               las tablas en CSV, para rehacer la base',
        '│   ├─ equipos.csv          bancos.csv        posiciones.csv',
        '│   ├─ baterias.csv         instalaciones.csv eventos.csv',
        '│   └─ mediciones.csv       lecturas.csv      archivos.csv',
        '└─ equipos/',
        '    └─ UPS-002 - UPS EB1 - Sala de Control/',
        '        ├─ ficha.txt    el equipo y los bancos que ha tenido',
        '        └─ mediciones/',
        '            └─ 2026-12-10 1700 - Cargando/',
        '                ├─ medicion.txt   quién midió, con qué y la conclusión',
        '                ├─ lecturas.csv   las lecturas de esa visita',
        '                ├─ tester/        el CSV original, sin modificar',
        '                ├─ respaldos/     informes o correos adjuntos',
        '                └─ fotos/         01.jpg, 02.jpg…'
      ].join('\n') }),
      el('p', { class: 'ayuda', text: 'Las carpetas de medición van en AAAA-MM-DD HHMM para que queden en orden. Baja los archivos uno por uno, así que con muchas fotos conviene hacerlo desde el PC.' })
    ]));
  pintarAviso();
}

async function vistaAccesos(c) {
  if (!acceso.admin) { c.append(el('p', { class: 'error', text: 'Solo los administradores gestionan accesos.' })); return; }
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando…' })]);
  c.append(el('div', { class: 'fila entre seccion' }, [
    el('p', { class: 'ayuda crece', text: 'Quién puede entrar al módulo Baterías. Los administradores lo tienen siempre. "Ve" es solo lectura e informes; "Carga" permite importar mediciones, registrar reemplazos y editar equipos.' }),
    el('button', { class: 'btn primario', text: 'Cambiar accesos', onclick: () => gestionarAccesos(() => render()) })
  ]), zona);
  const [{ data: gente, error }, { data: acc }] = await Promise.all([
    sb.from('usuarios').select('id, nombre, correo, rol, activo').eq('activo', true).order('nombre'),
    q('acceso').select('*')
  ]);
  if (error) { poner(zona, el('p', { class: 'error', text: error.message })); return; }
  const mapa = new Map((acc || []).map(a => [a.usuario_id, a]));
  poner(zona, tabla(['Persona', 'Rol', 'Acceso a Baterías'],
    gente.filter(u => !/@cierre\.test$/i.test(u.correo || '')).map(u => {
      const a = mapa.get(u.id);
      return [el('span', {}, [document.createTextNode(u.nombre), el('small', { class: 'bat-sub', text: u.correo || '' })]), u.rol,
        u.rol === 'admin' ? pill('ok', 'Administrador') : a ? pill(a.puede_editar ? 'aviso' : 'ok', a.puede_editar ? 'Carga' : 'Solo ve') : '—'];
    }), { etiquetas: true }));
}


/* ===================================================================
   12b · LAS BATERÍAS COMO ACTIVO
   Una batería no es una parte del UPS: es un objeto con vida propia que
   entra al taller, se instala en una posición, se retira y se da de baja.
   Por eso lleva su propio código (BTR-…) pegado encima: ese código viaja
   con ella. El número de posición, en cambio, se queda en el rack.
   =================================================================== */
const codigoUnidad = id => 'BTR-' + id;   // las primeras etiquetas decían CM-B-<id>: se siguen leyendo
const EST_UNI = { taller: ['En el taller', 'neutro'], instalada: ['Instalada', 'ok'], baja: ['De baja', 'bad'] };
const pillUni = u => el('span', { class: 'pill ' + (EST_UNI[u.estado]?.[1] || 'neutro'), text: EST_UNI[u.estado]?.[0] || u.estado });

async function traerUnidades() {
  const out = []; const paso = 1000;
  for (let i = 0; ; i += paso) {
    const { data, error } = await q('v_unidades').select('*').order('tag').range(i, i + paso - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < paso) break;
  }
  return out;
}

const descUnidad = u => [u.marca, u.modelo].filter(Boolean).join(' ') +
  (u.ah ? ` · ${n1(u.ah)} Ah` : '') + (u.v_nominal ? ` · ${n1(u.v_nominal)} V` : '');

/* ------------------------------------------------------- inventario */
async function vistaUnidades(c) {
  const cab = el('div', { class: 'fila entre seccion' }, [
    el('p', { class: 'ayuda crece', text: 'Todas las baterías, estén donde estén: en el taller esperando, instaladas en un equipo o dadas de baja. Cada una tiene su código y lo conserva toda su vida.' }),
    el('button', { class: 'btn primario', text: 'Escanear una batería', onclick: escanearBateria }),
    acceso.editar ? el('button', { class: 'btn', text: '+ Baterías que llegaron', onclick: () => altaUnidades() }) : null,
    el('button', { class: 'btn', text: 'Etiquetas', onclick: () => ir('bat_etiquetas') })
  ]);
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando inventario…' })]);
  c.append(cab, zona);

  let unis;
  try { unis = await traerUnidades(); }
  catch (e) { poner(zona, el('p', { class: 'error', text: 'No se pudo cargar: ' + e.message })); return; }

  if (!unis.length) {
    poner(zona, el('div', { class: 'vacio' }, [
      el('p', { text: 'Todavía no hay baterías cargadas.' }),
      el('p', { class: 'ayuda', text: 'Las baterías de un banco se crean solas al cargar el equipo. Acá se dan de alta las que llegan al taller y todavía no están instaladas.' }),
      acceso.editar ? el('button', { class: 'btn primario', style: 'margin-top:14px', text: '+ Cargar baterías que llegaron', onclick: () => altaUnidades() }) : null
    ]));
    return;
  }

  const filtro = el('input', { type: 'search', placeholder: 'Buscar por código, serie, marca o equipo…' });
  const selEst = selectDe(Object.fromEntries(Object.entries(EST_UNI).map(([k, v]) => [k, v[0]])), 'taller', 'Todos los estados');
  selEst.value = '';
  const lista = el('div');
  const pintar = () => {
    const f = (filtro.value || '').toLowerCase();
    const vis = unis.filter(u => (!selEst.value || u.estado === selEst.value) &&
      (!f || `${u.tag} ${u.n_serie || ''} ${u.marca || ''} ${u.modelo || ''} ${u.sistema_tag || ''} ${u.sistema_nombre || ''} ${u.ubicacion || ''}`.toLowerCase().includes(f)));
    poner(lista, vis.length ? tabla(['Código', 'N° de serie', 'Batería', 'Estado', 'Dónde está', 'Desde'],
      vis.map(u => [
        el('b', { text: u.tag }),
        u.n_serie || '—',
        descUnidad(u) || '—',
        pillUni(u),
        u.estado === 'instalada'
          ? el('span', {}, [document.createTextNode(`${u.sistema_tag} · ${u.posicion_tag}`), el('small', { class: 'bat-sub', text: u.sistema_nombre })])
          : u.estado === 'baja' ? (u.baja_motivo || '—') : (u.ubicacion || '—'),
        u.estado === 'instalada' ? (u.instalada_desde ? `${fFecha(u.instalada_desde)} (${edadTxt(u.instalada_desde)})` : '—')
          : u.estado === 'baja' ? (u.baja ? fFecha(u.baja) : '—')
          : (u.ultimo_retiro ? `retirada ${fFecha(u.ultimo_retiro)}` : u.ingreso ? `ingresó ${fFecha(u.ingreso)}` : '—')
      ]), { etiquetas: true, alFila: i => abrirUnidad(vis[i].id) })
      : el('p', { class: 'vacio', text: 'Ninguna batería con ese filtro.' }));
  };
  filtro.addEventListener('input', pintar); selEst.addEventListener('change', pintar);

  const n = k => unis.filter(u => u.estado === k).length;
  // cada KPI es además el atajo para filtrar por ese estado
  const atajo = (nodo, k) => {
    nodo.style.cursor = 'pointer';
    nodo.title = k ? 'Ver solo estas' : 'Ver todas';
    nodo.onclick = () => { selEst.value = k; pintar(); };
    return nodo;
  };
  poner(zona,
    el('div', { class: 'kpis seccion' }, [
      atajo(kpi(unis.length, 'baterías registradas'), ''),
      atajo(kpi(n('instalada'), 'instaladas'), 'instalada'),
      atajo(kpi(n('taller'), 'en el taller', n('taller') ? 'aviso' : ''), 'taller'),
      atajo(kpi(n('baja'), 'dadas de baja'), 'baja')
    ]),
    el('div', { class: 'fila seccion' }, [
      el('div', { class: 'buscador crece' }, [filtro]),
      el('div', { class: 'bat-campo-corto' }, [campo('Estado', selEst)])
    ]),
    lista);
  pintar();
}

/* --------------------------------------------- alta de baterías nuevas */
async function altaUnidades() {
  const { data: ya } = await q('unidades').select('tag');
  const usados = (ya || []).map(x => x.tag);
  const f = {
    tag: el('input', { value: sugerirTagUnidad(usados), placeholder: 'Ej.: BAT-090' }),
    marca: el('input', { placeholder: 'Ej.: Ritar' }), modelo: el('input', { placeholder: 'Ej.: RA12-200' }),
    ah: numInput(''), v: numInput('12'), quimica: selectDe(QUIMICAS, 'vrla_gel'),
    fab: el('input', { type: 'date' }), ingreso: el('input', { type: 'date', value: hoyISO() }),
    ubic: el('input', { value: 'Taller eléctrico', placeholder: 'Taller, bodega, pañol…' }),
    notas: el('input', { placeholder: 'Orden de compra, proveedor…' })
  };
  const modo = selectDe({ series: 'Tengo los números de serie', cantidad: 'Solo sé cuántas son' }, 'series');
  const series = el('textarea', { rows: 5, placeholder: 'Un número de serie por línea' });
  const cuantas = numInput('1');
  const zonaModo = el('div');
  const pintarModo = () => { pintarPrevia(); poner(zonaModo, modo.value === 'series'
    ? campo('Números de serie', series, 'Una por línea. Se crea una batería por cada serie.')
    : campo('¿Cuántas?', cuantas, 'Se crean sin número de serie; se lo puedes poner después a cada una.')); };
  modo.addEventListener('change', pintarModo);

  // Vista previa de los códigos que van a quedar: así se ve el error antes de crear.
  const previa = el('p', { class: 'ayuda' });
  const cuantasVan = () => modo.value === 'series'
    ? series.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean).length
    : Math.round(aNum(cuantas.value) || 0);
  const codigos = () => {
    const n = cuantasVan();
    if (!n) return null;
    const lista = tagsCorrelativos(f.tag.value, n);
    return lista;
  };
  const pintarPrevia = () => {
    const c = codigos();
    if (!c) { previa.textContent = ''; previa.className = 'ayuda'; return; }
    const choca = c.filter(x => usados.some(u => String(u).toUpperCase() === x));
    previa.textContent = choca.length
      ? `Ya existe${choca.length > 1 ? 'n' : ''}: ${choca.slice(0, 5).join(', ')}${choca.length > 5 ? '…' : ''}. Cambia el código inicial.`
      : c.length === 1 ? `Se va a crear ${c[0]}.`
      : `Se van a crear ${c.length}: de ${c[0]} a ${c[c.length - 1]}.`;
    previa.className = choca.length ? 'banda bad' : 'banda ok';
  };
  for (const n of [f.tag, series, cuantas]) n.addEventListener('input', pintarPrevia);

  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Cargar las baterías', onclick: async () => {
    const lista = series.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const n = Math.round(aNum(cuantas.value) || 0);
    if (modo.value === 'series' && !lista.length) return toast('Escribe al menos un número de serie', true);
    if (modo.value === 'cantidad' && (!n || n < 1)) return toast('Indica cuántas baterías son', true);
    if (n > 200) return toast('Son demasiadas de una vez (máximo 200)', true);
    const tags = codigos();
    if (!tags) return toast('Revisa el código inicial', true);
    btn.disabled = true;
    const r = await rpc('crear_unidades', {
      p_tags: tags,
      p: { marca: f.marca.value.trim() || null, modelo: f.modelo.value.trim() || null, ah: aNum(f.ah.value),
           v_nominal: aNum(f.v.value), quimica: f.quimica.value, fecha_fabricacion: f.fab.value || null,
           ingreso: f.ingreso.value || hoyISO(), ubicacion: f.ubic.value.trim() || null, notas: f.notas.value.trim() || null },
      p_series: modo.value === 'series' ? lista : null,
      p_n: modo.value === 'cantidad' ? n : 1
    });
    if (r.error) {
      btn.disabled = false;
      return toast(/duplicate key|unidades_tag_uq/i.test(r.error.message)
        ? 'Alguno de esos códigos ya existe. Cambia el código inicial.' : 'No se pudo cargar: ' + r.error.message, true);
    }
    cerrarModal();
    const ids = (r.data || []).map(x => typeof x === 'object' ? x.crear_unidades : x);
    toast(ids.length === 1 ? 'Batería cargada' : `${ids.length} baterías cargadas`);
    render();
  } });

  modal('Baterías que llegaron al taller', [
    el('p', { class: 'ayuda', text: 'Se registran acá apenas llegan, antes de instalarlas. Cada una recibe su código; después se instala en el equipo que haga falta.' }),
    campo('Código de la primera', f.tag, 'Las demás siguen la numeración: si pones BAT-090 y son cuatro, quedan BAT-090 a BAT-093.'),
    el('div', { class: 'bat-3col' }, [campo('Marca', f.marca), campo('Modelo', f.modelo), campo('Ah', f.ah)]),
    el('div', { class: 'bat-3col' }, [campo('Voltaje (V)', f.v), campo('Química', f.quimica), campo('Fecha de fabricación', f.fab)]),
    el('div', { class: 'bat-3col' }, [campo('Fecha de ingreso', f.ingreso), campo('Dónde quedan', f.ubic), campo('Nota', f.notas)]),
    campo('Cómo las cargo', modo), zonaModo, previa, btn
  ], { completo: true });
  pintarModo();
}

/* ------------------------------------------------- ficha de la batería */
function abrirUnidad(id) { st.unidadId = id; ir('bat_unidad'); }
/* El QR de la batería se lee desde acá: el de Terreno es para puntos y medidores. */
async function escanearBateria() {
  const txt = await A.escanear('Escanear una batería o una UPS');
  if (!txt) return;
  const s = String(txt).trim().toUpperCase().match(/\bSIS-(\d+)/);
  if (s) return abrirCodigoSistema(Number(s[1]));
  const m = String(txt).trim().toUpperCase().match(/(?:BTR|CM-B)-(\d+)/);
  if (!m) {
    return toast(/CM-[PE]-/.test(String(txt).toUpperCase())
      ? 'Ese es el código de un punto o un medidor de lecturas, no de una batería.'
      : 'Ese código no es de una batería. Los nuestros empiezan por BTR- (batería) o SIS- (UPS).', true);
  }
  abrirCodigo(Number(m[1]));
}

async function abrirCodigo(id) {
  if (!acceso.ver) return toast('No tienes acceso al módulo Baterías y UPS', true);
  const { data, error } = await q('v_unidades').select('id').eq('id', id).maybeSingle();
  if (error) return toast(error.message, true);
  if (!data) return toast(`No existe la batería ${codigoUnidad(id)}. ¿La etiqueta es de otro sistema?`, true);
  abrirUnidad(id);
}

async function abrirCodigoSistema(id) {
  if (!acceso.ver) return toast('No tienes acceso al módulo Baterías y UPS', true);
  const { data, error } = await q('sistemas').select('id').eq('id', id).maybeSingle();
  if (error) return toast(error.message, true);
  if (!data) return toast(`No existe el equipo ${codigoSistema(id)}. ¿La etiqueta es de otro sistema?`, true);
  abrirSistema(id);
}

async function vistaUnidad(c) {
  const id = st.unidadId;
  if (!id) { ir('bat_unidades'); return; }
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando la batería…' })]);
  c.append(zona);
  let u, hist, lect;
  try {
    const { data, error } = await q('v_unidades').select('*').eq('id', id).single();
    if (error) throw error;
    u = data;
    [{ data: hist }, { data: lect }] = await Promise.all([
      q('instalaciones').select('*, posicion:posiciones(id, tag, orden, banco:bancos(id, nombre, v_unidad, umbral_aviso_pct, umbral_falla_pct, sistema:sistemas(id, tag, nombre)))')
        .eq('unidad_id', id).order('desde', { ascending: false }),
      q('lecturas').select('*, sesion:sesiones(id, fecha, condicion, anulada, banco_id)').eq('unidad_id', id)
    ]);
  } catch (e) { poner(zona, el('p', { class: 'error', text: 'No se pudo cargar: ' + e.message })); return; }

  $('#titulo-vista').textContent = `${u.tag}${u.n_serie ? ' · ' + u.n_serie : ''}`;
  $('#subtitulo-vista').textContent = descUnidad(u);

  const medidas = (lect || [])
    .filter(l => l.sesion && !l.sesion.anulada && !l.descartada && l.r_mohm !== null)
    .sort((a, b) => new Date(a.sesion.fecha) - new Date(b.sesion.fecha));
  const serie = [{ nombre: u.tag, puntos: medidas.map(l => ({ t: new Date(l.sesion.fecha).getTime(), r: Number(l.r_mohm) })) }];
  const tend = tendencia(serie[0].puntos);
  const base = medidas.length ? Number(medidas[0].r_mohm) : null;
  const ult = medidas.length ? Number(medidas[medidas.length - 1].r_mohm) : null;
  const delta = base && ult ? ((ult - base) / base) * 100 : null;

  const datos = el('div', { class: 'bat-datos' }, [
    ['Código', u.tag], ['N° de serie', u.n_serie], ['Marca / modelo', [u.marca, u.modelo].filter(Boolean).join(' ')],
    ['Capacidad', u.ah ? `${n1(u.ah)} Ah` : null], ['Voltaje', u.v_nominal ? `${n1(u.v_nominal)} V` : null],
    ['Química', QUIMICAS[u.quimica]], ['Fabricada', u.fecha_fabricacion ? `${fFecha(u.fecha_fabricacion)} (${edadTxt(u.fecha_fabricacion)})` : null],
    ['Ingresó', u.ingreso ? fFecha(u.ingreso) : null],
    ['Estado', EST_UNI[u.estado]?.[0]],
    ['Dónde está', u.estado === 'instalada' ? `${u.sistema_tag} · ${u.posicion_tag}` : u.estado === 'baja' ? '—' : (u.ubicacion || 'Sin indicar')],
    ['Instalada desde', u.estado === 'instalada' && u.instalada_desde ? `${fFecha(u.instalada_desde)} (${edadTxt(u.instalada_desde)})` : null],
    ['De baja', u.baja ? `${fFecha(u.baja)}${u.baja_motivo ? ' · ' + u.baja_motivo : ''}` : null],
    ['Veces instalada', String(u.veces_instalada || 0)]
  ].filter(([, v]) => v).map(([k, v]) => el('div', {}, [el('small', { text: k }), el('b', { text: v })])));

  const acciones = el('div', { class: 'fila seccion' }, [
    el('button', { class: 'btn chico', text: '← Inventario', onclick: () => ir('bat_unidades') }),
    acceso.editar ? el('button', { class: 'btn chico', text: 'Editar datos', onclick: () => editarUnidad(u) }) : null,
    acceso.editar && u.estado === 'taller' ? el('button', { class: 'btn chico primario', text: 'Instalar en un equipo', onclick: () => instalarUnidad(u) }) : null,
    acceso.editar && u.estado === 'instalada' ? el('button', { class: 'btn chico', text: 'Retirar del equipo', onclick: () => retirarPosicion(u.posicion_id, u, () => render()) }) : null,
    acceso.editar && u.estado === 'taller' ? el('button', { class: 'btn chico', text: 'Dar de baja', onclick: () => darBaja(u) }) : null,
    acceso.editar && u.estado === 'baja' ? el('button', { class: 'btn chico', text: 'Deshacer la baja', onclick: () => darBaja(u, true) }) : null,
    el('button', { class: 'btn chico', text: 'Etiqueta QR', onclick: () => etiquetasDe([u.id]) }),
    u.estado === 'instalada' ? el('button', { class: 'btn chico', text: 'Ver el equipo', onclick: () => abrirSistema(u.sistema_id) }) : null
  ]);

  const tablaHist = (hist || []).length ? tabla(['Equipo', 'Posición', 'Desde', 'Hasta', 'Duró', 'Por qué salió'],
    hist.map(i => {
      const p = i.posicion, s = p?.banco?.sistema;
      return [
        s ? el('button', { class: 'btn chico', text: `${s.tag} · ${s.nombre}`, onclick: () => abrirSistema(s.id) }) : '—',
        p ? `${p.tag} (pos. ${p.orden})` : '—',
        fMomento(i.desde, i.hasta), i.hasta ? fMomento(i.hasta, i.desde) : el('b', { text: 'acá está' }),
        duracionTxt(i.desde, i.hasta || hoyISO()), i.motivo_retiro || '—'
      ];
    })) : el('p', { class: 'ayuda', text: 'Todavía no se ha instalado en ningún equipo.' });

  const tablaMed = medidas.length ? tabla(['Fecha', 'Condición', 'mΩ', 'Δ vs su primera', 'V', '°C', ''],
    [...medidas].reverse().map(l => {
      const d = base ? ((Number(l.r_mohm) - base) / base) * 100 : null;
      return [fFecha(l.sesion.fecha), CONDICIONES[l.sesion.condicion]?.[0] || '—', nD(l.r_mohm, 2),
        d === null ? '—' : `${d >= 0 ? '+' : ''}${nD(d, 0)} %`,
        l.vdc !== null ? nD(l.vdc, 2) : '—', l.temp_c !== null ? nD(l.temp_c, 1) : '—',
        el('button', { class: 'btn chico', text: 'Ver medición', onclick: () => abrirSesion(l.sesion.id) })];
    }), { etiquetas: true })
    : el('p', { class: 'ayuda', text: 'Todavía no tiene mediciones. Se le van sumando solas a medida que se mide el banco donde esté instalada.' });

  poner(zona, acciones,
    u.estado === 'baja' ? el('p', { class: 'banda bad', text: `Dada de baja el ${fFecha(u.baja)}${u.baja_motivo ? ': ' + u.baja_motivo : ''}.` }) : null,
    el('section', { class: 'seccion' }, [el('h2', { text: 'Ficha' }), datos]),
    medidas.length ? el('section', { class: 'seccion' }, [
      el('h2', { text: 'Cómo viene evolucionando' }),
      el('div', { class: 'kpis' }, [
        kpi(nD(ult, 2) + ' mΩ', 'última medición'),
        kpi(base ? nD(base, 2) + ' mΩ' : '—', 'su primera medición'),
        kpi(delta === null ? '—' : `${delta >= 0 ? '+' : ''}${nD(delta, 0)} %`, 'desde entonces',
          delta !== null && delta >= 40 ? 'alerta' : delta !== null && delta >= 20 ? 'aviso' : ''),
        kpi(tend ? `${tend.mohmPorAño >= 0 ? '+' : ''}${nD(tend.mohmPorAño, 2)}` : '—', 'mΩ por año')
      ]),
      serie[0].puntos.length > 1 ? graficoTendencia(serie, { alto: 220 }) : el('p', { class: 'ayuda', text: 'Con una sola medición todavía no hay tendencia que mostrar.' })
    ]) : null,
    el('section', { class: 'seccion' }, [el('h2', { text: 'Dónde ha estado' }), tablaHist]),
    el('section', { class: 'seccion' }, [el('h2', { text: 'Sus mediciones' }), tablaMed]),
    u.notas ? el('section', { class: 'seccion' }, [el('h2', { text: 'Notas' }), el('p', { text: u.notas })]) : null
  );
}

function editarUnidad(u) {
  const f = {
    tag: el('input', { value: u.tag, placeholder: 'Ej.: BAT-090' }),
    serie: el('input', { value: u.n_serie || '' }), marca: el('input', { value: u.marca || '' }),
    modelo: el('input', { value: u.modelo || '' }), ah: numInput(u.ah ?? ''), v: numInput(u.v_nominal ?? ''),
    quimica: selectDe(QUIMICAS, u.quimica || 'vrla_gel'), fab: el('input', { type: 'date', value: u.fecha_fabricacion || '' }),
    ingreso: el('input', { type: 'date', value: u.ingreso || '' }),
    ubic: el('input', { value: u.ubicacion || '' }), notas: el('textarea', { rows: 2, value: u.notas || '' })
  };
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Guardar', onclick: async () => {
    const tag = f.tag.value.trim().toUpperCase();
    if (!tag) { return toast('La batería necesita un código', true); }
    btn.disabled = true;
    const r = await q('unidades').update({
      tag,
      n_serie: f.serie.value.trim() || null, marca: f.marca.value.trim() || null, modelo: f.modelo.value.trim() || null,
      ah: aNum(f.ah.value), v_nominal: aNum(f.v.value), quimica: f.quimica.value,
      fecha_fabricacion: f.fab.value || null, ingreso: f.ingreso.value || null,
      ubicacion: f.ubic.value.trim() || null, notas: f.notas.value.trim() || null
    }).eq('id', u.id);
    if (r.error) {
      btn.disabled = false;
      return toast(/duplicate key|unidades_tag_uq/i.test(r.error.message)
        ? `Ya hay otra batería con el código ${tag}.` : r.error.message, true);
    }
    cerrarModal(); toast('Batería guardada'); render();
  } });
  modal(`Batería ${u.tag}`, [
    el('p', { class: 'ayuda', text: 'El código es el que va pegado en la batería. Si tus baterías ya vienen numeradas de faena, pon acá ese número; dos baterías no pueden tener el mismo.' }),
    el('div', { class: 'bat-3col' }, [campo('Código *', f.tag), campo('N° de serie', f.serie), campo('Marca', f.marca)]),
    el('div', { class: 'bat-3col' }, [campo('Modelo', f.modelo), campo('Ah', f.ah), campo('Voltaje (V)', f.v)]),
    el('div', { class: 'bat-3col' }, [campo('Química', f.quimica), campo('Fecha de fabricación', f.fab), campo('Fecha de ingreso', f.ingreso)]),
    campo('Dónde está', f.ubic), campo('Notas', f.notas), btn
  ], { completo: true });
}

/* Propone el siguiente código libre siguiendo la numeración que ya se usa:
   si existe BAT-093, el siguiente es BAT-094, con los mismos dígitos. */
function sugerirTagUnidad(usados) {
  const n = new Set(usados.map(x => String(x).toUpperCase()));
  let pre = 'BAT-', ancho = 4, max = 0;
  for (const t of usados) {
    const m = String(t).toUpperCase().match(/^(.*?)(\d+)$/);
    if (!m) continue;
    const v = Number(m[2]);
    if (v >= max) { max = v; pre = m[1]; ancho = m[2].length; }
  }
  for (let i = max + 1; i < max + 10000; i++) {
    const t = pre + String(i).padStart(ancho, '0');
    if (!n.has(t)) return t;
  }
  return pre + Date.now();
}

// Dados un código inicial y una cantidad, arma la lista correlativa.
function tagsCorrelativos(inicial, n) {
  const m = String(inicial || '').trim().toUpperCase().match(/^(.*?)(\d+)$/);
  if (!m) return null;
  const pre = m[1], ancho = m[2].length, desde = Number(m[2]);
  return Array.from({ length: n }, (_, i) => pre + String(desde + i).padStart(ancho, '0'));
}

function darBaja(u, deshacer = false) {
  if (deshacer) {
    if (!confirm(`¿Devolver la batería ${u.tag} al taller como disponible?`)) return;
    rpc('dar_baja', { p_unidad: u.id, p_deshacer: true }).then(r => {
      if (r.error) return toast(r.error.message, true);
      toast('La batería vuelve al taller'); render();
    });
    return;
  }
  const fecha = el('input', { type: 'date', value: hoyISO() });
  const motivo = el('input', { placeholder: 'Ej.: resistencia al doble de su base, hinchada, con fuga…' });
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Dar de baja', onclick: async () => {
    btn.disabled = true;
    const r = await rpc('dar_baja', { p_unidad: u.id, p_fecha: fecha.value || hoyISO(), p_motivo: motivo.value.trim() || null });
    if (r.error) { btn.disabled = false; return toast(r.error.message, true); }
    cerrarModal(); toast('Batería dada de baja'); render();
  } });
  modal(`Dar de baja ${u.tag}`, [
    el('p', { class: 'ayuda', text: 'La batería sale del inventario disponible, pero su historial y sus mediciones se conservan: sirven para saber cuánto duró y por qué falló.' }),
    el('div', { class: 'bat-2col' }, [campo('Fecha de la baja', fecha), campo('Motivo', motivo)]), btn
  ]);
}

/* Instalar una batería del taller: se elige el equipo y la posición. */
async function instalarUnidad(u) {
  let sistemas;
  try { sistemas = await traerSistemas(); }
  catch (e) { return toast('No se pudieron cargar los equipos: ' + e.message, true); }
  const conPos = sistemas.filter(s => s.activo !== false && s.bancos.length);
  if (!conPos.length) return toast('No hay equipos con banco cargado', true);

  const selS = selectDe(Object.fromEntries(conPos.map(s => [s.id, `${s.tag} · ${s.nombre}`])), conPos[0].id);
  const selP = el('select');
  const fecha = el('input', { type: 'datetime-local', value: ahoraLocal() });
  const motivo = el('input', { placeholder: 'Por qué sale la que estaba (si hay una)' });
  const destino = selectDe({ taller: 'Vuelve al taller', baja: 'Se da de baja' }, 'taller');
  const aviso = el('p', { class: 'ayuda' });

  let ocupadas = new Map();
  const pintarPos = async () => {
    const s = conPos.find(x => String(x.id) === selS.value);
    const pos = s.bancos.flatMap(b => b.posiciones.map(p => ({ ...p, banco: b })));
    const { data: inst } = await q('instalaciones').select('posicion_id, unidad:unidades(id, tag, n_serie)')
      .in('posicion_id', pos.map(p => p.id)).is('hasta', null);
    ocupadas = new Map((inst || []).map(i => [i.posicion_id, i.unidad]));
    poner(selP, ...pos.map(p => el('option', { value: p.id,
      text: `${p.tag} · ${p.banco.nombre} pos. ${p.orden}` + (ocupadas.has(p.id) ? ` — ocupada por ${ocupadas.get(p.id).tag}` : ' — libre') })));
    pintarAviso();
  };
  const pintarAviso = () => {
    const ocup = ocupadas.get(Number(selP.value));
    aviso.textContent = ocup
      ? `Esa posición está ocupada por ${ocup.tag}${ocup.n_serie ? ' (' + ocup.n_serie + ')' : ''}: se retira y en su lugar queda ${u.tag}.`
      : 'La posición está libre.';
    aviso.className = ocup ? 'banda warn' : 'ayuda';
  };
  selS.addEventListener('change', pintarPos);
  selP.addEventListener('change', pintarAviso);
  await pintarPos();

  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Instalar', onclick: async () => {
    if (esFutura(fecha.value)) return;
    btn.disabled = true;
    const r = await rpc('instalar', { p_posicion: Number(selP.value), p_unidad: u.id, p_fecha: aMomentoISO(fecha.value),
      p_motivo: motivo.value.trim() || null, p_destino: destino.value });
    if (r.error) { btn.disabled = false; return toast('No se pudo instalar: ' + r.error.message, true); }
    cerrarModal(); toast('Batería instalada'); render();
  } });
  modal(`Instalar ${u.tag}`, [
    el('div', { class: 'bat-2col' }, [campo('Equipo', selS), campo('Posición', selP)]),
    aviso,
    el('div', { class: 'bat-3col' }, [campo('Fecha y hora', fecha, AYUDA), campo('Motivo del retiro', motivo), campo('La que sale', destino)]),
    btn
  ], { completo: true });
}

/* Retirar la batería de una posición sin poner otra. */
function retirarPosicion(posicionId, u, alTerminar) {
  const fecha = el('input', { type: 'datetime-local', value: ahoraLocal() });
  const motivo = el('input', { placeholder: 'Ej.: para prueba en taller, resistencia alta…' });
  const destino = selectDe({ taller: 'Vuelve al taller', baja: 'Se da de baja' }, 'taller');
  const btn = el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Retirar', onclick: async () => {
    if (esFutura(fecha.value)) return;
    btn.disabled = true;
    const r = await rpc('retirar', { p_posicion: posicionId, p_fecha: aMomentoISO(fecha.value),
      p_motivo: motivo.value.trim() || null, p_destino: destino.value });
    if (r.error) { btn.disabled = false; return toast('No se pudo retirar: ' + r.error.message, true); }
    cerrarModal(); toast('Batería retirada'); (alTerminar || render)();
  } });
  modal(`Retirar ${u?.tag || 'la batería'}`, [
    el('p', { class: 'ayuda', text: 'La posición queda vacía. Sus mediciones anteriores quedan amarradas a esta batería y la acompañan donde vaya.' }),
    el('div', { class: 'bat-3col' }, [campo('Fecha y hora', fecha, AYUDA), campo('Motivo', motivo), campo('Destino', destino)]), btn
  ]);
}

/* ===================================================================
   12c · ETIQUETAS
   Tres cosas distintas y por eso tres etiquetas, igual que el punto y el
   medidor de Cierre de Mes:
     · la UPS (o el equipo que sea) lleva su QR (SIS-…) pegado en el gabinete;
     · la BATERÍA puede llevar su QR (BTR-…), que se saca de a una desde su
       ficha: sirve para la que anda suelta y se lo lleva puesto
       al taller, a otro equipo o a la chatarra;
     · la POSICIÓN lleva su número, pegado en el rack, y el TAG y QR de la batería
       que está puesta HOY (la instalación sin fecha de retiro). El número no
       cambia nunca; si se reemplaza la batería, ese rótulo se vuelve a imprimir.
   =================================================================== */
const LEEME_BAT =
  'El QR de cada batería (BTR-…) se pega en la batería y la acompaña toda su vida:\n' +
  'al taller, a otro equipo o a la baja. Escanéalo desde la app para ver su historia.\n' +
  'El número de posición se pega en el rack, no en la batería: la posición no se mueve.\n' +
  'Ese rótulo nombra a la batería instalada: si la reemplazas, imprímelo de nuevo.\n\n';

const etiquetaDeUnidad = u => ({
  codigo: codigoUnidad(u.id), titulo: u.tag, clase: 'bateria', que: 'BATERÍA',
  carpeta: 'baterias', zip: 'QR_Baterias', leeme: LEEME_BAT,
  pie: [[u.marca, u.modelo].filter(Boolean).join(' '), u.ah ? `${n1(u.ah)} Ah` : null,
        u.n_serie ? 'serie ' + u.n_serie : null].filter(Boolean).join(' · ') || 'Batería'
});

/* La UPS: el código sale del id y no del TAG, porque el TAG se puede corregir y el QR ya
   está pegado. No lleva la ubicación ni el nombre (que suele ser el lugar: "Sala de control"):
   si el equipo se mueve, la etiqueta quedaría mintiendo. */
const conDato = t => !!t && !/^\s*(n\/?c|s\/?d|n\/?a|-+)?\s*$/i.test(t);   // "n/c" o "s/d" no se imprimen
const codigoSistema = id => 'SIS-' + id;
const LEEME_SIS =
  'El QR de cada equipo (SIS-…) se pega en el gabinete de la UPS, a la vista.\n' +
  'Escanéalo desde la app para abrir su ficha: baterías, mediciones e historial.\n\n';
const etiquetaDeSistema = s => ({
  codigo: codigoSistema(s.id), titulo: s.tag, clase: 'sistema', que: (s.tipo === 'otro' ? 'Equipo' : TIPOS[s.tipo] || 'Equipo').toUpperCase(),
  carpeta: 'equipos', zip: 'QR_UPS', leeme: LEEME_SIS,
  datos: [[s.marca, s.modelo].filter(conDato).join(' '), s.potencia_kva ? `${n1(s.potencia_kva)} kVA` : null,
          conDato(s.n_serie) ? 'Serie ' + s.n_serie : null].filter(Boolean)
});

async function etiquetasDe(ids) {
  const { data, error } = await q('v_unidades').select('*').in('id', ids).order('tag');
  if (error) return toast(error.message, true);
  modalEtiquetas((data || []).map(etiquetaDeUnidad), data?.[0]?.tag, 'Se pega en la batería. Imprímela a 2,5 cm de lado o más');
}

function modalEtiquetas(etq, tag, donde) {
  modal(etq.length === 1 ? `Etiqueta de ${tag}` : `${etq.length} etiquetas`, [
    el('p', { class: 'ayuda', text: donde + ' y protégela con cinta transparente.' }),
    el('p', { class: 'ayuda', text: 'Clic en una etiqueta para copiar su imagen. Mayús + clic copia solo el QR.' }),
    el('div', { class: 'etiquetas vista-previa' }, etq.map(A.etiquetaCopiable)),
    el('div', { class: 'fila', style: 'margin-top:14px' }, [
      el('button', { class: 'btn primario', text: 'Imprimir', onclick: () => A.imprimirEtiquetas(etq) }),
      el('button', { class: 'btn', text: 'Descargar como imágenes', onclick: e => A.descargarQR(etq, e.target) })
    ]),
    el('p', { class: 'ayuda', id: 'qr-paso' })
  ], { completo: etq.length > 2 });
}

async function vistaEtiquetasBat(c) {
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando…' })]);
  c.append(zona);
  let unis, sistemas;
  try { [unis, sistemas] = await Promise.all([traerUnidades(), traerSistemas()]); }
  catch (e) { poner(zona, el('p', { class: 'error', text: 'No se pudo cargar: ' + e.message })); return; }

  const conBanco = sistemas.filter(s => s.activo !== false && s.bancos.length);
  const cual = el('div', { class: 'bat-tabs' });
  const panel = el('div');
  let tab = 'rack';

  // ---- pestaña 1: los números del rack
  const selSis = selectDe(Object.fromEntries(conBanco.map(s => [s.id, `${s.tag} · ${s.nombre}`])), (conBanco.find(s => s.id === st.rotulosDe) || conBanco[0])?.id ?? '', conBanco.length ? null : '— sin equipos —');
  st.rotulosDe = null;   // solo vale para la llegada desde la ficha del equipo
  const prevPos = el('div');
  const buscaRack = A.crearBuscador(() => pintarRack(), 'Buscar: UPS-001, posición 5, BAT-007…');
  // La batería activa de cada posición: v_unidades solo da posición a la que sigue instalada,
  // así que después de un reemplazo aparece la que entró y no la que salió.
  const batEnPos = new Map(unis.filter(u => u.baja === null && u.posicion_id != null).map(u => [u.posicion_id, u]));
  const pintarRack = () => {
    const s = conBanco.find(x => String(x.id) === selSis.value);
    if (!s) return poner(prevPos, el('p', { class: 'vacio', text: 'Todavía no hay equipos con banco cargado.' }));
    const todos = s.bancos.flatMap(b => b.posiciones.map(p => ({ p, b, total: b.posiciones.length })));
    const consulta = buscaRack.valor().trim();
    const busq = A.buscarEn(todos, x => [s.tag, s.nombre, x.b.nombre, x.p.tag, 'posicion', String(x.p.orden),
      x.b.n_paralelo > 1 ? `cadena ${x.p.cadena} lugar ${x.p.lugar}` : '', batEnPos.get(x.p.id)?.tag], consulta);
    const nums = busq.lista;
    const faltan = s.bancos.map(b => ({ b, n: b.posiciones.filter(p => !batEnPos.has(p.id)).length })).filter(x => x.n);
    poner(prevPos,
      ...faltan.map(({ b, n }) => el('div', { class: 'banda warn' }, [
        el('span', { text: `${s.bancos.length > 1 ? b.nombre + ': ' : ''}${n === 1 ? '1 posición no tiene' : n + ' posiciones no tienen'} batería registrada, así que su rótulo sale sin QR. ` }),
        acceso.editar ? el('button', { class: 'btn chico', text: n === 1 ? 'Registrar la batería' : 'Registrar las baterías', onclick: () => completarBanco(s.id, b.id) }) : null])),
      busq.activa && busq.aprox
        ? el('p', { class: 'banda warn', text: nums.length ? `Nada coincide exacto con «${consulta}». Estos se parecen:` : `Nada coincide con «${consulta}», ni parecido.` })
        : null,
      el('p', { class: 'ayuda', text: `${nums.length} rótulo${nums.length === 1 ? '' : 's'}${busq.activa ? ' (los de la búsqueda; imprimir usa estos)' : ''}. Pégalos en el estante, en el orden en que vas a medir: el tester graba la lectura 001 en la posición 1.` }),
      nums.length ? el('p', { class: 'ayuda', text: 'Clic en un rótulo para copiar su imagen y pegarla en tu plantilla.' }) : null,
      el('div', { class: 'bat-rotulos' }, nums.map(x => A.hacerCopiable(rotuloPosicion(x.p, x.b, s, x.total, batEnPos.get(x.p.id)),
        () => lienzoRotulo(x.p, x.b, s, x.total, batEnPos.get(x.p.id)), `${s.tag}_posicion_${x.p.orden}`))),
      el('button', { class: 'btn primario', style: 'margin-top:14px', disabled: !nums.length || null, text: 'Imprimir los rótulos',
        onclick: () => A.imprimirHoja(el('div', { class: 'hoja-etiquetas' }, [
          el('div', { class: 'bat-rotulos' }, nums.map(x => rotuloPosicion(x.p, x.b, s, x.total, batEnPos.get(x.p.id))))])) }));
  };
  selSis.addEventListener('change', pintarRack);

  // ---- pestaña 2: los QR de las UPS
  const activos = sistemas.filter(s => s.activo !== false);
  const tiposHay = Object.keys(TIPOS).filter(t => activos.some(s => s.tipo === t));
  const selTipo = selectDe({ todos: 'Todos los equipos', ...Object.fromEntries(tiposHay.map(t => [t, TIPOS[t]])) }, tiposHay.includes('ups') ? 'ups' : 'todos');
  const prevSis = el('div');
  const buscaSis = A.crearBuscador(() => pintarSis(), 'Buscar: UPS-001, nombre, marca, ubicación…');
  const pintarSis = () => {
    const base = activos.filter(s => selTipo.value === 'todos' || s.tipo === selTipo.value);
    const consulta = buscaSis.valor().trim();
    const busq = A.buscarEn(base, s => [s.tag, codigoSistema(s.id), s.nombre, TIPOS[s.tipo], s.marca, s.modelo, s.n_serie, s.ubicacion], consulta);
    const etq = busq.lista.map(etiquetaDeSistema);
    poner(prevSis,
      busq.activa && busq.aprox
        ? el('p', { class: 'banda warn', text: etq.length ? `Nada coincide exacto con «${consulta}». Estos se parecen:` : `Nada coincide con «${consulta}», ni parecido.` })
        : null,
      el('div', { class: 'fila' }, [
        el('div', { class: 'bat-campo-corto' }, [campo('Cuáles', selTipo)]),
        el('button', { class: 'btn primario', style: 'align-self:flex-end', disabled: !etq.length || null,
          text: 'Imprimir', onclick: () => A.imprimirEtiquetas(etq) }),
        el('button', { class: 'btn', style: 'align-self:flex-end', disabled: !etq.length || null,
          text: 'Descargar como imágenes', onclick: e => A.descargarQR(etq, e.target) })
      ]),
      el('p', { class: 'ayuda', id: 'qr-paso' }),
      el('p', { class: 'ayuda', text: etq.length
        ? `${etq.length} etiqueta${etq.length === 1 ? '' : 's'}${busq.activa ? ' (las de la búsqueda; imprimir y descargar usan estas)' : ''} · entran unas 30 por hoja A4: ${hojas(etq.length, 30)}.`
        : 'Ningún equipo con ese filtro.' }),
      etq.length ? el('p', { class: 'ayuda', text: 'Clic en una etiqueta para copiar su imagen y pegarla en tu plantilla. Con Mayús + clic se copia solo el QR.' }) : null,
      el('div', { class: 'etiquetas vista-previa' }, etq.map(A.etiquetaCopiable)));
  };
  selTipo.addEventListener('change', pintarSis);

  const pintar = () => {
    poner(cual, ...[['rack', 'Números para el rack'], ['sis', 'QR de las UPS']].map(([k, txt]) =>
      el('button', { type: 'button', class: 'bat-tab' + (tab === k ? ' sel' : ''), text: txt,
        onclick: () => { tab = k; pintar(); } })));
    if (tab === 'rack') {
      poner(panel,
        el('p', { class: 'ayuda', text: 'Van pegados en el estante, no en la batería. Dicen qué posición es, en qué orden se mide y qué batería está puesta hoy; el QR abre la ficha de esa batería. Si reemplazas una batería, busca su posición acá e imprime de nuevo ese rótulo: sale con la que entró.' }),
        conBanco.length ? el('div', { class: 'bat-campo-corto' }, [campo('Equipo', selSis)]) : null,
        conBanco.length ? campo('Buscar posición o batería', buscaRack.caja) : null, prevPos);
      pintarRack();
    } else {
      poner(panel,
        el('p', { class: 'ayuda', text: 'Una por equipo, para pegar en el gabinete. Al escanearla desde la app se abre su ficha, con sus baterías, mediciones e historial. No dice el nombre ni la ubicación, porque si el equipo se mueve la etiqueta quedaría mintiendo.' }),
        campo('Buscar un equipo', buscaSis.caja), prevSis);
      pintarSis();
    }
  };
  poner(zona, cual, panel);
  pintar();
}

/* El dibujo del rótulo, en un canvas de 1260 x 450 px. */
function lienzoRotulo(p, b, s, total, bat) {
  const W = 1260, H = 450, B = 8, R = 30, NUM = 350, QR = 270, MQ = 44;
  const FUENTE = 'system-ui, "Segoe UI", Arial, sans-serif';
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d');
  const marco = () => {
    cx.beginPath(); cx.moveTo(B / 2 + R, B / 2);
    cx.arcTo(W - B / 2, B / 2, W - B / 2, H - B / 2, R); cx.arcTo(W - B / 2, H - B / 2, B / 2, H - B / 2, R);
    cx.arcTo(B / 2, H - B / 2, B / 2, B / 2, R); cx.arcTo(B / 2, B / 2, W - B / 2, B / 2, R); cx.closePath();
  };
  // el tamaño más grande, entre max y min, con que el texto entra en el ancho
  const cabe = (t, peso, max, min, ancho) => {
    let tam = max;
    for (; tam > min; tam -= 2) { cx.font = `${peso} ${tam}px ${FUENTE}`; if (cx.measureText(t).width <= ancho) break; }
    return tam;
  };
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H);
  cx.save(); marco(); cx.clip();
  cx.fillStyle = '#000'; cx.fillRect(0, 0, NUM, H);
  cx.fillStyle = '#fff'; cx.textAlign = 'center'; cx.textBaseline = 'alphabetic';
  cx.font = `700 38px ${FUENTE}`; cx.fillText('POSICIÓN', NUM / 2, 92);
  const num = String(p.orden);
  const tam = num.length <= 2 ? 250 : num.length === 3 ? 180 : 135;
  cx.font = `800 ${tam}px ${FUENTE}`; cx.fillText(num, NUM / 2, 92 + 40 + tam * 0.78);
  cx.font = `600 42px ${FUENTE}`; cx.fillText(`de ${total}`, NUM / 2, H - 38);
  cx.restore();

  // derecha: el QR de la batería y, debajo, el TAG de la posición
  const xQR = W - MQ - QR;
  if (bat) {
    const alto = QR + 48, y = (H - alto) / 2;
    const q = A.lienzoQR(codigoUnidad(bat.id), 720), n = qrcode(0, 'M'); n.addData(codigoUnidad(bat.id)); n.make();
    const m = q.width / (n.getModuleCount() + 8) * 4;   // el margen blanco que trae el lienzo: acá sobra
    cx.imageSmoothingEnabled = false;
    cx.drawImage(q, m, m, q.width - m * 2, q.height - m * 2, xQR, y, QR, QR);
    cx.imageSmoothingEnabled = true;
    const t = cabe(p.tag, 600, 38, 22, QR + 40);
    cx.font = `600 ${t}px ${FUENTE}`; cx.fillStyle = '#444'; cx.textAlign = 'center';
    cx.fillText(p.tag, xQR + QR / 2, y + alto);
  }

  // centro: equipo, batería y dónde va; se achica lo que haga falta para que entre
  const x0 = NUM + 40, ancho = (bat ? xQR : W) - x0 - 40;
  const lineas = [];
  const linea = (t, peso, max, color) => t && lineas.push({ t, peso, color, tam: cabe(t, peso, max, 26, ancho) });
  linea(s.tag, 800, 92, '#000');
  linea(bat ? bat.tag : 'Sin batería', 700, 84, '#000');
  const nombre = s.bancos.length > 1 ? b.nombre : (s.nombre || '');
  if (cabe(nombre, 500, 50, 38, ancho) > 38) linea(nombre, 500, 50, '#333');
  else {   // nombre largo: en dos líneas se lee mejor que en una letra diminuta
    const pal = nombre.split(' ');
    let k = 1; cx.font = `500 44px ${FUENTE}`;
    while (k < pal.length - 1 && cx.measureText(pal.slice(0, k + 1).join(' ')).width <= ancho) k++;
    linea(pal.slice(0, k).join(' '), 500, 44, '#333'); linea(pal.slice(k).join(' '), 500, 44, '#333');
  }
  if (b.n_paralelo > 1) linea(`cadena ${p.cadena} · lugar ${p.lugar}`, 500, 46, '#333');
  if (!bat) linea(p.tag, 500, 40, '#777');
  let y = (H - lineas.reduce((h, l) => h + l.tam * 1.2, 0)) / 2;
  cx.textAlign = 'left';
  for (const l of lineas) {
    cx.font = `${l.peso} ${l.tam}px ${FUENTE}`; cx.fillStyle = l.color; cx.fillText(l.t, x0, y + l.tam * 0.95);
    y += l.tam * 1.2;
  }
  cx.lineWidth = B; cx.strokeStyle = '#000'; marco(); cx.stroke();
  return cv;
}

/* El rótulo del rack: lo que se lee de lejos es el número de posición. El QR es el de la
   batería puesta hoy (BTR-…): al escanearlo se abre su ficha. Pantalla, hoja impresa e imagen
   copiada son el mismo dibujo, así la proporción (1260 x 450) no cambia aunque cambie el texto. */
const rotuloPosicion = (...a) => el('div', { class: 'etq-lienzo', title: a[4]?.tag || '' }, [lienzoRotulo(...a)]);

const hojas = (n, porHoja) => { const h = Math.ceil(n / porHoja); return h === 1 ? '1 hoja' : `${h} hojas`; };

/* Propone el siguiente TAG libre para un equipo nuevo: UPS-001, FV-002…
   El TAG es lo que lee la persona; el código del QR es el id y nunca cambia. */
function sugerirTagSistema(tipo, usados) {
  const pre = { ups: 'UPS', fv: 'FV', rectificador: 'RECT', banco_dc: 'BDC', otro: 'EQ' }[tipo] || 'EQ';
  const n = new Set(usados.map(t => String(t).toUpperCase()));
  for (let i = 1; i < 1000; i++) {
    const t = `${pre}-${String(i).padStart(3, '0')}`;
    if (!n.has(t)) return t;
  }
  return pre + '-' + Date.now();
}

/* ===================================================================
   13 · REGISTRO EN LA APP
   =================================================================== */
window.BAT = {
  alIniciar,
  acceso: () => acceso.ver,
  titulos: { bat_estado: 'Equipos y estado', bat_importar: 'Importar CSV del tester', bat_ficha: 'Equipo', bat_sesion: 'Medición',
    bat_unidades: 'Inventario de baterías', bat_unidad: 'Batería',
    bat_informes: 'Informes', bat_etiquetas: 'Etiquetas y números', bat_respaldo: 'Respaldo de Baterías y UPS',
    bat_accesos: 'Accesos a Baterías y UPS' },
  anchas: ['bat_estado', 'bat_ficha', 'bat_sesion', 'bat_importar', 'bat_informes', 'bat_etiquetas', 'bat_respaldo', 'bat_accesos', 'bat_unidades', 'bat_unidad'],
  vistas: { bat_estado: vistaEstado, bat_importar: vistaImportar, bat_ficha: vistaFicha, bat_sesion: vistaSesion,
    bat_unidades: vistaUnidades, bat_unidad: vistaUnidad,
    bat_informes: vistaInformes, bat_etiquetas: vistaEtiquetasBat, bat_respaldo: vistaRespaldo,
    bat_accesos: vistaAccesos },
  abrirCodigo, abrirCodigoSistema,
  // para pruebas
  _logica: { leerCSVFluke, analizarSesion, tendencia }
};
})();
