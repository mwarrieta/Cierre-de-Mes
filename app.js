/* ===================================================================
   app.js · Volta
   Dos interfaces sobre la misma base: Terreno (móvil) y Consola (PC).
   =================================================================== */
(function () {
const { sb, idb } = DB;
const C = window.CONFIG;

// ------------------------------------------------------------------ estado
const S = {
  usuario: null,           // fila de cierre_mes.usuarios
  catalogo: null,
  periodo: campanaSugerida(),          // campaña de toma; ver nombreCampana()
  periodoConsumo: primerDiaDelMes(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1)),
  periodoCF: primerDiaDelMes(new Date()),   // Casa de Fuerza: generadores y recargas
  lecturas: [],            // lecturas del periodo
  ultimas: [],             // última lectura conocida por variable
  pendientes: 0,
  vista: 'terreno',
  filtro: '',
  soloPendientes: false,   // en terreno, ver solo lo que falta
  agrupar: 'grupo'         // los puntos se agrupan solo por grupo (el sitio se eliminó)
};

// ------------------------------------------------------------------ utilidades
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, props = {}, hijos = []) => {
  const n = document.createElement(tag);
  let valor;
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    // Un <textarea> ignora el atributo value: hay que asignar la propiedad. Sin esto,
    // al editar un aviso o un punto el texto guardado aparecía vacío y se borraba al guardar.
    else if (k === 'value' && (tag === 'textarea' || tag === 'select')) valor = v;
    else if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v);
  }
  for (const h of [].concat(hijos)) if (h) n.append(h);
  if (valor !== undefined && valor !== null) n.value = valor;
  return n;
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function primerDiaDelMes(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}
const MESES = ['enero','febrero','marzo','abril','mayo','junio',
               'julio','agosto','septiembre','octubre','noviembre','diciembre'];
function nombrePeriodo(p) {
  const [a, m] = p.split('-');
  return `${MESES[+m - 1]} ${a}`;
}

/* ------------------------------------------------------------------
   CAMPAÑA vs MES DE CONSUMO
   La lectura del 1 de septiembre menos la del 1 de agosto es el consumo
   de AGOSTO. Por eso la toma de un mes cierra el mes anterior, y en las
   pantallas de terreno se dice así: "septiembre 2026 · cierra agosto".
   En Consumos e informes el periodo ya es el mes consumido, no la toma.
   ------------------------------------------------------------------ */
function mesAnterior(p) {
  const [a, m] = p.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 2, 1));
  return d.toISOString().slice(0, 10);
}
function nombreCampana(p) {
  return `${nombrePeriodo(p)} · cierra ${nombrePeriodo(mesAnterior(p)).split(' ')[0]}`;
}
// Cerca de fin de mes lo normal es adelantar la toma: son muchos puntos y no
// alcanzan a hacerse todos el día 1. Desde el día 25 la app propone la campaña
// del mes siguiente, que es la que en verdad se está tomando.
function campanaSugerida(hoy = new Date()) {
  const d = hoy.getDate() >= 25
    ? new Date(hoy.getFullYear(), hoy.getMonth() + 1, 1)
    : hoy;
  return primerDiaDelMes(d);
}
// Lee un número escrito a mano con coma o con punto decimal.
// "18355,914" y "18355.914" valen lo mismo; "1.234,5" -> 1234.5; "18.355" (punto + 3 dígitos) son miles.
function aNumero(t) {
  let s = String(t ?? '').trim().replace(/\s/g, '');
  if (s === '') return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
// Número -> texto para un campo de captura, con coma decimal.
const aTextoCampo = v => (v === null || v === undefined || v === '') ? '' : String(v).replace('.', ',');

function num(v, dec = 0) {
  if (v === null || v === undefined || v === '') return '—';
  return Number(v).toLocaleString('es-CL', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
function fechaCorta(iso) {
  if (!iso) return '—';
  // Una fecha sola (2025-03-01) se lee como medianoche UTC: en Chile salía el día anterior.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const d = m ? new Date(+m[1], m[2] - 1, +m[3]) : new Date(iso);
  return d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: '2-digit' });
}
function fechaHora(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-CL',
    { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}
const UNIDAD = { kWh: 'kWh', MWh: 'MWh', m3: 'm³', L: 'L', Hrs: 'h', kW: 'kW' };

// Para los ejes: 4.898.081 es ilegible en una etiqueta de 10px. 4,9 M sí se lee.
function numCorto(v) {
  const n = Math.abs(Number(v));
  if (n >= 1e9) return (v / 1e9).toLocaleString('es-CL', { maximumFractionDigits: 1 }) + ' MM';
  if (n >= 1e6) return (v / 1e6).toLocaleString('es-CL', { maximumFractionDigits: 1 }) + ' M';
  if (n >= 1e4) return (v / 1e3).toLocaleString('es-CL', { maximumFractionDigits: 0 }) + ' k';
  return num(v);
}

let tostadaTimer;
// Los errores técnicos de la base de datos y de la red vienen en inglés; aquí se pasan
// a un español que se entienda en terreno. Lo que no se reconoce queda tal cual.
const ERRORES_ES = [
  [/statement timeout/i, 'El servidor tardó demasiado en responder. Intenta de nuevo en unos segundos.'],
  [/failed to fetch|networkerror|load failed|network request failed/i, 'No hay conexión con el servidor. Revisa tu señal e intenta de nuevo.'],
  [/jwt expired|invalid jwt|refresh token/i, 'Tu sesión venció. Cierra sesión y vuelve a entrar.'],
  [/row-level security|permission denied|not authorized|insufficient privilege/i, 'No tienes permiso para hacer esto.'],
  [/duplicate key value/i, 'Ese registro ya existe.'],
  [/violates foreign key/i, 'Esto está en uso en otro registro y no se puede cambiar así.'],
  [/violates not-null|null value in column/i, 'Falta completar un dato obligatorio.'],
  [/violates check constraint/i, 'Hay un valor que no es válido.'],
  [/invalid input syntax/i, 'Hay un dato escrito en un formato que no corresponde.'],
  [/payload too large|entity too large|exceeded the maximum allowed size/i, 'El archivo es demasiado pesado.'],
  [/the resource already exists/i, 'Ese archivo ya existe.'],
  [/object not found|bucket not found/i, 'No se encontró el archivo.'],
  [/quota|storage.*full|quotaexceeded/i, 'No queda espacio en el dispositivo.'],
  [/timeout|timed out|aborted/i, 'La operación tardó demasiado. Intenta de nuevo.']
];
function traducirError(msg) {
  const t = String(msg ?? '');
  const hit = ERRORES_ES.find(([re]) => re.test(t));
  return hit ? hit[1] : t;
}

function toast(msg, malo = false) {
  const t = $('#toast');
  if (malo) {
    // "No se pudo X: <detalle técnico>" → se traduce el detalle y se conserva el encabezado.
    const i = String(msg).indexOf(': ');
    const trad = i > 0 ? traducirError(String(msg).slice(i + 2)) : traducirError(msg);
    msg = i > 0 && trad !== String(msg).slice(i + 2) ? String(msg).slice(0, i) + ': ' + trad
        : i > 0 ? msg : trad;
  }
  t.textContent = msg;
  t.className = 'toast' + (malo ? ' bad' : '');
  t.hidden = false;
  clearTimeout(tostadaTimer);
  tostadaTimer = setTimeout(() => { t.hidden = true; }, malo ? 5000 : 2600);
}

/* El modal es uno solo. Opciones:
   - completo: ocupa toda la pantalla (la captura en terreno).
   - subtitulo: segunda línea bajo el título.
   - alPedirCerrar: qué hacer cuando la persona toca ✕, el fondo o Escape. Sirve para
     preguntar antes de perder lo escrito. Sin esta opción, se cierra directo. */
let _modalOpts = {};
function modal(titulo, nodo, opts = {}) {
  _modalOpts = opts || {};
  $('#modal-titulo').textContent = titulo;
  const sub = $('#modal-subtitulo');
  // El subtítulo admite texto o nodos: la ficha de validación lo usa para sus chips.
  const st = _modalOpts.subtitulo;
  const conChips = !!(st && typeof st === 'object');
  if (conChips) { sub.replaceChildren(...[].concat(st).filter(Boolean)); sub.hidden = false; }
  else { sub.textContent = st || ''; sub.hidden = !st; }
  sub.classList.toggle('con-chips', conChips);
  $('#modal').classList.toggle('completo', !!_modalOpts.completo);
  $('#modal').classList.toggle('titulo-grande', !!_modalOpts.tituloGrande);
  $('#modal-cuerpo').replaceChildren(...[].concat(nodo));
  $('#modal').hidden = false;
  document.body.classList.add('con-modal');
}
function cerrarModal() {
  _modalOpts = {};
  $('#modal').hidden = true;
  $('#modal').classList.remove('completo');
  $('#modal').classList.remove('titulo-grande');
  $('#modal-cuerpo').replaceChildren();
  document.body.classList.remove('con-modal');
}
function pedirCerrarModal() {
  if ($('#modal').hidden) return;
  const f = _modalOpts.alPedirCerrar;
  if (f) f(); else cerrarModal();
}

// El orden de los grupos es parte del formato del informe: viene de la columna
// `orden` de la tabla grupos, editable en Configuración → Grupos. Los grupos
// sin orden y los puntos sin grupo van al final.
function ordenGrupo(nombre) {
  if (!nombre) return 9999;
  const g = (S.catalogo?.grupos || []).find(x => x.nombre === nombre);
  return g && g.orden != null ? g.orden : 999;
}
function compararGrupos(a, b) {
  return ordenGrupo(a) - ordenGrupo(b) || String(a || '').localeCompare(String(b || ''));
}

// El sitio se eliminó: un punto se describe por sus grupos de reporte.
const gruposDe = p => (p?.grupos && p.grupos.length ? [...p.grupos].sort(compararGrupos) : []);
const gruposTexto = p => gruposDe(p).join(' · ') || 'Sin grupo';

const esSupervisor = () => ['admin', 'supervisor'].includes(S.usuario?.rol);
const esAdmin = () => S.usuario?.rol === 'admin';

// ------------------------------------------------------------------ login
$('#form-login').addEventListener('submit', async e => {
  e.preventDefault();
  const boton = e.target.querySelector('button');
  boton.disabled = true; boton.textContent = 'Entrando…';
  const { error } = await sb.auth.signInWithPassword({
    email: $('#login-correo').value.trim(),
    password: $('#login-clave').value
  });
  boton.disabled = false; boton.textContent = 'Entrar';
  if (error) {
    const p = $('#login-error');
    p.textContent = error.message === 'Invalid login credentials'
      ? 'Correo o contraseña incorrectos.'
      : (!navigator.onLine || DB.esErrorDeRed(error))
        ? 'Sin señal: para entrar necesitas conexión. Si ya habías entrado antes en este teléfono, vuelve a abrir la app: abre sin señal.'
        : error.message;
    p.hidden = false;
    return;
  }
  await arrancar().catch(falloAlArrancar);
});

// Cada persona cambia su propia contraseña sin depender del panel de Supabase
// ni de que alguien se la reasigne: si eso cuesta, nadie cambia la que le dieron.
// recuperacion = viene del link del correo "¿Olvidaste tu contraseña?".
$('#btn-clave').addEventListener('click', () => abrirCambioClave());
function abrirCambioClave({ recuperacion = false } = {}) {
  const nueva = el('input', { type: 'password', autocomplete: 'new-password' });
  const otra  = el('input', { type: 'password', autocomplete: 'new-password' });
  const aviso = el('p', { class: 'banda warn', hidden: true });
  const boton = el('button', { class: 'btn primario grande', text: 'Cambiar la contraseña',
    onclick: async () => {
      const a = nueva.value, b = otra.value;
      const problema =
        a.length < 8 ? 'La contraseña debe tener al menos 8 caracteres.' :
        a !== b ? 'Las dos contraseñas no coinciden.' :
        /^(?:\d+|[a-zA-Z]+)$/.test(a) ? 'Mezcla letras y números: solo letras o solo números se adivina rápido.' :
        null;
      if (problema) { aviso.textContent = problema; aviso.hidden = false; return; }
      if (!navigator.onLine) { aviso.textContent = 'Necesitas señal para cambiar la contraseña.'; aviso.hidden = false; return; }
      boton.disabled = true;
      const { error } = await sb.auth.updateUser({ password: a });
      boton.disabled = false;
      if (error) { aviso.textContent = error.message; aviso.hidden = false; return; }
      cerrarModal();
      toast(recuperacion ? 'Listo: contraseña nueva guardada. Ya estás dentro.'
                         : 'Contraseña cambiada. Se usa la nueva la próxima vez que entres.');
    } });

  modal(recuperacion ? 'Crea tu contraseña nueva' : 'Cambiar mi contraseña', el('div', {}, [
    recuperacion ? el('p', { class: 'banda acento', text:
      'Entraste con el enlace del correo. Escribe una contraseña nueva para tu cuenta.' }) : null,
    el('p', { class: 'ayuda', text: `Cuenta: ${S.usuario?.correo || ''}` }),
    el('label', { text: 'Contraseña nueva' }, [nueva]),
    el('label', { text: 'Repítela' }, [otra]),
    aviso,
    boton,
    el('p', { class: 'ayuda', text:
      'Al menos 8 caracteres, con letras y números. La sesión abierta sigue funcionando; ' +
      'la contraseña nueva se usa la próxima vez que entres.' })
  ]));
}

// ¿Olvidaste tu contraseña? · Supabase manda un correo con un enlace que vuelve
// a ESTA página (redirectTo) y abre el formulario de contraseña nueva.
// Para que el enlace no termine en otra app, la URL de esta página tiene que estar
// en Supabase → Authentication → URL Configuration → Redirect URLs.
$('#btn-olvide').addEventListener('click', () => {
  const correo = el('input', { type: 'email', autocomplete: 'username', value: $('#login-correo').value.trim() });
  const aviso = el('p', { class: 'banda warn', hidden: true });
  const boton = el('button', { class: 'btn primario grande', text: 'Enviarme el enlace', onclick: async () => {
    const c = correo.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(c)) { aviso.textContent = 'Escribe el correo con el que entras a la app.'; aviso.hidden = false; return; }
    if (!navigator.onLine) { aviso.textContent = 'Necesitas señal para pedir el enlace.'; aviso.hidden = false; return; }
    boton.disabled = true; boton.textContent = 'Enviando…';
    const volver = location.origin + location.pathname.replace(/index\.html$/, '');
    const { error } = await sb.auth.resetPasswordForEmail(c, { redirectTo: volver });
    boton.disabled = false; boton.textContent = 'Enviarme el enlace';
    if (error) {
      aviso.textContent = /rate|seconds/i.test(error.message)
        ? 'Ya se pidió un enlace hace poco. Espera un minuto y vuelve a intentarlo.' : error.message;
      aviso.hidden = false; return;
    }
    // Mismo mensaje exista o no la cuenta: no se revela qué correos están registrados.
    modal('Revisa tu correo', el('div', {}, [
      el('p', { text: `Si ${c} tiene cuenta en Volta, te llegará un correo con un enlace para crear una contraseña nueva.` }),
      el('p', { class: 'ayuda', text: 'Ábrelo en este mismo teléfono o computador. El enlace sirve una sola vez y vence en una hora. Si no llega en unos minutos, revisa la carpeta de spam.' }),
      el('button', { class: 'btn grande', text: 'Entendido', onclick: cerrarModal })
    ]));
  } });
  modal('Recuperar contraseña', el('div', {}, [
    el('p', { class: 'ayuda', text: 'Te mandamos un enlace al correo para que crees una contraseña nueva.' }),
    el('label', { text: 'Correo' }, [correo]),
    aviso, boton
  ]));
});

// Enlace del correo vencido o ya usado: se avisa en el login en vez de fallar callado.
if (window.__errorEnlace) {
  $('#login-error').textContent = 'El enlace para recuperar la contraseña venció o ya se usó. ' +
    'Pide uno nuevo con "¿Olvidaste tu contraseña?".';
  $('#login-error').hidden = false;
  history.replaceState(null, '', location.pathname + location.search);
}

$('#btn-salir').addEventListener('click', async () => {
  const p = await DB.pendientes();
  if (p.length && !confirm(`Tienes ${p.length} registro(s) sin sincronizar. Si cierras sesión se quedan guardados en este dispositivo. ¿Salir igual?`)) return;
  await DB.perfilCache.borrar().catch(() => {});   // salir de verdad: ya no se abre sin sesión
  await sb.auth.signOut();
  location.reload();
});

// ------------------------------------------------------------------ arranque
// Espera como máximo `ms`: con señal mala una llamada puede colgarse un minuto
// y la app se quedaría en blanco.
const conTope = (prom, ms) => {
  let t;
  return Promise.race([
    prom,
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error('Tardó demasiado en responder')), ms); })
  ]).finally(() => clearTimeout(t));
};

// Quién es la persona, sin exigir señal.
//   user      → el servidor confirmó la sesión
//   sinRed    → no se pudo preguntar (sin señal o señal mala): NO es motivo para sacarla
//   sinSesion → el servidor respondió y la sesión no sirve: hay que entrar de nuevo
async function quienSoy() {
  if (!navigator.onLine) return { sinRed: true };
  try {
    const { data: { user }, error } = await conTope(sb.auth.getUser(), 6000);
    if (user) return { user };
    if (error && DB.esErrorDeRed(error)) return { sinRed: true };
    return { sinSesion: true };
  } catch (e) {
    return DB.esErrorDeRed(e) ? { sinRed: true } : { sinSesion: true };
  }
}

// Sesión vencida con registros sin enviar: se vuelve a la pantalla de entrada.
// Los registros siguen en el aparato; al entrar, se envían solos.
async function reingresar() {
  const n = (await DB.pendientes()).length;
  mostrarLogin(`Entra de nuevo para enviar ${n ? n + ' registro(s) guardados' : 'lo pendiente'}. No se perdió nada.`);
}

// Tres pantallas, una a la vez: carga (al abrir), entrada (login) y la app. La app no se
// muestra hasta tener el menú y la portada listos: antes se veía el menú completo un
// segundo y recién después se ordenaba por módulos.
function mostrarCarga() {
  $('#vista-login').classList.remove('activa'); $('#vista-carga').classList.add('activa'); $('#app').hidden = true;
}
function mostrarApp() {
  $('#vista-login').classList.remove('activa'); $('#vista-carga').classList.remove('activa'); $('#app').hidden = false;
}
function mostrarLogin(mensaje) {
  $('#vista-carga').classList.remove('activa');
  $('#vista-login').classList.add('activa'); $('#app').hidden = true;
  if (mensaje) { $('#login-error').textContent = mensaje; $('#login-error').hidden = false; }
}

async function arrancar() {
  mostrarCarga();
  const guardado = await DB.perfilCache.leer().catch(() => null);
  const quien = await quienSoy();
  let perfil = null;

  if (quien.user) {
    const { data, error } = await conTope(
      sb.from('usuarios').select('*').eq('id', quien.user.id).single(), 8000
    ).catch(e => ({ data: null, error: e }));
    if (data) { perfil = data; DB.perfilCache.guardar(data).catch(() => {}); S.sinConexionAlAbrir = false; }
    else if (error && DB.esErrorDeRed(error) && guardado && guardado.id === quien.user.id) {
      perfil = guardado; S.sinConexionAlAbrir = true;           // señal mala: se abre con lo guardado
    } else {
      mostrarLogin('Tu cuenta existe pero no está dada de alta en Volta. Pídele a un administrador que te agregue.');
      await sb.auth.signOut();
      return;
    }
  } else if (quien.sinRed) {
    // Sin señal: abre con el perfil de la última vez. Sin perfil guardado (primera
    // vez en este teléfono) no hay otra salida que conectarse.
    if (!guardado) { mostrarLogin('Sin señal: la primera vez que entras en este teléfono necesitas conexión.'); return; }
    perfil = guardado; S.sinConexionAlAbrir = true;
  } else {
    mostrarLogin();
    return;
  }
  S.usuario = perfil;
  S.sesionVencida = false;

  $('#menu-usuario').textContent = `${perfil.nombre} · ${perfil.rol}`;
  // La condición de beta la decía la leyenda del pie; ahora vive acá, una sola vez.
  const pieVer = $('#menu-version');
  if (pieVer) pieVer.textContent = `Versión ${C.VERSION || '—'} · beta`;
  // Punto en el ícono de sugerencias hasta que se use por primera vez.
  const puntoSug = $('#btn-sugerencia .punto-nuevo');
  if (puntoSug && !vioSugerencia()) {
    puntoSug.hidden = false;
    setTimeout(() => { if (!vioSugerencia()) toast('¿Algo falla o se puede mejorar? El globo de arriba a la derecha es para contarlo'); }, 1200);
  }

  // Viene del enlace "recuperar contraseña": ya hay sesión, falta la clave nueva.
  if (window.__recuperacion) {
    window.__recuperacion = false;
    history.replaceState(null, '', location.pathname + location.search);
    setTimeout(() => abrirCambioClave({ recuperacion: true }), 0);
  }

  // opciones de menú según rol
  $$('#menu [data-rol]').forEach(b => {
    const req = b.dataset.rol;
    const ok = req === 'admin' ? esAdmin()
             : req === 'casa_fuerza' ? (esSupervisor() || !!S.usuario.casa_fuerza)
             : req === 'baterias' ? false            // se decide más abajo, con la base
             : esSupervisor();
    b.hidden = !ok;
  });

  try { S.catalogo = await conTope(DB.catalogo(), 12000); }
  catch (e) {
    // Con señal mala se usa el catálogo guardado en vez de dejar la app en blanco.
    const local = await DB.leerCache('principal').catch(() => null);
    if (!local) { mostrarApp(); toast('No se pudo bajar el catálogo: ' + e.message, true); return; }
    S.catalogo = local;
  }

  // Casa de Fuerza solo aparece si hay generadores dentro del alcance del
  // usuario: a un supervisor de otra empresa no le sirve un menú vacío.
  if (!S.usuario.casa_fuerza && !(S.catalogo.generadores || []).length) {
    $$('#menu [data-rol="casa_fuerza"]').forEach(b => { b.hidden = true; });
  }
  // Baterías (baterias.js): el menú aparece solo si la base dice que esta cuenta
  // tiene acceso. Los admin lo tienen siempre; el resto, si un admin se lo da.
  let verBat = false;
  if (window.BAT) {
    Object.assign(TITULOS, window.BAT.titulos);
    try { verBat = await conTope(window.BAT.alIniciar(), 8000); DB.guardarCache('acceso-baterias', verBat); }
    catch (e) {
      console.warn(e);
      // Sin señal no se puede preguntar: se mantiene lo que valía la última vez.
      if (DB.esErrorDeRed(e) || S.sinConexionAlAbrir) verBat = !!(await DB.leerCache('acceso-baterias').catch(() => false));
    }
  }
  $$('#menu [data-rol="baterias"]').forEach(b => { b.hidden = !verBat; });
  $('#btn-admin').hidden = !esAdmin();
  construirNavInferior();

  // En iOS, Safari borra el almacenamiento tras unos días sin usar el sitio.
  // Pedir persistencia lo evita, y solo se concede si la app está instalada.
  DB.pedirPersistencia();
  // Las bandas esperadas se refrescan solas, sin que nadie las espere.
  DB.refrescarBandas();
  await cargarNC();
  await cargarEventos();

  await refrescarDatos();
  await actualizarConexion();
  revisarVersion();
  // Al abrir la app se muestra una portada sin datos; se navega desde el menú.
  ir('inicio');
  mostrarApp();                    // recién ahora: menú y portada ya están armados
  if (navigator.onLine) sincronizar(true);
}

async function refrescarDatos() {
  if (navigator.onLine) {
    try {
      S.lecturas = await conTope(DB.lecturasDelPeriodo(S.periodo), 12000);
      S.ultimas = await conTope(DB.ultimasLecturas(), 12000);
      return;
    } catch (e) { console.warn(e); }
  }
  S.lecturas = await DB.lecturasCache(S.periodo);
  S.ultimas = await DB.ultimasCache();
}

// ------------------------------------------------------------------ conexión y cola
async function actualizarConexion() {
  const cola = await DB.pendientes();
  S.pendientes = cola.length;
  const chip = $('#chip-conexion');
  if (!navigator.onLine) { chip.className = 'chip off'; chip.textContent = 'Sin señal'; }
  else if (S.pendientes)  { chip.className = 'chip cola'; chip.textContent = `${S.pendientes} por enviar`; }
  else                    { chip.className = 'chip on';  chip.textContent = 'Al día'; }

  // Un chip discreto es fácil de ignorar. Si hay algo sin enviar, se ve sí o sí.
  const b = $('#banner-cola');
  if (!S.pendientes) { b.hidden = true; return; }
  const masViejo = Math.min(...cola.map(x => x.creado || Date.now()));
  const horas = Math.floor((Date.now() - masViejo) / 3600e3);
  const antiguedad = horas < 1 ? 'hace menos de una hora'
    : horas < 48 ? `hace ${horas} horas` : `hace ${Math.floor(horas / 24)} días`;
  b.hidden = false;
  poner(b,
    el('span', { class: 'crece', html:
      `<b>${S.pendientes} registro(s) sin enviar</b> · el más antiguo, ${antiguedad}. ` +
      (S.sesionVencida ? 'Tu sesión venció: entra de nuevo con señal para enviarlos.'
        : navigator.onLine ? 'Hay señal: se están enviando.' : 'Se enviarán solos cuando vuelva la señal.') }),
    ...(S.sesionVencida ? [el('button', { class: 'btn chico primario', text: 'Entrar para enviar', onclick: reingresar })] : []),
    el('button', { class: 'btn chico', text: 'Ver dispositivo', onclick: () => ir('dispositivo') }));
}

async function sincronizar(silencioso = false) {
  const cola = await DB.pendientes();
  if (!cola.length) { if (!silencioso) toast('No hay nada pendiente por enviar'); return; }
  if (!navigator.onLine) { if (!silencioso) toast('Sin señal. Se enviará solo cuando vuelva.', true); return; }

  $('#btn-sync').disabled = true;
  const r = await DB.sincronizar(null, !silencioso);   // a mano se reintenta todo
  $('#btn-sync').disabled = false;

  await refrescarDatos();
  await actualizarConexion();
  render();

  if (r.sinSesion) {
    S.sesionVencida = true;
    await actualizarConexion();
    toast('Tu sesión venció. Tus registros siguen guardados: toca «Entrar para enviar» y vuelve a entrar con señal.', true);
    return;
  }
  if (r.fallidos) toast(`Enviados ${r.enviados}. Quedaron ${r.fallidos} con error.`, true);
  else if (r.enviados) toast(`${r.enviados} registro(s) enviados`);
}

$('#btn-sync').addEventListener('click', () => sincronizar());
window.addEventListener('online',  () => { actualizarConexion(); sincronizar(true); });
window.addEventListener('offline', () => actualizarConexion());

// ------------------------------------------------------------------ navegación
/* Dos formas de navegar según el aparato (los cortes son los mismos que en el CSS):
   · ≥900px (PC, tablet horizontal): barra lateral con secciones plegables.
   · <900px (celular, tablet vertical): barra inferior; al tocar una sección se abre
     un panel con sus pantallas. El ☰ queda solo para la cuenta.
   Las pantallas y sus permisos salen de #menu: ahí se define qué ve cada rol. */
let hojaGrupo = null;          // sección cuyo panel está abierto en la barra inferior
let ultimaVistaNav = null;     // para abrir la sección solo cuando cambia la pantalla

function actualizarVelo() {
  $('#velo').hidden = !($('#menu').classList.contains('abierto') || hojaGrupo);
}
function menuAbierto(abrir) {
  if (abrir) cerrarHoja();
  $('#menu').classList.toggle('abierto', abrir);
  actualizarVelo();
}
function cerrarHoja() {
  hojaGrupo = null;
  $('#hoja').hidden = true;
  $$('#navinf .tab').forEach(t => t.setAttribute('aria-expanded', 'false'));
  actualizarVelo();
}
function abrirHoja(grupo) {
  $('#menu').classList.remove('abierto');
  hojaGrupo = grupo.dataset.grupo;
  const hoja = $('#hoja');
  $('#hoja-tit').textContent = $('.grupo-nombre', grupo).textContent;
  $('.panel-nav-lista', hoja).replaceChildren(...$$('.grupo-items button[data-vista]', grupo)
    .filter(b => !b.hidden)
    .map(b => el('button', {
      type: 'button', class: b.dataset.vista === S.vista ? 'sel' : null,
      text: b.textContent.trim(), onclick: () => ir(b.dataset.vista)
    })));
  hoja.hidden = false;
  $$('#navinf .tab').forEach(t =>
    t.setAttribute('aria-expanded', String(t.dataset.grupo === hojaGrupo)));
  actualizarVelo();
}

function ponerGrupo(g, abierto) {
  g.classList.toggle('abierto', abierto);
  $('.grupo-cab', g)?.setAttribute('aria-expanded', String(abierto));
}
// Una sección abierta a la vez en la barra lateral.
$$('#menu .grupo-cab:not([data-vista])').forEach(cab => cab.addEventListener('click', () => {
  const g = cab.closest('.menu-grupo');
  const abrir = !g.classList.contains('abierto');
  $$('#menu .menu-grupo.abierto').forEach(o => ponerGrupo(o, false));
  ponerGrupo(g, abrir);
}));

// Marca la pantalla actual en la barra lateral y en la inferior. Se llama desde
// render(), así que cubre todos los caminos (menú, escaneo, ficha de un punto).
function marcarNav() {
  let actual = null;
  $$('#menu button[data-vista]').forEach(b => {
    const sel = b.dataset.vista === S.vista;
    b.classList.toggle('sel', sel);
    if (sel) actual = b.closest('.menu-grupo');
  });
  $$('#menu .menu-grupo').forEach(g => g.classList.toggle('tiene-sel', g === actual));
  // La sección de la pantalla actual se abre sola, pero solo cuando la pantalla
  // cambia: si alguien abrió otra a mano, un refresco de datos no se la cierra.
  if (S.vista !== ultimaVistaNav) {
    ultimaVistaNav = S.vista;
    $$('#menu .menu-grupo').forEach(g =>
      ponerGrupo(g, g === actual && !$('.grupo-cab[data-vista]', g)));
  }
  $$('#navinf .tab').forEach(t =>
    t.classList.toggle('sel', !!actual && t.dataset.grupo === actual.dataset.grupo));
  document.body.classList.toggle('ficha-abierta', !!S.puntoAbierto);
  if (S.puntoAbierto) cerrarHoja();
}

/* ---------- módulos ----------
   La app tiene tres zonas, y cada una muestra solo su propio menú:
     Cierre de Mes   (lecturas mensuales: terreno, revisión, informes, generadores)
     Baterías        (mediciones eventuales del tester, análisis e informes)
     Administración  (usuarios, accesos, auditoría; solo admin, entra por el engranaje)
   El módulo se deduce de la pantalla: cada grupo del menú lleva data-mod. */
const MODULOS = { cm: 'Cierre de Mes', bat: 'Baterías y UPS', adm: 'Administración' };
const MOD_ELEGIBLES = ['cm', 'bat'];
const enMovil = () => window.matchMedia('(max-width:899px)').matches;
// En el celular la app queda en "modo terreno": solo lo que sirve para cargar
// datos. Las secciones marcadas data-solo-pc se esconden (el CSS hace lo visual;
// aquí se decide lo que además hay que recalcular). El rol manda igual: esto
// nunca muestra algo que el permiso no permita, solo esconde de más.
const verTodoMovil = () => sessionStorage.getItem('volta-ver-todo') === '1';
const modoTerreno = () => enMovil() && !verTodoMovil();
const vistaSoloPc = v => !!$$('#menu [data-vista]').find(b => b.dataset.vista === v)
  ?.closest('[data-solo-pc]');

function pintarVerTodo() {
  const ver = verTodoMovil();
  document.body.classList.toggle('ver-todo', ver);
  const b = $('#btn-vertodo');
  if (b) b.textContent = ver ? 'Ver solo lo de terreno' : 'Ver todas las secciones';
}

function alternarVerTodo() {
  const ver = !verTodoMovil();
  sessionStorage.setItem('volta-ver-todo', ver ? '1' : '0');
  pintarVerTodo();
  construirNavInferior();
  // Al volver a terreno, si estabas parado en una sección de escritorio no te
  // deja en una pantalla a la que ya no podrías volver.
  if (!ver && modoTerreno() && vistaSoloPc(S.vista)) { ir('inicio'); return; }
  render();
}
const modulosDisponibles = () => MOD_ELEGIBLES.filter(m =>
  $$(`#menu .menu-grupo[data-mod="${m}"]`).some(g => !g.hidden));
const moduloInicio = m => m === 'bat' ? 'bat_estado' : m === 'adm' ? 'usuarios'
  : (esSupervisor() && !modoTerreno() ? 'consumos' : 'terreno');

function moduloDeVista(v) {
  if (v === 'inicio') { const d = modulosDisponibles(); return d.length > 1 ? null : (d[0] || 'cm'); }
  if (v === 'dispositivo') return S.modulo ?? null;
  const b = $$('#menu button[data-vista]').find(x => x.dataset.vista === v);
  const g = b?.closest('.menu-grupo');
  if (g) return g.dataset.mod;
  if (/^bat_/.test(v)) return 'bat';
  return S.modulo || 'cm';
}

function aplicarModulo(m) {
  S.modulo = m;
  if (m) document.body.dataset.mod = m; else delete document.body.dataset.mod;
  $$('#menu .menu-grupo').forEach(g => g.classList.toggle('fuera', g.dataset.mod !== m));
  const disp = modulosDisponibles();
  const chip = $('#chip-modulo');
  chip.hidden = !m || (disp.length < 2 && m !== 'adm');
  chip.textContent = m ? MODULOS[m] : '';
  $('#btn-admin').classList.toggle('sel', m === 'adm');
  // PC: la barra lateral encabeza con los módulos (o con el nombre de Administración)
  $('#menu-mods').replaceChildren(...[
    m === 'adm' ? el('div', { class: 'menu-mod-tit', 'data-mod': 'adm', text: 'Administración' }) : null,
    ...(disp.length > 1 ? disp.map(k => el('button', {
      type: 'button', 'data-mod': k, class: k === m ? 'sel' : null, text: MODULOS[k],
      onclick: () => ir(moduloInicio(k))
    })) : [])
  ].filter(Boolean));
  construirNavInferior();
}

// Celular: la etiqueta del módulo abre un panel para cambiar de módulo.
function abrirHojaModulos() {
  $('#menu').classList.remove('abierto');
  hojaGrupo = '__modulos';
  const disp = modulosDisponibles();
  $('#hoja-tit').textContent = 'Ir a';
  const op = (txt, vista, sel, k) => el('button', { type: 'button', 'data-mod': k || null, class: sel ? 'sel' : null,
    text: txt, onclick: () => ir(vista) });
  $('.panel-nav-lista', $('#hoja')).replaceChildren(...[
    disp.length > 1 ? op('Inicio', 'inicio', S.vista === 'inicio') : null,
    ...disp.map(k => op(MODULOS[k], moduloInicio(k), k === S.modulo, k)),
    S.modulo === 'adm' ? op('Administración', 'usuarios', true, 'adm') : null
  ].filter(Boolean));
  $('#hoja').hidden = false;
  actualizarVelo();
}

// Se arma después de filtrar #menu por rol: cada usuario ve solo sus secciones.
// Con una sola sección visible no hay nada que elegir y la barra no aparece.
function construirNavInferior() {
  const grupos = $$('#menu .menu-grupo').filter(g => !g.hidden && !g.classList.contains('fuera')
    && !(modoTerreno() && g.hasAttribute('data-solo-pc')));
  const nav = $('#navinf');
  ultimaVistaNav = null;
  nav.replaceChildren(...grupos.map(g => {
    const directo = $('.grupo-cab[data-vista]', g);
    return el('button', {
      type: 'button', class: 'tab', 'data-grupo': g.dataset.grupo, 'aria-expanded': 'false',
      onclick: () => directo ? ir(directo.dataset.vista)
                  : hojaGrupo === g.dataset.grupo ? cerrarHoja() : abrirHoja(g)
    }, [$('svg.ico', g).cloneNode(true), el('span', { text: g.dataset.corto })]);
  }));
  const hay = grupos.length >= 2;
  nav.hidden = !hay;
  document.body.classList.toggle('con-navinf', hay);
  marcarNav();
}

$('#btn-menu').addEventListener('click', () => menuAbierto(!$('#menu').classList.contains('abierto')));
$('#velo').addEventListener('click', () => { menuAbierto(false); cerrarHoja(); });
$('#hoja-cerrar').addEventListener('click', cerrarHoja);
$('#chip-modulo').addEventListener('click', () => hojaGrupo === '__modulos' ? cerrarHoja() : abrirHojaModulos());
$('#btn-admin').addEventListener('click', () => ir('usuarios'));
$('#btn-admin-pie').addEventListener('click', () => ir('usuarios'));
$('#btn-vertodo').addEventListener('click', alternarVerTodo);
pintarVerTodo();
document.addEventListener('keydown', e => { if (e.key === 'Escape') { menuAbierto(false); cerrarHoja(); } });
// Si la tablet se gira a horizontal con un panel abierto, se cierra.
window.matchMedia('(min-width:900px)').addEventListener?.('change', e => {
  if (e.matches) { menuAbierto(false); cerrarHoja(); }
  if (S.usuario) construirNavInferior();
});
/* Un formulario abierto no se cierra por accidente: tocar fuera de la ventana o apretar Escape
   solo lo avisa (la ventana se sacude). Se cierra con la ✕ o con "Cancelar". Si la ventana
   no tiene campos (una etiqueta, un aviso) se sigue cerrando tocando fuera. Además, un clic
   solo cuenta si empezó Y terminó en el fondo: arrastrar para seleccionar texto de un campo
   y soltar fuera de la ventana también cerraba el formulario y se perdía lo escrito. */
const modalConCampos = () => !!$('#modal-cuerpo').querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]),select,textarea');
function cierreAccidental() {
  if (!modalConCampos()) return pedirCerrarModal();
  const caja = $('#modal').firstElementChild;
  caja?.classList.remove('sacudir'); void caja?.offsetWidth; caja?.classList.add('sacudir');
}
let _bajoEnFondo = false;
$('#modal').addEventListener('pointerdown', e => { _bajoEnFondo = e.target.id === 'modal'; });
$('#modal-cerrar').addEventListener('click', pedirCerrarModal);
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' && _bajoEnFondo) cierreAccidental(); _bajoEnFondo = false; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') cierreAccidental(); });

// Sin zoom con los dedos: la app se usa en terreno y una pantalla ampliada por
// accidente es difícil de volver a su tamaño. iOS ignora user-scalable=no del
// viewport, por eso además se cortan los gestos de pellizco aquí.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(ev, e => e.preventDefault(), { passive: false });
}
document.addEventListener('touchmove', e => {
  if (e.touches && e.touches.length > 1) e.preventDefault();
}, { passive: false });

// ------------------------------------------------------------------ tema claro / oscuro
const TEMAS = {
  light: { nombre: 'Claro', desc: 'Fondo claro con verde azulado.', meta: '#0f2226', mues: ['#f2f4f3', '#ffffff', '#0e6f68'] },
  dark:  { nombre: 'Oscuro', desc: 'Para poca luz.', meta: '#0b1517', mues: ['#0b1517', '#122124', '#4fbdaf'] },
  clean: { nombre: 'Limpio', desc: 'Grises, blanco y negro: plano y de alto contraste.', meta: '#e9e9e6', mues: ['#e9e9e6', '#ffffff', '#111111'] }
};

function esTemaOscuroActivo() {
  const m = document.documentElement.getAttribute('data-modo');
  if (m === 'dark') return true;
  if (m === 'light' || m === 'clean') return false;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}
const temaActual = () => {
  const m = document.documentElement.getAttribute('data-modo');
  return TEMAS[m] ? m : (esTemaOscuroActivo() ? 'dark' : 'light');
};

function fijarTema(modo) {
  if (!TEMAS[modo]) modo = 'light';
  document.documentElement.setAttribute('data-modo', modo);
  try { localStorage.setItem('cierre_mes_modo', modo); } catch (e) {}
  const metaTheme = $('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', TEMAS[modo].meta);
}

// Un toque abre las tres opciones y otro toque elige.
function elegirTema() {
  const actual = temaActual();
  const lista = Object.entries(TEMAS).map(([k, t]) => el('button', {
    type: 'button', class: 'tema-op' + (k === actual ? ' sel' : ''), 'aria-pressed': k === actual ? 'true' : 'false',
    onclick: () => { fijarTema(k); cerrarModal(); }
  }, [
    el('span', { class: 'tema-mues' }, t.mues.map(c => el('i', { style: `background:${c}` }))),
    el('span', { class: 'tema-txt' }, [el('b', { text: t.nombre }), el('small', { text: t.desc })]),
    k === actual ? el('span', { class: 'tema-ok', text: '✓' }) : null
  ]));
  modal('Tema de colores', el('div', { class: 'tema-lista' }, lista));
}

// Sincronizar theme-color inicial
const metaTheme = $('meta[name="theme-color"]');
if (metaTheme) metaTheme.setAttribute('content', TEMAS[temaActual()].meta);

/* ---- contar una falla o una idea ----
   Antes esto era una leyenda amarilla al pie de CADA vista: se leía como un
   error de la pantalla y empujaba el contenido hacia abajo en el teléfono.
   Ahora vive donde ya se buscan las acciones de la app (barra superior, junto
   a sincronizar y tema). El punto sobre el ícono aparece una sola vez, para
   que quien ya usaba la leyenda encuentre el camino nuevo. */
const CLAVE_VIO_SUG = 'cierre_mes_vio_sugerencia';
const vioSugerencia = () => { try { return localStorage.getItem(CLAVE_VIO_SUG) === '1'; } catch { return true; } };
const marcarVioSugerencia = () => {
  try { localStorage.setItem(CLAVE_VIO_SUG, '1'); } catch { /* modo privado */ }
  const p = $('#btn-sugerencia .punto-nuevo'); if (p) p.hidden = true;
};
$('#btn-sugerencia')?.addEventListener('click', () => { marcarVioSugerencia(); formSugerencia(); });

$('#btn-tema')?.addEventListener('click', elegirTema);
$('#btn-tema-login')?.addEventListener('click', elegirTema);

$$('#menu button[data-vista]').forEach(b =>
  b.addEventListener('click', () => ir(b.dataset.vista)));

// Pantallas que solo ve el administrador: además de ocultarse del menú, aquí se cierra la puerta.
const SOLO_ADMIN = ['usuarios', 'auditoria', 'sugerencias', 'bat_accesos'];
function ir(vista) {
  if (SOLO_ADMIN.includes(vista) && !esAdmin()) vista = null;
  if (/^bat_/.test(vista || '') && !window.BAT?.acceso()) vista = null;
  if (!TITULOS[vista]) vista = esSupervisor() ? 'consumos' : 'terreno';
  if (S.puntoAbierto && S.fichaSucia && !confirm('Hay cambios sin guardar en este punto. ¿Salir igual?')) return;
  S.puntoAbierto = null; S.fichaSucia = false; S.puntoEnHistorial = false;
  S.vista = vista;
  S.filtro = '';
  menuAbierto(false);
  cerrarHoja();
  render();
}

const TITULOS = {
  inicio: 'Inicio',
  terreno: 'Terreno', cierrecf: 'Generadores · Cierre del mes', consumoscf: 'Generadores · Consumos',
  consumos: 'Consumos e informes', avisos: 'Avisos', equipos: 'Equipos',
  dispositivo: 'Este dispositivo',
  puntos: 'Puntos de medición', grupos: 'Grupos', respaldo: 'Respaldo',
  usuarios: 'Usuarios', sugerencias: 'Sugerencias y fallas', auditoria: 'Auditoría',
  generadores: 'Generadores · Equipos', recargas: 'Combustible · Recargas',
  etiquetas: 'Etiquetas QR'
};

// replaceChildren(...) convierte cualquier argumento que no sea un nodo en texto:
// un null intermedio termina impreso como la palabra "null" en pantalla.
function poner(cont, ...hijos) {
  cont.replaceChildren(...hijos.flat().filter(Boolean));
}

// Iconos de línea: heredan el color del botón y se ven igual en todos los teléfonos
// (los emojis cambian de dibujo según el sistema).
const ICONO = (() => {
  const svg = d => `<svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  return {
    camara: svg('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>'),
    galeria: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>'),
    qr: svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>' +
            '<rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>')
  };
})();
const conIcono = (ico, texto) => `${ico}<span>${esc(texto)}</span>`;

/* Energía: importada = kWh+ (lo que entra), exportada = kWh- (lo que sale).
   El signo va en el nombre de la variable (base de datos), así aparece en todos los
   informes, y además junto a la unidad en el campo de captura. */
const signoEnergia = v => /importada/i.test(v?.nombre || '') ? '+'
                        : /exportada/i.test(v?.nombre || '') ? '-' : '';
// En terreno siempre se carga en el mismo orden, aunque la principal sea la exportada:
// importada primero, exportada después, el resto al final (la principal antes).
const rangoVar = v => /importada|generada/i.test(v.nombre || '') ? 0 : /exportada/i.test(v.nombre || '') ? 1 : 2;
const ordenVariables = (a, b) => rangoVar(a) - rangoVar(b) ||
  (b.principal === true) - (a.principal === true) || a.id - b.id;

// Las fotos de una lectura, en el orden en que se sacaron (Foto 1, 2, 3).
const fotosOrdenadas = l => [...(l.fotos || [])]
  .sort((a, b) => (a.orden ?? 99) - (b.orden ?? 99) || a.id - b.id);

/* Visor de fotos: la imagen ampliada se ve encima de la pantalla, sin abrir otra pestaña.
   Zoom con pellizco en el celular y con rueda, doble clic o los botones en el computador.
   No usa el modal porque la ficha del registro ya lo está ocupando. */
let _visorCerrar = null;
function abrirVisorFoto(lista, inicio = 0) {
  const fotos = (lista || []).filter(f => f && f.url);
  if (!fotos.length) return;
  if (_visorCerrar) _visorCerrar();
  let n = Math.min(Math.max(0, inicio), fotos.length - 1);
  let esc = 1, x = 0, y = 0;

  const img = el('img', { class: 'visor-img', alt: 'Foto del medidor', draggable: 'false' });
  const pie = el('div', { class: 'visor-pie' });
  const aplicar = () => {
    img.style.transform = `translate(${x}px, ${y}px) scale(${esc})`;
    img.classList.toggle('ampliada', esc > 1.01);
  };
  const ajustar = () => { esc = 1; x = 0; y = 0; aplicar(); };
  // Al acercar, el punto que se tocó se queda donde está.
  const zoom = (factor, cx, cy) => {
    const antes = esc;
    esc = Math.min(8, Math.max(1, esc * factor));
    if (esc === antes) return;
    const r = img.getBoundingClientRect();
    const mx = r.left + r.width / 2, my = r.top + r.height / 2;
    x -= ((cx ?? mx) - mx) * (esc / antes - 1);
    y -= ((cy ?? my) - my) * (esc / antes - 1);
    if (esc === 1) { x = 0; y = 0; }
    aplicar();
  };
  const mostrar = () => {
    img.src = fotos[n].url;
    pie.textContent = [fotos[n].titulo, fotos.length > 1 ? `Foto ${n + 1} de ${fotos.length}` : '']
      .filter(Boolean).join(' · ');
    ajustar();
  };
  const ir = d => { n = (n + d + fotos.length) % fotos.length; mostrar(); };

  const btn = (txt, titulo, fn, clase = '') => el('button', { type: 'button', class: 'visor-btn ' + clase,
    text: txt, title: titulo, 'aria-label': titulo, onclick: e => { e.stopPropagation(); fn(); } });
  const cerrar = () => {
    document.removeEventListener('keydown', teclas, true);
    capa.remove();
    _visorCerrar = null;
  };
  const teclas = e => {
    if (e.key === 'Escape') { e.stopPropagation(); cerrar(); }
    else if (e.key === 'ArrowLeft') ir(-1);
    else if (e.key === 'ArrowRight') ir(1);
    else if (e.key === '+' || e.key === '=') zoom(1.4);
    else if (e.key === '-') zoom(1 / 1.4);
  };
  const lienzo = el('div', { class: 'visor-lienzo' }, [
    fotos.length > 1 ? btn('‹', 'Foto anterior', () => ir(-1), 'visor-flecha izq') : null,
    img,
    fotos.length > 1 ? btn('›', 'Foto siguiente', () => ir(1), 'visor-flecha der') : null
  ]);
  const capa = el('div', { class: 'visor-foto', role: 'dialog', 'aria-label': 'Foto ampliada' }, [
    el('div', { class: 'visor-barra' }, [
      el('div', { class: 'fila' }, [
        btn('−', 'Alejar', () => zoom(1 / 1.4)),
        btn('+', 'Acercar', () => zoom(1.4)),
        btn('Ajustar', 'Ver la foto completa', ajustar)
      ]),
      btn('✕', 'Cerrar', cerrar)
    ]),
    lienzo, pie
  ]);
  // Tocar el fondo cierra; tocar la foto no.
  capa.addEventListener('click', e => { if (e.target === capa || e.target === lienzo) cerrar(); });

  // ---- pellizco para el zoom y arrastre cuando está ampliada ----
  const pts = new Map();
  let d0 = 0, esc0 = 1, movX = 0, movY = 0, movido = false, ultimoToque = 0;
  img.addEventListener('pointerdown', e => {
    e.preventDefault();
    img.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    movido = false;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      d0 = Math.hypot(a.x - b.x, a.y - b.y); esc0 = esc;
    } else { movX = e.clientX; movY = e.clientY; }
  });
  img.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d0 > 0) { esc = Math.min(8, Math.max(1, esc0 * d / d0)); movido = true; aplicar(); }
    } else if (esc > 1.01) {
      x += e.clientX - movX; y += e.clientY - movY;
      movX = e.clientX; movY = e.clientY; movido = true; aplicar();
    }
  });
  const soltar = e => {
    pts.delete(e.pointerId);
    if (pts.size < 2) d0 = 0;
    // doble toque en el celular: acerca y aleja
    if (e.type === 'pointerup' && e.pointerType !== 'mouse' && !movido) {
      const t = Date.now();
      if (t - ultimoToque < 320) { esc > 1.01 ? ajustar() : zoom(2.5, e.clientX, e.clientY); ultimoToque = 0; }
      else ultimoToque = t;
    }
  };
  img.addEventListener('pointerup', soltar);
  img.addEventListener('pointercancel', soltar);
  img.addEventListener('dblclick', e => {
    e.preventDefault();
    esc > 1.01 ? ajustar() : zoom(2.5, e.clientX, e.clientY);
  });
  img.addEventListener('wheel', e => {
    e.preventDefault();
    zoom(e.deltaY < 0 ? 1.18 : 1 / 1.18, e.clientX, e.clientY);
  }, { passive: false });

  document.body.append(capa);
  document.addEventListener('keydown', teclas, true);
  _visorCerrar = cerrar;
  mostrar();
  return cerrar;
}

// Miniatura que abre el visor en la foto que se tocó.
const miniaturaFoto = (galeria, i, clase = '') => el('button', {
  type: 'button', class: 'foto-zoom', title: 'Ampliar la foto', 'aria-label': 'Ampliar la foto',
  onclick: () => abrirVisorFoto(galeria, i)
}, [el('img', { class: clase, src: galeria[i].url, alt: 'Foto del medidor' })]);

function render() {
  const modulo = moduloDeVista(S.vista);
  if (modulo !== S.modulo) aplicarModulo(modulo);
  marcarNav();
  $('#titulo-vista').textContent = TITULOS[S.vista] || '';
  $('#subtitulo-vista').textContent =
    ['inicio','sugerencias','equipos','puntos','grupos','respaldo','usuarios','auditoria','avisos','consumos','consumoscf','dispositivo','generadores','etiquetas','cierrecf','recargas'].includes(S.vista) || /^bat_/.test(S.vista) ? ''
      : S.vista === 'recargas' ? ''
      : S.vista === 'terreno' ? nombreCampana(S.periodo)
      : nombrePeriodo(S.vista === 'consumos' ? S.periodoConsumo : S.periodo);
  // Cada vista escribe en SU propio contenedor. Si una consulta lenta termina
  // después de que el usuario cambió de sección, escribe en un nodo ya desechado
  // en vez de pisar la vista nueva.
  const c = el('div');
  // Consumos usa todo el ancho de la pantalla: la tabla es lo principal.
  $('#contenido').classList.toggle('ancho', ['consumos', 'consumoscf', 'auditoria', 'respaldo', 'cierrecf', 'generadores', 'recargas', 'usuarios', 'sugerencias', ...(window.BAT?.anchas || [])].includes(S.vista));
  $('#contenido').replaceChildren(c);
  ({
    inicio: vistaInicio,
    terreno: vistaTerreno, cierrecf: vistaCierreCF,
    consumos: vistaConsumos, consumoscf: c => vistaConsumos(c, { cf: true }), avisos: vistaAvisos, equipos: vistaEquipos,
    dispositivo: vistaDispositivo,
    puntos: vistaPuntos, grupos: vistaGrupos, respaldo: vistaRespaldo,
    usuarios: vistaUsuarios, sugerencias: vistaSugerencias, auditoria: vistaAuditoria,
    generadores: vistaGeneradores, recargas: vistaRecargas,
    etiquetas: vistaEtiquetas,
    ...(window.BAT?.vistas || {})
  }[S.vista] || vistaPuntosSiInstalaciones())(c);
}

// ------------------------------------------------------------------ portada
// Pantalla de bienvenida: no muestra ningún dato; se sale de ella con el menú.
// Si la cuenta tiene acceso a Baterías, la portada ofrece los dos módulos;
// si no, queda como antes: solo el saludo, y se navega con el menú.
function vistaInicio(c) {
  const nombre = String(S.usuario?.nombre || '').trim().split(/\s+/)[0];
  const disp = modulosDisponibles();
  const svg = d => `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const tarjeta = (k, ico, titulo, texto) => el('button', { type: 'button', class: 'portada-mod', 'data-mod': k, onclick: () => ir(moduloInicio(k)) }, [
    el('span', { class: 'pm-ico', html: ico }), el('strong', { text: titulo }), el('span', { class: 'pm-txt', text: texto })]);
  const TARJETAS = {
    cm: () => tarjeta('cm', svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'), 'Cierre de Mes',
      'Lecturas mensuales de energía, agua y gas; generadores y combustible; consumos e informes'),
    bat: () => tarjeta('bat', svg('<rect x="2" y="7" width="18" height="12" rx="2"/><path d="M22 11v4M6 7V5h3v2M13 7V5h3v2M6 13h3M13 13h3M14.5 11.5v3"/>'), 'Baterías y UPS',
      'UPS, fotovoltaicos y bancos: mediciones del tester, tendencias e informes')
  };
  c.append(el('section', { class: 'portada' }, [
    el('img', { src: 'icon-192.png', alt: '', width: 72, height: 72 }),
    el('h2', { text: nombre ? `Bienvenido, ${nombre}` : 'Bienvenido' }),
    disp.length > 1 ? el('p', { class: 'ayuda', text: '¿Con qué vas a trabajar?' })
                    : el('p', { class: 'ayuda', text: 'Cierre de Mes · Lecturas de energía, agua y gas' }),
    disp.length > 1 ? el('div', { class: 'portada-mods' }, disp.map(k => TARJETAS[k]())) : null,
    esAdmin() ? el('button', { type: 'button', class: 'btn link portada-admin', 'data-solo-pc': '', text: 'Administración', onclick: () => ir('usuarios') }) : null
  ]));
}

// ------------------------------------------------------------------ selector de periodo
function selectorPeriodo(campo = 'periodo', alCambiar = null) {
  const hoy = new Date();
  const campana = campo === 'periodo';
  const opciones = [];
  // el mes siguiente va primero: es el que se adelanta a fin de mes
  for (let i = -1; i < 24; i++) {
    opciones.push(primerDiaDelMes(new Date(hoy.getFullYear(), hoy.getMonth() - i, 1)));
  }
  const sel = el('select', {
    onchange: async e => {
      S[campo] = e.target.value;
      if (alCambiar) { alCambiar(); return; }
      await refrescarDatos();
      render();
    }
  });
  for (const p of opciones) {
    sel.append(el('option', { value: p, selected: p === S[campo] || null,
      text: campana ? nombreCampana(p) : nombrePeriodo(p) }));
  }
  return el('label', { class: 'crece', text: campana ? 'Toma de' : 'Periodo' }, [sel]);
}

/* ===================================================================
   VISTA · TERRENO
   =================================================================== */
function vistaTerreno(c) {
  const buscador = el('div', { class: 'buscador' }, [
    el('input', {
      type: 'search', placeholder: 'Buscar por TAG, punto o grupo…', value: S.filtro,
      oninput: e => { S.filtro = sinAcentos(e.target.value); pintarLista(); }
    })
  ]);
  const cabecera = el('div', { class: 'fila entre seccion' }, [
    selectorPeriodo(),
    el('button', { class: 'btn primario grande', text: 'Escanear código',
      onclick: () => escanearYAbrir() })
  ]);
  // La confusión clásica: creer que la toma del 1 de septiembre "es" septiembre.
  // Una línea a la vista y el detalle plegado: el párrafo entero empujaba la lista.
  const explicacion = el('details', { class: 'explica-periodo' }, [
    el('summary', { text: `Cierra el consumo de ${nombrePeriodo(mesAnterior(S.periodo))}` }),
    el('p', { class: 'ayuda', text:
      `El totalizador de hoy menos el del mes pasado da el consumo de ` +
      `${nombrePeriodo(mesAnterior(S.periodo))}. Puedes adelantar la toma los últimos días ` +
      'del mes; la app guarda la fecha real en que la tomaste.' })
  ]);
  const lista = el('div', { id: 'lista-puntos' });
  c.append(cabecera, explicacion, buscador, lista);
  pintarLista();
}

function estadoDeVariable(v) {
  const l = S.lecturas.find(x => x.variable_id === v.id);
  if (l) return { clase: 'lista', l };
  return { clase: 'pendiente', l: null };
}

async function pintarLista() {
  const cont = $('#lista-puntos');
  if (!cont) return;
  const cola = await DB.pendientes();
  const enCola = new Set();
  // clave ('p'+punto o 'v'+variable) → fotos esperando envío. El prefijo evita que
  // el id de un punto se confunda con el de una variable.
  const enColaFoto = new Map();
  const sumarFotos = (k, n) => { if (n) enColaFoto.set(k, (enColaFoto.get(k) || 0) + n); };
  for (const it of cola) {
    const nf = (it.fotoIds && it.fotoIds.length) ? it.fotoIds.length : (it.fotoId ? 1 : 0);
    if (it.tipo === 'captura') {
      (it.lecturas || []).forEach(l => enCola.add(l.variable_id));
      if (it.punto_id) sumarFotos('p' + it.punto_id, nf);
    } else if (it.tipo === 'foto') {
      if (it.variable_id) sumarFotos('v' + it.variable_id, nf);
    } else if (it.variable_id) {
      enCola.add(it.variable_id);
    }
  }
  const tomada = v => S.lecturas.some(l => l.variable_id === v.id) || enCola.has(v.id);
  const sinDato = v => {
    const l = S.lecturas.find(x => x.variable_id === v.id);
    return !!(l && l.sin_dato);
  };

  // Un PUNTO es lo que se recorre en terreno, no una variable: el mismo display
  // puede mostrar importada, exportada y horas, y se toman de una sola vez.
  const porPunto = new Map();
  for (const v of S.catalogo.variables) {
    if (!porPunto.has(v.punto.id)) porPunto.set(v.punto.id, { punto: v.punto, vars: [] });
    porPunto.get(v.punto.id).vars.push(v);
  }
  let puntos = [...porPunto.values()];
  for (const p of puntos) {
    p.vars.sort(ordenVariables);
    p.obligatorias = p.vars.filter(v => !v.opcional);
    p.faltan = p.obligatorias.filter(v => !tomada(v));
    p.sinDato = p.vars.filter(sinDato);
    p.enCola = p.vars.some(v => enCola.has(v.id));
    p.opcPendientes = p.vars.filter(v => v.opcional && !tomada(v));

    const lecturasPunto = p.vars.map(v => S.lecturas.find(l => l.variable_id === v.id)).filter(Boolean);
    let nFotos = lecturasPunto.reduce((acc, l) => acc + (l.fotos?.length || 0), 0);
    nFotos += (enColaFoto.get('p' + p.punto.id) || 0)
            + p.vars.reduce((n, v) => n + (enColaFoto.get('v' + v.id) || 0), 0);
    p.nFotos = nFotos;
    p.tieneFoto = nFotos > 0;
    p.conDato = p.vars.some(tomada);
    p.sinFoto = p.conDato && !p.tieneFoto;
  }

  const f = S.filtro;
  if (f) puntos = puntos.filter(p => {
    const eq = p.punto.equipo?.tag || '';
    return sinAcentos(`${p.punto.nombre} ${gruposTexto(p.punto)} ${eq} ${p.vars.map(v => v.nombre).join(' ')}`).includes(f);
  });

  const total = puntos.length;
  const pend = puntos.filter(p => p.faltan.length).length;
  const nSinDato = puntos.filter(p => p.sinDato.length).length;
  const nOpc = puntos.filter(p => !p.faltan.length && p.opcPendientes.length).length;
  const nSinFoto = puntos.filter(p => p.sinFoto).length;

  S.filtrosEstados = S.filtrosEstados || new Set();

  let items = puntos;
  if (S.filtrosEstados.size > 0) {
    items = items.filter(p => {
      if (S.filtrosEstados.has('pendientes') && p.faltan.length) return true;
      if (S.filtrosEstados.has('sindato') && p.sinDato.length) return true;
      if (S.filtrosEstados.has('opcionales') && p.opcPendientes.length) return true;
      if (S.filtrosEstados.has('sinfoto') && p.sinFoto) return true;
      return false;
    });
  }

  cont.replaceChildren();

  const chip = (texto, activo, alTocar) => el('button', {
    class: 'chip-filtro' + (activo ? ' sel' : ''), text: texto, onclick: alTocar });
    
  const toggleFiltro = (f) => {
    if (S.filtrosEstados.has(f)) S.filtrosEstados.delete(f);
    else S.filtrosEstados.add(f);
    pintarLista();
  };

  // Cuánto falta, de un vistazo.
  const hechos = total - pend;
  const nCola = puntos.filter(p => p.enCola).length;
  cont.append(el('div', { class: 'avance' }, [
    el('div', { class: 'avance-txt' }, [
      el('b', { text: pend ? `Faltan ${pend} de ${total}` : `Todo tomado · ${total} puntos` }),
      nCola ? el('span', { class: 'pill acento', text: `${nCola} por enviar` }) : null
    ]),
    el('div', { class: 'avance-barra' }, [
      el('span', { style: `width:${total ? Math.round(100 * hechos / total) : 0}%` })
    ])
  ]));

  cont.append(el('div', { class: 'filtros-terreno' }, [
    chip(`Todos · ${total}`, S.filtrosEstados.size === 0,
      () => { S.filtrosEstados.clear(); pintarLista(); }),
    chip(`Pendientes · ${pend}`, S.filtrosEstados.has('pendientes'),
      () => toggleFiltro('pendientes')),
    // "No se pudo leer" no es pendiente ni es dato: es su propia cola de trabajo.
    nSinDato ? chip(`No se pudo leer · ${nSinDato}`, S.filtrosEstados.has('sindato'),
      () => toggleFiltro('sindato')) : null,
    nOpc && nOpc < total ? chip(`Con opcional sin cargar · ${nOpc}`, S.filtrosEstados.has('opcionales'),
      () => toggleFiltro('opcionales')) : null,
    chip(`Sin foto · ${nSinFoto}`, S.filtrosEstados.has('sinfoto'),
      () => toggleFiltro('sinfoto')),
  ].filter(Boolean)));

  if (!items.length) {
    cont.append(el('p', { class: 'vacio', text: S.filtrosEstados.size > 0 && total
      ? 'No queda nada con este filtro. Buen trabajo.'
      : 'Nada coincide con la búsqueda.' }));
    return;
  }

  // Un punto puede estar en varios grupos, pero en terreno se toma UNA vez: se
  // lista en su primer grupo y los demás se nombran en el detalle.
  const secciones = {};
  for (const p of items) {
    const gs = p.punto.grupos && p.punto.grupos.length ? p.punto.grupos : ['Sin grupo'];
    const clave = [...gs].sort(compararGrupos)[0];
    (secciones[clave] ||= []).push(p);
  }
  const orden = Object.keys(secciones).sort(compararGrupos);

  for (const seccion of orden) {
    const lista = secciones[seccion];
    const faltan = lista.filter(p => p.faltan.length).length;
    const sd = lista.filter(p => p.sinDato.length).length;
    cont.append(el('div', { class: 'grupo-sitio' }, [
      el('span', { text: seccion }),
      el('span', { class: 'cuenta-seccion', text:
        faltan ? `faltan ${faltan}` : sd ? `${sd} sin poder leer` : 'completo' })
    ]));

    for (const p of lista.sort((a, b) => a.punto.nombre.localeCompare(b.punto.nombre))) {
      const tag = p.punto.equipo?.tag;
      const detalle = [
        tag,
        p.vars.map(v => v.nombre + (v.opcional ? ' (opc.)' : '')).join(' + '),
        (p.punto.grupos || []).length > 1 && S.agrupar === 'grupo'
          ? 'también en ' + [...p.punto.grupos].sort(compararGrupos).slice(1).join(', ') : null
      ].filter(Boolean).join(' · ');

      // El valor que se muestra es el de la lectura principal: es la que manda.
      const ppal = p.vars.find(v => v.principal) || p.vars[0];
      const lp = S.lecturas.find(l => l.variable_id === ppal.id);
      const clase = p.enCola ? 'cola' : p.faltan.length ? 'pendiente' : 'lista';

      cont.append(el('button', { class: 'item ' + clase, onclick: () => abrirCaptura(p.punto) }, [
        el('span', { class: 'txt' }, [
          el('span', { class: 'n' }, [
            el('span', { class: 'n-nom', text: p.punto.nombre }),
            p.tieneFoto ? el('span', {
              class: 'badge-foto',
              title: `${p.nFotos} foto(s) registrada(s)`,
              html: `<svg class="mini-camara" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>${p.nFotos > 1 ? `<span class="n-fotos">${p.nFotos}</span>` : ''}`
            }) : null
          ]),
          el('span', { class: 'd', text: detalle })
        ]),
        el('span', { class: 'val', html: p.enCola
          ? '<span class="pill acento">por enviar</span>'
          : p.faltan.length
            ? (p.sinDato.length ? '<span class="pill warn">no se pudo leer</span>'
                                : '<span class="pill neutro">pendiente</span>')
            : (lp && lp.sin_dato
                ? `<span class="pill warn">no se pudo leer</span><small>${esc(quien(lp))}</small>`
                : lp ? `${num(lp.valor)}<small>${esc(quien(lp))}</small>`
                     : '<span class="pill ok">cargado</span>') })
      ]));
    }
  }
}

const estadoTexto = e => ({ borrador: 'borrador', enviada: 'por validar',
  validada: 'validada', rechazada: 'rechazada', descartada: 'descartada' }[e] || e);

// Quién tomó la lectura y cuándo: la mayoría de los choques se evitan con solo verlo.
function quien(l) {
  const n = S.catalogo.gente?.[l.tomada_por];
  const cuando = l.fecha_lectura
    ? new Date(l.fecha_lectura).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' }) : '';
  if (!n) return `${estadoTexto(l.estado)}${cuando ? ' · ' + cuando : ''}`;
  return `${n.split(' ')[0]} · ${cuando}`;
}


/* ---------------- borrar cosas de configuración ----------------
   El servidor solo borra lo que está vacío: si tiene historia, se niega y
   explica qué lo retiene. Acá solo se pide confirmación y se muestra la razón. */
async function eliminarCosa({ rpc, id, nombre, que, alTerminar, desactivar }) {
  if (!confirm(`Eliminar ${que} "${nombre}"?\n\nSi tiene datos cargados, la app te lo va a decir y no se borra nada.`)) return;
  const { data, error } = await sb.rpc(rpc, id);
  if (error) {
    const puedeApagar = /tiene .* (lectura|movimiento|punto|asignad|instalado)/i.test(error.message) && desactivar;
    if (puedeApagar && confirm(error.message + '\n\n¿Lo desactivo en su lugar?')) {
      const e2 = await desactivar();
      if (e2) return toast(e2.message || e2, true);
      toast('Desactivado'); return alTerminar && alTerminar();
    }
    return toast(error.message, true);
  }
  cerrarModal();
  toast(data || 'Eliminado');
  await DB.descargarCatalogo().catch(() => {});
  S.catalogo = await DB.catalogo();
  alTerminar ? alTerminar() : render();
}

/* ---------------- captura de un punto ----------------
   En terreno el gesto es uno solo: me paro frente al display, anoto TODO lo que
   muestra (importada, exportada, horas), saco UNA foto y dejo los avisos que
   correspondan. Antes había una pantalla por variable, y eso obligaba a una
   foto por número y a perder lo escrito al abrir un aviso. */
/* El servidor guarda UNA lectura propia por variable y por día: si llega otra con la
   misma fecha, reemplaza el valor de la primera aunque sea de otro mes. Por eso una toma
   antigua lleva la fecha en que se leyó, y antes de enviarla se revisa que ese día no
   tenga ya una lectura de otra toma. Devuelve el periodo con el que choca, o null. */
async function chocaConOtraToma(variableIds, fechaDia, periodo) {
  const { data, error } = await DB.conLimite(sb.from('lecturas').select('periodo')
    .in('variable_id', variableIds).eq('fecha_dia', fechaDia).neq('periodo', periodo)
    .eq('tomada_por', S.usuario.id).neq('estado', 'descartada').limit(1), 8000);
  if (error) throw error;
  return data && data.length ? String(data[0].periodo).slice(0, 10) : null;
}
const textoChoque = (fechaDia, otro) =>
  `El ${fechaDia.split('-').reverse().join('-')} ya tiene la lectura de la toma de ${nombrePeriodo(otro)}. ` +
  'Pon la fecha en que se leyó este dato, para no reemplazarla.';

async function abrirCaptura(entrada) {
  // Acepta un punto o una variable (el escáner de QR entrega una variable).
  const punto = entrada.punto || entrada;
  const vars = S.catalogo.variables
    .filter(x => x.punto.id === punto.id)
    .sort(ordenVariables);
  if (!vars.length) return toast('Este punto no tiene lecturas configuradas', true);
  const equipo = punto.equipo || {};

  // Toma de un mes que ya pasó (dato de una planilla o un papel): no se leyó hoy.
  const periodo = S.periodo;
  const atrasada = periodo < primerDiaDelMes(new Date());
  // "Anterior" es la última lectura ANTES de esta toma, no la más reciente del equipo.
  let previas = S.ultimas;
  if (atrasada) {
    previas = [];
    if (navigator.onLine) {
      try {
        const { data } = await DB.conLimite(sb.from('lecturas').select('variable_id, periodo, fecha_lectura, valor')
          .in('variable_id', vars.map(x => x.id)).lt('periodo', periodo).eq('sin_dato', false)
          .neq('estado', 'descartada').order('periodo', { ascending: false }).limit(200), 5000);
        for (const l of data || []) if (!previas.some(x => x.variable_id === l.variable_id)) previas.push(l);
      } catch { /* sin la anterior, la toma se puede cargar igual */ }
    }
  }

  let bandas = {};
  try { bandas = await DB.bandasCache(); } catch { /* sin bandas */ }

  /* ---- fotos: hasta 3 por lectura, en el orden en que se sacan ----
     La pantalla de un partidor suave, un variador o un generador rara vez cabe
     en una sola imagen (las horas en un menú, la energía en otro). El orden en
     que se sacan es el orden en que se guardan y se descargan: Foto 1, 2 y 3. */
  const MAX_FOTOS = C.FOTOS_MAX || 3;
  const nuevasFotos = [];   // { blob, url }, en orden de captura
  let procesandoFotos = false;
  const cajaFoto = el('div', { class: 'foto-caja' });
  const galeriaFotos = el('div', { class: 'fotos-nuevas' });
  const textoFoto =
    (punto.foto_obligatoria ? 'Foto obligatoria' : 'Foto opcional') + ` · hasta ${C.FOTOS_MAX || 3}` +
    (punto.foto_calidad === 'alta' ? ' · calidad alta' : '');
  const pesoFoto = el('p', { class: 'ayuda', text: textoFoto });
  // Las ya guardadas en la lectura que recibirá las nuevas también cuentan para el tope.
  const yaGuardadas = () => {
    const destino = campos.find(c => c.yaHay);
    return destino ? (destino.yaHay.fotos?.length || 0) : 0;
  };
  const cupoFotos = () => Math.max(0, MAX_FOTOS - yaGuardadas() - nuevasFotos.length);
  const inputCamara = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const inputGaleria = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const btnCamara = el('button', { class: 'btn primario', html: conIcono(ICONO.camara, 'Tomar foto'),
    onclick: () => inputCamara.click() });
  const btnGaleria = el('button', { class: 'btn', html: conIcono(ICONO.galeria, 'Galería'),
    title: 'Elegir fotos guardadas en el teléfono', onclick: () => inputGaleria.click() });

  function pintarFotos() {
    const base = yaGuardadas();
    poner(galeriaFotos, nuevasFotos.map((f, i) => el('figure', { class: 'foto-nueva' }, [
      el('img', { src: f.url, alt: `Foto ${base + i + 1} del medidor` }),
      el('figcaption', { text: `Foto ${base + i + 1} · ${Math.round(f.blob.size / 1024)} KB` }),
      el('div', { class: 'foto-acciones' }, [
        i > 0 ? el('button', { class: 'btn chico', text: '◀', title: 'Pasar antes', onclick: () => moverFoto(i, -1) }) : null,
        i < nuevasFotos.length - 1 ? el('button', { class: 'btn chico', text: '▶', title: 'Pasar después', onclick: () => moverFoto(i, 1) }) : null,
        el('button', { class: 'btn chico peligro', text: 'Quitar', onclick: () => quitarFoto(i) })
      ])
    ])));
    const caben = cupoFotos();
    btnCamara.innerHTML = conIcono(ICONO.camara, nuevasFotos.length ? 'Tomar otra' : 'Tomar foto');
    btnCamara.disabled = btnGaleria.disabled = caben === 0;
    pesoFoto.textContent = nuevasFotos.length
      ? `${base + nuevasFotos.length} de ${MAX_FOTOS} fotos · ${caben ? `caben ${caben} más` : 'máximo alcanzado'}`
      : textoFoto + (base ? ` · ya tiene ${base} guardada${base === 1 ? '' : 's'}` : '');
  }
  function quitarFoto(i) {
    URL.revokeObjectURL(nuevasFotos[i].url);
    nuevasFotos.splice(i, 1);
    pintarFotos();
  }
  function moverFoto(i, d) {
    [nuevasFotos[i], nuevasFotos[i + d]] = [nuevasFotos[i + d], nuevasFotos[i]];
    pintarFotos();
  }
  async function agregarFotos(archivos) {
    if (procesandoFotos || !archivos.length) return;
    procesandoFotos = true;
    try {
      const caben = cupoFotos();
      if (archivos.length > caben) toast(`Solo caben ${MAX_FOTOS} fotos por lectura`, true);
      pesoFoto.textContent = 'Preparando la foto…';
      for (const a of archivos.slice(0, caben)) {
        const blob = await DB.comprimirFoto(a, punto.foto_calidad || 'normal');
        nuevasFotos.push({ blob, url: URL.createObjectURL(blob) });
      }
    } finally {
      procesandoFotos = false;
      pintarFotos();
    }
    // Primera foto lista: el paso siguiente es escribir la lectura.
    const primero = campos[0] && (campos[0].doble ? campos[0].mwh : campos[0].valor);
    if (primero && primero.value === '' && !primero.disabled) {
      primero.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => primero.focus({ preventScroll: true }), 350);
    }
  }
  // Se copia la lista ANTES de vaciar el input: así se puede volver a elegir el mismo archivo.
  for (const input of [inputCamara, inputGaleria]) {
    input.addEventListener('change', e => { const l = [...e.target.files]; e.target.value = ''; agregarFotos(l); });
  }
  /* ---- excepción cuando la foto es obligatoria y no se puede sacar ----
     Bloquear el guardado sin salida empuja al peor error: marcar "no se pudo
     leer" sobre una lectura que SÍ se tomó, o anotarla en papel y cargarla de
     memoria días después. Acá la lectura entra, pero el hueco de respaldo queda
     escrito como aviso y el punto aparece en «Sin respaldo foto» del informe. */
  const MOTIVO_SINFOTO_MIN = 15;
  const txtSinFoto = el('textarea', { placeholder:
    'Por qué no hay foto: cámara sin funcionar, pantalla tras vidrio empañado, teléfono sin espacio… (mínimo 15 caracteres)' });
  const cajaSinFoto = punto.foto_obligatoria ? el('details', { class: 'plegable sin-foto' }, [
    el('summary', {}, [el('span', { text: 'No puedo sacar la foto' })]),
    el('p', { class: 'ayuda', text:
      'Solo si de verdad no se pudo. La lectura se guarda igual y queda marcada como sin respaldo fotográfico.' }),
    txtSinFoto
  ]) : null;
  const motivoSinFoto = () => (punto.foto_obligatoria ? txtSinFoto.value.trim() : '');

  // Cámara (lo normal en terreno) ancha; galería al lado, más chica. El texto de ayuda, abajo y en una línea.
  cajaFoto.append(
    el('div', { class: 'foto-botones' }, [btnCamara, btnGaleria]),
    inputCamara, inputGaleria, galeriaFotos, pesoFoto, cajaSinFoto || '');

  /* ---- un bloque de campos por cada lectura del punto ---- */
  const campos = [];        // { v, doble, valor, mwh, kwh, banda, yaHay, valorActual() }
  const zonaLecturas = el('div');

  for (const v of vars) {
    const doble = v.formato_lectura === 'doble_mwh_kwh';
    const anterior = previas.find(u => u.variable_id === v.id);
    const yaHay = S.lecturas.find(l => l.variable_id === v.id);
    const u = UNIDAD[v.unidad_reporte] || v.unidad_reporte;
    const ud = UNIDAD[v.unidad_display] || v.unidad_display;
    const avisoBanda = el('div', { class: 'banda ok', hidden: true });

    const c = { v, doble, banda: avisoBanda, yaHay };
    const evaluar = () => evaluarCampo(c);
    const paso = v.decimales_display > 0 ? '0.' + '0'.repeat(v.decimales_display - 1) + '1' : '1';

    // Sin "0" de ejemplo: se confundía con un cero escrito y el campo quedaba vacío.
    // Si la lectura es cero, hay que escribir el 0.
    // Texto (no "number"): con type=number el navegador del teléfono rechaza la coma según su idioma.
    c.valor = doble ? null : el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off',
      class: 'dato-grande', placeholder: 'Escribir lectura',
      oninput: e => { const t = e.target.value.replace(/[^\d.,\-]/g, ''); if (t !== e.target.value) e.target.value = t; evaluar(); } });
    c.mwh = doble ? el('input', { type: 'number', inputmode: 'numeric', class: 'dato-grande',
      placeholder: 'Escribir', oninput: evaluar }) : null;
    c.kwh = doble ? el('input', { type: 'number', inputmode: 'numeric', class: 'dato-grande',
      placeholder: 'Escribir', oninput: evaluar }) : null;

    c.sinDato = el('input', { type: 'checkbox', onchange: e => {
      const off = e.target.checked;
      [c.valor, c.mwh, c.kwh].forEach(x => { if (x) { x.disabled = off; x.value = ''; } });
      evaluar();
    } });

    c.valorActual = () => {
      if (c.sinDato.checked) return null;
      if (doble) {
        if (c.mwh.value === '' && c.kwh.value === '') return null;
        return (Number(c.mwh.value || 0) * 1000) + Number(c.kwh.value || 0);
      }
      if (c.valor.value === '') return null;
      const bruto = aNumero(c.valor.value);
      return v.unidad_display === 'MWh' && v.unidad_reporte === 'kWh' ? bruto * 1000 : bruto;
    };
    c.anterior = anterior;

    if (yaHay) {
      if (!doble && yaHay.valor_display != null) c.valor.value = aTextoCampo(yaHay.valor_display);
      if (doble) { c.mwh.value = yaHay.valor_mwh ?? ''; c.kwh.value = yaHay.valor_kwh ?? ''; }
      if (yaHay.sin_dato) { c.sinDato.checked = true; c.sinDato.dispatchEvent(new Event('change')); }
    }

    const etiqueta = vars.length === 1 ? `Lectura del display · ${ud}` : `${v.nombre} · ${ud}`;
    const rol = vars.length === 1 ? null
      : ((v.en_informe ?? v.principal) ? 'va al informe' : 'solo se registra') + (v.opcional ? ' · opcional' : '');

    // Compacto: nombre y lectura anterior en una línea, la unidad dentro del campo.
    const conUnidad = (input, unidad) => el('div', { class: 'campo-num' },
      [input, el('span', { class: 'unidad', text: unidad })]);
    zonaLecturas.append(el('div', { class: 'lectura-bloque' }, [
      el('div', { class: 'lectura-cab' }, [
        el('div', { class: 'lectura-nombre' }, [
          el('b', { text: vars.length === 1 ? 'Lectura del display' : v.nombre }),
          rol ? el('small', { text: rol }) : null
        ]),
        el('div', { class: 'lectura-anterior', html: anterior
          ? `<small>Anterior · ${fechaCorta(anterior.fecha_lectura)}</small><b>${num(anterior.valor)} ${esc(u)}</b>`
          : '<small>Sin lectura anterior</small>' })
      ]),
      yaHay ? el('p', { class: 'ayuda', text:
        `Ya cargada este mes: ${yaHay.sin_dato ? 'sin dato' : num(yaHay.valor) + ' ' + u} · ${quien(yaHay)}.` +
        (yaHay.tomada_por === S.usuario.id ? ' Si cambias el número, se corrige.'
                                           : ' La tomó otra persona; cambiarla pide motivo.') }) : null,
      doble
        ? el('div', { class: 'doble' }, [conUnidad(c.mwh, 'MWh' + signoEnergia(v)), conUnidad(c.kwh, 'kWh' + signoEnergia(v))])
        : conUnidad(c.valor, ud + signoEnergia(v)),
      avisoBanda,
      el('label', { class: 'fila sin-dato' },
        [c.sinDato, el('span', { text: 'No se pudo leer · dejar sin dato' })])
    ]));
    campos.push(c);
  }

  function evaluarCampo(c) {
    const b = c.banda;
    if (c.sinDato.checked) { b.hidden = true; return; }
    const val = c.valorActual();
    if (val === null || Number.isNaN(val)) { b.hidden = true; return; }
    // La potencia del momento (kW) no es un totalizador: no se compara con la anterior.
    if (/^potencia/i.test(c.v.nombre || '')) { b.hidden = true; return; }
    const alertas = [];
    // kWh escritos en un campo de MWh: el valor queda mil veces más grande.
    if (c.v.unidad_display === 'MWh' && c.v.unidad_reporte === 'kWh' && Number(c.anterior?.valor) > 0
        && val > 100 * Number(c.anterior.valor)) {
      alertas.push(['bad', `Este campo va en MWh y el valor queda en ${num(val)} kWh. ` +
        'Si el número que copiaste está en kWh, divídelo por mil.']);
    }
    if (c.anterior && val < Number(c.anterior.valor)) {
      alertas.push(['bad', `Esta lectura (${num(val)}) es MENOR que la anterior (${num(c.anterior.valor)}). ` +
        'Puede ser un reinicio del totalizador o un dígito de menos.']);
    }
    const bd = bandas[c.v.id];
    if (bd && c.anterior && val >= Number(c.anterior.valor)) {
      const cons = val - Number(c.anterior.valor);
      // Se pasaba la banda donde se espera el MAPA de bandas, así que bandas[variable_id]
      // daba undefined y esta alerta no saltaba nunca. Va el mapa y el id de la variable.
      const j = juzgarConsumo({ consumo: cons, variable_id: c.v.id }, bandas);
      if (j) alertas.push([j.nivel, j.texto]);
    }
    if (!alertas.length) { b.hidden = true; return; }
    b.hidden = false;
    b.className = 'banda ' + (alertas.some(a => a[0] === 'bad') ? 'bad' : 'warn');
    b.textContent = alertas.map(a => a[1]).join(' ');
  }

  /* ---- avisos: se acumulan acá mismo, sin salir de la pantalla ---- */
  const avisos = [];
  const listaAvisos = el('div', { class: 'avisos-captura' });
  const pintarAvisos = () => {
    poner(listaAvisos, ...(avisos.length
      ? avisos.map((a, i) => el('div', { class: 'aviso-chip' }, [
          el('span', { class: 'txt' }, [
            el('b', { text: a.categoriaTexto }),
            a.descripcion ? el('small', { text: ' · ' + a.descripcion }) : null
          ].filter(Boolean)),
          el('button', { class: 'btn chico', text: 'Quitar',
            onclick: () => { avisos.splice(i, 1); pintarAvisos(); if (typeof pintarResumenExtras === 'function') pintarResumenExtras(); } })
        ]))
      : [el('p', { class: 'ayuda', text: 'Sin avisos. Puedes agregar los que necesites.' })]));
  };
  pintarAvisos();

  // "Otra" va primero y elegida: lo normal es describir lo que se vio con palabras.
  const selAviso = el('select');
  selAviso.append(el('option', { value: 'otra', text: 'Otra · la describo abajo', selected: '' }));
  for (const a of S.catalogo.catalogoAvisos) {
    if (/^Otro/i.test(a.categoria)) continue;
    selAviso.append(el('option', { value: a.id, text: a.categoria }));
  }
  selAviso.value = 'otra';
  const txtAviso = el('textarea', { placeholder: 'Qué viste. Esto queda como descripción del aviso.' });
  const avisoAMedias = () => !!txtAviso.value.trim() || selAviso.value !== 'otra';
  const agregarAviso = () => {
    const texto = txtAviso.value.trim();
    if (selAviso.value === 'otra' && !texto) return toast('Escribe qué pasó: elegiste "Otra"', true);
    const otra = S.catalogo.catalogoAvisos.find(a => /^Otro/i.test(a.categoria));
    avisos.push({
      categoria_id: selAviso.value === 'otra' ? (otra ? otra.id : null) : Number(selAviso.value),
      categoriaTexto: selAviso.selectedOptions[0].text,
      descripcion: texto || null
    });
    selAviso.value = 'otra'; txtAviso.value = '';
    pintarAvisos();
    toast('Aviso agregado · se envía junto con la lectura');
  };

  // La "observación de la visita" se eliminó: era lo mismo que un aviso de categoría
  // "Otra". Las observaciones antiguas se siguen viendo (abajo y en Avisos).
  const yaConObs = campos.find(c => c.yaHay && c.yaHay.observacion);

  /* ---- fotos ya guardadas de este punto ---- */
  const zonaExistente = el('div');
  const guardadas = campos.filter(c => c.yaHay).map(c => c.yaHay);
  const conFoto = guardadas.filter(l => l.fotos && l.fotos.length);
  if (conFoto.length) {
    const fotos = el('div', { class: 'fila', style: 'flex-wrap:wrap' });
    zonaExistente.append(el('p', { class: 'ayuda', text: 'Fotos ya guardadas de este punto:' }), fotos);
    if (navigator.onLine) {
      (async () => {
        const galeria = [];
        for (const l of conFoto) for (const f of fotosOrdenadas(l)) {
          const { data } = await sb.storage.from(C.BUCKET).createSignedUrl(f.storage_path, 600);
          if (!data?.signedUrl) continue;
          galeria.push({ url: data.signedUrl, titulo: punto.nombre });
          fotos.append(miniaturaFoto(galeria, galeria.length - 1, 'miniatura'));
        }
      })();
    } else {
      fotos.append(el('span', { class: 'ayuda', text: `${conFoto.reduce((n, l) => n + l.fotos.length, 0)} foto(s).` }));
    }
  }

  /* ---- verificación del medidor por QR ---- */
  const zonaMedidor = el('div', { class: 'zona-medidor' });
  poner(zonaMedidor, el('button', { class: 'btn btn-qr', html: conIcono(ICONO.qr, 'Verificar medidor con QR'),
    onclick: () => verificarMedidor(vars[0], zonaMedidor) }));

  /* ---- orden en terreno: 1 foto · 2 lecturas · 3 (si hace falta) avisos ----
     Avisos y observación van plegados: casi nunca se usan y ocupaban media pantalla. */
  const resumenExtras = el('span', { class: 'contador' });
  const pintarResumenExtras = () => {
    resumenExtras.textContent = avisos.length ? String(avisos.length) : '';
    resumenExtras.hidden = !avisos.length;
  };
  const extras = el('details', { class: 'plegable' }, [
    el('summary', {}, [el('span', { text: 'Avisos de este punto' }), resumenExtras]),
    listaAvisos,
    el('label', { text: 'Categoría' }, [selAviso]),
    el('label', { text: 'Descripción' }, [txtAviso]),
    el('button', { class: 'btn', text: '＋ Agregar este aviso',
      onclick: () => { agregarAviso(); pintarResumenExtras(); } }),
    el('p', { class: 'ayuda', text:
      'Puedes agregar varios. Si escribiste uno y no lo agregaste, se agrega solo al guardar.' }),
    yaConObs ? el('p', { class: 'ayuda', html:
      '<b>Nota anterior de esta lectura:</b> ' + esc(yaConObs.yaHay.observacion) }) : null
  ]);

  /* ---- estado del equipo (solo generadores) ----
     Lo que se marca acá es lo que se VIO el día de la toma. Un generador que el 1
     de noviembre estaba operando pudo quedar fuera de servicio el día 2, así que
     se guarda con su fecha y los informes lo muestran como "estado al <fecha>". */
  const gen = (S.catalogo.generadores || []).find(g => g.punto_id === punto.id);
  let zonaGen = null, selEstadoGen = null, obsEstadoGen = null;
  if (gen) {
    const estados = [...new Set([...(gen.estado ? [gen.estado] : []), ...ESTADOS_GEN])];
    selEstadoGen = el('select', {}, estados.map(e =>
      el('option', { value: e, text: e, selected: e === gen.estado || null })));
    obsEstadoGen = el('input', { type: 'text', placeholder: 'Nota del estado (opcional)' });
    zonaGen = el('div', { class: 'card estado-gen' }, [
      el('h3', { class: 'paso', style: 'margin-top:0', text: '3 · Estado del equipo' }),
      el('p', { class: 'ayuda', text: atrasada
        ? `Marca cómo estaba el equipo en la toma de ${nombrePeriodo(periodo)}. Queda en la historia de ese mes.`
        : `Hoy está como "${gen.estado || 'sin estado'}". Marca cómo lo ves ahora: ` +
          'queda guardado con la fecha de esta toma y actualiza el estado del equipo.' }),
      el('label', { text: 'Estado' }, [selEstadoGen]),
      el('label', { text: 'Nota' }, [obsEstadoGen])
    ]);
  }

  /* ---- fecha de una toma atrasada ---- */
  const aDia = d => `${primerDiaDelMes(d).slice(0, 8)}${String(d.getDate()).padStart(2, '0')}`;
  const [aP, mP] = periodo.split('-').map(Number);
  const fechaMin = aDia(new Date(aP, mP - 1, -9));       // la toma se puede adelantar unos días
  const fechaToma = atrasada && campos.some(c => !c.yaHay)
    ? el('input', { type: 'date', value: periodo, min: fechaMin, max: aDia(new Date()) }) : null;
  const zonaFecha = fechaToma ? el('div', { class: 'card' }, [
    el('p', { class: 'banda warn', text: `Estás cargando una toma antigua: ${nombreCampana(periodo)}.` }),
    el('label', { text: 'Fecha en que se leyó el medidor' }, [fechaToma]),
    el('p', { class: 'ayuda', text: 'El consumo se calcula con esta fecha. Si no la sabes, deja el día 1.' })
  ]) : null;

  const cuerpo = el('div', { class: 'captura' }, [
    punto.instruccion_lectura
      ? el('p', { class: 'banda acento', text: punto.instruccion_lectura })
      : null,
    zonaFecha,
    el('h3', { class: 'paso', text: '1 · Foto' }),
    cajaFoto,
    zonaExistente,
    el('h3', { class: 'paso', text: vars.length > 1 ? `2 · Lecturas (${vars.length})` : '2 · Lectura' }),
    zonaLecturas,
    zonaMedidor,
    zonaGen,
    extras,
    el('div', { class: 'acciones-fijas dos' }, [
      el('button', { class: 'btn cancelar', text: 'Cancelar', onclick: () => salir(true) }),
      el('button', { class: 'btn guardar', text: 'Guardar todo', onclick: guardar })
    ])
  ]);

  async function guardar() {
    // Un aviso escrito y no agregado se pierde en silencio: mejor agregarlo.
    if (avisoAMedias()) {
      const antes = avisos.length;
      agregarAviso();
      if (avisos.length === antes) return;   // faltaba la descripción: ya se avisó
    }

    const conValor = campos.filter(c => c.valorActual() !== null || c.sinDato.checked);
    const malEscritas = conValor.filter(c => !c.sinDato.checked && Number.isNaN(c.valorActual()));
    if (malEscritas.length) return toast('Revisa el número: usa una sola coma para los decimales (ej. 18355,914)', true);
    const obligatoriasVacias = campos.filter(c => !c.v.opcional && !c.sinDato.checked
                                                  && c.valorActual() === null && !c.yaHay);
    if (!conValor.length && !avisos.length) {
      return toast('Escribe alguna lectura, marca "no se pudo leer" o agrega un aviso', true);
    }
    if (obligatoriasVacias.length && !avisos.length) {
      return toast(`Falta ${obligatoriasVacias.map(c => c.v.nombre).join(' y ')}`, true);
    }
    const algunDato = conValor.some(c => !c.sinDato.checked);
    let avisoSinFoto = null;
    if (punto.foto_obligatoria && !nuevasFotos.length && !conFoto.length && algunDato) {
      const m = motivoSinFoto();
      if (m.length < MOTIVO_SINFOTO_MIN) {
        if (cajaSinFoto) cajaSinFoto.open = true;
        return toast(m
          ? `Explica en al menos ${MOTIVO_SINFOTO_MIN} caracteres por qué no hay foto`
          : 'Este punto exige foto. Si de verdad no se pudo, abre "No puedo sacar la foto" y explica por qué', true);
      }
      const otra = S.catalogo.catalogoAvisos.find(a => /^Otro/i.test(a.categoria));
      avisoSinFoto = { categoria_id: otra ? otra.id : null,
                       categoriaTexto: 'Sin respaldo fotográfico',
                       descripcion: 'Lectura sin foto. ' + m };
      avisos.push(avisoSinFoto);
    }

    // Las que ya existen y cambiaron se corrigen aparte: corregir_lectura pide
    // motivo y no se puede hacer sin señal.
    const nuevas = [], correcciones = [];
    for (const c of conValor) {
      const val = c.valorActual();
      const fila = {
        variable_id: c.v.id,
        valor_display: c.doble ? null : (c.valor.value === '' ? null : aNumero(c.valor.value)),
        valor_mwh: c.doble ? Number(c.mwh.value || 0) : null,
        valor_kwh: c.doble ? Number(c.kwh.value || 0) : null,
        sin_dato: c.sinDato.checked
      };
      if (c.yaHay) {
        const cambio = !c.sinDato.checked && val !== null && Number(c.yaHay.valor) !== Number(val);
        if (cambio) correcciones.push({ c, fila, val });
      } else {
        nuevas.push(fila);
      }
    }

    let fechaLectura = new Date().toISOString();
    if (fechaToma) {
      const dia = fechaToma.value;
      if (!dia || dia < fechaMin || dia > aDia(new Date()))
        return toast('Revisa la fecha en que se leyó el medidor', true);
      fechaLectura = new Date(dia + 'T12:00:00').toISOString();
      if (nuevas.length && navigator.onLine) {
        try {
          const otro = await chocaConOtraToma(nuevas.map(x => x.variable_id), dia, periodo);
          if (otro) return toast(textoChoque(dia, otro), true);
        } catch (e) {
          if (!DB.esErrorDeRed(e)) return toast(e.message || String(e), true);
        }
      }
    }

    if (correcciones.length) {
      if (!navigator.onLine) return toast('Corregir una lectura ya guardada necesita señal.', true);
      for (const { c, fila } of correcciones) {
        const mia = c.yaHay.tomada_por === S.usuario.id;
        let motivo = 'corrección del propio autor';
        if (!mia) {
          motivo = (prompt(`¿Por qué cambia la lectura de "${c.v.nombre}"? (queda en la auditoría)`) || '').trim();
          if (!motivo) return toast('Sin motivo no se corrige', true);
        }
        const { error } = await sb.rpc('corregir_lectura', {
          p_id: c.yaHay.id, p_valor_display: fila.valor_display, p_motivo: motivo,
          p_valor_mwh: fila.valor_mwh, p_valor_kwh: fila.valor_kwh
        });
        if (error) return toast(error.message, true);
      }
    }

    // Las fotos de una lectura que ya existe se suben solas, una tras otra y en
    // orden; las de una nueva viajan con la captura y se cuelgan cuando el servidor
    // devuelve el id.
    const yaGuardada = campos.find(c => c.yaHay);
    if (nuevasFotos.length && !nuevas.length && yaGuardada) {
      const datos = { lectura_id: yaGuardada.yaHay.id, periodo, variable_id: yaGuardada.v.id };
      // Cada foto que sube sale de la lista: si la segunda falla, al reintentar no se repite la primera.
      while (nuevasFotos.length) {
        const f = nuevasFotos[0];
        if (navigator.onLine) {
          try { await DB.subirFotoALectura({ ...datos, blob: f.blob }); }
          catch (e) { pintarFotos(); return toast('No se pudo subir la foto: ' + e.message, true); }
        } else {
          await DB.encolar({ tipo: 'foto', ...datos }, f.blob);
        }
        quitarFoto(0);
      }
    }

    // El estado del generador viaja con la captura: si cambió, o si hay lecturas
    // nuevas, queda registrado para este periodo.
    const estadoGen = gen && selEstadoGen
      ? { id: gen.id, estado: selEstadoGen.value, observacion: obsEstadoGen.value.trim() || null }
      : null;
    const cambioEstado = !!(estadoGen && (estadoGen.estado !== gen.estado || estadoGen.observacion));

    if (nuevas.length || avisos.length || cambioEstado) {
      await DB.encolar({
        tipo: 'captura',
        punto_id: punto.id,
        periodo,
        fecha_lectura: fechaLectura,
        lecturas: nuevas,
        avisos: avisos.map(a => ({ categoria_id: a.categoria_id, descripcion: a.descripcion })),
        observacion: null,
        generador: estadoGen,
        dispositivo: navigator.userAgent.slice(0, 120)
      }, nuevasFotos.map(f => f.blob));
    }

    cerrarModal();
    const partes = [];
    if (nuevas.length) partes.push(nuevas.length === 1 ? '1 lectura' : `${nuevas.length} lecturas`);
    if (cambioEstado) partes.push('estado del equipo');
    if (correcciones.length) partes.push(`${correcciones.length} corregida(s)`);
    if (avisos.length) partes.push(avisos.length === 1 ? '1 aviso' : `${avisos.length} avisos`);
    toast(partes.length ? partes.join(' · ') + ' guardado en el dispositivo' : 'Foto agregada');

    await refrescarDatos();
    await actualizarConexion();
    await pintarLista();
    if (navigator.onLine) sincronizar(true);
  }

  pintarFotos();
  pintarResumenExtras();

  // Lo que había al abrir: si nada cambió, salir no pregunta nada.
  const huella = () => campos.map(c =>
    [c.valor?.value, c.mwh?.value, c.kwh?.value, c.sinDato.checked].join('|')).join('§');
  const huellaInicial = huella();
  const sucio = () => nuevasFotos.length > 0 || avisos.length > 0 || avisoAMedias() ||
    huella() !== huellaInicial;
  // El botón Cancelar siempre pregunta; la ✕ solo si hay algo escrito.
  function salir(desdeCancelar = false) {
    const hayAlgo = sucio();
    if ((hayAlgo || desdeCancelar) && !confirm(hayAlgo
        ? '¿Cancelar sin guardar?\nSe pierde lo que escribiste en este punto, incluidas las fotos.'
        : '¿Cancelar y volver a la lista?')) return;
    nuevasFotos.forEach(f => URL.revokeObjectURL(f.url));
    cerrarModal();
  }

  modal(punto.nombre, cuerpo, {
    completo: true,
    subtitulo: [equipo.tag, gruposDe(punto)[0]].filter(Boolean).join(' · ') +
      (vars.length > 1 ? ` · ${vars.length} lecturas en el mismo display` : ''),
    alPedirCerrar: salir
  });
  // Sin foco automático: el teclado tapaba el botón de la foto, que es el primer paso.
}

/* ---------------- aviso de anomalía ---------------- */
function abrirAviso(punto, textoPrevio = '') {
  const sel = el('select');
  for (const a of S.catalogo.catalogoAvisos) {
    sel.append(el('option', { value: a.id, text: a.categoria,
      selected: (textoPrevio && /cambi|medidor/i.test(a.categoria)) || null }));
  }
  const desc = el('textarea', { value: textoPrevio,
    placeholder: 'Qué viste, desde cuándo, si requiere intervención…' });
  const cuerpo = el('div', {}, [
    el('p', { class: 'ayuda', text: punto.nombre }),
    el('label', { text: 'Categoría' }, [sel]),
    el('label', { text: 'Descripción' }, [desc]),
    el('button', { class: 'btn primario grande', text: 'Abrir aviso', onclick: async () => {
      const cat = S.catalogo.catalogoAvisos.find(a => a.id == sel.value);
      const { error } = await sb.from('avisos').insert({
        punto_id: punto.id, categoria_id: cat.id, severidad: cat.severidad,
        descripcion: desc.value.trim() || null, abierto_por: S.usuario.id
      });
      if (error) return toast('No se pudo abrir el aviso: ' + error.message, true);
      cerrarModal(); toast('Aviso abierto');
    } })
  ]);
  modal('Nuevo aviso', cuerpo);
}

function kpi(v, k, clase = '') {
  return el('div', { class: 'kpi ' + clase }, [
    el('div', { class: 'v', text: String(v) }), el('div', { class: 'k', text: k })
  ]);
}
function tabla(cabeceras, filas, opciones = {}) {
  const thead = el('thead', {}, [el('tr', {}, cabeceras.map(h => el('th', { text: h })))]);
  const tbody = el('tbody', {}, filas.map((f, i) => {
    const tr = el('tr', {}, f.map((celda, j) => {
    const props = { 'data-col': cabeceras[j] || '' };
    if (opciones.num?.includes(j)) props.class = 'num';
    if (celda instanceof Node) return el('td', props, [celda]);
    props.text = String(celda ?? '—');
    return el('td', props);
    }));
    // Fila clicable: toda la fila abre el detalle; los botones internos siguen funcionando.
    if (opciones.alFila) {
      tr.classList.add('clicable'); tr.tabIndex = 0; tr.setAttribute('role', 'link');
      const abrir = () => opciones.alFila(i);
      tr.addEventListener('click', e => { if (!e.target.closest('button,a,input,select,textarea')) abrir(); });
      tr.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === tr) abrir(); });
    }
    return tr;
  }));
  return el('div', { class: 'tabla-caja' }, [el('table', {}, [thead, tbody])]);
}

/* ===================================================================
   GRÁFICO · barras de una sola serie
   Una serie por unidad: mezclar kWh con m³ en un mismo eje sería mentir.
   =================================================================== */
/* Gráfico de varias medidas juntas.
   Los kWh de un generador son cientos de miles y sus horas, cientos: en un solo eje
   las curvas chicas quedarían pegadas al suelo. Por eso la primera medida va en barras
   contra el eje izquierdo y las demás en líneas contra un eje derecho propio.
   datos: [{ etiqueta, valores: { clave: número|null } }] */
/* Barra con las esquinas redondeadas SOLO del lado del valor: el pie se apoya en la
   base, que es donde el ojo lee el cero. Redondear las cuatro esquinas despega la
   barra del eje y se ve descuidado. 'abajo' es para las barras negativas. */
function barraD(x, y, w, h, r = 6, abajo = false) {
  const rr = Math.max(0, Math.min(r, w / 2, h));
  if (!rr) return `M${x},${y}h${w}v${h}h${-w}Z`;
  return abajo
    ? `M${x},${y}v${h - rr}a${rr},${rr} 0 0 0 ${rr},${rr}h${w - 2 * rr}a${rr},${rr} 0 0 0 ${rr},${-rr}V${y}Z`
    : `M${x},${y + h}V${y + rr}a${rr},${rr} 0 0 1 ${rr},${-rr}h${w - 2 * rr}a${rr},${rr} 0 0 1 ${rr},${rr}V${y + h}Z`;
}

/* Curva suave entre puntos (Catmull-Rom llevado a Bézier) con los controles acotados
   al tramo: así la línea nunca dibuja un pico o un valle que los datos no tienen.
   Un gráfico que inventa valores por quedar lindo deja de ser un dato. */
function trazoSuave(pts, t = 0.2) {
  if (!pts.length) return '';
  if (pts.length < 3) return 'M' + pts.map(p => `${p[0]},${p[1]}`).join('L');
  const lim = (v, a, b) => Math.min(Math.max(v, Math.min(a, b)), Math.max(a, b));
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const dx = (p2[0] - p1[0]) * t;
    const c1y = lim(p1[1] + (p2[1] - p0[1]) * t, p1[1], p2[1]);
    const c2y = lim(p2[1] - (p3[1] - p1[1]) * t, p1[1], p2[1]);
    d += `C${p1[0] + dx},${c1y} ${p2[0] - dx},${c2y} ${p2[0]},${p2[1]}`;
  }
  return d;
}

function graficoCombinado(datos, { titulo, series, alto = 230 } = {}) {
  if (!datos.length || !series.length) return null;
  const W = 760, H = alto, mIzq = 74, mDer = 64, mArr = 22, mAba = 46;
  const anchoUtil = W - mIzq - mDer, altoUtil = H - mArr - mAba;
  const NS = 'http://www.w3.org/2000/svg';
  const ns = (t, at, txt) => {
    const n = document.createElementNS(NS, t);
    for (const [k, v] of Object.entries(at)) n.setAttribute(k, v);
    if (txt !== undefined) n.textContent = txt;
    return n;
  };
  const valores = cl => datos.map(d => d.valores[cl]).filter(v => v != null && !Number.isNaN(v));
  // Tope redondeado por eje: las líneas de la grilla quedan en números legibles.
  const topeDe = claves => {
    const vs = claves.flatMap(valores);
    const max = Math.max(...vs, 0) || 1;
    const mag = Math.pow(10, Math.floor(Math.log10(max)));
    return Math.max(Math.ceil(max / (mag / 2)) * (mag / 2), mag / 2);
  };
  const barras = series.filter(x => x.tipo !== 'linea');
  const lineas = series.filter(x => x.tipo === 'linea');
  const topeI = topeDe(barras.map(x => x.clave));
  const topeD = lineas.length ? topeDe(lineas.map(x => x.clave)) : 1;
  const yI = v => mArr + altoUtil - (v / topeI) * altoUtil;
  const yD = v => mArr + altoUtil - (v / topeD) * altoUtil;
  const paso = anchoUtil / datos.length;
  const cx = i => mIzq + i * paso + paso / 2;

  const svg = ns('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'grafico grafico-combi' });
  svg.setAttribute('aria-label', `${titulo}. ` + series.map(se =>
    `${se.nombre}: ` + datos.map(d => `${d.etiqueta} ${d.valores[se.clave] == null ? 'sin dato' : num(d.valores[se.clave])}`).join(', ')).join('. '));

  for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    const v = f * topeI;
    svg.append(ns('line', { x1: mIzq, x2: W - mDer, y1: yI(v), y2: yI(v), class: 'grid' }));
    svg.append(ns('text', { x: mIzq - 10, y: yI(v) + 4, class: 'ejeY' }, numCorto(v)));
    if (lineas.length) svg.append(ns('text', { x: W - mDer + 10, y: yI(v) + 4, class: 'ejeY der' }, numCorto(f * topeD)));
  }

  // barras (eje izquierdo)
  const anchoBarra = Math.min(paso - 10, 46);
  for (const se of barras) datos.forEach((d, i) => {
    const v = d.valores[se.clave];
    if (v == null) return;
    const g = ns('g', { class: 'barra' });
    g.append(ns('path', { d: barraD(cx(i) - anchoBarra / 2, yI(v), anchoBarra,
      Math.max(altoUtil - (yI(v) - mArr), v > 0 ? 2 : 0), 5), class: 'marca' }));
    g.append(ns('title', {}, `${d.etiqueta} · ${se.nombre}: ${num(v)} ${se.unidad}`));
    svg.append(g);
  });

  // líneas (eje derecho)
  lineas.forEach((se, k) => {
    const pts = datos.map((d, i) => ({ i, v: d.valores[se.clave] })).filter(p => p.v != null);
    if (!pts.length) return;
    const clase = 'linea-' + (k % 2 === 0 ? 'a' : 'b');
    svg.append(ns('path', { d: trazoSuave(pts.map(p => [cx(p.i), yD(p.v)])), class: 'traza ' + clase }));
    for (const p of pts) {
      const c = ns('circle', { cx: cx(p.i), cy: yD(p.v), r: 3.5, class: 'punto ' + clase });
      c.append(ns('title', {}, `${datos[p.i].etiqueta} · ${se.nombre}: ${num(p.v)} ${se.unidad}`));
      svg.append(c);
    }
  });

  datos.forEach((d, i) => svg.append(ns('text', { x: cx(i), y: H - mAba + 16, class: 'ejeX' }, d.etiqueta)));

  // leyenda al pie
  let lx = mIzq;
  series.forEach((se, k) => {
    const clase = se.tipo === 'linea' ? ('linea-' + ((k - barras.length) % 2 === 0 ? 'a' : 'b')) : '';
    svg.append(se.tipo === 'linea'
      ? ns('line', { x1: lx, x2: lx + 16, y1: H - 8, y2: H - 8, class: 'traza ' + clase })
      : ns('rect', { x: lx, y: H - 13, width: 14, height: 10, rx: 3, class: 'marca' }));
    svg.append(ns('text', { x: lx + 21, y: H - 4, class: 'leyenda' }, `${se.nombre} (${se.unidad})`));
    lx += 30 + `${se.nombre} (${se.unidad})`.length * 5.4;
  });
  return el('figure', { class: 'figura' }, [el('figcaption', { text: titulo }), svg]);
}

function graficoBarras(datos, { titulo, unidad, alto = 200 } = {}) {
  if (!datos.length) return null;
  const W = 760, H = alto, mIzq = 74, mDer = 14, mArr = 20, mAba = 30;
  const anchoUtil = W - mIzq - mDer, altoUtil = H - mArr - mAba;
  const max = Math.max(...datos.map(d => d.valor), 1);
  const paso = anchoUtil / datos.length;
  const anchoBarra = Math.min(paso - 6, 54);
  const maxIdx = datos.findIndex(d => d.valor === max);

  // escala redondeada para que la grilla dé números legibles
  const magnitud = Math.pow(10, Math.floor(Math.log10(max)));
  const tope = Math.ceil(max / (magnitud / 2)) * (magnitud / 2);
  const lineas = [0, 0.25, 0.5, 0.75, 1].map(f => f * tope);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label',
    `${titulo}. ${datos.map(d => `${d.etiqueta}: ${num(d.valor)} ${unidad}`).join('. ')}`);
  svg.classList.add('grafico');

  const ns = (t, at, txt) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', t);
    for (const [k, v] of Object.entries(at)) n.setAttribute(k, v);
    if (txt !== undefined) n.textContent = txt;
    return n;
  };
  const y = v => mArr + altoUtil - (v / tope) * altoUtil;

  for (const l of lineas) {
    svg.append(ns('line', { x1: mIzq, x2: W - mDer, y1: y(l), y2: y(l), class: 'grid' }));
    svg.append(ns('text', { x: mIzq - 10, y: y(l) + 4, class: 'ejeY' }, numCorto(l)));
  }

  datos.forEach((d, i) => {
    const x = mIzq + i * paso + (paso - anchoBarra) / 2;
    const h = Math.max((d.valor / tope) * altoUtil, d.valor > 0 ? 2 : 0);
    const g = ns('g', { class: 'barra' });
    g.append(ns('path', { d: barraD(x, y(d.valor), anchoBarra, h, 6), class: 'marca' }));
    g.append(ns('rect', { x: mIzq + i * paso, y: mArr, width: paso, height: altoUtil, class: 'zona' }));
    g.append(ns('title', {}, `${d.etiqueta}: ${num(d.valor)} ${unidad}`));
    svg.append(g);
    svg.append(ns('text', { x: x + anchoBarra / 2, y: H - 10, class: 'ejeX' }, d.etiqueta));
    if (i === maxIdx) {   // etiqueta directa solo en el máximo
      svg.append(ns('text', { x: x + anchoBarra / 2, y: y(d.valor) - 7, class: 'valorMax' }, numCorto(d.valor)));
    }
  });
  svg.append(ns('line', { x1: mIzq, x2: W - mDer, y1: y(0), y2: y(0), class: 'base' }));

  return el('figure', { class: 'figura' }, [
    el('figcaption', { text: `${titulo} · ${unidad}` }),
    svg
  ]);
}

/* ===================================================================
   VISTA · ESTE DISPOSITIVO
   Lo que hay guardado acá y no en el servidor. Es la pantalla que
   responde "¿puedo confiar en que no se me perdió nada?".
   =================================================================== */
async function vistaDispositivo(c) {
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Revisando el dispositivo…' })]);
  c.append(zona);

  const [cola, alm] = await Promise.all([DB.pendientes(), DB.estadoAlmacenamiento()]);
  const mb = b => b == null ? '—' : (b / 1048576).toFixed(1) + ' MB';
  const masViejo = cola.length ? Math.min(...cola.map(x => x.creado || Date.now())) : null;
  const conError = cola.filter(x => x.intentos > 0);
  const instalada = window.matchMedia('(display-mode: standalone)').matches;

  poner(zona,
    el('div', { class: 'kpis seccion' }, [
      kpi(cola.length, 'registros sin enviar', cola.length ? 'aviso' : ''),
      kpi(conError.length, 'con error de envío', conError.length ? 'alerta' : ''),
      kpi(masViejo ? fechaCorta(new Date(masViejo).toISOString()) : '—', 'el más antiguo'),
      kpi(mb(alm.usado), 'ocupado en este equipo')
    ]),

    el('div', { class: 'card seccion' }, [
      el('h4', { style: 'margin-top:0', text: 'Almacenamiento persistente' }),
      alm.persistido
        ? el('p', { class: 'banda ok', text:
            'Concedido. El navegador no va a borrar lo guardado por falta de uso.' })
        : el('p', { class: 'banda warn', text: instalada
            ? 'No concedido todavía. Toca el botón para pedirlo.'
            : 'No concedido. En iPhone y iPad el navegador solo lo concede si la app está ' +
              'instalada en la pantalla de inicio: abre el menú Compartir y elige "Agregar a pantalla de inicio".' }),
      el('button', { class: 'btn', text: 'Pedir almacenamiento persistente', onclick: async () => {
        const ok = await DB.pedirPersistencia();
        toast(ok ? 'Concedido' : 'El navegador no lo concedió. Instala la app en la pantalla de inicio.', !ok);
        render();
      } }),
      el('p', { class: 'ayuda', text:
        'Sin esto, Safari borra lo guardado tras unos días sin abrir el sitio. En Android no ocurre.' })
    ]),

    el('div', { class: 'card seccion' }, [
      el('h4', { style: 'margin-top:0', text: 'Catálogo del dispositivo' }),
      el('p', { class: 'ayuda', text:
        `Puntos, grupos y equipos se bajaron ${S.catalogo?.bajadoEn
          ? 'el ' + fechaHora(new Date(S.catalogo.bajadoEn).toISOString())
          : 'en algún momento'}. Se refrescan solos cada 6 horas: si alguien cambió un grupo o ` +
        'agregó un punto hace un rato, puede que este dispositivo todavía no lo vea.' }),
      el('button', { class: 'btn', text: 'Actualizar el catálogo ahora', onclick: async e => {
        e.target.disabled = true;
        try {
          S.catalogo = await DB.descargarCatalogo();
          // Las bandas son un extra (avisos de valores raros): si fallan, el catálogo igual quedó al día.
          try { await DB.descargarBandas(); toast('Catálogo actualizado'); }
          catch (eb) { toast('Catálogo actualizado, pero no se pudieron bajar las bandas: ' + (eb.message || eb), true); }
        } catch (err) { toast('No se pudo actualizar el catálogo: ' + (err.message || err), true); }
        e.target.disabled = false;
        render();
      } })
    ]),

    el('div', { class: 'card seccion' }, [
      el('h4', { style: 'margin-top:0', text: 'Cola de envío' }),
      cola.length
        ? el('div', {}, [
            el('p', { class: 'ayuda', text: 'Estos registros están guardados acá y todavía no llegaron al servidor.' }),
            tabla(['Qué', 'Valor', 'Guardado', 'Intentos', 'Último error'],
              cola.map(x => {
                // La cola mezcla lecturas del cierre con recargas y movimientos
                // de generador: cada una se describe con lo suyo.
                let que, valor;
                if (x.tipo === 'recarga') {
                  const g = (S.catalogo.generadores || []).find(gg => gg.id === x.generador_id);
                  que = 'Recarga · ' + (g ? g.n_equipo : 'generador ' + x.generador_id);
                  valor = num(x.litros) + ' L';
                } else if (x.tipo === 'movimiento_generador') {
                  const g = (S.catalogo.generadores || []).find(gg => gg.id === x.generador_id);
                  que = (TIPOS_MOV[x.movimiento] || x.movimiento) + ' · ' + (g ? g.n_equipo : x.generador_id);
                  valor = x.horometro != null ? num(x.horometro) + ' h' : '—';
                } else if (x.tipo === 'captura') {
                  // Una captura junta varias lecturas (y avisos) de un mismo punto en un
                  // solo registro: no tiene una sola "variable", así que se describe por
                  // el punto y cuántas cosas trae, no por una variable que no existe.
                  const p = S.catalogo.variables.find(vv => vv.punto.id === x.punto_id)?.punto;
                  que = p ? p.nombre : 'punto ' + x.punto_id;
                  const nLect = (x.lecturas || []).length, nAv = (x.avisos || []).length;
                  const partes = [];
                  if (nLect) partes.push(nLect === 1 ? '1 lectura' : `${nLect} lecturas`);
                  if (nAv) partes.push(nAv === 1 ? '1 aviso' : `${nAv} avisos`);
                  if (x.generador) partes.push('estado del equipo');
                  valor = partes.length ? partes.join(' · ') : '—';
                } else if (x.tipo === 'reasignacion') {
                  const p = S.catalogo.variables.find(vv => vv.punto.id === x.punto_id)?.punto;
                  que = 'Reasignación de medidor · ' + (p ? p.nombre : 'punto ' + x.punto_id);
                  valor = 'equipo ' + x.equipo_id;
                } else {
                  const v = S.catalogo.variables.find(vv => vv.id === x.variable_id);
                  que = v ? `${v.punto.nombre} · ${v.nombre}` : (x.tipo || 'registro') + ' sin reconocer';
                  valor = x.sin_dato ? 'sin dato' : num(x.valor_display ?? (x.valor_mwh || 0) * 1000 + (x.valor_kwh || 0));
                }
                return [que, valor, fechaHora(new Date(x.creado).toISOString()),
                        x.intentos || 0, x.ultimoError || '—'];
              }), { num: [3] }),
            el('div', { class: 'fila' }, [
              el('button', { class: 'btn primario', text: 'Intentar enviar ahora', onclick: () => sincronizar() }),
              el('button', { class: 'btn', text: 'Guardar lo pendiente en un archivo', onclick: exportarCola })
            ])
          ])
        : el('p', { class: 'banda ok', text: 'No queda nada por enviar. Todo lo tomado está en el servidor.' })
    ]),

    el('div', { class: 'card seccion' }, [
      el('h4', { style: 'margin-top:0', text: 'Recomendaciones' }),
      el('ul', {}, [
        el('li', { text: 'Instala la app en la pantalla de inicio; así el navegador protege lo guardado.' }),
        el('li', { text: 'Nunca tomes datos en una ventana privada o de incógnito: se borra al cerrarla.' }),
        el('li', { text: 'Si vas a estar varios días sin señal, guarda lo pendiente en un archivo antes de salir.' }),
        el('li', { text: 'Android es más seguro que iPhone para la captura en terreno.' })
      ])
    ])
  );

  async function exportarCola() {
    const datos = await DB.exportarPendientes();
    const blob = new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' });
    descargar(blob, `Pendientes_${new Date().toISOString().slice(0,10)}.json`);
    toast('Archivo guardado. Consérvalo hasta que la cola se vacíe.');
  }
}

/* ===================================================================
   DUPLICADOS · dos personas tomaron el mismo punto
   =================================================================== */
async function bloqueDuplicados(periodo) {
  const { data } = await sb.from('v_duplicados').select('*').eq('periodo', periodo);
  if (!data || !data.length) return null;

  return el('div', { class: 'seccion' }, [
    el('h2', { text: 'Puntos tomados dos veces' }),
    el('p', { class: 'ayuda', text:
      'Dos personas registraron el mismo punto en este mes. Elige cuál vale: la otra queda descartada, ' +
      'con tu motivo y en la auditoría. Ninguna se borra.' }),
    tabla(['Punto', 'Variable', 'Lecturas', ''],
      data.map(d => [
        d.punto, d.variable,
        el('span', { class: 'pill warn', text: d.n_lecturas + ' lecturas' }),
        el('button', { class: 'btn chico', text: 'Resolver', onclick: () => resolverDuplicado(d) })
      ]), { num: [2] })
  ]);
}

async function resolverDuplicado(d) {
  const { data: lects } = await sb.from('lecturas')
    .select('id, valor, fecha_lectura, observacion, estado, tomada_por, sin_dato, fotos(id, storage_path, orden)')
    .in('id', d.lecturas).order('fecha_lectura');
  const v = S.catalogo.variables.find(x => x.id === d.variable_id);
  const u = v ? (UNIDAD[v.unidad_reporte] || v.unidad_reporte) : '';

  const motivo = el('input', { placeholder: 'Por qué te quedas con una y descartas la otra' });
  const tarjetas = [];
  for (const l of (lects || [])) {
    const foto = el('div');
    if (l.fotos?.length) {
      for (const ft of fotosOrdenadas(l)) {
        const { data: url } = await sb.storage.from(C.BUCKET).createSignedUrl(ft.storage_path, 600);
        if (url?.signedUrl) foto.append(el('img', { src: url.signedUrl, alt: 'Foto del medidor' }));
      }
    } else {
      foto.append(el('p', { class: 'ayuda', text: 'Sin foto' }));
    }
    tarjetas.push(el('div', { class: 'card' }, [
      el('h4', { style: 'margin-top:0', text: S.catalogo.gente?.[l.tomada_por] || 'sin autor' }),
      el('p', { class: 'ayuda', text: fechaHora(l.fecha_lectura) }),
      el('p', { style: 'font-size:26px;font-weight:700;margin:0',
                text: l.sin_dato ? 'sin dato' : `${num(l.valor)} ${u}` }),
      l.observacion ? el('p', { class: 'ayuda', text: l.observacion }) : null,
      foto,
      el('button', { class: 'btn ok', text: 'Esta es la que vale', onclick: async () => {
        if (!motivo.value.trim()) return toast('Escribe el motivo', true);
        for (const otra of lects) {
          if (otra.id === l.id) continue;
          const r = await sb.rpc('descartar_lectura', { p_id: otra.id, p_motivo: motivo.value.trim() });
          if (r.error) return toast(r.error.message, true);
        }
        cerrarModal(); toast('Duplicado resuelto');
        await refrescarDatos(); render();
      } })
    ]));
  }

  modal(`${d.punto} · ${d.variable}`, el('div', {}, [
    el('label', { text: 'Motivo' }, [motivo]),
    el('div', { class: 'grid2' }, tarjetas)
  ]));
}

/* ===================================================================
   VISTA · CONSUMOS E INFORMES
   =================================================================== */
/* ===================================================================
   ANÁLISIS DE UN PUNTO (Consumos e informes, cuando el filtro de puntos tiene uno solo)
   Un gráfico por lectura del punto, con métricas y capas para mirar el comportamiento
   desde varios ángulos: consumo, promedio diario, acumulado, totalizador o variación.
   Siempre UN eje: cambiar de métrica cambia el gráfico, no se superponen escalas.
   =================================================================== */
// Cómo se llama la fila "Consumo del mes" según el grupo: en la Red MT es una
// transferencia de energía y en los generadores, lo que generaron.
const normGrupo = g => String(g || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
// Para buscar sin que importen mayúsculas ni acentos: "area" encuentra "Área".
const sinAcentos = t => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function filaConsumoTxt(grupo) {
  const g = normGrupo(grupo);
  if (g.startsWith('red mt')) return 'Transferencia del mes';
  if (g === 'generadores') return 'Generado en el mes';
  return 'Consumo del mes';
}

const METRICAS_PUNTO = {
  consumo:   { t: g => filaConsumoTxt(g), u: u => u },
  diario:    { t: () => 'Promedio diario', u: u => u + '/día' },
  acumulado: { t: () => 'Acumulado en el periodo', u: u => u },
  totaliz:   { t: () => 'Totalizador al cierre', u: u => u },
  variacion: { t: () => 'Variación vs mes anterior', u: () => '%' }
};
const CAPAS_PUNTO = { promedio: 'Promedio', banda: 'Banda ±1σ', tendencia: 'Tendencia', movil: 'Media móvil 3 meses' };
const AYUDA_CAPA = {
  promedio: 'Promedio de los meses con dato del periodo. Línea discontinua.',
  banda: 'Rango habitual: promedio ± 1 desviación estándar (zona rayada). Cerca de 2 de cada 3 meses caen dentro; lo que queda fuera es inusual.',
  tendencia: 'Recta que mejor se ajusta a los meses (mínimos cuadrados). Indica si sube o baja en el periodo; su pendiente es la cifra "Tendencia por mes". Línea punteada.',
  movil: 'Promedio del mes con los dos anteriores. Suaviza saltos puntuales para ver el ritmo de fondo. Línea continua con marcas cuadradas.'
};
const AYUDA_CIFRA = {
  'Variabilidad (CV)': 'Coeficiente de variación: desviación estándar ÷ promedio. Bajo 15% es estable; sobre 30%, el punto varía mucho mes a mes.',
  'Tendencia por mes': 'Pendiente de la tendencia, como % del promedio: cuánto sube (+) o baja (−) en promedio cada mes.',
  'Último vs promedio': 'Cuánto se aleja el último mes con dato del promedio del periodo.',
  'Promedio mensual': 'Promedio de los meses con dato. La mediana es el valor del medio: no la mueven los meses extremos.'
};

// Serie de una lectura según la métrica elegida. Devuelve [{mes, v}] con v = null si falta.
function seriePunto(filasVar, meses, metrica, totalizadores) {
  const porMes = new Map(filasVar.map(f => [f.mes, f]));
  let acum = 0;
  return meses.map((m, i) => {
    const f = porMes.get(m), c = f ? Number(f.consumo) : null;
    let v = null;
    if (metrica === 'consumo') v = c;
    else if (metrica === 'diario') v = c !== null && f.dias_asignados ? c / Number(f.dias_asignados) : null;
    else if (metrica === 'acumulado') { if (c !== null) acum += c; v = c !== null ? acum : null; }
    else if (metrica === 'totaliz') { const t = totalizadores?.get(filasVar[0]?.variable_id + '|' + mesSiguiente(m)); v = t ?? null; }
    else if (metrica === 'variacion') {
      const a = i > 0 ? porMes.get(meses[i - 1]) : null;
      v = a && f && Number(a.consumo) ? 100 * (c - Number(a.consumo)) / Number(a.consumo) : null;
    }
    return { mes: m, v };
  });
}

// Estadística descriptiva de una serie (solo los meses con dato).
function estadisticas(serie) {
  const xs = serie.map((p, i) => ({ i, v: p.v, mes: p.mes })).filter(p => p.v !== null && isFinite(p.v));
  if (!xs.length) return null;
  const vs = xs.map(p => p.v), n = vs.length;
  const suma = vs.reduce((a, b) => a + b, 0), media = suma / n;
  const orden = [...vs].sort((a, b) => a - b);
  const mediana = n % 2 ? orden[(n - 1) / 2] : (orden[n / 2 - 1] + orden[n / 2]) / 2;
  const sigma = n > 1 ? Math.sqrt(vs.reduce((a, b) => a + (b - media) ** 2, 0) / (n - 1)) : 0;
  const max = xs.reduce((a, b) => b.v > a.v ? b : a), min = xs.reduce((a, b) => b.v < a.v ? b : a);
  // Regresión lineal sobre el índice del mes: pendiente por mes.
  let pend = 0, orig = media;
  if (n > 1) {
    const mx = xs.reduce((a, p) => a + p.i, 0) / n;
    const sxx = xs.reduce((a, p) => a + (p.i - mx) ** 2, 0);
    pend = sxx ? xs.reduce((a, p) => a + (p.i - mx) * (p.v - media), 0) / sxx : 0;
    orig = media - pend * mx;
  }
  const ultimo = xs[xs.length - 1];
  return { n, suma, media, mediana, sigma, cv: media ? 100 * sigma / Math.abs(media) : 0, max, min, pend, orig, ultimo };
}

// Gráfico SVG interactivo de una serie. opciones: tipo 'barras'|'linea', capas {promedio, banda, tendencia, movil}.
function graficoSerie(serie, { titulo, unidad, tipo = 'barras', capas = {}, est, etiquetaMes, imprimir = false }) {
  // En pantallas angostas se dibuja con menos ancho lógico: así letras y barras no quedan diminutas.
  const angosto = !imprimir && window.innerWidth < 700;
  const W = angosto ? 520 : 1000, H = imprimir ? 280 : angosto ? 340 : 320, mI = angosto ? 58 : 78, mD = angosto ? 76 : 120, mA = 24, mB = 34;
  const aU = W - mI - mD, hU = H - mA - mB;
  const ns = (t, at, txt) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', t);
    for (const [k, v] of Object.entries(at)) if (v !== null && v !== undefined) n.setAttribute(k, v);
    if (txt !== undefined) n.textContent = txt;
    return n;
  };
  const vals = serie.map(p => p.v).filter(v => v !== null && isFinite(v));
  const svg = ns('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'grafico graf-punto' });
  if (!vals.length) return el('p', { class: 'vacio', text: 'No hay datos para graficar con esta métrica.' });

  // Dominio: incluye la banda si está activa, y el cero salvo en el totalizador.
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (est && capas.banda) { lo = Math.min(lo, est.media - est.sigma); hi = Math.max(hi, est.media + est.sigma); }
  if (tipo === 'barras' || lo > 0 && lo < hi * 0.6) lo = Math.min(lo, 0);
  if (hi === lo) hi = lo + 1;
  const paso10 = Math.pow(10, Math.floor(Math.log10(hi - lo || 1)));
  const tickP = [1, 2, 2.5, 5, 10].map(k => k * paso10).find(s => (hi - lo) / s <= 5) || paso10 * 10;
  lo = Math.floor(lo / tickP) * tickP; hi = Math.ceil(hi / tickP) * tickP;
  const y = v => mA + hU - (v - lo) / (hi - lo) * hU;
  const paso = aU / serie.length;
  const cx = i => mI + i * paso + paso / 2;
  const fmt = v => unidad === '%' ? (v > 0 ? '+' : '') + num(v, 1) + '%' : numCorto(v);

  for (let t = lo; t <= hi + 1e-9; t += tickP) {
    svg.append(ns('line', { x1: mI, x2: W - mD, y1: y(t), y2: y(t), class: 'grid' }));
    svg.append(ns('text', { x: mI - 10, y: y(t) + 4, class: 'ejeY' }, fmt(t)));
  }
  if (lo < 0 && hi > 0) svg.append(ns('line', { x1: mI, x2: W - mD, y1: y(0), y2: y(0), class: 'base' }));

  // Banda ±1σ detrás de todo, con rayado: se distingue también impresa en blanco y negro.
  const idRayas = 'rayas-' + Math.random().toString(36).slice(2, 8);
  const defs = ns('defs', {});
  const pat = ns('pattern', { id: idRayas, width: 8, height: 8, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
  pat.append(ns('rect', { width: 8, height: 8, class: 'rayas-fondo' }), ns('line', { x1: 0, y1: 0, x2: 0, y2: 8, class: 'rayas-linea' }));
  defs.append(pat); svg.append(defs);
  if (est && capas.banda && est.sigma)
    svg.append(ns('rect', { x: mI, width: aU, y: y(est.media + est.sigma), height: Math.max(0, y(est.media - est.sigma) - y(est.media + est.sigma)),
      class: 'banda-sigma', style: `fill:url(#${idRayas})` }));

  // Marcas de datos.
  const anchoB = Math.min(paso - 8, 48);
  if (tipo === 'barras') {
    serie.forEach((p, i) => {
      if (p.v === null) return;
      const y0 = y(Math.max(0, lo)), y1 = y(p.v);
      svg.append(ns('path', { d: barraD(cx(i) - anchoB / 2, Math.min(y0, y1), anchoB,
        Math.max(Math.abs(y0 - y1), p.v ? 2 : 0), 5, p.v < 0), class: 'marca' + (p.v < 0 ? ' neg' : '') }));
    });
  } else {
    // Un mes sin dato corta la curva: unir por encima del hueco inventaría una medición.
    const tramos = [];
    serie.forEach((p, i) => {
      if (p.v === null) { tramos.push([]); return; }
      if (!tramos.length) tramos.push([]);
      tramos[tramos.length - 1].push([cx(i), y(p.v)]);
    });
    const d = tramos.filter(t => t.length).map(t => trazoSuave(t)).join(' ');
    svg.append(ns('path', { d: d.trim(), class: 'linea-serie' }));
    serie.forEach((p, i) => { if (p.v !== null) svg.append(ns('circle', { cx: cx(i), cy: y(p.v), r: 4.5, class: 'punto-serie' })); });
  }

  // Capas de análisis. Cada una con su propio trazo (discontinuo, punteado, continuo con marcas)
  // y un halo del color del fondo, para que se lean sobre las barras y también en blanco y negro.
  // Etiqueta directa a la derecha, sin leyenda aparte; las etiquetas se separan si chocan.
  const etiquetas = [];
  const conHalo = (tag, at, cl) => { svg.append(ns(tag, { ...at, class: 'halo' })); svg.append(ns(tag, { ...at, class: cl })); };
  if (est && capas.promedio) {
    svg.append(ns('line', { x1: mI, x2: W - mD, y1: y(est.media), y2: y(est.media), class: 'capa-prom' }));
    etiquetas.push({ y: y(est.media), t: 'Promedio ' + fmt(est.media), cl: 'prom' });
  }
  if (est && capas.tendencia && est.n > 1) {
    const i0 = serie.findIndex(p => p.v !== null), i1 = serie.length - 1 - [...serie].reverse().findIndex(p => p.v !== null);
    const yy = i => est.orig + est.pend * i;
    conHalo('line', { x1: cx(i0), x2: cx(i1), y1: y(yy(i0)), y2: y(yy(i1)) }, 'capa-tend');
    etiquetas.push({ y: y(yy(i1)), t: 'Tendencia', cl: 'tend' });
  }
  if (capas.movil) {
    let d = '', ult = null; const pts = [];
    serie.forEach((p, i) => {
      const ventana = serie.slice(Math.max(0, i - 2), i + 1).map(q => q.v).filter(v => v !== null);
      if (i < 2 || ventana.length < 3) return;
      const m = ventana.reduce((a, b) => a + b, 0) / 3;
      d += (d ? 'L' : 'M') + cx(i) + ',' + y(m); ult = m; pts.push([cx(i), y(m)]);
    });
    if (d) {
      conHalo('path', { d }, 'capa-movil');
      for (const [px, py] of pts) svg.append(ns('rect', { x: px - 3.5, y: py - 3.5, width: 7, height: 7, class: 'marca-movil' }));
      etiquetas.push({ y: y(ult), t: 'Media móvil 3m', cl: 'movil' });
    }
  }
  if (est && capas.banda && est.sigma) etiquetas.push({ y: y(est.media + est.sigma), t: '+1σ', cl: 'banda' });
  etiquetas.sort((a, b) => a.y - b.y);
  for (let i = 1; i < etiquetas.length; i++) if (etiquetas[i].y - etiquetas[i - 1].y < 14) etiquetas[i].y = etiquetas[i - 1].y + 14;
  for (const e of etiquetas) svg.append(ns('text', { x: W - mD + 8, y: e.y + 4, class: 'etq-capa ' + e.cl }, e.t));

  // Ejes X y etiqueta directa del máximo.
  serie.forEach((p, i) => svg.append(ns('text', { x: cx(i), y: H - 12, class: 'ejeX' }, etiquetaMes(p.mes))));
  if (est && tipo === 'barras' && unidad !== '%') svg.append(ns('text', { x: cx(serie.findIndex(p => p.mes === est.max.mes)), y: y(est.max.v) - 7, class: 'valorMax' }, numCorto(est.max.v)));

  // Hover: una franja por mes con tooltip (no en impresión).
  const fig = el('figure', { class: 'figura fig-punto' }, [el('figcaption', { text: `${titulo} · ${unidad}` }), svg]);
  if (!imprimir) {
    const tip = el('div', { class: 'tip-graf', hidden: true });
    fig.append(tip);
    const guia = ns('line', { y1: mA, y2: mA + hU, class: 'guia', visibility: 'hidden' });
    svg.append(guia);
    serie.forEach((p, i) => {
      const z = ns('rect', { x: mI + i * paso, y: mA, width: paso, height: hU, class: 'zona' });
      const mostrar = () => {
        guia.setAttribute('x1', cx(i)); guia.setAttribute('x2', cx(i)); guia.setAttribute('visibility', 'visible');
        const prev = i > 0 ? serie[i - 1].v : null;
        tip.replaceChildren(
          el('b', { text: nombrePeriodo(p.mes) }),
          el('div', { text: p.v === null ? 'Sin dato' : `${unidad === '%' ? fmt(p.v) : num(p.v, Math.abs(p.v) < 100 ? 2 : 0) + ' ' + unidad}` }),
          est && p.v !== null && unidad !== '%' && est.media ? el('small', { text: `${p.v >= est.media ? '+' : ''}${num(100 * (p.v - est.media) / est.media, 1)}% vs promedio` }) : null,
          prev && p.v !== null && unidad !== '%' ? el('small', { text: `${p.v >= prev ? '+' : ''}${num(100 * (p.v - prev) / prev, 1)}% vs mes anterior` }) : null);
        tip.hidden = false;
        const r = svg.getBoundingClientRect(), fx = (cx(i) / W) * r.width;
        tip.style.left = Math.min(Math.max(fx + 12, 0), r.width - 180) + 'px';
        tip.style.top = ((p.v === null ? mA + hU / 2 : y(p.v)) / H * r.height) + 'px';
      };
      z.addEventListener('mouseenter', mostrar); z.addEventListener('click', mostrar);
      z.addEventListener('mouseleave', () => { tip.hidden = true; guia.setAttribute('visibility', 'hidden'); });
      svg.append(z);
    });
  }
  return fig;
}

// Panel completo para un punto: selectores, cifras clave y gráfico.
// cfg = S.rep.graf (se recuerda entre repintados y lo usa la vista para imprimir).
function panelAnalisisPunto(data, meses, { totalizadores, cfg, alCambiar, imprimir = false }) {
  const porVar = new Map();
  for (const f of data) (porVar.get(f.variable_id) || porVar.set(f.variable_id, []).get(f.variable_id)).push(f);
  const vars = [...porVar.values()].map(fs => fs[0]).sort(ordenFilaInforme);
  if (!vars.length) return null;
  if (!porVar.has(cfg.variable)) cfg.variable = vars[0].variable_id;
  const fs = porVar.get(cfg.variable), f0 = fs[0];
  const u = UNIDAD[f0.unidad_reporte] || f0.unidad_reporte;
  const met = METRICAS_PUNTO[cfg.metrica] ? cfg.metrica : 'consumo';
  const unidad = METRICAS_PUNTO[met].u(u);
  const serie = seriePunto(fs, meses, met, totalizadores);
  const est = estadisticas(serie);
  const variosAnios = new Set(meses.map(m => m.slice(0, 4))).size > 1;
  const etiquetaMes = m => { const t = nombrePeriodo(m).split(' ')[0].slice(0, 3); return variosAnios ? `${t}-${m.slice(2, 4)}` : t; };
  const titulo = `${f0.punto} · ${METRICAS_PUNTO[met].t(f0.grupo)}`;

  const dec = v => Math.abs(v) < 100 ? 2 : 0;
  const cifra = (v, k, extra = '', cl = '') => el('div', { class: 'cifra ' + cl, 'data-ayuda': imprimir ? null : AYUDA_CIFRA[k] || null, tabindex: !imprimir && AYUDA_CIFRA[k] ? '0' : null }, [
    el('div', { class: 'v', text: v }), el('div', { class: 'k', text: k }), extra ? el('div', { class: 's', text: extra }) : null]);
  const fx = v => unidad === '%' ? (v > 0 ? '+' : '') + num(v, 1) + '%' : num(v, dec(v));
  const cifras = est ? el('div', { class: 'cifras-punto' }, [
    met === 'consumo' ? cifra(fx(est.suma), 'Total del periodo', `${est.n} ${est.n === 1 ? 'mes' : 'meses'} con dato`) : null,
    cifra(fx(est.media), 'Promedio mensual', 'Mediana ' + fx(est.mediana)),
    cifra(fx(est.max.v), 'Máximo', nombrePeriodo(est.max.mes)),
    cifra(fx(est.min.v), 'Mínimo', nombrePeriodo(est.min.mes)),
    unidad !== '%' ? cifra(num(est.cv, 0) + '%', 'Variabilidad (CV)', 'Desv. estándar ' + fx(est.sigma),
      est.cv > 30 ? 'alerta' : '') : null,
    est.n > 1 && unidad !== '%' && est.media ? cifra((est.pend >= 0 ? '+' : '') + num(100 * est.pend / est.media, 1) + '%', 'Tendencia por mes',
      est.pend >= 0 ? 'al alza' : 'a la baja') : null,
    unidad !== '%' && est.media ? cifra((est.ultimo.v >= est.media ? '+' : '') + num(100 * (est.ultimo.v - est.media) / est.media, 1) + '%',
      'Último vs promedio', nombrePeriodo(est.ultimo.mes)) : null
  ]) : null;

  const grafico = graficoSerie(serie, { titulo, unidad, tipo: cfg.tipo, capas: cfg.capas, est, etiquetaMes, imprimir });
  if (imprimir) return el('div', { class: 'analisis-punto imp' }, [cifras, grafico]);

  const sel = (opts, v, f) => {
    const s = el('select', { onchange: e => f(e.target.value) });
    for (const [k, t] of opts) s.append(el('option', { value: k, text: t, selected: String(k) === String(v) || null }));
    return s;
  };
  const controles = el('div', { class: 'controles-punto' }, [
    vars.length > 1 ? el('label', { text: 'Lectura' }, [sel(vars.map(v => [v.variable_id, `${v.variable} (${UNIDAD[v.unidad_reporte] || v.unidad_reporte})`]),
      cfg.variable, x => { cfg.variable = Number(x); alCambiar(); })]) : null,
    el('label', { text: 'Métrica' }, [sel(Object.entries(METRICAS_PUNTO).map(([k, m]) => [k, m.t(f0.grupo)]), met,
      x => { cfg.metrica = x; alCambiar(x === 'totaliz'); })]),
    el('label', { text: 'Gráfico' }, [sel([['barras', 'Barras'], ['linea', 'Línea']], cfg.tipo, x => { cfg.tipo = x; alCambiar(); })]),
    el('div', { class: 'capas-punto' }, [el('span', { class: 'seg-tit', text: 'Mostrar' }),
      el('div', { class: 'capas-ops' }, Object.entries(CAPAS_PUNTO).map(([k, t]) => el('label', { class: 'check-linea capa-op', 'data-ayuda': AYUDA_CAPA[k] }, [
        el('input', { type: 'checkbox', checked: cfg.capas[k] || null, onchange: e => { cfg.capas[k] = e.target.checked; alCambiar(); } }),
        el('span', { text: ' ' + t }), el('span', { class: 'info', 'aria-hidden': 'true', text: 'i' })])))])
  ]);
  return el('section', { class: 'analisis-punto seccion' }, [
    el('div', { class: 'analisis-cab' }, [el('h3', { text: 'Análisis · ' + f0.punto }),
      el('span', { class: 'ayuda', text: 'Pasa el cursor (o toca) sobre un mes para ver el detalle.' })]),
    controles, cifras, grafico]);
}

const MODOS = { mes: 'Un mes', anio: 'Un año', rango: 'Un rango' };
// Último mes cerrado: un mes cierra con la toma del día 1 del siguiente. El mes en curso
// sale prorrateado con lecturas parciales y muestra caídas que no existen: no entra a los informes.
const ultimoMesCerrado = () => mesAnterior(primerDiaDelMes(new Date()));

// Los grupos de generadores se informan en Casa de Fuerza; Consumos e informes muestra el resto.
const esGrupoGen = n => /^generadores/.test(normGrupo(n));
async function vistaConsumos(c, opts = {}) {
  const cf = !!opts.cf;
  const clave = cf ? 'repCF' : 'rep';
  const permitido = n => cf ? esGrupoGen(n) : !esGrupoGen(n);
  // Una fila o un punto pertenece a esta pantalla si alguno de sus grupos es de aquí.
  const gruposOk = gs => (gs && gs.length ? gs : ['Sin grupo']).some(permitido);
  S[clave] = S[clave] || {
    vista: 'totales',
    modo: 'anio',
    mes: S.periodoConsumo,
    anio: String(new Date().getFullYear()),
    desde: primerDiaDelMes(new Date(new Date().getFullYear(), 0, 1)),
    hasta: S.periodoConsumo,
    // Al abrir, el grupo de todos los días: ANSA - Servicios (si el usuario lo ve).
    grupo: cf ? ((S.catalogo.grupos.filter(g => esGrupoGen(g.nombre)).sort((a, b) => (a.orden ?? 999) - (b.orden ?? 999))[0] || {}).nombre || '')
              : (S.catalogo.grupos.find(g => normGrupo(g.nombre).replace(/[^a-z]/g, '') === 'ansaservicios') || {}).nombre || '',
    puntos: []
  };
  const R = S[clave];
  S.repActual = R;                                  // lo usa la vista para imprimir
  R.puntos = R.puntos || [];
  R.graf = R.graf || { variable: null, metrica: 'consumo', tipo: 'barras', capas: { promedio: true, tendencia: true } };

  const selModo = el('select', { onchange: e => { R.modo = e.target.value; pintarFiltros(); cargar(); } });
  for (const [k, v] of Object.entries(MODOS))
    selModo.append(el('option', { value: k, selected: R.modo === k || null, text: v }));

  const gruposVisibles = new Set(S.catalogo.variables.flatMap(v => v.punto.grupos || []));
  const selGrupo = el('select', { onchange: e => { R.grupo = e.target.value; R.puntos = []; textoPuntos(); cargar(); } });
  for (const g of S.catalogo.grupos.filter(g => gruposVisibles.has(g.nombre) && permitido(g.nombre))
                                   .sort((a, b) => (a.orden ?? 999) - (b.orden ?? 999)))
    selGrupo.append(el('option', { value: g.nombre, selected: R.grupo === g.nombre || null, text: g.nombre }));
  selGrupo.append(el('option', { value: '', selected: !R.grupo || null, text: cf ? 'Todos los de generadores' : 'Todos los grupos' }));
  if (R.grupo && !gruposVisibles.has(R.grupo)) { R.grupo = ''; selGrupo.value = ''; }

  // ---- filtro de puntos: uno, varios o todos (los del grupo elegido) ----
  const puntosDelGrupo = () => {
    const m = new Map();
    for (const v of S.catalogo.variables)
      if ((v.en_informe ?? v.principal) && (R.grupo ? (v.punto.grupos || []).includes(R.grupo) : gruposOk(v.punto.grupos))) m.set(v.punto.id, v.punto);
    return [...m.values()].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
  };
  // Sin grupo elegido, el Excel lleva solo los puntos de esta pantalla.
  const puntosExcel = () => R.puntos.length ? R.puntos : (R.grupo ? [] : puntosDelGrupo().map(p => p.id));
  const btnPuntos = el('button', { type: 'button', class: 'sel-multi', 'aria-haspopup': 'true', onclick: () => abrirPuntos() });
  const cajaPuntos = el('div', { class: 'multi-caja' }, [btnPuntos]);
  function textoPuntos() {
    const ps = puntosDelGrupo(), n = R.puntos.length;
    btnPuntos.textContent = !n ? `Todos los puntos (${ps.length})`
      : n === 1 ? (ps.find(p => p.id === R.puntos[0])?.nombre || '1 punto') : `${n} puntos`;
    btnPuntos.classList.toggle('activo', n > 0);
  }
  function abrirPuntos() {
    const viejo = $('.pop-puntos', cajaPuntos); if (viejo) { viejo.remove(); return; }
    const ps = puntosDelGrupo(), elegidos = new Set(R.puntos.length ? R.puntos : ps.map(p => p.id));
    const lista = el('div', { class: 'pop-lista' });
    const buscar = el('input', { type: 'search', placeholder: 'Buscar punto…', oninput: () => pintarLista() });
    const aplicar = ids => {
      R.puntos = ids.length === ps.length ? [] : ids;
      pop.remove(); document.removeEventListener('click', fuera, true); textoPuntos(); cargar();
    };
    function pintarLista() {
      const t = sinAcentos(buscar.value.trim());
      lista.replaceChildren(...ps.filter(p => !t || sinAcentos(p.nombre).includes(t)).map(p => el('div', { class: 'pop-fila' }, [
        el('label', { class: 'check-linea' }, [el('input', { type: 'checkbox', checked: elegidos.has(p.id) || null,
          onchange: e => { e.target.checked ? elegidos.add(p.id) : elegidos.delete(p.id); } }), el('span', { text: ' ' + p.nombre })]),
        el('button', { type: 'button', class: 'btn-texto chico', text: 'solo este', title: 'Ver solo este punto, con su gráfico',
          onclick: () => aplicar([p.id]) })])));
    }
    const pop = el('div', { class: 'pop-puntos', role: 'dialog' }, [
      buscar,
      el('div', { class: 'fila' }, [
        el('button', { type: 'button', class: 'btn chico', text: 'Marcar todos', onclick: () => { ps.forEach(p => elegidos.add(p.id)); pintarLista(); } }),
        el('button', { type: 'button', class: 'btn chico', text: 'Desmarcar todos', onclick: () => { elegidos.clear(); pintarLista(); } })]),
      lista,
      el('div', { class: 'fila entre' }, [
        el('span', { class: 'ayuda', text: 'Con un solo punto se muestra su gráfico.' }),
        el('button', { type: 'button', class: 'btn primario chico', text: 'Aplicar', onclick: () => {
          if (!elegidos.size) return toast('Marca al menos un punto', true);
          aplicar(ps.filter(p => elegidos.has(p.id)).map(p => p.id)); } })])
    ]);
    const fuera = e => { if (!cajaPuntos.contains(e.target)) { pop.remove(); document.removeEventListener('click', fuera, true); } };
    cajaPuntos.append(pop); pintarLista(); buscar.focus();
    setTimeout(() => document.addEventListener('click', fuera, true), 0);
  }
  textoPuntos();

  const zonaFiltros = el('div', { class: 'f-periodo' });
  R.vista = R.vista || 'totales';
  const segVista = el('div', { class: 'seg', role: 'group', 'aria-label': 'Tipo de tabla' },
    [['totales', 'Totales'], ['detalle', 'Detalle mensual']].map(([k, t]) =>
      el('button', { type: 'button', class: 'seg-op' + (R.vista === k ? ' sel' : ''), 'data-vista': k,
        'aria-pressed': R.vista === k ? 'true' : 'false', text: t,
        onclick: () => {
          R.vista = k;
          $$('.seg-op', segVista).forEach(b => {
            const on = b.dataset.vista === k;
            b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
          pintar();
        } })));
  // Una sola franja de filtros, alineada: periodo · grupo · puntos · tipo de tabla.
  const barra = el('div', { class: 'filtros-rep seccion' }, [
    el('label', { class: 'f-ver', text: 'Ver' }, [selModo]),
    zonaFiltros,
    el('label', { class: 'f-grupo', text: 'Grupo' }, [selGrupo]),
    el('div', { class: 'f-puntos' }, [el('span', { class: 'f-tit', text: 'Puntos' }), cajaPuntos]),
    el('div', { class: 'f-tabla' }, [el('span', { class: 'f-tit', text: 'Tabla' }), segVista])
  ]);
  const acciones = el('div', { class: 'fila entre seccion acciones-rep' }, [
    el('p', { class: 'ayuda crece', id: 'resumen-rango' }),
    el('span', { class: 'ayuda', id: 'planilla-paso' }),
    el('button', { class: 'btn', text: 'Descargar Excel', onclick: async e => {
      const b = e.target; b.disabled = true;
      const [d, h] = limites();
      try { await descargarPlanilla(d, h, { grupo: R.grupo, puntos: puntosExcel() }); }
      catch (err) { toast('No se pudo armar la planilla: ' + (err.message || err), true); }
      finally { b.disabled = false; $('#planilla-paso').textContent = ''; }
    } }),
    el('button', { class: 'btn', text: 'Todo el histórico en Excel', onclick: async e => {
      const b = e.target; b.disabled = true;
      try {
        const { data } = await sb.from('v_consumos').select('mes').order('mes').limit(1);
        const primero = data && data.length ? data[0].mes : primerDiaDelMes(new Date());
        await descargarPlanilla(primero, ultimoMesCerrado(),
          { grupo: R.grupo, puntos: puntosExcel() });
      } catch (err) { toast('No se pudo armar la planilla: ' + (err.message || err), true); }
      finally { b.disabled = false; $('#planilla-paso').textContent = ''; }
    } }),
    el('button', { class: 'btn', text: 'Informe con fotos (ZIP)',
      title: 'Planilla Excel + PDF + respaldo fotográfico del grupo y periodo elegidos', onclick: async e => {
      const b = e.target; b.disabled = true;
      const [d, h] = limites();
      try { await descargarInformeConFotos(d, h, { grupo: R.grupo, puntos: puntosExcel() }); }
      catch (err) { toast('No se pudo armar el informe: ' + (err.message || err), true); }
      finally { b.disabled = false; $('#planilla-paso').textContent = ''; }
    } }),
    el('button', { class: 'btn', text: 'Vista para imprimir', onclick: () => imprimirInforme() })
  ]);
  const zona = el('div');
  c.append(barra, acciones, zona);
  // Puntos que dos personas tomaron en la toma actual: antes se resolvían en
  // Tablero y Validación, que se retiraron.
  bloqueDuplicados(S.periodo).then(d => { if (d && zona.isConnected) c.insertBefore(d, zona); }).catch(() => {});

  function opcionesMes(valorActual, alCambiar) {
    const hoy = new Date(); const sel = el('select', { onchange: e => { alCambiar(e.target.value); cargar(); } });
    for (let i = 1; i <= 36; i++) {   // desde el último mes cerrado
      const p = primerDiaDelMes(new Date(hoy.getFullYear(), hoy.getMonth() - i, 1));
      sel.append(el('option', { value: p, selected: p === valorActual || null, text: nombrePeriodo(p) }));
    }
    return sel;
  }

  function pintarFiltros() {
    zonaFiltros.replaceChildren();
    if (R.modo === 'mes') {
      zonaFiltros.append(el('label', { text: 'Mes' },
        [opcionesMes(R.mes, v => R.mes = v)]));
    } else if (R.modo === 'anio') {
      const sel = el('select', { onchange: e => { R.anio = e.target.value; cargar(); } });
      const y = new Date().getFullYear();
      for (let a = y; a >= y - 4; a--)
        sel.append(el('option', { value: String(a), selected: R.anio === String(a) || null, text: String(a) }));
      zonaFiltros.append(el('label', { text: 'Año' }, [sel]));
    } else {
      zonaFiltros.append(
        el('label', { text: 'Desde' }, [opcionesMes(R.desde, v => R.desde = v)]),
        el('label', { text: 'Hasta' }, [opcionesMes(R.hasta, v => R.hasta = v)]));
    }
  }

  function limites() {
    const tope = ultimoMesCerrado();
    let [d, h] = R.modo === 'mes' ? [R.mes, R.mes]
      : R.modo === 'anio' ? [`${R.anio}-01-01`, `${R.anio}-12-01`]
      : (R.desde <= R.hasta ? [R.desde, R.hasta] : [R.hasta, R.desde]);
    if (h > tope) h = tope;
    if (d > h) d = h;
    return [d, h];
  }

  async function cargar() {
    zona.replaceChildren(el('p', { class: 'cargando', text: 'Calculando consumos…' }));
    const [desde, hasta] = limites();
    let q = sb.from('v_consumos').select('*').gte('mes', desde).lte('mes', hasta)
              .order('punto');
    if (R.grupo) q = q.contains('grupos', [R.grupo]);
    q = q.eq('en_informe', true);
    const r0 = await q;
    if (r0.error) { zona.replaceChildren(el('p', { class: 'error', text: r0.error.message })); return; }
    const filtroPuntos = R.puntos.length ? new Set(R.puntos) : null;
    const data = r0.data.filter(f => (!filtroPuntos || filtroPuntos.has(f.punto_id)) && (R.grupo || gruposOk(f.grupos || [f.grupo])))
      .sort(ordenFilaInforme);

    // Un punto que no se midió es información, no un hueco: se lista aparte.
    const enAlcance = S.catalogo.variables.filter(v =>
      (v.en_informe ?? v.principal) &&
      (R.grupo ? (v.punto.grupos || []).includes(R.grupo) : gruposOk(v.punto.grupos)) &&
      (!filtroPuntos || filtroPuntos.has(v.punto.id)));
    const conDato = new Set(data.map(f => f.variable_id));
    // Un punto que se visitó y no se pudo leer no es lo mismo que uno donde nadie
    // fue: el primero tiene una explicación y el segundo es una tarea sin hacer.
    let sinPoderLeer = new Set();
    try {
      const r = await sb.from('lecturas').select('variable_id')
        .eq('sin_dato', true).gte('periodo', desde).lte('periodo', hasta);
      sinPoderLeer = new Set((r.data || []).map(x => x.variable_id));
    } catch { /* si falla, se listan todos juntos */ }
    // Un punto que no corresponde en todo el periodo no es un faltante.
    const mesesRango = []; for (let m = desde; m <= hasta; m = mesSiguiente(m)) mesesRango.push(m);
    const todoNC = v => mesesRango.length > 0 && mesesRango.every(m => ncDe(v.punto.id, m));
    const faltantes = enAlcance.filter(v => !conDato.has(v.id) && !sinPoderLeer.has(v.id) && !todoNC(v));
    const noLeidos = enAlcance.filter(v => !conDato.has(v.id) && sinPoderLeer.has(v.id));

    let avisos = [];
    try {
      const ids = [...new Set(enAlcance.map(v => v.punto.id))];
      const r = await sb.from('avisos')
        .select('id, punto_id, descripcion, severidad, abierto_en, categoria:catalogo_avisos(categoria)')
        .neq('estado', 'resuelto').in('punto_id', ids.slice(0, 300));
      avisos = r.data || [];
    } catch { /* sin avisos, el informe igual sirve */ }

    // Lo que ya se revisó (corregido o desestimado) deja de contar como pendiente.
    const revisiones = new Map();
    try {
      const r = await sb.from('revisiones_consumo').select('*').gte('mes', desde).lte('mes', hasta);
      for (const x of (r.data || [])) revisiones.set(x.variable_id + '|' + x.mes, x);
    } catch { /* sin revisiones, todo lo marcado sigue por revisar */ }

    // Registros con foto: la foto de un mes cuelga de la lectura de cierre (periodo del mes siguiente).
    // La foto se saca una vez por PUNTO y queda colgada de una sola de sus lecturas, así que el
    // indicador es del punto: si el medidor de kWh+ tiene foto, la fila de kWh- también la tiene.
    const puntoDeVar = new Map(S.catalogo.variables.map(v => [v.id, v.punto.id]));
    for (const f of r0.data) puntoDeVar.set(f.variable_id, f.punto_id);
    const conFoto = new Set();
    try {
      const fl = await traerTodo(() => sb.from('lecturas').select('variable_id, periodo, fotos!inner(id)')
        .gte('periodo', mesSiguiente(desde)).lte('periodo', mesSiguiente(hasta)).neq('estado', 'descartada')
        .order('id'));
      for (const x of fl) conFoto.add(puntoDeVar.get(x.variable_id) + '|' + x.periodo);
    } catch { /* sin el indicador de fotos, la tabla igual sirve */ }

    // Primer periodo con lectura de cada variable: antes de eso la variable todavía no se medía,
    // y esos meses no son "sin dato" que haya que revisar (p. ej. una variable creada en octubre).
    const inicio = new Map();
    try {
      const ls = await traerTodo(() => sb.from('lecturas').select('variable_id, periodo')
        .eq('sin_dato', false).neq('estado', 'descartada').order('id'));
      for (const x of ls) {
        const pm = String(x.periodo).slice(0, 10);
        if (!inicio.has(x.variable_id) || pm < inicio.get(x.variable_id)) inicio.set(x.variable_id, pm);
      }
    } catch { /* sin esto, vuelven a contarse los meses anteriores al inicio como pendientes */ }

    const bandas = await DB.bandasCache().catch(() => ({}));
    S.repDatos = { filas: data, desde, hasta, faltantes, noLeidos, avisos, bandas, revisiones, inicio };
    const ctx = { filas: data, hasta, avisos, bandas, revisiones, conFoto, alCambiar: cargar, repintar: () => pintar() };
    ultimo = { data, desde, hasta, extra: {
      enAlcance, faltantes, noLeidos, avisos, bandas, revisiones, conFoto, inicio,
      abrir: clave => verConsumo(clave, ctx),
      alCaja: k => { R.caja = k; pintar(); acciones.scrollIntoView({ block: 'start', behavior: 'smooth' }); },
      // Tocar el nombre de un punto en la tabla = ver solo ese punto (igual que "solo este" del filtro).
      soloPunto: id => { R.puntos = [id]; R.caja = null; textoPuntos(); cargar(); }
    } };
    pintar();
    const r = $('#resumen-rango');
    if (r) r.textContent = data.length
      ? `${new Set(data.map(f => f.punto_id)).size} puntos · ${data.length} valores calculados`
      : '';
  }

  // Pinta lo ya consultado: abrir una caja o volver no repite la consulta.
  let ultimo = null;
  async function pintar() {
    if (!ultimo || !zona.isConnected) return;
    const actual = ultimo;
    // El detalle mensual necesita el totalizador de cada mes: se trae solo cuando se pide.
    const unPunto = R.puntos.length === 1 && !R.caja;
    if ((R.vista === 'detalle' || (unPunto && R.graf.metrica === 'totaliz')) && !R.caja && !actual.extra.totalizadores) {
      zona.replaceChildren(el('p', { class: 'cargando', text: 'Cargando totalizadores…' }));
      try { actual.extra.totalizadores = await traerTotalizadores(actual.data); }
      catch (e) { toast('No se pudieron traer los totalizadores: ' + (e.message || e), true); actual.extra.totalizadores = new Map(); }
      if (S.repDatos && S.repDatos.filas === actual.data) S.repDatos.totalizadores = actual.extra.totalizadores;
      if (actual !== ultimo || !zona.isConnected) return;
    }
    const meses = [...new Set(actual.data.map(f => f.mes))].sort();
    const panel = unPunto && actual.data.length
      ? panelAnalisisPunto(actual.data, meses, { totalizadores: actual.extra.totalizadores, cfg: R.graf, alCambiar: () => pintar() })
      : null;
    const volver = unPunto && actual.data.length
      ? el('div', { class: 'fila' }, [el('button', { type: 'button', class: 'btn chico', text: '← Todos los puntos',
          title: 'Volver a ver todos los puntos del grupo',
          onclick: () => { R.puntos = []; textoPuntos(); cargar(); } })])
      : null;
    poner(zona, volver, panel, ...armarInforme(actual.data, actual.desde, actual.hasta,
      { ...actual.extra, caja: R.caja || null, vista: R.vista,
        soloPunto: R.puntos.length === 1 ? null : actual.extra.soloPunto }));
  }

  pintarFiltros();
  cargar();
}

/* ---------- mediciones del informe ----------
   Qué lecturas van al informe se decide en cada punto ("Va al informe", en_informe):
   un medidor puede mandar kWh+ y kWh-, un variador kWh+ y horas, un FIT m³.
   Las sumas de grupo se hacen POR MEDICIÓN: sumar kWh+ con kWh- (o kWh con horas)
   daría un número sin significado. */
const MEDICIONES = [
  { k: 'imp',   etiqueta: 'Energía importada (kWh+)', corto: 'kWh+' },
  { k: 'exp',   etiqueta: 'Energía exportada (kWh-)', corto: 'kWh-' },
  { k: 'gen',   etiqueta: 'Energía generada (kWh)',   corto: 'kWh gen.' },
  { k: 'kw',    etiqueta: 'Potencia (kW)',            corto: 'kW' },
  { k: 'hrs',   etiqueta: 'Horas de marcha',          corto: 'Horas' },
  { k: 'agua',  etiqueta: 'Volumen de agua (m³)',     corto: 'Agua m³' },
  { k: 'gas',   etiqueta: 'Volumen de gas (m³)',      corto: 'Gas m³' },
  { k: 'lt',    etiqueta: 'Litros (L)',               corto: 'Litros' },
  { k: 'otras', etiqueta: 'Otras lecturas',           corto: 'Otras' }
];
function medicionDe(nombre, unidad) {
  const v = { nombre: nombre || '', unidad_reporte: unidad };
  const t = TIPOS_LECTURA.find(x => x.es(v));
  return t ? t.k : 'otras';
}
// Nombre del bloque de suma: la medición, o la variable con su unidad si es "otra".
function claveSuma(variable, unidad) {
  const k = medicionDe(variable, unidad);
  return k === 'otras' ? `${variable} · ${UNIDAD[unidad] || unidad}` : MEDICIONES.find(m => m.k === k).etiqueta;
}
// Orden dentro de un punto: importada, exportada, el resto.
const rangoNombre = nombre => rangoVar({ nombre });
const ordenFilaInforme = (a, b) => compararGrupos(a.grupo, b.grupo) ||
  String(a.punto).localeCompare(String(b.punto)) ||
  rangoNombre(a.variable) - rangoNombre(b.variable) || String(a.variable).localeCompare(String(b.variable));

// Lo que se ve en la columna Variable: solo la unidad. El nombre completo va en el tooltip.
const SIGLA_MEDICION = { imp: 'kWh+', exp: 'kWh-', gen: 'kWh', kw: 'kW', hrs: 'h', agua: 'm³', gas: 'm³', lt: 'L' };
const siglaDe = (variable, unidad) =>
  SIGLA_MEDICION[medicionDe(variable, unidad)] || UNIDAD[unidad] || unidad || '—';

// Tooltip flotante propio: el atributo title no sirve en tablet y un tooltip dentro de la
// tabla quedaría recortado por su scroll. Con mouse aparece al pasar; con el dedo, al tocar.
let _tipNodo, _tipTimer;
function ponerTip(nodo, texto) {
  const ocultar = () => { clearTimeout(_tipTimer); if (_tipNodo) _tipNodo.hidden = true; };
  const mostrar = () => {
    if (!_tipNodo) {
      _tipNodo = el('div', { class: 'tip-flotante', role: 'tooltip', hidden: '' });
      document.body.append(_tipNodo);
      document.addEventListener('pointerdown', e => { if (!e.target.closest?.('.chip-var')) ocultar(); }, true);
      window.addEventListener('scroll', ocultar, true);
    }
    _tipNodo.textContent = texto; _tipNodo.hidden = false;
    _tipNodo.style.left = '0px'; _tipNodo.style.top = '0px';
    const r = nodo.getBoundingClientRect(), w = _tipNodo.offsetWidth, h = _tipNodo.offsetHeight;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    const y = r.top - h - 8 >= 8 ? r.top - h - 8 : r.bottom + 8;
    _tipNodo.style.left = x + 'px'; _tipNodo.style.top = y + 'px';
  };
  nodo.addEventListener('mouseenter', mostrar);
  nodo.addEventListener('mouseleave', ocultar);
  nodo.addEventListener('focus', mostrar);
  nodo.addEventListener('blur', ocultar);
  nodo.addEventListener('click', () => { mostrar(); clearTimeout(_tipTimer); _tipTimer = setTimeout(ocultar, 3000); });
}
const chipVar = f => {
  const b = el('button', { type: 'button', class: 'chip-var', 'aria-label': f.variable,
    text: siglaDe(f.variable, f.unidad_reporte) });
  ponerTip(b, f.variable);
  return b;
};

// Totalizador de cada mes = la lectura del mes siguiente (misma regla que la planilla).
async function traerTotalizadores(data) {
  const out = new Map();
  const ids = [...new Set(data.map(f => f.variable_id))];
  const periodos = [...new Set(data.map(f => mesSiguiente(f.mes)))];
  if (!ids.length) return out;
  const filas = await traerTodo(() => sb.from('lecturas').select('id, variable_id, periodo, valor')
    .in('variable_id', ids).in('periodo', periodos).neq('estado', 'descartada').order('id'));
  for (const l of filas) if (l.valor !== null && l.valor !== undefined) out.set(l.variable_id + '|' + l.periodo, Number(l.valor));
  return out;
}

// Variables con el detalle de "Revisar" desplegado: sobrevive a los repintados.
const revAbiertas = new Set();
const ICONO_FOTO = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>';

/* ---------- armado del informe (se reutiliza en pantalla y al imprimir) ---------- */
/* ---- Banda esperada ----
   La banda viene en unidades por DÍA (media_dia / sigma_dia): lo esperado de un mes
   es esa tasa por los días que tiene. Antes la banda era un total mensual fijo, y
   febrero (28 d) salía 9,7% bajo contra enero (31 d) sin que pasara nada en planta. */
const DIAS_MES_MEDIO = 30.4375;
// Días del mes a partir de 'AAAA-MM-01'. El día 0 del mes siguiente es el último de este.
const diasDelMes = m => (typeof m === 'string' && m.length >= 7)
  ? new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate() : null;

// Lo que se espera de ESTE mes, en el total del mes. Acepta bandas viejas (sin
// media_dia) para que un dispositivo con caché anterior siga funcionando.
function esperadoDelMes(b, f = {}) {
  if (!b) return null;
  const dias = Number(f.dias_asignados) || diasDelMes(f.mes) || DIAS_MES_MEDIO;
  if (b.media_dia != null && b.sigma_dia != null && Number(b.sigma_dia) > 0)
    return { media: Number(b.media_dia) * dias, sigma: Number(b.sigma_dia) * dias, dias, obs: b.obs };
  if (!b.sigma) return null;
  return { media: Number(b.media), sigma: Number(b.sigma), dias, obs: b.obs ?? b.meses };
}

// Fuera de rango: se compara contra la banda que ya está en el dispositivo.
// Devuelve null si no hay banda (menos de 4 intervalos medidos) o si está dentro.
function juzgarConsumo(f, bandas) {
  const v = Number(f.consumo);
  if (v < 0) return { nivel: 'bad', texto: 'negativo' };
  if (v === 0) return { nivel: 'warn', texto: 'en cero' };
  const esp = esperadoDelMes(bandas?.[f.variable_id], f);
  if (!esp) return null;
  const z = (v - esp.media) / esp.sigma;
  if (Math.abs(z) > 3) return { nivel: 'bad', texto: (z > 0 ? 'muy alto' : 'muy bajo') };
  if (Math.abs(z) > 1.5) return { nivel: 'warn', texto: (z > 0 ? 'alto' : 'bajo') };
  return null;
}

/* Las cajas de Consumos e informes. Cada una cuenta algo y, al tocarla, abre la
   lista de los puntos o registros que cuenta. Tocarla de nuevo o "Volver" regresa
   a la tabla principal. */
const CAJAS_REP = {
  puntos:    { titulo: 'Cantidad de puntos', clase: '',
               ayuda: 'Todos los puntos que van al informe con el filtro elegido, y en qué estado está cada lectura.' },
  noleidos:  { titulo: 'No se pudo leer', clase: 'aviso',
               ayuda: 'Alguien fue al punto y dejó constancia de que no se pudo tomar la lectura: display apagado, tablero cerrado, equipo retirado. No es lo mismo que un punto sin visitar.' },
  fuera:     { titulo: 'Fuera de rango', clase: 'alerta',
               ayuda: 'Consumos negativos o muy lejos de lo habitual del punto. Siguen aquí hasta que se corrijan o desestimen.' },
  revisar:   { titulo: 'Para revisar', clase: 'aviso',
               ayuda: 'Consumos en cero, altos o bajos, meses sin dato y puntos con aviso abierto. Siguen aquí hasta que se corrijan o desestimen.' },
  prorrateados: { titulo: 'Repartidos', clase: 'aviso',
               ayuda: 'Meses que no son una medición de ese mes: prorrateado (faltó una toma y el consumo del intervalo se repartió por días entre dos meses) o estimado (la fecha de alguna toma es aproximada). Son los primeros que mira una auditoría.' },
  sinfoto:   { titulo: 'Sin respaldo foto', clase: 'aviso',
               ayuda: 'Puntos y meses con consumo calculado pero sin foto del medidor. La foto cuelga de la lectura de cierre (la del mes siguiente): si falta, el valor no tiene respaldo gráfico.' },
  revisados: { titulo: 'Revisados', clase: 'ok',
               ayuda: 'Valores que ya se corrigieron o desestimaron, con su motivo.' }
};

// Tabla del informe: filas agrupadas bajo una franja con el nombre del grupo.
// "clases" marca cada columna para que en el celular la fila se arme como tarjeta.
function tablaInforme(cab, grupos, clases = []) {
  const thead = el('thead', {}, [el('tr', {}, cab.map((h, j) => el('th', { text: h, class: clases[j] || '' })))]);
  const tb = el('tbody');
  for (const g of grupos) {
    tb.append(el('tr', { class: 'fila-grupo' }, [
      el('td', { colspan: String(cab.length) }, [el('span', { text: `${g.nombre} · ${g.filas.length}` })])]));
    for (const f of g.filas)
      tb.append(el('tr', {}, f.map((celda, j) => {
        const props = { 'data-col': cab[j] || '', class: clases[j] || '' };
        if (celda instanceof Node) return el('td', props, [celda]);
        props.text = String(celda ?? '—');
        return el('td', props);
      })));
  }
  return el('div', { class: 'tabla-caja tabla-informe' }, [el('table', {}, [thead, tb])]);
}

function armarInforme(data, desde, hasta, extra = {}) {
  const { enAlcance = [], faltantes = [], noLeidos = [], avisos = [], bandas = {},
          revisiones = new Map(), conFoto = new Set(), abrir, alCaja, caja = null,
          vista = 'totales', totalizadores = new Map(), soloPunto = null, inicio = new Map() } = extra;
  // El nombre del punto es un enlace: toca y se ve solo ese punto.
  const nombrePunto = f => soloPunto
    ? el('button', { type: 'button', class: 'enlace-punto', text: f.punto, title: 'Ver solo este punto',
        onclick: () => soloPunto(f.punto_id) })
    : f.punto;
  const meses = [...new Set(data.map(f => f.mes))].sort();
  const partes = [];

  const avisosDe = new Map();
  for (const a of avisos) (avisosDe.get(a.punto_id) || avisosDe.set(a.punto_id, []).get(a.punto_id)).push(a);
  const juicios = new Map();
  const porId0 = new Map(data.map(f => [f.variable_id, f]));
  for (const f of data) { const j = juzgarConsumo(f, bandas); if (j) juicios.set(f.variable_id + '|' + f.mes, j); }
  // Un mes sin valor dentro del periodo, para una lectura que sí tiene otros meses,
  // también es algo que revisar: falta una de las dos tomas que lo forman.
  const conValor = new Set(data.map(f => f.variable_id + '|' + f.mes));
  for (const id of new Set(data.map(f => f.variable_id)))
    for (const m of meses)
      if (!conValor.has(id + '|' + m) && !ncDe(porId0.get(id)?.punto_id, m) &&
          !(inicio.has(id) && m < inicio.get(id)))
        juicios.set(id + '|' + m, { nivel: 'warn', texto: 'sin dato', sinDato: true });
  // Pendiente = marcado y todavía sin corregir ni desestimar.
  const pend = [...juicios.keys()].filter(k => !revisiones.has(k));
  const mesCorto = m => nombrePeriodo(m).split(' ')[0].slice(0, 3);
  const nombreTipo = { corregido: 'corregido', desestimado: 'desestimado', validado: 'validado' };

  // Datos de una lectura, venga del informe o del catálogo (si no tiene consumo).
  const porId = new Map();
  for (const f of data) if (!porId.has(f.variable_id)) porId.set(f.variable_id, f);
  const catId = new Map(S.catalogo.variables.map(v => [v.id, v]));
  const info = id => {
    const f = porId.get(id);
    if (f) return { grupo: f.grupo || 'Sin grupo', punto: f.punto, tag: f.tag || '—', variable: f.variable,
                    unidad: UNIDAD[f.unidad_reporte] || f.unidad_reporte, punto_id: f.punto_id };
    const v = catId.get(id);
    if (v) return { grupo: gruposTexto(v.punto), punto: v.punto.nombre, tag: v.punto.equipo?.tag || '—',
                    variable: v.nombre, unidad: UNIDAD[v.unidad_reporte] || v.unidad_reporte, punto_id: v.punto.id };
    return { grupo: '—', punto: '—', tag: '—', variable: '—', unidad: '', punto_id: null };
  };
  const idDeClave = k => { const x = k.split('|')[0]; return porId.has(Number(x)) || catId.has(Number(x)) ? Number(x) : x; };
  const mesDeClave = k => k.split('|')[1];
  const consumoDe = new Map(data.map(f => [f.variable_id + '|' + f.mes, f]));

  // ---- lo que cuenta cada caja ----
  const idsAlcance = new Set([...enAlcance.map(v => v.id), ...data.map(f => f.variable_id)]);
  const noLeidosIds = new Set(noLeidos.map(v => v.id));
  const faltantesIds = new Set(faltantes.map(v => v.id));
  const fuera = pend.filter(k => juicios.get(k).nivel === 'bad');
  const revisar = pend.filter(k => juicios.get(k).nivel === 'warn');
  const revisados = [...revisiones.keys()].filter(k => idsAlcance.has(idDeClave(k)));
  // Un mes repartido o estimado no es una medición de ese mes: va aparte para auditoría.
  const repartidos = data.filter(f => f.metodo === 'prorrateado' || f.metodo === 'estimado');
  // La foto es del PUNTO y cuelga de la lectura de cierre (periodo del mes siguiente).
  const mesesPunto = new Map();
  for (const f of data) {
    const k = f.punto_id + '|' + f.mes;
    if (!mesesPunto.has(k)) mesesPunto.set(k, { punto_id: f.punto_id, mes: f.mes, variable_id: f.variable_id, n: 0 });
    mesesPunto.get(k).n++;
  }
  const sinFoto = [...mesesPunto.values()].filter(x => !conFoto.has(x.punto_id + '|' + mesSiguiente(x.mes)));
  const cuenta = {
    puntos: new Set([...idsAlcance].map(id => info(id).punto_id).filter(x => x != null)).size,
    noleidos: noLeidos.length,
    fuera: fuera.length,
    revisar: revisar.length + avisosDe.size,
    prorrateados: repartidos.length,
    sinfoto: sinFoto.length,
    revisados: revisados.length
  };

  partes.push(el('div', { class: 'kpis cajas-rep' }, Object.entries(CAJAS_REP).map(([k, c]) =>
    el('button', {
      type: 'button', class: `kpi kpi-btn ${c.clase}${caja === k ? ' sel' : ''}`,
      'aria-pressed': caja === k ? 'true' : 'false',
      title: caja === k ? 'Volver a la tabla' : 'Ver ' + c.titulo.toLowerCase(),
      onclick: () => alCaja && alCaja(caja === k ? null : k)
    }, [el('div', { class: 'v', text: String(cuenta[k]) }), el('div', { class: 'k', text: c.titulo }),
        el('span', { class: 'kpi-flecha', 'aria-hidden': 'true', text: caja === k ? '×' : '›' })]))));

  // ---- detalle de una caja ----
  if (caja && CAJAS_REP[caja]) {
    const ver = (id, mes, texto = 'ver', clase = 'neutro') => abrir
      ? el('button', { class: 'pill ' + clase, text: texto, onclick: () => abrir({ variable_id: id, mes }) }) : '—';
    const ordenar = (x, y) => compararGrupos(x.i.grupo, y.i.grupo) ||
      String(x.i.punto).localeCompare(String(y.i.punto)) || String(x.i.variable).localeCompare(String(y.i.variable)) ||
      String(x.mes || '').localeCompare(String(y.mes || ''));
    let cab = [], filas = [];

    if (caja === 'puntos') {
      const estado = id => porId.has(id) ? ['con dato', 'ok'] : noLeidosIds.has(id) ? ['no se pudo leer', 'warn']
                         : faltantesIds.has(id) ? ['sin visitar', 'bad'] : ['sin dato', 'neutro'];
      const ultimoMes = id => { const ms = data.filter(f => f.variable_id === id).map(f => f.mes).sort(); return ms.length ? ms[ms.length - 1] : hasta; };
      cab = ['Grupo', 'Punto', 'TAG', 'Variable', 'Unidad', 'Estado', 'Aviso', ''];
      filas = [...idsAlcance].map(id => ({ id, i: info(id) })).sort(ordenar).map(({ id, i }) => {
        const [t, cl] = estado(id);
        return [i.grupo, i.punto, i.tag, i.variable, i.unidad, el('span', { class: 'pill ' + cl, text: t }),
                avisosDe.has(i.punto_id) ? el('span', { class: 'pill warn', text: 'abierto' }) : '—',
                ver(id, ultimoMes(id))];
      });
    } else if (caja === 'noleidos') {
      cab = ['Grupo', 'Punto', 'Variable', 'Unidad', 'Aviso abierto', 'Revisión'];
      filas = noLeidos.map(v => ({ id: v.id, i: info(v.id) })).sort(ordenar).map(({ id, i }) => {
        const rev = revisiones.get(id + '|' + hasta);
        return [i.grupo, i.punto, i.variable, i.unidad,
                avisosDe.has(i.punto_id) ? el('span', { class: 'pill warn', text: 'sí' }) : '—',
                rev ? ver(id, hasta, nombreTipo[rev.tipo], 'ok') : ver(id, hasta, 'revisar')];
      });
    } else if (caja === 'fuera' || caja === 'revisar') {
      cab = ['Grupo', 'Punto', 'Variable', 'Mes', 'Consumo', 'Unidad', 'Motivo', ''];
      const lista = (caja === 'fuera' ? fuera : revisar).map(k => ({ k, id: idDeClave(k), mes: mesDeClave(k), i: info(idDeClave(k)) }));
      // Un punto con aviso abierto se lista una vez, con su primera lectura del informe.
      if (caja === 'revisar')
        for (const [pid, avs] of avisosDe) {
          const v = data.find(f => f.punto_id === pid)?.variable_id ?? enAlcance.find(x => x.punto.id === pid)?.id;
          if (v != null) lista.push({ aviso: avs[0], id: v, mes: null, i: info(v) });
        }
      filas = lista.sort(ordenar).map(x => {
        if (x.aviso) return [x.i.grupo, x.i.punto, x.i.variable, '—', '—', x.i.unidad,
          el('span', { class: 'pill warn', title: x.aviso.descripcion || '',
            text: 'aviso: ' + (x.aviso.categoria?.categoria || x.aviso.descripcion || 'abierto').slice(0, 40) }),
          ver(x.id, hasta)];
        const f = consumoDe.get(x.k), j = juicios.get(x.k);
        return [x.i.grupo, x.i.punto, x.i.variable, nombrePeriodo(x.mes), f ? num(f.consumo) : '—', x.i.unidad,
                el('span', { class: 'pill ' + j.nivel, text: j.texto }), ver(x.id, x.mes)];
      });
    } else if (caja === 'prorrateados') {
      cab = ['Grupo', 'Punto', 'Variable', 'Mes', 'Consumo', 'Unidad', 'Método', 'Días', ''];
      filas = repartidos.map(f => ({ f, id: f.variable_id, mes: f.mes, i: info(f.variable_id) })).sort(ordenar)
        .map(x => [x.i.grupo, x.i.punto, x.i.variable, nombrePeriodo(x.mes), num(x.f.consumo), x.i.unidad,
                   el('span', { class: 'pill ' + (x.f.metodo === 'prorrateado' ? 'warn' : 'neutro'), text: x.f.metodo }),
                   x.f.dias_asignados != null ? String(x.f.dias_asignados) : '—', ver(x.id, x.mes)]);
    } else if (caja === 'sinfoto') {
      cab = ['Grupo', 'Punto', 'Mes', 'Lecturas del punto', 'Respaldo', ''];
      filas = sinFoto.map(x => ({ ...x, id: x.variable_id, i: info(x.variable_id) })).sort(ordenar)
        .map(x => [x.i.grupo, x.i.punto, nombrePeriodo(x.mes), String(x.n),
                   el('span', { class: 'pill warn', text: 'sin foto' }), ver(x.id, x.mes, 'cargar foto')]);
    } else if (caja === 'revisados') {
      cab = ['Grupo', 'Punto', 'Variable', 'Mes', 'Consumo', 'Revisión', 'Motivo', ''];
      filas = revisados.map(k => ({ k, id: idDeClave(k), mes: mesDeClave(k), i: info(idDeClave(k)) })).sort(ordenar).map(x => {
        const rev = revisiones.get(x.k), f = consumoDe.get(x.k);
        return [x.i.grupo, x.i.punto, x.i.variable, nombrePeriodo(x.mes), f ? num(f.consumo) : '—',
                el('span', { class: 'pill ok', text: nombreTipo[rev.tipo] || rev.tipo }), rev.motivo || '—', ver(x.id, x.mes)];
      });
    }

    partes.push(el('div', { class: 'detalle-cab' }, [
      el('button', { class: 'btn', type: 'button', text: '← Volver a Consumos e informes', onclick: () => alCaja && alCaja(null) }),
      el('h3', { text: caja === 'puntos'
        ? `${CAJAS_REP[caja].titulo}: ${cuenta.puntos} · ${filas.length} lecturas`
        : `${CAJAS_REP[caja].titulo} (${filas.length})` })
    ]));
    partes.push(el('p', { class: 'ayuda seccion', text: CAJAS_REP[caja].ayuda }));
    partes.push(filas.length ? tabla(cab, filas)
      : el('p', { class: 'vacio', text: 'No hay registros en esta caja con el filtro elegido.' }));
    return partes;
  }

  // ---- tabla principal ----
  if (!data.length) {
    partes.push(el('p', { class: 'vacio', html:
      'No hay consumos calculados en ese periodo.<br>' +
      'Un mes se puede calcular recién cuando existe la lectura del mes siguiente.' }));
    return partes;
  }
  if (abrir) partes.push(el('p', { class: 'ayuda pista-rep', text:
    'Las cajas de arriba son filtros: toca una y abajo aparece solo lo que cuenta esa caja. ' +
    'Toca un valor para ver sus lecturas, fotos y avisos. Toca la unidad para ver el nombre completo de la lectura. ' +
    'Toca el nombre de un punto para ver solo ese punto.' }));

  // Un valor de la tabla: botón que abre la ficha, con el color de su estado.
  const celda = (f, m, texto) => {
    const k = f.variable_id + '|' + m;
    const rev = revisiones.get(k), j = juicios.get(k);
    // Sin valor: n/c si el punto no corresponde ese mes, s/d si el dato debía estar.
    const vacia = texto === '—';
    const nc = vacia ? ncDe(f.punto_id, m) : null;
    if (vacia) texto = nc ? 'n/c' : 's/d';
    if (!abrir) return texto;
    return el('button', {
      class: 'celda-cons' + (rev ? ' rev' : j && !j.sinDato ? ' ' + j.nivel : '') + (vacia ? (nc ? ' falta nc' : rev ? ' falta' : ' falta pend') : ''),
      title: nc ? 'No corresponde: ' + nc.motivo : rev ? `${nombreTipo[rev.tipo]}: ${rev.motivo}` : j ? j.texto : 'Ver lecturas',
      onclick: () => abrir({ variable_id: f.variable_id, mes: m })
    }, [el('span', { text: texto }),
        rev ? el('span', { class: 'marca-rev', title: 'Registro ' + (nombreTipo[rev.tipo] || 'revisado'), text: ' ✓' }) : null,
        conFoto.has(f.punto_id + '|' + mesSiguiente(m)) ? el('span', { class: 'ico-foto', title: 'Tiene registro fotográfico', html: ICONO_FOTO }) : null]);
  };
  // La columna Revisar dice QUÉ pasa y en qué mes; cada marca abre su ficha.
  const marcas = (f, mesesFila, conMes) => {
    const out = [];
    for (const m of mesesFila) {
      const k = f.variable_id + '|' + m;
      const rev = revisiones.get(k), j = juicios.get(k);
      const pre = conMes ? mesCorto(m) + ': ' : '';
      if (rev)
        out.push(el(abrir ? 'button' : 'span', { class: 'pill ok', title: rev.motivo,
          onclick: abrir ? () => abrir({ variable_id: f.variable_id, mes: m }) : null, text: pre + nombreTipo[rev.tipo] }));
      else if (j)
        out.push(el(abrir ? 'button' : 'span', { class: 'pill ' + j.nivel,
          onclick: abrir ? () => abrir({ variable_id: f.variable_id, mes: m }) : null, text: pre + j.texto }));
    }
    for (const a of (avisosDe.get(f.punto_id) || []).slice(0, 2))
      out.push(el(abrir ? 'button' : 'span', { class: 'pill warn', title: a.descripcion || '',
        onclick: abrir ? () => abrir({ variable_id: f.variable_id, mes: mesesFila[mesesFila.length - 1] }) : null,
        text: 'aviso: ' + (a.categoria?.categoria || a.descripcion || 'abierto').slice(0, 28) }));
    return out.length ? el('div', { class: 'marcas' }, out) : el('span', { class: 'pill ok', text: 'ok' });
  };
  // Revisar: un círculo con el número de revisiones pendientes (consumos marcados sin revisar
  // + avisos abiertos del punto). Al tocarlo se despliega debajo de la fila el detalle.
  const pendientesDe = (f, mesesFila) => {
    let n = 0, nivel = 'warn';
    for (const m of mesesFila) {
      const k = f.variable_id + '|' + m, j = juicios.get(k);
      if (j && !revisiones.has(k)) { n++; if (j.nivel === 'bad') nivel = 'bad'; }
    }
    n += (avisosDe.get(f.punto_id) || []).length;
    return { n, nivel };
  };
  const alternarRev = (b, f, mesesFila, filasDebajo) => {
    let ancla = b.closest('tr');
    for (let i = 0; i < filasDebajo; i++) ancla = ancla.nextElementSibling || ancla;
    const sig = ancla.nextElementSibling;
    // Filas del punto (1 en Totales, 3 en Detalle): se marcan junto con el desplegable.
    const origen = [];
    for (let tr = b.closest('tr'); tr; tr = tr.nextElementSibling) { origen.push(tr); if (tr === ancla) break; }
    if (sig && sig.classList.contains('fila-rev') && sig.dataset.id === String(f.variable_id)) {
      sig.remove(); b.setAttribute('aria-expanded', 'false'); revAbiertas.delete(f.variable_id);
      origen.forEach(tr => tr.classList.remove('rev-origen')); return;
    }
    origen.forEach(tr => tr.classList.add('rev-origen'));
    const cols = ancla.closest('table').tHead.rows[0].cells.length;
    const det = el('tr', { class: 'fila-rev', 'data-id': String(f.variable_id) }, [
      el('td', { colspan: String(cols) }, [el('div', { class: 'rev-cont' }, [
        el('strong', { text: `${f.punto} · ${siglaDe(f.variable, f.unidad_reporte)}` }),
        marcas(f, mesesFila, mesesFila.length > 1)])])]);
    ancla.after(det); b.setAttribute('aria-expanded', 'true'); revAbiertas.add(f.variable_id);
  };
  const circuloRev = (f, mesesFila, filasDebajo = 0) => {
    const { n, nivel } = pendientesDe(f, mesesFila);
    const b = el('button', { type: 'button', class: 'rev-circulo ' + (n ? nivel : 'ok'),
      'data-id': String(f.variable_id), 'aria-expanded': 'false',
      title: n ? `${n} por revisar · toca para ver` : 'Sin pendientes · toca para ver el historial',
      'aria-label': n ? `${n} por revisar` : 'Sin pendientes', text: n ? String(n) : '✓' });
    b.addEventListener('click', () => alternarRev(b, f, mesesFila, filasDebajo));
    return b;
  };
  // Tras armar una tabla, vuelve a abrir los detalles que estaban abiertos.
  const empujar = t => {
    for (const b of t.querySelectorAll('button.rev-circulo'))
      if (revAbiertas.has(Number(b.dataset.id))) b.click();
    partes.push(t);
  };
  const variosAnios = new Set(meses.map(m => m.slice(0, 4))).size > 1;
  const cabMes = m => variosAnios ? `${mesCorto(m)}-${m.slice(2, 4)}` : mesCorto(m);

  // Agrupa las filas bajo su grupo, en el orden de los grupos.
  const agrupar = filas => {
    const g = new Map();
    for (const x of filas) (g.get(x.grupo) || g.set(x.grupo, []).get(x.grupo)).push(x.celdas);
    return [...g].map(([nombre, filas]) => ({ nombre, filas }));
  };

  if (vista === 'detalle') {
    // Como la hoja "Detalle mensual" del Excel: por cada lectura, totalizador, consumo y variación.
    const claves = new Map();
    for (const f of data) {
      if (!claves.has(f.variable_id)) claves.set(f.variable_id, { f, cons: {} });
      claves.get(f.variable_id).cons[f.mes] = Number(f.consumo);
    }
    const bloques = [...claves.values()].sort((a, b) => ordenFilaInforme(a.f, b.f));
    const porGrupo = new Map();
    for (const b of bloques) {
      const g = b.f.grupo || 'Sin grupo';
      if (!porGrupo.has(g)) porGrupo.set(g, new Map());
      const pm = porGrupo.get(g);
      if (!pm.has(b.f.punto_id)) pm.set(b.f.punto_id, []);
      pm.get(b.f.punto_id).push(b);
    }
    const ncols = 3 + meses.length + 2;
    const thead = el('thead', {}, [el('tr', {}, [
      el('th', { class: 'd-punto', text: 'Punto' }), el('th', { class: 'd-var', text: 'Variable' }), el('th', { text: '' }),
      ...meses.map(m => el('th', { class: 'num', text: cabMes(m) })),
      el('th', { class: 'num', text: 'Total' }), el('th', { text: 'Revisar' })])]);
    const tb = el('tbody');
    for (const [gNombre, puntos] of porGrupo) {
      tb.append(el('tr', { class: 'fila-grupo' }, [
        el('td', { colspan: String(ncols) }, [el('span', { text: `${gNombre} · ${puntos.size}` })])]));
      let gris = false;
      for (const vars of puntos.values()) {
        gris = !gris;
        vars.forEach((b, vi) => {
          const f = b.f, mm = b.cons;
          const total = meses.reduce((s2, m) => s2 + (mm[m] || 0), 0);
          const cl = (x = '') => 'd-fila-tr' + (gris ? ' gris' : '') + x;
          const vacio = c => el('td', { class: c });
          tb.append(
            el('tr', { class: cl() }, [
              el('td', { class: 'd-punto' }, vi === 0 ? [el('b', {}, [nombrePunto(f)]), f.tag ? el('small', { text: f.tag }) : null] : []),
              el('td', { class: 'd-var' }, [chipVar(f)]),
              el('td', { class: 'd-fila', text: 'Totalizador' }),
              ...meses.map(m => {
                const t = totalizadores.get(f.variable_id + '|' + mesSiguiente(m));
                return el('td', { class: 'num d-tot', text: t === undefined ? vacioTxt(f.punto_id, m) : num(t) });
              }),
              vacio('num'),
              el('td', { class: 'd-rev' }, [circuloRev(f, meses, 2)])]),
            el('tr', { class: cl(' d-cons') }, [
              vacio('d-punto'), vacio('d-var'), el('td', { class: 'd-fila', text: filaConsumoTxt(f.grupo) }),
              ...meses.map(m => el('td', { class: 'num' }, [celda(f, m, mm[m] === undefined ? '—' : num(mm[m]))])),
              el('td', { class: 'num', text: num(total) }), vacio('d-rev')]),
            el('tr', { class: cl(' fin') }, [
              vacio('d-punto'), vacio('d-var'), el('td', { class: 'd-fila', text: 'Var. % vs mes anterior' }),
              ...meses.map((m, i) => {
                const a = i > 0 ? mm[meses[i - 1]] : undefined, c2 = mm[m];
                if (!a || !c2) return el('td', { class: 'num', text: '' });
                const p = 100 * (c2 - a) / a;
                return el('td', { class: 'num d-var-pct', text: (p > 0 ? '+' : '') + num(p, 1) + '%' });
              }),
              vacio('num'), vacio('d-rev')]));
        });
      }
    }
    empujar(el('div', { class: 'tabla-caja tabla-detalle' }, [el('table', {}, [thead, tb])]));
  } else if (meses.length === 1) {
    const filas = data.map(f => ({ grupo: f.grupo || 'Sin grupo', celdas: [
      nombrePunto(f), f.tag || '—', chipVar(f),
      celda(f, f.mes, num(f.consumo)), f.dias_asignados,
      circuloRev(f, [f.mes]),
      el('span', { class: 'pill ' + (f.completo ? 'ok' : 'warn'), text: f.completo ? 'cerrado' : 'provisional' })] }));
    empujar(tablaInforme(
      ['Punto', 'TAG', 'Variable', 'Consumo', 'Días', 'Revisar', 'Estado'], agrupar(filas),
      ['c-punto c-ancha', 'c-tag', 'c-var', 'num c-mes', 'num c-mes', 'c-rev', 'c-est']));
  } else {
    // pivote: una fila por punto·variable, una columna por mes
    const claves = new Map();
    for (const f of data) {
      if (!claves.has(f.variable_id)) claves.set(f.variable_id, { f, meses: {} });
      claves.get(f.variable_id).meses[f.mes] = Number(f.consumo);
    }
    const filas = [...claves.values()].sort((a, b) => ordenFilaInforme(a.f, b.f)).map(({ f, meses: mm }) => {
      const vals = meses.map(m => mm[m]);
      const total = vals.reduce((a, v) => a + (v || 0), 0);
      return { grupo: f.grupo || 'Sin grupo', celdas: [
        nombrePunto(f), f.tag || '—', chipVar(f),
        ...meses.map((m, i) => celda(f, m, vals[i] === undefined ? '—' : num(vals[i]))),
        num(total), circuloRev(f, meses)] };
    });
    empujar(tablaInforme(
      ['Punto', 'TAG', 'Variable', ...meses.map(cabMes), 'Total', 'Revisar'], agrupar(filas),
      ['c-punto c-ancha', 'c-tag', 'c-var', ...meses.map(() => 'num c-mes'), 'num c-mes c-total', 'c-rev']));
  }
  return partes;
}

/* ---------- ficha de un consumo (punto · variable · mes) ----------
   Lo que hay detrás de un número del informe: las dos lecturas que lo forman (la
   toma que abre el mes y la que lo cierra), con foto y autor, el rango habitual,
   los avisos abiertos del punto y lo que ya se hizo con él. Desde acá se corrige
   una lectura, se carga la que faltó o se desestima la alerta con su motivo. */
async function verConsumo({ variable_id, mes }, ctx) {
  const v = S.catalogo.variables.find(x => x.id === variable_id);
  let f = ctx.filas.find(x => x.variable_id === variable_id && x.mes === mes);
  if (!v && !f) return toast('Esta lectura ya no está en el catálogo', true);
  const puntoNombre = v ? v.punto.nombre : f.punto;
  const varNombre = v ? v.nombre : f.variable;
  const uRep = UNIDAD[(v || f).unidad_reporte] || (v || f).unidad_reporte;
  const uDisp = v ? (UNIDAD[v.unidad_display] || v.unidad_display) : uRep;
  const dec = v ? (v.decimales_display || 0) : 0;
  const doble = v && v.formato_lectura === 'doble_mwh_kwh';
  const puedo = ['admin', 'supervisor'].includes(S.usuario.rol);
  const k = variable_id + '|' + mes;
  const b = ctx.bandas[variable_id];
  const ant = mesAnterior(mes), sig = mesSiguiente(mes);
  const cap = t => t.replace(/^./, c => c.toUpperCase());
  const nMes = cap(nombrePeriodo(mes)), nAnt = cap(nombrePeriodo(ant)), nSig = cap(nombrePeriodo(sig));
  const diaToma = `1 de ${nombrePeriodo(sig).split(' ')[0]}`;
  const gente = S.catalogo?.gente || {};
  const tipoTxt = { corregido: 'Corregido', desestimado: 'Desestimado', validado: 'Validado' };

  const cuerpo = el('div', { class: 'ficha-consumo ficha-validar' });
  /* Cabecera: dónde estoy parado de una sola mirada. El nombre del punto es el título
     (es lo que identifica), y debajo tres chips: el mes que se revisa, qué se está
     leyendo y en qué unidad. El mes va destacado porque es lo que cambia al navegar. */
  const chipsCab = () => [
    el('span', { class: 'chip-cab mes', text: nMes }),
    el('span', { class: 'chip-cab', text: varNombre }),
    el('span', { class: 'chip-cab unidad', text: uDisp === uRep ? uRep : `${uDisp} → ${uRep}`,
      title: uDisp === uRep ? `Se lee y se informa en ${uRep}`
        : `El display se lee en ${uDisp} y se informa en ${uRep}` })
  ];
  const opcionesModal = () => ({ subtitulo: chipsCab(), completo: true, tituloGrande: true });
  modal(puntoNombre, el('p', { class: 'cargando', text: 'Cargando lecturas…' }), opcionesModal());

  // Si se llegó desde otro mes (p. ej. "ir al registro anterior"), el consumo y su revisión
  // pueden no estar en lo que ya trajo la pantalla: se piden aquí.
  if (!f) {
    try {
      const r = await sb.from('v_consumos').select('*').eq('variable_id', variable_id).eq('mes', mes).maybeSingle();
      if (r.data) f = r.data;
    } catch { /* sin consumo calculado */ }
  }
  let rev = ctx.revisiones.get(k);
  if (!rev) {
    try {
      const r = await sb.from('revisiones_consumo').select('*').eq('variable_id', variable_id).eq('mes', mes).maybeSingle();
      if (r.data) rev = r.data;
    } catch { /* sin revisión */ }
  }
  const j = f ? juzgarConsumo(f, ctx.bandas) : null;

  /* Si falta una toma, este mes no es una observación: es la mitad de un intervalo
     repartida por días. Juzgar el mes no dice nada (por construcción se parece al
     promedio). Lo que sí se puede juzgar es el intervalo completo. */
  let interv = null;
  if (f && f.metodo === 'prorrateado') {
    try {
      const r = await sb.from('v_intervalos')
        .select('fecha_ant, fecha_dia, dias_intervalo, consumo_intervalo')
        .eq('variable_id', variable_id)
        .lt('fecha_ant', mesSiguiente(sig)).gt('fecha_dia', mes)
        .not('consumo_intervalo', 'is', null)
        .order('fecha_dia').limit(1).maybeSingle();
      if (r.data && r.data.dias_intervalo > 0) {
        const b2 = ctx.bandas[variable_id];
        const tasa = Number(r.data.consumo_intervalo) / Number(r.data.dias_intervalo);
        let juicio = null;
        if (b2 && b2.media_dia != null && Number(b2.sigma_dia) > 0) {
          const z = (tasa - Number(b2.media_dia)) / Number(b2.sigma_dia);
          juicio = Math.abs(z) > 3 ? { nivel: 'bad', texto: z > 0 ? 'muy alto' : 'muy bajo' }
                 : Math.abs(z) > 1.5 ? { nivel: 'warn', texto: z > 0 ? 'alto' : 'bajo' }
                 : { nivel: 'ok', texto: 'dentro de lo habitual' };
        }
        interv = { ...r.data, tasa, juicio,
                   esperado: b2 && b2.media_dia != null
                     ? Number(b2.media_dia) * Number(r.data.dias_intervalo) : null };
      }
    } catch { /* sin esto, el mes se muestra igual, solo sin el detalle del intervalo */ }
  }

  const registrar = async (tipo, motivo) => {
    const { error } = await sb.from('revisiones_consumo').upsert(
      { variable_id, mes, tipo, motivo, por: S.usuario.id, en: new Date().toISOString() },
      { onConflict: 'variable_id,mes' });
    if (error) throw error;
  };
  const terminar = async texto => { cerrarModal(); toast(texto); await ctx.alCambiar(); };

  // ---- las dos lecturas que forman el consumo ----
  const { data: lects, error } = await sb.from('lecturas')
    .select('id, periodo, valor, valor_display, valor_mwh, valor_kwh, fecha_lectura, observacion, estado, tomada_por, origen, sin_dato, es_reset, fotos(id, storage_path, orden)')
    .eq('variable_id', variable_id).in('periodo', [mes, sig]).neq('estado', 'descartada').order('fecha_lectura');
  const errLect = error ? el('p', { class: 'error', text: error.message }) : null;

  // La foto del medidor se saca una vez por punto y queda colgada de UNA de sus lecturas
  // (casi siempre la de kWh+). Al revisar otra lectura del mismo punto hay que poder verla:
  // se muestra solo para mirar, sin copiarla, así no se duplica ni en la base ni en el respaldo.
  const puntoId = v ? v.punto.id : f?.punto_id;
  const idsPunto = S.catalogo.variables.filter(x => x.punto.id === puntoId).map(x => x.id);
  let hermanas = [];
  const otrasVars = idsPunto.filter(id => id !== variable_id);
  if (puntoId && otrasVars.length) {
    try {
      const r = await sb.from('lecturas').select('id, periodo, variable_id')
        .in('variable_id', otrasVars).in('periodo', [mes, sig]).neq('estado', 'descartada');
      hermanas = r.data || [];
    } catch { /* sin esto, solo se ven las fotos de esta lectura */ }
  }
  // Tras subir o quitar una foto, el icono de la tabla se recalcula mirando TODO el punto.
  const refrescarIcono = async () => {
    if (!ctx.conFoto || !puntoId) return;
    const clave = puntoId + '|' + sig;
    try {
      const r = await sb.from('lecturas').select('id, fotos!inner(id)')
        .in('variable_id', idsPunto.length ? idsPunto : [variable_id])
        .eq('periodo', sig).neq('estado', 'descartada').limit(1);
      if ((r.data || []).length) ctx.conFoto.add(clave); else ctx.conFoto.delete(clave);
    } catch { /* el icono queda como estaba */ }
    if (ctx.repintar) ctx.repintar();
  };

  // ---- 1 · el resultado, lo primero que se ve ----
  const rango = b && b.sigma
    ? (() => {
        const e2 = esperadoDelMes(b, f || { mes });
        return e2
          ? `Rango habitual de un mes de ${Math.round(e2.dias)} días: `
            + `${num(Math.max(0, e2.media - 1.5 * e2.sigma))} – ${num(e2.media + 1.5 * e2.sigma)} ${uRep} `
            + `(promedio ${num(e2.media)})`
            + (e2.obs ? ` · sobre ${e2.obs} intervalo${e2.obs === 1 ? '' : 's'} medido${e2.obs === 1 ? '' : 's'}`
                        + (e2.obs < 6 ? ', todavía pocos' : '') : '')
            // la serie se reancló sola: el punto cambió de nivel y lo anterior ya no compara
            + (b.cambio_nivel && b.desde
                 ? `. El punto cambió de nivel en ${nombrePeriodo(String(b.desde).slice(0, 7) + '-01')}: `
                   + 'la referencia se recalculó desde ahí y no incluye lo anterior.' : '')
          : 'Todavía no hay historia suficiente para un rango habitual.';
      })()
    : 'Todavía no hay historia suficiente para un rango habitual (hacen falta 4 meses).';
  const resultado = el('div', { class: 'ficha-resultado' + (j ? ' ' + j.nivel : '') }, [
    el('div', { class: 'res-et', text: 'Total del mes calculado' }),
    f ? el('div', { class: 'res-valor', text: `${num(f.consumo)} ${uRep}` })
      : el('div', { class: 'res-valor falta', text: 'Sin calcular' }),
    f ? el('div', { class: 'res-formula', text: `= lectura de ${nMes} − lectura de ${nAnt}` }) : null,
    el('div', { class: 'fila' }, [
      j ? el('span', { class: 'pill ' + j.nivel, text: j.texto }) : (f ? el('span', { class: 'pill ok', text: 'dentro de rango' }) : null),
      f ? el('span', { class: 'pill ' + (f.completo ? 'ok' : 'warn'), text: f.completo ? 'cerrado' : 'provisional' }) : null,
      // 'prorrateado' no es un detalle: ese mes no se midió, se repartió entre dos.
      f ? el('span', { class: 'pill ' + (f.metodo === 'prorrateado' ? 'warn' : 'neutro'), text: f.metodo,
            title: ({ prorrateado: 'Falta una toma: el intervalo abarcó más de 45 días y el consumo se repartió por días entre este mes y el vecino. No es una medición de este mes.',
                      estimado: 'El mes se midió entero, pero la fecha de alguna toma es aproximada.',
                      directo: 'Las dos lecturas caen justo en los bordes del mes.',
                      ajustado: 'El mes se midió de punta a punta, con la toma corrida unos días. El consumo se ajustó a días calendario.',
                      lectura: 'Valor leído directamente del equipo (no es un totalizador).' })[f.metodo] || '' }) : null,
      rev ? el('span', { class: 'pill ok', text: tipoTxt[rev.tipo] }) : null
    ]),
    el('p', { class: 'ayuda', text: f ? rango
      : `Falta una de las dos lecturas: la de ${nAnt} o la de ${nMes}.` })
  ]);

  const campoValor = (valores = {}) => doble
    ? { mwh: el('input', { type: 'number', step: 'any', value: valores.mwh ?? '', placeholder: 'MWh' }),
        kwh: el('input', { type: 'number', step: 'any', value: valores.kwh ?? '', placeholder: 'kWh' }) }
    : { val: el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off',
                           value: aTextoCampo(valores.val), placeholder: `Valor en ${uDisp} (con coma si lleva decimales)`,
                           oninput: e => { const t = e.target.value.replace(/[^\d.,\-]/g, ''); if (t !== e.target.value) e.target.value = t; } }) };
  const nodosValor = c => doble
    ? [el('label', { text: 'MWh' }, [c.mwh]), el('label', { text: 'kWh' }, [c.kwh])]
    : [el('label', { text: `Valor del display (${uDisp})` }, [c.val])];
  const leerValor = c => doble
    ? (c.mwh.value === '' && c.kwh.value === '' ? null : { valor_display: null, valor_mwh: Number(c.mwh.value || 0), valor_kwh: Number(c.kwh.value || 0) })
    : (c.val.value === '' || Number.isNaN(aNumero(c.val.value)) ? null : { valor_display: aNumero(c.val.value), valor_mwh: null, valor_kwh: null });

  /* ---- Panel de fotos ----
     La foto es lo que se mira para validar, así que ocupa el lado grande de la pantalla.
     Junta TODAS las fotos del punto en este registro: las del cierre del mes, las del mes
     anterior y las que están cargadas en otra lectura del mismo punto (kWh+ / kWh-).
     La foto sigue siendo una sola en la base: acá solo se muestra. */
  const nombreVar = id => S.catalogo.variables.find(x => x.id === id)?.nombre || 'otra lectura';
  const lecturasFoto = [
    ...(lects || []).map(l => ({ id: l.id, periodo: l.periodo, variable_id, propia: true })),
    ...hermanas.map(h => ({ id: h.id, periodo: h.periodo, variable_id: h.variable_id, propia: false }))
  ];
  const lectEditable = (lects || []).find(l => l.periodo === sig) || null;

  const fvMarco = el('div', { class: 'fv-marco' });
  const fvTira = el('div', { class: 'fv-tira' });
  const fvPie = el('div', { class: 'fv-pie' });
  /* Por defecto se mira SOLO el mes que se está revisando: la columna del mes
     anterior y su foto aparecen recién al marcar "Comparar". Así la columna de
     datos no se llena de contenido que casi nunca se usa y entra sin scroll. */
  let galeria = [], sel = 0, comparar = false, refColAnterior = null, hayAnterior = false;
  const aplicarComparar = () => {
    if (refColAnterior) refColAnterior.hidden = !comparar && hayAnterior;
  };
  const chkComparar = el('label', { class: 'check-linea chico', hidden: '' }, [
    el('input', { type: 'checkbox',
      onchange: e => { comparar = e.target.checked; aplicarComparar(); pintarPanel(); } }),
    el('span', { text: 'Comparar con el mes anterior' })
  ]);

  // Subir fotos al cierre de este mes (es la lectura que se está revisando).
  const inputFoto = el('input', { type: 'file', accept: 'image/*', multiple: '', hidden: '' });
  const btnFoto = el('button', { type: 'button', class: 'btn chico', text: '+ Agregar foto', onclick: () => {
    if (!navigator.onLine) return toast('Sin señal: la foto necesita conexión para subirse', true);
    inputFoto.click();
  } });
  inputFoto.addEventListener('change', async () => {
    const archivos = [...inputFoto.files]; inputFoto.value = '';
    if (!archivos.length || !lectEditable) return;
    btnFoto.disabled = true; btnFoto.textContent = 'Subiendo…';
    let ok = 0;
    try {
      for (const a of archivos) {
        const blob = await DB.comprimirFoto(a, (v && v.punto.foto_calidad) || 'normal');
        // la fecha del archivo es lo más parecido a cuándo se sacó la foto
        const cuando = a.lastModified && a.lastModified <= Date.now()
          ? new Date(a.lastModified).toISOString() : lectEditable.fecha_lectura;
        await DB.subirFotoALectura({ lectura_id: lectEditable.id, periodo: lectEditable.periodo, variable_id, blob, tomada_en: cuando });
        ok++;
      }
      toast(ok === 1 ? 'Foto agregada' : `${ok} fotos agregadas`);
      if (ok) { sel = 0; await refrescarIcono(); }
    } catch (err) {
      toast(`${ok ? ok + ' subida(s). ' : ''}No se pudo subir la foto: ${err.message || err}`, true);
    } finally {
      btnFoto.disabled = false; btnFoto.textContent = '+ Agregar foto';
      await cargarFotos();
    }
  });

  const quitarFoto = async (g, btn) => {
    if (!confirm('¿Quitar esta foto? No se puede deshacer.')) return;
    btn.disabled = true; btn.textContent = 'Quitando…';
    try {
      const del = await sb.from('fotos').delete().eq('id', g.id).select('id');
      if (del.error) throw del.error;
      if (!del.data?.length) throw new Error('No tienes permiso para quitar esta foto');
      // el archivo se borra después de la fila: si esto falla, solo queda un archivo huérfano
      await sb.storage.from(C.BUCKET).remove([g.storage_path]).catch(() => {});
      toast('Foto quitada');
      await refrescarIcono();
      await cargarFotos();
    } catch (err) {
      btn.disabled = false; btn.textContent = 'Quitar esta foto';
      toast(err.message || String(err), true);
    }
  };

  const pintarPanel = () => {
    /* Sin comparar se mira SOLO el mes que se está revisando. Las del mes anterior
       siguen cargadas pero quedan detrás del check: verlas sin haberlas pedido hace
       creer que el registro ya tiene foto cuando en realidad le falta. */
    const delMes = galeria.filter(x => x.periodo === sig);
    const delAnterior = galeria.filter(x => x.periodo !== sig);
    const vis = comparar ? galeria : delMes;
    const ancha = window.matchMedia('(min-width:1400px)').matches;
    // El check se ofrece si hay algo del mes anterior que mirar: su lectura o su foto.
    chkComparar.hidden = !(hayAnterior || delAnterior.length);

    if (!vis.length) {
      const soloAnterior = delAnterior.length > 0;
      fvMarco.replaceChildren(el('div', { class: 'fv-vacio' }, [
        el('p', { text: soloAnterior ? `Sin foto del cierre de ${nMes}` : 'Este registro no tiene foto' }),
        el('p', { class: 'ayuda', text: soloAnterior
          ? `Hay ${delAnterior.length === 1 ? 'una foto' : delAnterior.length + ' fotos'} del mes anterior: marca «Comparar con el mes anterior» para verla.`
          : lectEditable
            ? 'Puedes agregar la del medidor para dejar respaldo de la lectura.'
            : 'Carga la lectura de cierre, o deja constancia si no se pudo leer: en los dos casos la foto se puede subir.' })]));
      fvTira.replaceChildren();
      /* replaceChildren escribe literalmente "null" si se le pasa null: los hijos se
         arman en un array y se filtran. Ese era el "null" suelto bajo el panel. */
      fvPie.replaceChildren(...[
        el('span', { class: 'ayuda', text: soloAnterior ? `Sin respaldo fotográfico de ${nMes}` : 'Sin respaldo fotográfico' }),
        // Sin lectura de cierre no hay de dónde colgar la foto: el atajo es cargarla.
        el('div', { class: 'fila' }, lectEditable
          ? [puedo ? btnFoto : null, inputFoto]
          : [puedo && v ? el('button', { class: 'btn chico', text: 'Cargar lectura o dejar constancia',
                title: `La foto se cuelga de la lectura de cierre de ${nMes}. Si no se pudo leer, marca «No se pudo leer el medidor» y súbela igual`,
                onclick: () => { formularioAtrasada(sig, zonaNueva); zonaNueva.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }) : null])
      ].filter(Boolean));
      return;
    }
    // sel indexa la galería completa; si lo elegido quedó fuera de lo visible, se reencuadra.
    if (!vis.includes(galeria[sel])) sel = galeria.indexOf(vis[0]);
    const g = galeria[sel];
    const iVis = vis.indexOf(g);
    // Las fotos de medidor suelen ser verticales y sobra ancho: en pantalla grande se
    // muestra al lado la del otro mes, así los dos totalizadores se comparan de una mirada.
    const otra = (comparar && ancha) ? vis.find(x => x.periodo !== g.periodo) || null : null;
    // El rótulo va SIEMPRE, no solo al comparar: mirando la foto grande hay que
    // saber de qué mes es sin tener que bajar la vista a las miniaturas.
    const marco = x => el('figure', { class: 'fv-foto' + (x === g ? ' elegida' : '') }, [
      el('span', { class: 'fv-rotulo' + (x.periodo === sig ? ' este' : ' previo'), text: x.rotulo }),
      el('img', { src: x.url, alt: 'Foto del medidor', title: 'Clic para ampliar y hacer zoom',
        onclick: () => abrirVisorFoto(vis, vis.indexOf(x)) }),
      el('figcaption', { text: x.titulo })
    ]);
    fvMarco.className = 'fv-marco' + (otra ? ' comparando' : '');
    // en orden de mes: primero el cierre anterior, después el que se está validando
    fvMarco.replaceChildren(...(otra
      ? [g, otra].sort((a, b) => String(a.periodo).localeCompare(String(b.periodo))).map(marco)
      : [marco(g)]));
    fvTira.replaceChildren(...vis.map(x => el('button', {
      type: 'button', class: 'fv-thumb' + (x === g ? ' sel' : ''), title: x.titulo,
      onclick: () => { sel = galeria.indexOf(x); pintarPanel(); } }, [
        el('img', { src: x.url, alt: '' }),
        el('span', { class: 'et', text: x.etiqueta })])));
    fvPie.replaceChildren(
      el('span', { class: 'ayuda', text: g.titulo + (vis.length > 1 ? ` · ${iVis + 1} de ${vis.length}` : '') }),
      el('div', { class: 'fila' }, [
        el('button', { class: 'btn chico', text: 'Ampliar', onclick: () => abrirVisorFoto(vis, iVis) }),
        // Quitar solo la que cuelga de la lectura que se está revisando.
        (g.propia && g.periodo === sig && puedo)
          ? el('button', { class: 'btn chico peligro', text: 'Quitar esta foto',
              onclick: e => quitarFoto(g, e.target) }) : null,
        // La de otra lectura del punto se administra desde su propia ficha.
        !g.propia ? el('button', { class: 'btn chico', text: `Abrir ${nombreVar(g.variable_id)}`,
            title: 'Ir a esa lectura para agregar o quitar su foto',
            onclick: () => verConsumo({ variable_id: g.variable_id, mes }, ctx) }) : null,
        // Agregar siempre cuelga la foto del cierre de este mes, mires la que mires.
        (lectEditable && puedo) ? btnFoto : null, inputFoto
      ].filter(Boolean)));
  };

  async function cargarFotos() {
    galeria = [];
    const meta = new Map(lecturasFoto.map(x => [x.id, x]));
    const ids = [...meta.keys()];
    if (ids.length) {
      const r = await sb.from('fotos').select('id, storage_path, orden, lectura_id')
        .in('lectura_id', ids).order('orden').order('id');
      // Primero el cierre de ESTE mes (es el que se valida) y, dentro, las de esta lectura.
      const orden = (r.data || []).slice().sort((a, b) => {
        const A = meta.get(a.lectura_id) || {}, B = meta.get(b.lectura_id) || {};
        return (A.periodo === sig ? 0 : 1) - (B.periodo === sig ? 0 : 1) ||
               (B.propia === true) - (A.propia === true) ||
               (a.orden ?? 99) - (b.orden ?? 99) || a.id - b.id;
      });
      for (const ft of orden) {
        const m = meta.get(ft.lectura_id); if (!m) continue;
        const { data } = await sb.storage.from(C.BUCKET).createSignedUrl(ft.storage_path, 900);
        if (!data?.signedUrl) continue;
        const cierra = m.periodo === sig ? nMes : nAnt;
        galeria.push({ url: data.signedUrl, id: ft.id, storage_path: ft.storage_path,
          lectura_id: ft.lectura_id, periodo: m.periodo, propia: m.propia, variable_id: m.variable_id,
          etiqueta: cierra.split(' ')[0] + (m.propia ? '' : ' · ' + siglaDe(nombreVar(m.variable_id), (v || f).unidad_reporte)),
          rotulo: (m.periodo === sig ? cierra + ' · este mes' : cierra + ' · mes anterior')
                  + (m.propia ? '' : ' · ' + siglaDe(nombreVar(m.variable_id), (v || f).unidad_reporte)),
          titulo: `Cierre de ${cierra}` + (m.propia ? '' : ` · cargada en ${nombreVar(m.variable_id)}`) });
      }
    }
    if (sel >= galeria.length) sel = 0;
    pintarPanel();
  }

  // editable = la lectura de ESTE mes. La del mes anterior solo se mira.
  const tarjetaLectura = (l, editable) => {
    const valorTxt = l.sin_dato ? 'No se pudo leer'
      : doble ? `${num(l.valor_mwh)} MWh + ${num(l.valor_kwh)} kWh`
      : `${num(l.valor_display ?? l.valor, dec)} ${uDisp}`;
    const zonaCorregir = el('div');
    const abrirCorreccion = () => {
      const c = campoValor({ val: l.valor_display, mwh: l.valor_mwh, kwh: l.valor_kwh });
      const motivo = el('input', { type: 'text', placeholder: 'Motivo del cambio (queda en la auditoría)' });
      zonaCorregir.replaceChildren(el('div', { class: 'ficha-form' }, [
        ...nodosValor(c),
        el('label', { text: 'Motivo del cambio' }, [motivo]),
        el('div', { class: 'fila' }, [
          el('button', { class: 'btn ok', text: 'Guardar corrección', onclick: async e => {
            const nv = leerValor(c);
            if (!nv) return toast('Escribe el valor', true);
            if (!motivo.value.trim()) return toast('Escribe el motivo', true);
            e.target.disabled = true;
            try {
              const r = await sb.rpc('corregir_lectura', { p_id: l.id, p_valor_display: nv.valor_display,
                p_motivo: motivo.value.trim(), p_valor_mwh: nv.valor_mwh, p_valor_kwh: nv.valor_kwh });
              if (r.error) throw r.error;
              await registrar('corregido', `Lectura del ${fechaHora(l.fecha_lectura)}: ${valorTxt} → ` +
                `${doble ? `${nv.valor_mwh} MWh + ${nv.valor_kwh} kWh` : `${nv.valor_display} ${uDisp}`}. ${motivo.value.trim()}`);
              await terminar('Lectura corregida');
            } catch (err) { e.target.disabled = false; toast(err.message || String(err), true); }
          } }),
          el('button', { class: 'btn', text: 'Cancelar', onclick: () => zonaCorregir.replaceChildren() })
        ])
      ]));
    };

    // ---- Historial de cambios de valor, con "Restaurar" (solo admin/supervisor) ----
    const zonaHistorial = el('div');
    const valorDeAuditoria = d => {
      if (!d) return '—';
      if (d.sin_dato) return 'No se pudo leer';
      if (d.valor == null) return '—';
      if (doble) return `${num(d.valor_mwh)} MWh + ${num(d.valor_kwh)} kWh`;
      const fac = (v && v.unidad_display === 'MWh' && v.unidad_reporte === 'kWh') ? 1000 : 1;
      return `${num(Number(d.valor) / fac, dec)} ${uDisp}`;
    };
    const abrirHistorial = async () => {
      if (zonaHistorial.childElementCount) { zonaHistorial.replaceChildren(); return; }
      zonaHistorial.replaceChildren(el('p', { class: 'ayuda', text: 'Cargando historial…' }));
      const { data, error } = await sb.from('auditoria')
        .select('id, ocurrido_en, usuario_id, accion, campos_cambiados, datos_antes, datos_despues, motivo')
        .eq('tabla', 'lecturas').eq('registro_id', String(l.id))
        .order('ocurrido_en', { ascending: false }).limit(60);
      if (error) { zonaHistorial.replaceChildren(el('p', { class: 'error', text: error.message })); return; }
      const cambiaValor = a => a.accion === 'UPDATE' &&
        (a.campos_cambiados || []).some(c => ['valor', 'valor_mwh', 'valor_kwh', 'sin_dato'].includes(c));
      const filas = [];
      for (const a of (data || [])) {
        const quien = gente[a.usuario_id] || 'sistema';
        if (a.accion === 'INSERT') {
          filas.push(el('div', { class: 'hist-fila' }, [
            el('div', { class: 'hist-valor', text: `Lectura original: ${valorDeAuditoria(a.datos_despues)}` }),
            el('p', { class: 'ayuda', text: `${fechaHora(a.ocurrido_en)} · ${a.usuario_id ? quien : (l.origen === 'importacion' ? 'Importada' : 'sin autor')}` })
          ]));
        } else if (cambiaValor(a)) {
          const esRestauracion = (a.motivo || '').startsWith('Restaurado');
          const antesOk = a.datos_antes && !a.datos_antes.sin_dato && a.datos_antes.valor != null;
          const yaEsEse = antesOk && Number(a.datos_antes.valor) === Number(l.valor) && !l.sin_dato;
          filas.push(el('div', { class: 'hist-fila' }, [
            el('div', { class: 'hist-valor' }, [
              `${valorDeAuditoria(a.datos_antes)} → ${valorDeAuditoria(a.datos_despues)} `,
              esRestauracion ? el('span', { class: 'pill neutro', text: 'restauración' }) : null
            ]),
            el('p', { class: 'ayuda', text: `${fechaHora(a.ocurrido_en)} · ${quien}` + (a.motivo ? ` · ${a.motivo}` : '') }),
            (editable && puedo && antesOk && !yaEsEse)
              ? el('button', { class: 'btn chico', text: `Restaurar ${valorDeAuditoria(a.datos_antes)}`, onclick: async e => {
                  if (!confirm(`¿Restaurar el valor ${valorDeAuditoria(a.datos_antes)}?\n\nHoy esta lectura dice ${valorTxt}.\n` +
                               `El cambio quedará en el historial a tu nombre.`)) return;
                  e.target.disabled = true;
                  try {
                    const r = await sb.rpc('restaurar_lectura', { p_auditoria_id: a.id });
                    if (r.error) throw r.error;
                    await terminar('Valor restaurado');
                  } catch (err) { e.target.disabled = false; toast(err.message || String(err), true); }
                } })
              : (yaEsEse ? el('span', { class: 'ayuda', text: 'Es el valor actual' }) : null)
          ]));
        }
      }
      const hayCambios = (data || []).some(cambiaValor);
      if (!hayCambios) filas.push(el('p', { class: 'ayuda', text: 'Esta lectura no ha tenido cambios de valor.' }));
      zonaHistorial.replaceChildren(el('div', { class: 'ficha-historial' }, filas));
    };

    return el('div', { class: 'ficha-lectura' }, [
      el('div', { class: 'ficha-lectura-valor', text: valorTxt }),
      el('p', { class: 'ayuda', text:
        `Tomada el ${fechaHora(l.fecha_lectura)} · ${gente[l.tomada_por] || (l.origen === 'importacion' ? 'Importado' : 'sin autor')} · ${l.estado}` +
        (l.es_reset ? ' · reinicio del totalizador' : '') }),
      l.observacion ? el('p', { class: 'ayuda', html: '<b>Observación:</b> ' + esc(l.observacion) }) : null,
      editable && puedo ? el('div', { class: 'fila' }, [
        el('button', { class: 'btn chico', text: 'Corregir valor', onclick: abrirCorreccion }),
        el('button', { class: 'btn chico', text: 'Historial', onclick: abrirHistorial })]) : null,
      zonaCorregir, zonaHistorial
    ]);
  };

  /* ---- un solo formulario para los dos finales posibles de un mes sin dato ----
     Un mes sin lectura no es lo mismo que un mes sin constancia: el medidor pudo
     estar apagado y la foto del display muerto ES el respaldo de que se fue a
     leer. Antes la foto solo se podía colgar de una lectura con valor, así que
     para subirla había que inventar un número. Acá el valor es opcional.

     Con «No se pudo leer» se hacen las DOS cosas que el mes necesita:
       1. una lectura s/d  → el registro de terreno (quién fue, cuándo, qué foto)
       2. una revisión desestimada → lo que lo saca de pendientes en el informe
     Sin la segunda el mes quedaría colgado para siempre; sin la primera no hay
     dónde colgar la foto. */
  const formularioAtrasada = (periodo, zona, opts = {}) => {
    const c = campoValor();
    const fecha = el('input', { type: 'date', value: periodo, max: new Date().toISOString().slice(0, 10) });
    const obs = el('input', { type: 'text' });
    const foto = el('input', { type: 'file', accept: 'image/*' });
    const sinDato = el('input', { type: 'checkbox', checked: opts.sinDato ? '' : null });
    const zonaValor = el('div', { class: 'ficha-form-valor' }, nodosValor(c));
    const lblFoto = el('span', {});
    const nota = el('p', { class: 'ayuda' });
    const btnOk = el('button', { class: 'btn ok' });
    const pintarModo = () => {
      const sd = sinDato.checked;
      zonaValor.hidden = sd;
      btnOk.textContent = sd ? 'Dejar constancia' : 'Guardar lectura';
      obs.placeholder = sd ? 'Qué impidió tomar la lectura (queda en el informe)'
                           : 'Por qué se carga ahora (queda en la auditoría)';
      lblFoto.textContent = sd ? 'Foto de constancia (opcional)' : 'Foto (opcional)';
      nota.textContent = sd
        ? `${nMes} queda como s/d con tu motivo y deja de contar como pendiente. `
          + 'La foto del display apagado queda como respaldo de que se fue a leer.'
        : `${nMes} pasa a ser un mes medido con este valor.`;
    };
    sinDato.addEventListener('change', pintarModo);
    pintarModo();

    btnOk.addEventListener('click', async e => {
      const sd = sinDato.checked;
      const nv = sd ? null : leerValor(c);
      if (!sd && !nv) return toast('Escribe el valor, o marca «No se pudo leer el medidor»', true);
      if (!obs.value.trim()) return toast(sd ? 'Escribe qué impidió la lectura' : 'Escribe el motivo', true);
      if (!fecha.value) return toast('Indica la fecha', true);
      e.target.disabled = true;
      try {
        const iso = new Date(fecha.value + 'T12:00:00').toISOString();
        // Si la lectura del cierre ya existe no se crea otra: solo se le cuelga la foto.
        const yaEsta = delPeriodo(periodo)[0] || null;
        let idLect = yaEsta ? yaEsta.id : null;
        if (!yaEsta) {
          const otro = await chocaConOtraToma([variable_id], fecha.value, periodo);
          if (otro) throw new Error(textoChoque(fecha.value, otro));
          const r = await sb.rpc('guardar_captura', {
            p_punto_id: v.punto.id, p_periodo: periodo, p_fecha_lectura: iso,
            p_lecturas: [{ variable_id, valor_display: null, valor_mwh: null, valor_kwh: null,
                           ...(nv || {}), sin_dato: sd }],
            p_avisos: [], p_observacion: obs.value.trim(),
            p_dispositivo: 'Consumos e informes · ' + (sd ? 'constancia sin lectura' : 'lectura atrasada') });
          if (r.error) throw r.error;
          idLect = (r.data?.lecturas || []).find(x => x.variable_id === variable_id)?.lectura_id || null;
        }
        if (foto.files[0] && idLect) {
          const blob = await DB.comprimirFoto(foto.files[0], v.punto.foto_calidad || 'normal');
          await DB.subirFotoALectura({ lectura_id: idLect, periodo, variable_id, blob, tomada_en: iso });
        }
        if (sd) {
          await registrar('desestimado', obs.value.trim());
          await terminar('Constancia registrada');
        } else {
          await registrar('corregido', `Lectura atrasada de la toma de ${nombrePeriodo(periodo)} cargada: ` +
            `${doble ? `${nv.valor_mwh} MWh + ${nv.valor_kwh} kWh` : `${nv.valor_display} ${uDisp}`}. ${obs.value.trim()}`);
          await terminar('Lectura cargada');
        }
      } catch (err) { e.target.disabled = false; toast(err.message || String(err), true); }
    });

    zona.replaceChildren(el('div', { class: 'ficha-form' }, [
      el('label', { class: 'check-linea' }, [sinDato,
        el('span', { text: 'No se pudo leer el medidor (display apagado, tablero cerrado…)' })]),
      zonaValor,
      el('label', { text: 'Fecha en que se fue a leer' }, [fecha]),
      el('label', {}, [lblFoto, foto]),
      el('label', { text: 'Motivo' }, [obs]),
      nota,
      el('div', { class: 'fila' }, [btnOk,
        el('button', { class: 'btn', text: 'Cancelar', onclick: () => zona.replaceChildren() })])
    ]));
  };

  // ---- 2 · las dos lecturas, una sobre otra en la columna de datos ----
  const delPeriodo = p => (lects || []).filter(l => l.periodo === p);
  const irAlAnterior = () => verConsumo({ variable_id, mes: ant }, ctx);

  const deEste = delPeriodo(sig);
  const zonaNueva = el('div');
  const colEste = el('div', { class: 'ficha-col actual' }, [
    el('div', { class: 'col-cab' }, [el('h4', { text: `Lectura de ${nMes}` }), el('span', { class: 'pill acento', text: 'Editable' })]),
    el('p', { class: 'ayuda', text: `Totalizador al cierre de ${nMes} · se toma el ${diaToma}` }),
    ...(deEste.length ? deEste.map(l => tarjetaLectura(l, true)) : [
      el('p', { class: 'banda warn', text: `Todavía no hay lectura de cierre de ${nMes}.` }),
      puedo && v ? el('button', { class: 'btn chico', text: 'Cargar lectura o dejar constancia',
        onclick: () => formularioAtrasada(sig, zonaNueva) }) : null,
      zonaNueva])
  ]);

  const deAnt = delPeriodo(mes);
  const colAnterior = el('div', { class: 'ficha-col anterior' }, [
    el('div', { class: 'col-cab' }, [el('h4', { text: 'Lectura del mes anterior' }), el('span', { class: 'pill neutro', text: 'Solo lectura' })]),
    el('p', { class: 'ayuda', text: `Totalizador al cierre de ${nAnt}` }),
    ...(deAnt.length ? deAnt.map(l => tarjetaLectura(l, false))
      : [el('p', { class: 'banda warn', text: `No hay lectura de cierre de ${nAnt}.` })]),
    el('button', { class: 'btn chico', text: `Ir al registro de ${nAnt}`, onclick: irAlAnterior })
  ]);
  // Si no hay lectura anterior la columna se deja a la vista: ese aviso hay que leerlo.
  hayAnterior = deAnt.length > 0;
  refColAnterior = colAnterior;
  aplicarComparar();

  // ---- 3 · la alerta de este registro ----
  const pidNC = v ? v.punto.id : f?.punto_id;
  const ncAqui = pidNC != null ? ncDe(pidNC, mes) : null;
  const caja = el('div', { class: 'card ficha-revision' });
  // El botón de validar vive en la barra de abajo, siempre a la vista: es la acción de un clic.
  const barra = el('div', { class: 'fv-barra' });
  const estadoBarra = el('div', { class: 'fv-estado' });
  const accionesBarra = el('div', { class: 'fila' });
  barra.append(estadoBarra, accionesBarra);

  if (rev) {
    estadoBarra.append(
      el('span', { class: 'pill ' + (rev.tipo === 'validado' ? 'ok' : 'neutro'), text: tipoTxt[rev.tipo] }),
      el('span', { class: 'ayuda', text: `por ${gente[rev.por] || '—'} el ${fechaHora(rev.en)}` +
        (rev.motivo && rev.motivo !== 'Validado' ? ` · ${rev.motivo}` : '') }));
    if (puedo) accionesBarra.append(el('button', { class: 'btn chico peligro',
      text: rev.tipo === 'validado' ? 'Quitar validación' : 'Quitar la marca', onclick: async () => {
        const { error: e3 } = await sb.from('revisiones_consumo').delete().eq('id', rev.id);
        if (e3) return toast(e3.message, true);
        await terminar(rev.tipo === 'validado' ? 'Validación quitada' : 'Marca quitada');
      } }));
  } else {
    estadoBarra.append(j
      ? el('span', { class: 'pill ' + j.nivel, text: f ? `El valor está ${j.texto}` : 'Falta el dato de este mes' })
      : el('span', { class: 'ayuda', text: 'Sin alertas: el valor está dentro de lo habitual.' }));
    if (puedo && f) accionesBarra.append(el('button', { class: 'btn grande ok', text: '✓ Registro validado',
      title: 'Marca el registro como revisado y correcto', onclick: async e => {
        e.target.disabled = true;
        try { await registrar('validado', 'Validado'); await terminar('Registro validado'); }
        catch (err) { e.target.disabled = false; toast(err.message || String(err), true); }
      } }));
  }

  /* ---- 3 · la acción del mes ----
     Antes había tres cajas en paralelo (justificar, n/c, eventos) y para elegir bien
     había que conocer el modelo de datos. Ahora hay una sola pregunta y cada respuesta
     dice qué pasa con el INFORME, no qué pasa en la base. */

  // Con valor y alerta la decisión es una sola: el valor está bien o hay que corregirlo.
  if (!rev && puedo && f && j) {
    const motivo = el('textarea', { placeholder: 'Por qué el valor está bien aunque salga del rango (obligatorio)' });
    caja.append(
      el('h4', { style: 'margin-top:0', text: `Alerta: el valor está ${j.texto}` }),
      el('p', { class: 'ayuda', text: 'Si el valor es correcto, déjalo como está y desestima la alerta con su motivo. Si no, corrige la lectura de arriba.' }),
      motivo,
      el('button', { class: 'btn', text: 'Desestimar alerta', onclick: async e => {
        if (!motivo.value.trim()) return toast('Escribe el motivo', true);
        e.target.disabled = true;
        try { await registrar('desestimado', motivo.value.trim()); await terminar('Marcado como desestimado'); }
        catch (err) { e.target.disabled = false; toast(err.message || String(err), true); }
      } }));
  }

  const evsAqui = pidNC != null ? eventosDe(pidNC, mes, variable_id) : [];

  // Sin valor: la pregunta guiada. Cada opción explica su efecto en el informe.
  let cajaQuePaso = null;
  if (!rev && puedo && !f && !ncAqui && pidNC != null) {
    const OPC = [
      { k: 'nodato', t: 'Se fue a leer y no se pudo',
        d: 'Display apagado, tablero cerrado, no había llave de acceso. El mes queda como s/d con tu motivo y deja de contar como pendiente. Puedes adjuntar la foto del display como constancia.',
        btn: null, form: true, sinDato: true },
      { k: 'nc', t: 'El punto no correspondía este mes',
        d: 'El equipo no estaba instalado o no estaba en faena. En las tablas aparece n/c en vez de s/d y no cuenta como pendiente.',
        btn: 'Marcar n/c solo este mes', ph: 'Por qué no correspondía (obligatorio)', min: 1 },
      { k: 'baja', t: 'El punto dejó de medirse desde este mes',
        d: 'Se retiró el medidor, o el consumo pasó a medirse en otro punto. Queda n/c de este mes EN ADELANTE, y se registra un evento que lo explica en el informe. No hay que volver a marcarlo cada mes.',
        btn: 'Dar de baja desde este mes', ph: 'Qué pasó, quién lo hizo y si el consumo se mide en otro lado (mínimo 15 caracteres)', min: 15 },
      { k: 'atrasada', t: 'La lectura existe, falta cargarla',
        d: 'Está anotada en papel, en el opto o en el PLC. Al elegirla se abre el formulario para cargarla: el mes pasa a ser medido.',
        btn: null, form: true, sinDato: false }
    ];
    let elegida = null;
    const motivo = el('textarea', { placeholder: '' });
    const zonaMotivo = el('div', { class: 'opc-motivo', hidden: true }, [motivo]);
    const accion = el('div', { class: 'opc-accion' });
    const lista = el('div', { class: 'opc-lista' });

    const pintarOpc = () => {
      lista.replaceChildren(...OPC.map(o => el('button', {
        type: 'button', class: 'opc-fila' + (elegida === o.k ? ' sel' : ''),
        'aria-pressed': elegida === o.k ? 'true' : 'false',
        onclick: () => { elegida = elegida === o.k ? null : o.k; pintarOpc(); }
      }, [el('span', { class: 'opc-marca', 'aria-hidden': 'true' }),
          el('span', {}, [el('b', { text: o.t }), el('span', { class: 'ayuda', text: o.d })])])));
      const o = OPC.find(x => x.k === elegida);
      zonaMotivo.hidden = !(o && o.btn);
      if (o && o.btn) motivo.placeholder = o.ph;
      // Las opciones con formulario reusan el de «lectura atrasada»: un solo lugar
      // donde se escribe el valor (o se declara que no lo hubo) y se sube la foto.
      if (o && o.form) { formularioAtrasada(sig, accion, { sinDato: !!o.sinDato }); return; }
      accion.replaceChildren(...(o && o.btn ? [el('button', { class: 'btn primario', text: o.btn,
        onclick: async e => {
          const txt = motivo.value.trim();
          if (txt.length < o.min) return toast(o.min > 1 ? `Escribe al menos ${o.min} caracteres` : 'Escribe el motivo', true);
          e.target.disabled = true;
          try {
            if (o.k === 'nodato') { await registrar('desestimado', txt); await terminar('Constancia registrada'); return; }
            if (o.k === 'nc') {
              const { error: e1 } = await sb.from('no_corresponde').insert({ punto_id: pidNC, desde: mes, hasta: mes, motivo: txt });
              if (e1) throw e1;
              await cargarNC(); await terminar('Marcado como n/c este mes'); return;
            }
            // baja: n/c abierto + evento. El evento es lo que lee la auditoría.
            const { error: e2 } = await sb.rpc('registrar_evento_punto', {
              p_punto_id: pidNC, p_tipo: 'cambio_equipo', p_desde: mes,
              p_titulo: 'Punto dado de baja', p_motivo: txt, p_hasta: null,
              p_variable_id: null, p_excluir_de_banda: true });
            if (e2) throw e2;
            const { error: e3 } = await sb.from('no_corresponde').insert({ punto_id: pidNC, desde: mes, hasta: null, motivo: txt });
            if (e3) throw e3;
            await cargarNC(); await cargarEventos();
            await terminar('Punto dado de baja desde ' + nombrePeriodo(mes));
          } catch (err) { e.target.disabled = false; toast(err.message || String(err), true); }
        } })] : []));
    };
    pintarOpc();
    cajaQuePaso = el('div', { class: 'card ficha-quepaso' }, [
      el('h4', { style: 'margin-top:0', text: `No hay dato de ${nMes}. ¿Qué pasó?` }),
      el('p', { class: 'ayuda', text: 'Elige una. Cada opción dice qué va a mostrar el informe.' }),
      lista, zonaMotivo, accion]);
  }

  // Ya marcado n/c: se muestra el estado, no la pregunta.
  const cajaNC = (pidNC != null && ncAqui)
    ? el('div', { class: 'card ficha-nc' }, [
      el('h4', { style: 'margin-top:0', text: 'No corresponde este mes (n/c)' }),
      el('p', { class: 'ayuda', text: ncAqui.motivo }),
      el('p', { class: 'ayuda', text: `Marcado desde ${nombrePeriodo(ncAqui.desde)}`
        + (ncAqui.hasta ? ` hasta ${nombrePeriodo(ncAqui.hasta)}` : ' en adelante (el punto está dado de baja)') }),
      puedo ? el('button', { class: 'btn chico', text: 'Ver o cambiar los meses n/c',
        onclick: () => gestionarNC(pidNC, puntoNombre, { mes, alCambiar: ctx.alCambiar }) }) : null])
    : null;

  // ---- 3d · mes prorrateado: la observación real es el intervalo ----
  const cajaProrrateo = interv ? el('div', { class: 'card ficha-prorrateo' }, [
    el('h4', { style: 'margin-top:0', text: 'Este mes no se midió solo' }),
    el('p', { class: 'ayuda', text:
      `Falta la toma intermedia. El consumo del intervalo se repartió por días entre `
      + `${nAnt === nMes ? 'los meses vecinos' : 'este mes y el vecino'}, asumiendo consumo parejo.` }),
    el('p', { text: `Intervalo medido: ${fechaCorta(interv.fecha_ant)} → ${fechaCorta(interv.fecha_dia)}`
      + ` · ${interv.dias_intervalo} días · ${num(Number(interv.consumo_intervalo))} ${uRep}` }),
    el('p', { text: `Tasa: ${num(interv.tasa, 1)} ${uRep}/día` }),
    interv.juicio ? el('div', { class: 'fila' }, [
      el('span', { class: 'pill ' + interv.juicio.nivel, text: 'El intervalo está ' + interv.juicio.texto }),
      interv.esperado ? el('span', { class: 'ayuda',
        text: `esperado ${num(interv.esperado)} ${uRep} para ${interv.dias_intervalo} días` }) : null
    ]) : el('p', { class: 'ayuda', text: 'Todavía no hay banda para juzgar el intervalo.' }),
    el('p', { class: 'ayuda', text:
      'Si la lectura que falta aparece en papel, en el opto o en el PLC, cárgala como '
      + 'lectura atrasada: los dos meses pasan a ser medidos.' })
  ]) : null;

  /* ---- 4 · historial del punto ----
     Eventos y avisos son referencia, no acciones: van juntos y debajo de la decisión,
     para que no compitan con ella. Antes eran dos cajas más al mismo nivel. */
  const pid = v ? v.punto.id : f.punto_id;
  const suyos = (ctx.avisos || []).filter(a => a.punto_id === pid);
  const lineaEv = ev => el('div', { class: 'aviso-linea' }, [
    el('span', {}, [
      el('span', { class: 'pill warn', text: EV_TIPO[ev.tipo] || ev.tipo }),
      el('b', { text: ' ' + ev.titulo })]),
    el('p', { class: 'ayuda', text:
      `${nombrePeriodo(ev.desde)} → ${ev.hasta ? nombrePeriodo(ev.hasta) : 'en adelante'}`
      + ` · ${gente[ev.creado_por] || '—'}` }),
    el('p', { text: ev.motivo })]);
  const lineaAv = a => el('div', { class: 'fila entre aviso-linea' }, [
    el('span', {}, [
      el('span', { class: 'pill ' + ({ alta: 'bad', media: 'warn' }[a.severidad] || 'neutro'), text: a.severidad }),
      el('span', { text: ` ${a.categoria?.categoria || ''} · ${a.descripcion || ''}` })]),
    el('button', { class: 'btn chico', text: 'Abrir aviso', onclick: async () => {
      const { data, error: e2 } = await sb.from('v_avisos').select('*').eq('id', a.id).single();
      if (e2) return toast(e2.message, true);
      verDetalleAviso(data, () => ctx.alCambiar());
    } })]);
  const cajaHistorial = pidNC != null ? el('div', { class: 'card ficha-historial' }, [
    el('h4', { style: 'margin-top:0', text: 'Historial del punto' }),
    evsAqui.length ? el('div', { class: 'hist-bloque' }, [
      el('h5', { text: `Eventos que afectan este mes (${evsAqui.length})` }), ...evsAqui.map(lineaEv)]) : null,
    suyos.length ? el('div', { class: 'hist-bloque' }, [
      el('h5', { text: `Avisos abiertos (${suyos.length})` }), ...suyos.map(lineaAv)]) : null,
    !evsAqui.length && !suyos.length ? el('p', { class: 'ayuda', text:
      'Sin eventos ni avisos en este mes. Si el valor es correcto pero pasó algo que hay que explicar '
      + '(se cambió el medidor, los TC estaban invertidos, se intervino el punto), déjalo asentado: sale en el informe.' }) : null,
    puedo ? el('button', { class: 'btn chico', text: evsAqui.length ? 'Ver o agregar eventos' : 'Dejar constancia de un evento',
      onclick: () => gestionarEventos(pidNC, puntoNombre, { mes, variable_id, alCambiar: ctx.alCambiar }) }) : null
  ]) : null;

  /* ---- armado: datos a la izquierda, foto grande a la derecha, barra fija abajo ----
     En el computador las tres zonas caben sin scroll; en el celular se apilan. */
  const datos = el('div', { class: 'fv-datos' }, [
    errLect, resultado, colEste, colAnterior,
    caja.childNodes.length ? caja : null, cajaProrrateo, cajaNC, cajaQuePaso, cajaHistorial
  ]);
  const panelFotos = el('div', { class: 'fv-fotos' }, [
    el('div', { class: 'fv-cab' }, [
      el('h4', { text: 'Respaldo fotográfico' }),
      el('span', { class: 'ayuda', text: 'Toca la foto para ampliarla y hacer zoom' }),
      chkComparar]),
    fvMarco, fvTira, fvPie
  ]);
  /* Divisor arrastrable entre los datos y las fotos. El ancho elegido se recuerda en
     este navegador: cada punto se revisa distinto (unos piden leer, otros mirar la foto)
     y rearmar la proporción en cada registro es tiempo perdido. */
  const CLAVE_ANCHO = 'cm.fichaValidar.ancho';
  const sep = el('div', { class: 'fv-sep', role: 'separator', tabindex: '0',
    'aria-orientation': 'vertical', 'aria-label': 'Ajustar el ancho de la columna de datos',
    title: 'Arrastra para ajustar · doble clic para volver al ancho normal' });
  const anchoMin = 320, margenFotos = 380;
  const fijarAncho = (px, guardar) => {
    const tope = cuerpo.clientWidth - margenFotos;
    const v2 = Math.round(Math.max(anchoMin, Math.min(px, Math.max(anchoMin, tope))));
    cuerpo.style.setProperty('--fv-col', v2 + 'px');
    if (guardar) { try { localStorage.setItem(CLAVE_ANCHO, String(v2)); } catch { /* modo privado */ } }
  };
  const anchoNormal = () => {
    cuerpo.style.removeProperty('--fv-col');
    try { localStorage.removeItem(CLAVE_ANCHO); } catch { /* modo privado */ }
  };
  try {
    const g = Number(localStorage.getItem(CLAVE_ANCHO));
    if (g > 0) cuerpo.style.setProperty('--fv-col', g + 'px');
  } catch { /* modo privado: queda el ancho por defecto */ }

  let arrastrando = false;
  sep.addEventListener('pointerdown', ev => {
    if (!window.matchMedia('(min-width:1100px)').matches) return;
    arrastrando = true; sep.setPointerCapture(ev.pointerId);
    cuerpo.classList.add('redimensionando'); ev.preventDefault();
  });
  sep.addEventListener('pointermove', ev => {
    if (!arrastrando) return;
    fijarAncho(ev.clientX - cuerpo.getBoundingClientRect().left, false);
  });
  const soltar = ev => {
    if (!arrastrando) return;
    arrastrando = false;
    try { sep.releasePointerCapture(ev.pointerId); } catch { /* ya liberado */ }
    cuerpo.classList.remove('redimensionando');
    fijarAncho(parseFloat(cuerpo.style.getPropertyValue('--fv-col')) || anchoMin, true);
  };
  sep.addEventListener('pointerup', soltar);
  sep.addEventListener('pointercancel', soltar);
  sep.addEventListener('dblclick', anchoNormal);
  // Con el teclado: flechas de a 24 px, Inicio vuelve al ancho normal.
  sep.addEventListener('keydown', ev => {
    const actual = parseFloat(cuerpo.style.getPropertyValue('--fv-col')) || datos.getBoundingClientRect().width;
    if (ev.key === 'ArrowLeft') { fijarAncho(actual - 24, true); ev.preventDefault(); }
    else if (ev.key === 'ArrowRight') { fijarAncho(actual + 24, true); ev.preventDefault(); }
    else if (ev.key === 'Home') { anchoNormal(); ev.preventDefault(); }
  });

  cuerpo.replaceChildren(datos, sep, panelFotos, barra);
  cargarFotos();

  modal(puntoNombre, cuerpo, opcionesModal());
}

/* ---------- informe imprimible ----------
   Blanco y negro, formato de planilla: los puntos en las filas y los meses en
   las columnas. Nada de tarjetas ni botones: esto se manda por correo y se
   archiva, y tiene que leerse como una tabla, no como una foto de la pantalla. */
async function imprimirInforme() {
  if (!S.repDatos || !S.repDatos.filas.length) return toast('No hay datos para imprimir', true);
  const { filas, desde, hasta, bandas = {} } = S.repDatos;
  const R = S.repActual || S.rep;
  // Imprime lo mismo que hay en pantalla: la tabla elegida (Totales o Detalle mensual),
  // con el periodo (un mes, un año o un rango) y el grupo del filtro.
  const detalle = R.vista === 'detalle';
  const unPunto = (R.puntos || []).length === 1;
  let totalizadores = S.repDatos.totalizadores;
  if ((detalle || (unPunto && R.graf?.metrica === 'totaliz')) && !totalizadores) {
    try { totalizadores = S.repDatos.totalizadores = await traerTotalizadores(filas); }
    catch (e) { return toast('No se pudieron traer los totalizadores: ' + (e.message || e), true); }
  }

  const meses = [...new Set(filas.map(f => f.mes))].sort();
  const nMes = m => nombrePeriodo(m).split(' ')[0].slice(0, 3);
  const variosAnios = new Set(meses.map(m => m.slice(0, 4))).size > 1;
  const cabMes = m => variosAnios ? `${nMes(m)}-${m.slice(2, 4)}` : nMes(m);
  const conTotal = meses.length > 1;

  const titulo = unPunto ? (filas[0]?.punto || 'Punto') + (R.grupo ? ' · ' + R.grupo : '') : (R.grupo || 'Todos los grupos');
  const periodo = R.modo === 'anio' ? `Año ${R.anio}`
    : desde === hasta ? 'Mes de ' + nombrePeriodo(desde)
    : `Desde ${nombrePeriodo(desde)} hasta ${nombrePeriodo(hasta)}`;
  const tablaTxt = detalle ? 'Detalle mensual' : 'Totales';

  // una fila por variable, ordenada por grupo y punto
  const porVar = new Map();
  for (const f of filas) {
    if (!porVar.has(f.variable_id)) porVar.set(f.variable_id, { f, m: {} });
    porVar.get(f.variable_id).m[f.mes] = Number(f.consumo);
  }
  const orden = [...porVar.values()].sort((a, b) => ordenFilaInforme(a.f, b.f));
  const grupos = new Map();
  for (const x of orden) {
    const g = x.f.grupo || 'Sin grupo';
    (grupos.get(g) || grupos.set(g, []).get(g)).push(x);
  }

  /* Eventos que caen dentro de lo que se está imprimiendo. Se numeran (E1, E2…),
     se marcan junto al punto y se explican al pie: es lo que mira una auditoría. */
  const evInforme = [];
  const evVistos = new Set();
  for (const f of filas) for (const m of meses)
    for (const ev of eventosDe(f.punto_id, m, f.variable_id))
      if (!evVistos.has(ev.id)) { evVistos.add(ev.id); evInforme.push({ ev, punto: f.punto }); }
  const evNum = new Map(evInforme.map((x, i) => [x.ev.id, i + 1]));
  const marcaEv = (punto_id, variable_id) => {
    const ns = [...new Set(meses.flatMap(m => eventosDe(punto_id, m, variable_id))
      .map(ev => evNum.get(ev.id)).filter(Boolean))].sort((a, b) => a - b);
    return ns.length ? ' (E' + ns.join(',E') + ')' : '';
  };

  const fueraDeRango = ({ f, m }) => meses.some(x =>
    juzgarConsumo({ consumo: m[x] ?? 0, variable_id: f.variable_id, mes: x }, bandas)?.nivel === 'bad');
  const marcados = orden.filter(fueraDeRango).length;

  const cabecera = () => el('table', { class: 'cab-informe' }, [el('tbody', {}, [el('tr', {}, [
    el('td', {}, [
      el('h1', { text: 'Consumos · ' + titulo }),
      el('p', { text: `${tablaTxt} · ${periodo}` })
    ]),
    el('td', { class: 'num', html:
      `Algorta Norte<br>${esc(S.usuario.nombre)}<br>${fechaCorta(new Date().toISOString())}` })
  ])])]);

  // ---- Totales: una fila por lectura, con suma referencial por medición al pie del grupo ----
  const tablaTotales = (gNombre, items) => {
    const acum = {};
    const cuerpo = items.map(({ f, m }) => {
      const kb = claveSuma(f.variable, f.unidad_reporte);
      acum[kb] ||= {};
      meses.forEach(x => { acum[kb][x] = (acum[kb][x] || 0) + (m[x] || 0); });
      const total = meses.reduce((s2, x) => s2 + (m[x] || 0), 0);
      const marca = fueraDeRango({ f, m }) ? ' *' : '';
      return el('tr', {}, [
        el('td', { text: f.punto + marcaEv(f.punto_id, f.variable_id) }), el('td', { text: f.tag || '' }), el('td', { text: f.variable }),
        el('td', { text: UNIDAD[f.unidad_reporte] || f.unidad_reporte }),
        ...meses.map((x, i) => el('td', { class: 'num', text: (m[x] === undefined ? vacioTxt(f.punto_id, x) : num(m[x])) + (!conTotal && i === 0 ? marca : '') })),
        conTotal ? el('td', { class: 'num total', text: num(total) + marca }) : null
      ]);
    });
    for (const [u, a] of Object.entries(acum))
      cuerpo.push(el('tr', { class: 'suma' }, [
        el('td', { colspan: 4, text: `Suma de ${gNombre} · ${u} (referencial)` }),
        ...meses.map(x => el('td', { class: 'num', text: num(a[x] || 0) })),
        conTotal ? el('td', { class: 'num', text: num(meses.reduce((s2, x) => s2 + (a[x] || 0), 0)) }) : null
      ]));
    return el('table', { class: 'planilla' }, [
      el('thead', {}, [el('tr', {}, [
        el('th', { text: 'Punto' }), el('th', { text: 'TAG' }), el('th', { text: 'Variable' }), el('th', { text: 'Un.' }),
        ...meses.map(m => el('th', { class: 'num', text: cabMes(m) })),
        conTotal ? el('th', { class: 'num', text: 'Total' }) : null
      ])]),
      el('tbody', {}, cuerpo)
    ]);
  };

  // ---- Detalle mensual: totalizador, consumo y variación por lectura (como en pantalla) ----
  const tablaDetalle = items => {
    const cuerpo = [];
    // Un punto puede medir varias cosas (kWh+ y kWh-, o kWh, horas y kW). El nombre
    // va UNA vez y debajo cuelgan todas sus lecturas, cada una con sus tres filas.
    const porPunto = [];
    for (const it of items) {
      const ult = porPunto[porPunto.length - 1];
      if (ult && ult.punto_id === it.f.punto_id) ult.lecturas.push(it);
      else porPunto.push({ punto_id: it.f.punto_id, f: it.f, lecturas: [it] });
    }
    const esInst = f => f.tipo_acumulacion === 'instantanea';
    for (const grupoPunto of porPunto) {
      const filasDelPunto = [];
      const altoPunto = grupoPunto.lecturas.reduce((a, it) => a + (esInst(it.f) ? 1 : 3), 0);
      grupoPunto.lecturas.forEach(({ f, m }, k) => {
      const total = meses.reduce((s2, x) => s2 + (m[x] || 0), 0);
      const marca = fueraDeRango({ f, m }) ? ' *' : '';
      const nombre = k > 0 ? null : el('td', { class: 'd-nom', rowspan: String(altoPunto) }, [
        el('b', { text: f.punto + marcaEv(f.punto_id, null) }),
        f.tag ? el('span', { text: f.tag }) : null]);
      const lectura = el('td', { class: 'd-var', rowspan: esInst(f) ? '1' : '3' }, [
        el('b', { text: siglaDe(f.variable, f.unidad_reporte) }),
        el('span', { text: f.variable })]);
      // La potencia en kW no tiene totalizador ni variación: una sola fila con el valor.
      if (esInst(f)) {
        filasDelPunto.push(el('tr', { class: 'd-cons d-fin' + (k ? ' d-sig' : '') }, [nombre, lectura,
          el('td', { class: 'd-fila', text: 'Valor leído' }),
          ...meses.map(x => el('td', { class: 'num', text: m[x] === undefined ? vacioTxt(f.punto_id, x) : num(m[x]) })),
          conTotal ? el('td', { class: 'num' }) : null]));
        return;
      }
      filasDelPunto.push(
        el('tr', { class: 'd-ini' + (k ? ' d-sig' : '') }, [nombre, lectura, el('td', { class: 'd-fila', text: 'Totalizador' }),
          ...meses.map(x => { const t = totalizadores.get(f.variable_id + '|' + mesSiguiente(x));
            return el('td', { class: 'num', text: t === undefined ? vacioTxt(f.punto_id, x) : num(t) }); }),
          conTotal ? el('td', { class: 'num' }) : null]),
        el('tr', { class: 'd-cons' }, [el('td', { class: 'd-fila', text: filaConsumoTxt(f.grupo) }),
          ...meses.map(x => el('td', { class: 'num', text: m[x] === undefined ? vacioTxt(f.punto_id, x) : num(m[x]) })),
          conTotal ? el('td', { class: 'num total', text: num(total) + marca }) : null]),
        el('tr', { class: 'd-fin' }, [el('td', { class: 'd-fila', text: 'Var. % vs mes anterior' }),
          ...meses.map((x, i) => {
            const a = i > 0 ? m[meses[i - 1]] : undefined, c2 = m[x];
            return el('td', { class: 'num', text: a && c2 ? (c2 > a ? '+' : '') + num(100 * (c2 - a) / a, 1) + '%' : '' });
          }),
          conTotal ? el('td', { class: 'num' }) : null]));
      });
      // Todo el punto en un <tbody>: sus filas no se parten entre dos hojas.
      cuerpo.push(el('tbody', { class: 'd-bloque' }, filasDelPunto));
    }
    return el('table', { class: 'planilla detalle-imp' }, [
      el('thead', {}, [el('tr', {}, [
        el('th', { text: 'Punto' }), el('th', { text: 'Lectura' }), el('th', { text: '' }),
        ...meses.map(m => el('th', { class: 'num', text: cabMes(m) })),
        conTotal ? el('th', { class: 'num', text: 'Total' }) : null
      ])]),
      ...cuerpo
    ]);
  };

  // Un grupo por página: cada grupo arranca en una hoja nueva, con su encabezado.
  const secciones = [...grupos].map(([g, items], i) => el('section', { class: 'grupo-imp' + (i ? ' salto' : '') }, [
    cabecera(),
    unPunto ? panelAnalisisPunto(filas, meses, { totalizadores, cfg: R.graf, imprimir: true })
            : el('h2', { class: 'grupo-imp-tit', text: `${g} · ${new Set(items.map(x => x.f.punto_id)).size} puntos` }),
    detalle ? tablaDetalle(items) : tablaTotales(g, items)
  ]));

  const hoja = el('div', { class: 'hoja hoja-informe' }, [
    ...secciones,
    el('div', { class: 'pie-informe' }, [
      el('p', { text: 'Consumo del mes = lectura de cierre − lectura de apertura, ajustado a días calendario. Solo meses cerrados.' +
        (detalle ? ' Totalizador = lectura del día 1 del mes siguiente.' : ' Las sumas por grupo son referenciales: no son un total de energía.') }),
      marcados ? el('p', { text: `(*) ${marcados} lectura(s) con algún mes fuera de rango: revisar.` }) : null,
      evInforme.length ? el('div', { class: 'pie-eventos' }, [
        el('p', { text: 'Eventos registrados en el periodo (explican los valores marcados):' }),
        ...evInforme.map(({ ev, punto }) => el('p', { class: 'pie-ev', text:
          `(E${evNum.get(ev.id)}) ${punto} · ${EV_TIPO[ev.tipo] || ev.tipo} · `
          + `${nombrePeriodo(ev.desde)} → ${ev.hasta ? nombrePeriodo(ev.hasta) : 'en adelante'}`
          + ` · ${ev.titulo}. ${ev.motivo}`
          + ` (registrado por ${(S.catalogo?.gente || {})[ev.creado_por] || '—'} el ${fechaCorta(ev.creado_en)})` }))
      ]) : null
    ])
  ]);

  // Carta horizontal solo para este informe: se agrega el tamaño de página al imprimir
  // y se quita al terminar, para no cambiar las etiquetas QR ni el informe de avisos.
  const pagina = el('style', { id: 'pagina-informe', text: '@page{size:letter landscape;margin:9mm 10mm}' });
  document.head.append(pagina);
  const cont = document.getElementById('impresion');
  cont.replaceChildren(hoja);
  document.body.classList.add('imprimiendo');
  const limpiar = () => {
    document.body.classList.remove('imprimiendo');
    cont.replaceChildren();
    pagina.remove();
    window.removeEventListener('afterprint', limpiar);
  };
  window.addEventListener('afterprint', limpiar);
  setTimeout(() => window.print(), 120);
}

/* ===================================================================
   PLANILLA ANUAL EN EXCEL
   Tres hojas, cada una como Tabla de Excel con filtros:
   · Resumen anual  → una fila por punto y lectura, con totales filtrables y gráfico.
   · Detalle mensual → totalizador, consumo y variación, para revisar.
   · Lecturas        → cada lectura tal como se tomó.
   El grupo se filtra dentro de la Tabla (o al descargar), ya no hay una hoja por grupo.
   =================================================================== */

// PostgREST devuelve 1.000 filas como máximo. Con dos años de lecturas eso
// truncaría la planilla en silencio, que es la peor forma de fallar.
async function traerTodo(armar, paso = 1000) {
  const salida = [];
  for (let desde = 0; ; desde += paso) {
    const { data, error } = await armar().range(desde, desde + paso - 1);
    if (error) throw error;
    salida.push(...data);
    if (data.length < paso) return salida;
  }
}

const MES_CORTO = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
function etiquetaMes(m, variosAnios) {
  const [a, mm] = m.split('-');
  return variosAnios ? `${MES_CORTO[+mm - 1]}-${a}` : MES_CORTO[+mm - 1];
}
const mesSiguiente = m => {
  const d = new Date(m + 'T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
};
/* ---------- "No corresponde" (n/c) y "sin dato" (s/d) ----------
   s/d: el dato debía existir y no está (o no se pudo leer).
   n/c: el punto no existía, no estaba instalado o el equipo no estaba en faena ese mes.
   Los meses n/c se guardan por punto (un generador es un punto) como rangos de meses. */
async function cargarNC() {
  try {
    const { data, error } = await conTope(sb.from('no_corresponde').select('*').order('desde'), 8000);
    if (!error) { S.nc = data || []; DB.guardarCache('nc', S.nc); }
  } catch { /* sin conexión: se usa lo último que se tenía */ }
  if (!S.nc) S.nc = (await DB.leerCache('nc').catch(() => null)) || [];
}
const ncDe = (punto_id, mes) => (S.nc || []).find(r =>
  r.punto_id === punto_id && mes >= r.desde && (!r.hasta || mes <= r.hasta)) || null;
const vacioTxt = (punto_id, mes) => ncDe(punto_id, mes) ? 'n/c' : 's/d';

/* ---------- Eventos del punto ----------
   Lo que le pasó al punto y explica por qué un número es el que es: se cambió el
   medidor, los TC quedaron invertidos y el consumo se fue a la exportada, se
   intervino el tablero. NO corrige ninguna lectura: es la constancia que viaja al
   informe para que una auditoría entienda qué pasó sin tener que preguntar.
   Se anula con motivo, nunca se borra. */
const EV_TIPO = {
  cambio_equipo: 'Cambio de medidor',
  error_configuracion: 'Error de configuración',
  intervencion: 'Intervención en el punto',
  observacion: 'Observación'
};
async function cargarEventos() {
  try {
    const { data, error } = await conTope(sb.from('eventos_punto').select('*')
      .eq('estado', 'vigente').order('desde'), 8000);
    if (!error) { S.eventos = data || []; DB.guardarCache('eventos', S.eventos); }
  } catch { /* sin conexión: se usa lo último que se tenía */ }
  if (!S.eventos) S.eventos = (await DB.leerCache('eventos').catch(() => null)) || [];
}
/* Los eventos de todo el punto (variable_id null) aplican a cualquiera de sus
   variables; los de una variable, solo a esa. */
const eventosDe = (punto_id, mes, variable_id = null) => (S.eventos || []).filter(e =>
  e.punto_id === punto_id && mes >= e.desde && (!e.hasta || mes <= e.hasta)
  && (e.variable_id == null || variable_id == null || e.variable_id === variable_id));

function gestionarEventos(punto_id, nombre, { mes = null, variable_id = null, alCambiar = null } = {}) {
  const puedo = ['admin', 'supervisor'].includes(S.usuario.rol);
  const gente = S.catalogo?.gente || {};
  const hoy = new Date();
  const meses = [];
  for (let i = 0; i < 60; i++) meses.push(primerDiaDelMes(new Date(hoy.getFullYear(), hoy.getMonth() - i, 1)));
  const ini = mes || meses[0];
  if (!meses.includes(ini)) meses.push(ini);
  const vars = (S.catalogo.variables || []).filter(x => x.punto.id === punto_id);

  const selTipo = el('select', {}, Object.entries(EV_TIPO).map(([k, t]) =>
    el('option', { value: k, text: t })));
  const selVar = el('select', {}, [
    el('option', { value: '', text: 'Todo el punto' }),
    ...vars.map(v => el('option', { value: String(v.id), selected: (variable_id && v.id === variable_id) || null, text: v.nombre }))]);
  const selDesde = el('select', {}, meses.map(m => el('option', { value: m, selected: m === ini || null, text: nombrePeriodo(m) })));
  const selHasta = el('select', {}, [
    el('option', { value: '', text: 'Sin fecha de término (sigue vigente)' }),
    ...meses.map(m => el('option', { value: m, selected: m === ini || null, text: nombrePeriodo(m) }))]);
  const titulo = el('input', { type: 'text', maxlength: '80',
    placeholder: 'Ej.: TC invertidos, el consumo se registró en exportada' });
  /* El motivo viaja entero al pie del informe: pasado cierto largo deja de leerse.
     El contador no bloquea, solo avisa: a veces hace falta explicar más. */
  const LARGO_SUGERIDO = 300;
  const motivo = el('textarea', {
    placeholder: 'Qué pasó, cómo se detectó y qué se hizo. Esto es lo que lee una auditoría.' });
  const cuenta = el('p', { class: 'ayuda cuenta-motivo' });
  const pintarCuenta = () => {
    const n = motivo.value.trim().length;
    cuenta.textContent = n < 15 ? `${n} / 15 caracteres mínimo`
      : n <= LARGO_SUGERIDO ? `${n} caracteres`
      : `${n} caracteres · va entero al informe, conviene dejarlo en ${LARGO_SUGERIDO} o menos`;
    cuenta.classList.toggle('largo', n > LARGO_SUGERIDO);
  };
  motivo.addEventListener('input', pintarCuenta); pintarCuenta();

  const existentes = (S.eventos || []).filter(e => e.punto_id === punto_id);
  const linea = e => el('div', { class: 'aviso-linea' }, [
    el('div', { class: 'fila entre' }, [
      el('span', {}, [
        el('span', { class: 'pill neutro', text: EV_TIPO[e.tipo] || e.tipo }),
        el('b', { text: ' ' + e.titulo })]),
      puedo ? el('button', { class: 'btn chico peligro', text: 'Anular', onclick: async () => {
        const porque = prompt('¿Por qué se anula esta constancia? (queda registrada, no se borra)');
        if (porque === null) return;
        if (porque.trim().length < 10) return toast('Escribe al menos 10 caracteres', true);
        const { error } = await sb.rpc('anular_evento_punto', { p_id: e.id, p_motivo: porque.trim() });
        if (error) return toast(error.message, true);
        await cargarEventos(); cerrarModal(); toast('Constancia anulada');
        if (alCambiar) await alCambiar();
      } }) : null]),
    el('p', { class: 'ayuda', text:
      `${nombrePeriodo(e.desde)} → ${e.hasta ? nombrePeriodo(e.hasta) : 'en adelante'}`
      + ` · ${e.variable_id ? (vars.find(v => v.id === e.variable_id)?.nombre || 'una variable') : 'todo el punto'}`
      + ` · ${gente[e.creado_por] || '—'} el ${fechaCorta(e.creado_en)}` }),
    el('p', { text: e.motivo })
  ]);

  const cuerpo = el('div', {}, [
    el('p', { class: 'ayuda', text:
      'Deja constancia de algo que le pasó a este punto y que explica sus números: un cambio de medidor, '
      + 'un error de configuración, una intervención. No modifica ninguna lectura. Los meses marcados salen '
      + 'señalados en el informe, con este motivo al pie.' }),
    existentes.length ? el('div', { class: 'seccion' }, [
      el('h4', { text: `Ya registrado (${existentes.length})` }), ...existentes.map(linea)]) : null,
    puedo ? el('div', { class: 'seccion' }, [
      el('h4', { text: 'Agregar constancia' }),
      el('div', { class: 'fila' }, [
        el('label', { class: 'crece', text: 'Qué pasó' }, [selTipo]),
        el('label', { class: 'crece', text: 'Afecta a' }, [selVar])]),
      el('div', { class: 'fila' }, [
        el('label', { class: 'crece', text: 'Desde' }, [selDesde]),
        el('label', { class: 'crece', text: 'Hasta' }, [selHasta])]),
      el('label', { text: 'Título corto (sale en el informe)' }, [titulo]),
      el('label', { text: 'Explicación (obligatoria, mínimo 15 caracteres)' }, [motivo]),
      cuenta,
      el('button', { class: 'btn primario', text: 'Dejar constancia', onclick: async e2 => {
        if (titulo.value.trim().length < 3) return toast('Escribe un título', true);
        if (motivo.value.trim().length < 15) return toast('La explicación es muy corta', true);
        const hasta = selHasta.value || null;
        if (hasta && hasta < selDesde.value) return toast('"Hasta" no puede ser anterior a "Desde"', true);
        e2.target.disabled = true;
        const { error } = await sb.rpc('registrar_evento_punto', {
          p_punto_id: punto_id, p_tipo: selTipo.value, p_desde: selDesde.value,
          p_titulo: titulo.value.trim(), p_motivo: motivo.value.trim(),
          p_hasta: hasta, p_variable_id: selVar.value ? Number(selVar.value) : null });
        if (error) { e2.target.disabled = false; return toast(error.message, true); }
        await cargarEventos(); cerrarModal(); toast('Constancia registrada');
        if (alCambiar) await alCambiar();
      } })]) : null
  ]);
  modal('Eventos del punto · ' + nombre, cuerpo, { subtitulo: 'Constancia de lo que pasó, para el informe y la auditoría' });
}

function gestionarNC(punto_id, nombre, { mes = null, alCambiar = null } = {}) {
  const hoy = new Date();
  const meses = [];
  for (let i = 0; i < 60; i++) meses.push(primerDiaDelMes(new Date(hoy.getFullYear(), hoy.getMonth() - i, 1)));
  const ini = mes || meses[0];
  if (!meses.includes(ini)) meses.push(ini);
  const selDesde = el('select', {}, meses.map(m => el('option', { value: m, selected: m === ini || null, text: nombrePeriodo(m) })));
  const selHasta = el('select', {}, [
    el('option', { value: '', selected: !mes || null, text: 'Sin fecha de término (en adelante)' }),
    ...meses.map(m => el('option', { value: m, selected: (mes && m === ini) || null, text: nombrePeriodo(m) }))]);
  const motivo = el('input', { type: 'text', placeholder: 'Ej.: equipo no instalado · generador fuera de faena' });
  const existentes = (S.nc || []).filter(r => r.punto_id === punto_id);
  const cuerpo = el('div', {}, [
    el('p', { class: 'ayuda', text:
      'Marca los meses en que este punto no corresponde: no existía, no estaba instalado o el equipo no estaba en faena. ' +
      'En las tablas y los informes aparece n/c (no corresponde) y no cuenta como pendiente. s/d es distinto: el dato debía estar y falta.' }),
    existentes.length ? el('div', { class: 'seccion' }, [
      el('h4', { text: 'Ya marcado' }),
      ...existentes.map(r => el('div', { class: 'fila entre aviso-linea' }, [
        el('span', { text: `${nombrePeriodo(r.desde)} → ${r.hasta ? nombrePeriodo(r.hasta) : 'en adelante'} · ${r.motivo}` }),
        el('button', { class: 'btn chico peligro', text: 'Quitar', onclick: async () => {
          const { error } = await sb.from('no_corresponde').delete().eq('id', r.id);
          if (error) return toast(error.message, true);
          await cargarNC(); toast('Marca n/c quitada');
          cerrarModal(); if (alCambiar) await alCambiar();
        } })]))]) : null,
    el('h4', { text: 'Agregar' }),
    el('div', { class: 'fila' }, [el('label', { class: 'crece', text: 'Desde' }, [selDesde]), el('label', { class: 'crece', text: 'Hasta' }, [selHasta])]),
    el('label', { text: 'Motivo (obligatorio)' }, [motivo]),
    el('button', { class: 'btn primario', text: 'Marcar como n/c', onclick: async e => {
      if (!motivo.value.trim()) return toast('Escribe el motivo', true);
      const hasta = selHasta.value || null;
      if (hasta && hasta < selDesde.value) return toast('"Hasta" no puede ser anterior a "Desde"', true);
      e.target.disabled = true;
      const { error } = await sb.from('no_corresponde').insert({ punto_id, desde: selDesde.value, hasta, motivo: motivo.value.trim() });
      if (error) { e.target.disabled = false; return toast(error.message, true); }
      await cargarNC(); cerrarModal(); toast('Marcado como no corresponde (n/c)');
      if (alCambiar) await alCambiar();
    } })
  ]);
  modal('No corresponde · ' + nombre, cuerpo, { subtitulo: 'Meses en que este punto no aplica' });
}

// Excel no acepta : \ / ? * [ ] en el nombre de una hoja, ni más de 31 caracteres.
const nombreHoja = (s, usados) => {
  let base = String(s).replace(/[:\\\/\?\*\[\]]/g, '-').slice(0, 31) || 'Hoja';
  let n = base, i = 2;
  while (usados.has(n)) { n = base.slice(0, 28) + '~' + i++; }
  usados.add(n);
  return n;
};

/* ---------- PDF del detalle mensual de un grupo (para el respaldo) ----------
   La misma tabla que "Vista para imprimir" con Detalle mensual, pero como archivo:
   carta horizontal, tres filas por lectura (totalizador, consumo, variación) y el
   encabezado repetido en cada hoja. Se arma con jsPDF, que se carga solo cuando se usa. */
async function cargarScript(src, listo) {
  if (listo()) return;
  await new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => mal(new Error('No se pudo cargar ' + src));
    document.head.append(s);
  });
}
async function pdfDetalleMensual({ grupo, rango, meses, cabMeses, filasVar }) {
  await cargarScript('jspdf.js', () => window.jspdf);
  await cargarScript('jspdf-autotable.js', () => window.jspdf?.jsPDF?.API?.autoTable);
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
  const ancho = doc.internal.pageSize.getWidth(), alto = doc.internal.pageSize.getHeight();
  // La tipografía del PDF no tiene los exponentes: m³ saldría como "m ".
  const txt = t => String(t ?? '').replace(/³/g, '3').replace(/²/g, '2');
  const fmt = v => v === undefined || v === null || v === '' ? '-'
    : Number(v).toLocaleString('es-CL', { maximumFractionDigits: Math.abs(Number(v)) < 100 ? 2 : 0 });
  const cabecera = () => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(0);
    doc.text(`Consumos · ${grupo}`, 10, 12);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    doc.text(`Detalle mensual · ${rango}`, 10, 17);
    doc.text(`Algorta Norte · ${S.usuario?.nombre || ''} · ${fechaCorta(new Date().toISOString())}`, ancho - 10, 12, { align: 'right' });
    doc.setDrawColor(0); doc.setLineWidth(0.3); doc.line(10, 19.5, ancho - 10, 19.5);
  };
  /* Un punto puede medir varias cosas (kWh+ y kWh-, o kWh, horas y kW). El nombre
     del punto va UNA vez y debajo cuelgan todas sus lecturas, cada una con sus tres
     filas. Antes el nombre se repetía tantas veces como lecturas tuviera el punto. */
  const porPunto = [];
  for (const v of filasVar) {
    const u = porPunto[porPunto.length - 1];
    if (u && u.punto_id === v.punto_id) u.vars.push(v);
    else porPunto.push({ punto_id: v.punto_id, punto: v.punto, tag: v.tag, vars: [v] });
  }
  const body = [];
  const puntoEnFila = new Map();      // fila donde empieza el bloque → su punto
  const tipoFila = [];                // 0 totalizador · 1 el valor · 2 variación
  const altoDe = v => v.inst ? 1 : 3; // la potencia en kW ocupa una sola fila
  for (const gp of porPunto) {
    const alto = gp.vars.reduce((a, v) => a + altoDe(v), 0);
    gp.vars.forEach((v, k) => {
      const total = meses.reduce((a, m) => a + (v.cons[m] || 0), 0);
      const primera = [];
      if (k === 0) { puntoEnFila.set(body.length, gp); primera.push({ content: '', rowSpan: alto }); }
      primera.push({ content: txt(siglaDe(v.variable, v.unidad)) + '\n' + txt(v.variable), rowSpan: altoDe(v) });
      if (v.inst) {
        // No tiene totalizador ni variación con sentido: es lo que marcaba el equipo.
        primera.push('Valor leído', ...meses.map(m => v.cons[m] === undefined ? vacioTxt(v.punto_id, m) : fmt(v.cons[m])), '');
        body.push(primera); tipoFila.push(1);
        return;
      }
      primera.push('Totalizador',
        ...meses.map(m => v.lect[mesSiguiente(m)] === undefined ? vacioTxt(v.punto_id, m) : fmt(v.lect[mesSiguiente(m)])), '');
      body.push(primera); tipoFila.push(0);
      body.push([filaConsumoTxt(v.grupo), ...meses.map(m => v.cons[m] === undefined ? vacioTxt(v.punto_id, m) : fmt(v.cons[m])), fmt(total)]);
      tipoFila.push(1);
      body.push(['Var. % vs mes anterior', ...meses.map((m, i) => {
        const a = i ? v.cons[meses[i - 1]] : undefined, b = v.cons[m];
        return a && b ? (b > a ? '+' : '') + (100 * (b - a) / a).toFixed(1).replace('.', ',') + '%' : '';
      }), '']);
      tipoFila.push(2);
    });
  }
  doc.autoTable({
    startY: 23, margin: { left: 10, right: 10, top: 23, bottom: 14 }, theme: 'grid',
    head: [['Punto', 'Lectura', '', ...cabMeses, 'Total']], body,
    styles: { font: 'helvetica', fontSize: 7, cellPadding: 1.1, lineColor: [175, 175, 175], lineWidth: 0.1, textColor: 20, overflow: 'linebreak' },
    headStyles: { fillColor: [232, 232, 232], textColor: 20, fontStyle: 'bold', halign: 'right' },
    columnStyles: { 0: { cellWidth: 40, valign: 'top' },
                    1: { cellWidth: 25, valign: 'top', fontSize: 6.6, textColor: 70 },
                    2: { cellWidth: 30, textColor: 90 } },
    didParseCell: d => {
      if (d.section === 'head' && d.column.index < 3) d.cell.styles.halign = 'left';
      if (d.section === 'body' && d.column.index >= 3) d.cell.styles.halign = 'right';
      if (d.section === 'body' && tipoFila[d.row.index] === 1 && d.column.index >= 2) d.cell.styles.fontStyle = 'bold';
      if (d.section === 'body' && tipoFila[d.row.index] === 2 && d.column.index >= 2) d.cell.styles.textColor = 90;
    },
    // El punto y su lectura, en dos renglones propios: así ningún dato queda partido.
    didDrawCell: d => {
      if (d.section !== 'body' || d.column.index !== 0) return;
      const gp = puntoEnFila.get(d.row.index);
      if (!gp) return;
      const x = d.cell.x + 1.3, ancho = d.cell.width - 2.6;
      doc.setTextColor(20); doc.setFont('helvetica', 'bold'); doc.setFontSize(7.4);
      const lineas = doc.splitTextToSize(txt(gp.punto), ancho);
      doc.text(lineas, x, d.cell.y + 3.6);
      if (gp.tag) {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(6.6); doc.setTextColor(95);
        doc.text(doc.splitTextToSize(txt(gp.tag), ancho), x, d.cell.y + 3.6 + lineas.length * 3);
      }
    },
    didDrawPage: () => {
      cabecera();
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(80);
      doc.text('Consumo del mes = lectura de cierre - lectura de apertura, ajustado a días calendario. ' +
        'Totalizador = lectura del día 1 del mes siguiente. Solo meses cerrados.', 10, alto - 7);
      doc.text(`Hoja ${doc.internal.getNumberOfPages()}`, ancho - 10, alto - 7, { align: 'right' });
    }
  });
  return doc.output('blob');
}

// filtros: { grupo, puntos, devolver, conPdf, paso }. Con devolver = true no descarga:
// entrega { blob, nombre, pdf } para meterlo en el ZIP del respaldo (mismo formato).
async function descargarPlanilla(desde, hasta, filtros = {}) {
  const paso = filtros.paso || (t => { const p = $('#planilla-paso'); if (p) p.textContent = t; });
  if (typeof JSZip === 'undefined') {
    paso('Cargando el compresor…');
    await new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = 'jszip.js'; s.onload = ok; s.onerror = mal;
      document.head.append(s);
    });
  }
  paso('Consultando consumos…');
  // La hoja "Resumen anual" muestra SIEMPRE el año completo del periodo elegido, así que se
  // piden todos sus meses; las demás hojas y el PDF usan solo los meses elegidos en la app.
  const anioDesde = desde.slice(0, 4) + '-01-01';
  const anioHasta = hasta.slice(0, 4) + '-12-01';
  const consAnio = await traerTodo(() => {
    let q = sb.from('v_consumos').select('*').gte('mes', anioDesde).lte('mes', anioHasta)
              .order('mes').order('punto');
    if (filtros.grupo) q = q.contains('grupos', [filtros.grupo]);
    return q.eq('en_informe', true);
  });
  if (filtros.puntos && filtros.puntos.length) {
    const sel = new Set(filtros.puntos);
    for (let i = consAnio.length - 1; i >= 0; i--) if (!sel.has(consAnio[i].punto_id)) consAnio.splice(i, 1);
  }
  const cons = consAnio.filter(c => c.mes >= desde && c.mes <= hasta);
  if (!cons.length) { paso(''); if (filtros.devolver) return null; return toast('No hay consumos en ese periodo', true); }

  paso('Consultando lecturas…');
  // El totalizador de un mes es la lectura del mes siguiente, así que hay que
  // pedir un mes más para que la última columna no quede vacía.
  const lect = await traerTodo(() => {
    let q = sb.from('v_respaldo').select('*')
             .gte('periodo', desde).lte('periodo', mesSiguiente(hasta))
             .order('periodo').order('lectura_id').order('foto_n');
    if (filtros.grupo) q = q.contains('grupos', [filtros.grupo]);
    return q;
  });

  paso('Armando el libro…');
  const meses = [...new Set(cons.map(c => c.mes))].sort();
  const mesesAnio = [...new Set(consAnio.map(c => c.mes))].sort();
  const variosAnios = new Set(mesesAnio.map(m => m.slice(0, 4))).size > 1;
  const cabMeses = meses.map(m => etiquetaMes(m, variosAnios));
  const cabMesesAnio = mesesAnio.map(m => etiquetaMes(m, variosAnios));

  // ---- datos por variable ----
  const porVar = new Map();
  const delPeriodo = new Set(cons.map(c => c.variable_id));
  for (const c of consAnio) {
    if (!porVar.has(c.variable_id)) porVar.set(c.variable_id, {
      id: c.variable_id,
      tag: c.tag || '', grupo: c.grupo || 'Sin grupo', punto: c.punto,
      punto_id: c.punto_id, variable: c.variable, unidad: c.unidad_reporte, grupos: c.grupos || [],
      bloque: claveSuma(c.variable, c.unidad_reporte),
      // la potencia en kW no se acumula: su "consumo del mes" es el valor leído
      inst: c.tipo_acumulacion === 'instantanea',
      principal: c.principal !== false, cons: {}, estado: {}, metodo: {}, lect: {}
    });
    const v = porVar.get(c.variable_id);
    v.cons[c.mes] = Number(c.consumo);
    v.estado[c.mes] = c.completo ? 'cerrado' : 'provisional';
    v.metodo[c.mes] = c.metodo;
  }
  for (const f of lect) {
    const v = porVar.get(f.variable_id);
    if (v && f.valor !== null) v.lect[f.periodo] = Number(f.valor);
  }
  const filasAnio = [...porVar.values()].sort(ordenFilaInforme);
  const filasVar = filasAnio.filter(v => delPeriodo.has(v.id));

  const totalFila = (v, ms = meses) => ms.reduce((s, m) => s + (v.cons[m] || 0), 0);
  // celdas sin valor: s/d (debía estar) o n/c (no corresponde ese mes)
  const vc = (v, m) => v.cons[m] === undefined ? vacioTxt(v.punto_id, m) : redondear(v.cons[m]);
  const vl = (v, m) => v.lect[mesSiguiente(m)] === undefined ? vacioTxt(v.punto_id, m) : redondear(v.lect[mesSiguiente(m)]);

  const rango = desde.slice(0, 7) === hasta.slice(0, 7) ? nombrePeriodo(desde)
              : `${nombrePeriodo(desde)} a ${nombrePeriodo(hasta)}`;
  const anioTxt = desde.slice(0, 4) === hasta.slice(0, 4) ? desde.slice(0, 4)
                : `${desde.slice(0, 4)}-${hasta.slice(0, 4)}`;
  // fecha y hora de Chile, en 24 h y sin "a. m.": se lee y se ordena mejor en Excel
  const fechaExcel = iso => new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago',
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '');
  const colMes0 = 5;                                // TAG, Grupo, Punto, Variable, Unidad, meses…

  // ---- 1 · Resumen anual: una fila por punto y lectura, en Tabla con filtros ----
  // Sin filas de subtotal intercaladas: romperían los filtros. La fila "Total filtrado"
  // usa SUBTOTAL, así suma solo lo que queda visible al filtrar.
  const resumen = [['TAG', 'Grupo', 'Punto', 'Variable', 'Unidad', ...cabMesesAnio, 'TOTAL']];
  for (const v of filasAnio)
    resumen.push([v.tag, (v.grupos.length ? v.grupos : [v.grupo]).join(' · '), v.punto, v.variable,
      UNIDAD[v.unidad] || v.unidad, ...mesesAnio.map(m => vc(v, m)),
      redondear(totalFila(v, mesesAnio))]);

  // ---- 2 · Detalle mensual: totalizador, consumo y variación ----
  // TAG, grupo, punto y unidad se VEN una vez por punto, y la variable una vez por
  // bloque de tres filas. El valor sigue en todas las celdas (oculto con formato ;;;)
  // para que filtrar por punto o variable no deje filas huérfanas. Cada punto
  // alterna fondo blanco / gris claro, así se lee como un bloque.
  const detalle = [['TAG', 'Grupo', 'Punto', 'Variable', 'Unidad', 'Fila', ...cabMeses, 'TOTAL']];
  let puntoPrev = null, uPrev = null, gris = true;
  for (const v of filasVar) {
    const nuevoPunto = v.punto !== puntoPrev;
    if (nuevoPunto) { gris = !gris; puntoPrev = v.punto; }
    const u = UNIDAD[v.unidad] || v.unidad;
    const filasBloque = [
      ['Totalizador', ...meses.map(m => vl(v, m)), ''],
      [filaConsumoTxt(v.grupo), ...meses.map(m => vc(v, m)), redondear(totalFila(v))],
      ['Var. % vs mes anterior', ...meses.map((m, i) => {
        if (i === 0) return '';
        const a = v.cons[meses[i - 1]], b = v.cons[m];
        return (a && b) ? { v: Number((100 * (b - a) / a).toFixed(1)), s: 'pct' } : '';   // en puntos %
      }), '']
    ];
    filasBloque.forEach((resto, k) => {
      const verPunto = nuevoPunto && k === 0;
      const fila = [
        { v: v.tag, oculto: !verPunto }, { v: v.grupo, oculto: !verPunto }, { v: v.punto, oculto: !verPunto },
        { v: v.variable, oculto: k !== 0 },
        // una vez por punto (o si cambia dentro del punto); la Var. % va en %, no en kWh
        { v: u, oculto: !(k === 0 && (verPunto || u !== uPrev)) },
        ...resto];
      fila.gris = gris;
      if (k === 1) fila.fuente = 'cons';      // el consumo del mes resalta, sutil
      detalle.push(fila);
    });
    uPrev = u;
  }

  // ---- 3 · Lecturas: una fila por lectura, tal como se tomó ----
  const gente = S.catalogo?.gente || {};
  const lecturas = [['Periodo', 'Fecha de lectura', 'Grupo', 'Punto', 'TAG', 'Variable', 'Unidad',
                     'Valor', 'Observación', 'Fotos', 'Usuario']];
  // v_respaldo trae una fila por foto: acá basta una por lectura.
  for (const f of new Map(lect.map(f => [f.lectura_id, f])).values())
    lecturas.push([nombrePeriodo(f.periodo).replace(/^./, c => c.toUpperCase()), fechaExcel(f.fecha_lectura),
      f.grupo || '', f.punto, f.tag || '', f.variable, UNIDAD[f.unidad] || f.unidad,
      f.sin_dato ? 'sin dato' : (f.valor === null ? '' : Number(f.valor)),
      f.observacion || '', { v: Number(f.foto_total) || 0, s: 'ent' },
      // las cargadas desde la planilla histórica no tienen autor
      gente[f.tomada_por] || (f.origen === 'importacion' ? 'Importado' : (f.tomada_por ? 'Usuario eliminado' : ''))]);

  // ---- 4 · Avisos de los puntos de esta planilla ----
  // Entran los que siguen pendientes y los abiertos desde el inicio del periodo.
  paso('Consultando avisos…');
  const puntosPlanilla = new Set(cons.map(c => c.punto_id));
  const { data: avData, error: avErr } = await sb.from('v_avisos').select('*')
    .order('abierto_en', { ascending: false }).limit(2000);
  if (avErr) throw avErr;
  const finPeriodo = mesSiguiente(mesSiguiente(hasta));      // incluye la toma que cierra el último mes
  const avisos = (avData || []).filter(a => puntosPlanilla.has(a.punto_id) &&
    (a.estado !== 'resuelto' || (a.abierto_en >= desde && a.abierto_en < finPeriodo)) &&
    (a.abierto_en < finPeriodo));
  const mayus = t => t ? String(t).replace(/^./, c => c.toUpperCase()) : '';
  const hojaAvisos = [['N.º', 'Abierto', 'Grupo', 'Punto', 'Categoría', 'Descripción', 'Severidad',
                       'Estado', 'Abierto por', 'Resuelto', 'Resuelto por', 'Resolución']];
  for (const a of avisos)
    hojaAvisos.push([{ v: a.id, s: 'ent' }, fechaExcel(a.abierto_en), (a.grupos || []).join(' · '), a.punto,
      a.categoria || '', a.descripcion || '', mayus(a.severidad), mayus(a.estado), a.abierto_por_nombre || '',
      a.resuelto_en ? fechaExcel(a.resuelto_en) : '', a.resuelto_por_nombre || '', a.obs_resolucion || '']);

  const usados = new Set();
  // Cada hoja dice de qué grupo es: en el título y en el encabezado al imprimir.
  const grupoTxt = filtros.grupo || 'Todos los grupos';
  const nPuntos = new Set(cons.map(c => c.punto_id)).size;
  const portada = [
    [{ v: 'Volta · Informe de consumos', fuente: 'nota' }],
    [{ v: grupoTxt, fuente: 'grande' }],
    [{ v: rango.replace(/^./, c => c.toUpperCase()), fuente: 'titulo' }],
    [],
    [{ v: 'Puntos incluidos', fuente: 'b' }, String(nPuntos)],
    [{ v: 'Generado', fuente: 'b' }, fechaExcel(new Date().toISOString())],
    [{ v: 'Por', fuente: 'b' }, S.usuario.nombre],
    [],
    [{ v: 'Contenido', fuente: 'titulo' }],
    [{ v: 'Resumen anual', fuente: 'b' }, `Consumo de cada punto mes a mes en ${anioTxt}, con totales filtrables y gráfico.`],
    [{ v: 'Detalle mensual', fuente: 'b' }, 'Totalizador, consumo del mes y variación de cada punto.'],
    [{ v: 'Lecturas', fuente: 'b' }, 'Cada lectura tomada en terreno, con fecha y autor.'],
    [{ v: 'Avisos', fuente: 'b' }, 'Avisos de los puntos de este informe.'],
    [],
    [{ v: `Generado con la app Volta (versión ${C.VERSION || '—'}, beta).`, fuente: 'nota' }]
  ];
  const hojas = [
    { nombre: nombreHoja('Portada', usados), filas: portada, portada: true, anchos: [22, 70], encabezado: grupoTxt },
    { nombre: nombreHoja('Resumen anual', usados), filas: resumen, encabezado: grupoTxt,
      intro: [`${grupoTxt} · Resumen anual · ${anioTxt}`,
        `Todos los meses cerrados de ${anioTxt}, aunque el informe sea de ${rango}.`,
        'Un punto que dejó de medirse igual aparece: sus meses sin lectura dicen s/d (o n/c si no correspondía).',
        'Consumo de cada mes = lectura que cierra el mes − lectura anterior.',
        'Total filtrado y gráfico suman solo las filas visibles: filtra una sola Unidad.',
        `Generado el ${fechaExcel(new Date().toISOString())} por ${S.usuario.nombre}.`],
      tabla: { nombre: 'Resumen', totales: { etiqueta: 'Total filtrado', desde: colMes0 } },
      grafico: { titulo: 'Consumo mensual (filas filtradas)', desde: colMes0, hasta: colMes0 + mesesAnio.length - 1 } },
    { nombre: nombreHoja('Detalle mensual', usados), filas: detalle, encabezado: grupoTxt,
      intro: [`${grupoTxt} · Detalle mensual · ${rango}`,
        'Totalizador: lo que marca el medidor al cerrar el mes. Consumo: diferencia con el mes anterior. Var. %: cambio del consumo.'],
      tabla: { nombre: 'Detalle', franjas: false } },
    { nombre: nombreHoja('Lecturas', usados), filas: lecturas, encabezado: grupoTxt,
      intro: [`${grupoTxt} · Lecturas tomadas en terreno`,
        'Una fila por lectura. El periodo es el mes de la toma: la lectura de octubre cierra septiembre.'],
      tabla: { nombre: 'Lecturas', anchoMax: 50 } },
    { nombre: nombreHoja('Avisos', usados), filas: hojaAvisos.length > 1 ? hojaAvisos
        : [...hojaAvisos, ['', '', '', '', '', 'Sin avisos para estos puntos en el periodo']],
      encabezado: grupoTxt,
      intro: [`${grupoTxt} · Avisos de los puntos · ${rango}`,
        'Pendientes y los abiertos dentro del periodo.'],
      tabla: { nombre: 'Avisos', anchoMax: 60 } }
  ];

  paso('Escribiendo el archivo…');
  const blob = await window.RESPALDO.construirExcel(hojas);
  const alcance = filtros.grupo ? '_' + window.RESPALDO.limpio(filtros.grupo) : '';
  const nombre = `Consumos_${desde.slice(0, 7)}_a_${hasta.slice(0, 7)}${alcance}.xlsx`;
  if (filtros.devolver) {
    const pdf = filtros.conPdf ? await pdfDetalleMensual({ grupo: filtros.grupo || 'Todos los grupos', rango, meses, cabMeses, filasVar }) : null;
    return { blob, nombre, pdf };
  }
  descargar(blob, nombre);
  paso('');
  toast(`Planilla lista: ${filasVar.length} puntos, ${meses.length} meses`);
}

// Informe de un grupo (o de los puntos elegidos) con su respaldo fotográfico, todo en un ZIP:
// la planilla Excel, el PDF del detalle mensual y las fotos por año y mes de cierre.
// Usa el grupo que se elige en la pantalla: un punto que está en varios grupos sale en cada uno.
async function descargarInformeConFotos(desde, hasta, filtros = {}) {
  const paso = filtros.paso || (t => { const p = $('#planilla-paso'); if (p) p.textContent = t; });
  const plan = await descargarPlanilla(desde, hasta, { grupo: filtros.grupo, puntos: filtros.puntos,
                                                      devolver: true, conPdf: true, paso });
  if (!plan) return toast('No hay consumos en ese periodo', true);
  const R = window.RESPALDO;
  const zip = new JSZip();
  const alcance = filtros.grupo ? R.limpio(filtros.grupo) : 'Todos los grupos';
  zip.file(plan.nombre, plan.blob);
  if (plan.pdf) zip.file(plan.nombre.replace(/^Consumos_/, 'Detalle_mensual_').replace(/\.xlsx$/, '.pdf'), plan.pdf);

  paso('Consultando las fotos…');
  const sel = filtros.puntos && filtros.puntos.length ? new Set(filtros.puntos) : null;
  // Solo las fotos de los meses elegidos: la foto va al mes que CIERRA, así que la toma
  // del 1 de octubre (que cierra septiembre) no entra si se pidió solo octubre.
  let lect = await traerTodo(() => {
    let q = sb.from('v_respaldo').select('*')
             .gte('periodo', mesSiguiente(desde)).lte('periodo', mesSiguiente(hasta))
             .order('periodo').order('punto').order('lectura_id').order('foto_n');
    if (filtros.grupo) q = q.contains('grupos', [filtros.grupo]);
    return q;
  });
  if (sel) lect = lect.filter(f => sel.has(f.punto_id));
  const conFoto = lect.filter(f => f.storage_path);
  const sinFotoN = new Set(lect.filter(f => !f.storage_path && !f.sin_dato).map(f => f.lectura_id)).size;

  // Mes de cierre de una toma: la del 1 de octubre cierra septiembre.
  const etqMes = m => { const d = new Date(m + 'T00:00:00Z'); return [d.getUTCFullYear(), R.MESES_N[d.getUTCMonth()]]; };
  const usados = new Set();
  let bajadas = 0, fallidas = 0;
  for (let i = 0; i < conFoto.length; i++) {
    const f = conFoto[i];
    paso(`Descargando fotos… ${i + 1} de ${conFoto.length}`);
    try {
      const { data: url } = await sb.storage.from(C.BUCKET).createSignedUrl(f.storage_path, 900);
      if (!url?.signedUrl) throw new Error('sin enlace');
      const blob = await (await fetch(url.signedUrl)).blob();
      const [anio, mesN] = etqMes(mesAnterior(String(f.periodo).slice(0, 10)));
      const carpeta = `Fotos/${anio}/${mesN}`;
      const varias = (f.variable && !/^energ[ií]a activa importada\b/i.test(f.variable)) ? '_' + R.limpio(f.variable) : '';
      const sufijo = Number(f.foto_total) > 1 ? `_foto${f.foto_n}` : '';
      let nombre = `${String(f.fecha_dia).slice(0, 10)}_${R.limpio(f.punto)}${varias}_${f.valor ?? 'sd'}${sufijo}.jpg`;
      if (usados.has(`${carpeta}/${nombre}`)) nombre = nombre.replace(/\.jpg$/, `_l${f.lectura_id}.jpg`);
      usados.add(`${carpeta}/${nombre}`);
      zip.file(`${carpeta}/${nombre}`, blob);
      bajadas++;
    } catch { fallidas++; }
  }
  paso('Comprimiendo…');
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 1 } });
  descargar(blob, `Informe_con_fotos_${desde.slice(0, 7)}_a_${hasta.slice(0, 7)}_${alcance}.zip`);
  paso('');
  toast(`Listo: informe y ${bajadas} fotos` + (fallidas ? ` (${fallidas} no se pudieron bajar)` : '') +
        (sinFotoN ? ` · ${sinFotoN} lecturas sin foto` : ''));
}

// Excel guarda lo que le den: conviene no arrastrar 12 decimales de un prorrateo.
function redondear(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '';
  return Math.round(Number(v) * 100) / 100;
}

/* ===================================================================
   VISTA · AVISOS
   =================================================================== */
async function vistaAvisos(c) {
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando…' })]);
  const selVista = el('select', { onchange: pintar }, [
    el('option', { value: 'avisos', text: 'Avisos' }),
    el('option', { value: 'observaciones', text: 'Observaciones de terreno' }),
    el('option', { value: 'informe', text: 'Informe ejecutivo' })
  ]);
  const selEstado = el('select', { onchange: pintar }, [
    el('option', { value: 'abiertos', text: 'Solo abiertos' }),
    el('option', { value: '', text: 'Todos' }),
    el('option', { value: 'resuelto', text: 'Solo resueltos' })
  ]);
  const buscar = el('input', { type: 'search', placeholder: 'Buscar punto, categoría o texto…',
    oninput: () => pintar() });
  // El grupo filtra la lista y define de qué grupo sale el PDF (para adjuntarlo a su informe).
  const selGrupo = el('select', { onchange: pintar }, [el('option', { value: '', text: 'Todos los grupos' })]);
  for (const g of [...(S.catalogo.grupos || [])].sort((a, b) => compararGrupos(a.nombre, b.nombre)))
    selGrupo.append(el('option', { value: g.nombre, text: g.nombre }));

  // Dos filas: qué ver y en qué estado; luego el grupo con su PDF al lado.
  const btnPdf = el('button', { class: 'btn primario', text: '📄 PDF',
    title: 'PDF en blanco y negro con los avisos sin resolver del grupo elegido',
    onclick: () => pdfAvisosPendientes(selGrupo.value) });
  c.append(
    el('div', { class: 'filtros-avisos' }, [selVista, selEstado]),
    el('div', { class: 'filtros-avisos grupo-pdf' }, [selGrupo, btnPdf]),
    buscar, zona);
  pintar();

  async function pintar() {
    poner(zona, el('p', { class: 'cargando', text: 'Cargando…' }));
    selEstado.hidden = selVista.value === 'observaciones';
    selGrupo.hidden = btnPdf.hidden = selVista.value === 'observaciones';
    const q = sinAcentos(buscar.value || '');

    if (selVista.value === 'observaciones') {
      const { data, error } = await sb.from('v_observaciones').select('*')
        .order('fecha_lectura', { ascending: false }).limit(1000);
      if (error) return poner(zona, el('p', { class: 'error', text: error.message }));
      const filas = (data || []).filter(o =>
        !q || sinAcentos(`${o.punto} ${gruposTexto(o)} ${o.variable} ${o.observacion}`).includes(q));
      if (!filas.length) return poner(zona, el('p', { class: 'vacio', text: 'No hay observaciones.' }));

      const listaObs = el('div', { class: 'lista-compacta' },
        filas.map(o => el('div', {
          class: 'fila-compacta',
          onclick: () => verDetalleObservacion(o)
        }, [
          el('div', { class: 'info-principal' }, [
            el('div', { class: 'fila-titulo' }, [
              el('strong', { text: o.punto }),
              el('span', { class: 'categoria-tag', text: o.variable })
            ]),
            el('p', { class: 'descripcion-corta', text: o.observacion || 'Sin texto de observación' }),
            el('span', { class: 'texto-secundario', text: `${nombrePeriodo(o.periodo)} · por ${o.tomada_por_nombre || '—'}` })
          ]),
          el('div', { class: 'info-secundaria' }, [
            o.sin_dato ? el('span', { class: 'pill warn', text: 'sin dato' }) : el('span', { class: 'num', text: num(o.valor_display) }),
            o.fotos ? el('span', { class: 'pill neutro', text: `${o.fotos} 📷` }) : null
          ].filter(Boolean))
        ]))
      );

      return poner(zona,
        el('p', { class: 'ayuda', text: `${filas.length} observación(es) escritas en terreno.` }),
        listaObs);
    }

    const { data, error } = await sb.from('v_avisos').select('*')
      .order('abierto_en', { ascending: false }).limit(1000);
    if (error) return poner(zona, el('p', { class: 'error', text: error.message }));
    let avisos = data || [];
    if (selEstado.value === 'abiertos') avisos = avisos.filter(a => a.estado !== 'resuelto');
    if (selEstado.value === 'resuelto') avisos = avisos.filter(a => a.estado === 'resuelto');
    if (selGrupo.value) avisos = avisos.filter(a => (a.grupos || []).includes(selGrupo.value));
    if (q) avisos = avisos.filter(a =>
      sinAcentos(`${a.punto} ${gruposTexto(a)} ${a.categoria} ${a.descripcion || ''}`).includes(q));

    if (selVista.value === 'informe') return informeAvisos(zona, avisos, selGrupo.value);

    if (!avisos.length) return poner(zona, el('p', { class: 'vacio', text: 'No hay avisos con este filtro.' }));

    const listaAvisos = el('div', { class: 'lista-compacta' },
      avisos.map(a => {
        const sevClase = { alta: 'bad', media: 'warn', baja: 'neutro' }[a.severidad] || 'neutro';
        const estClase = a.estado === 'resuelto' ? 'ok' : 'warn';
        const sevBorder = a.severidad === 'alta' ? ' error' : (a.severidad === 'media' ? ' alerta' : '');

        return el('div', {
          class: 'fila-compacta' + (a.estado === 'resuelto' ? ' resuelto' : sevBorder),
          onclick: () => verDetalleAviso(a, pintar)
        }, [
          el('div', { class: 'info-principal' }, [
            el('div', { class: 'fila-titulo' }, [
              el('strong', { text: `${a.punto}` }),
              // "Otro" no dice nada: en ese caso manda la descripción.
              esOtroAviso(a.categoria) ? null : el('span', { class: 'categoria-tag', text: a.categoria || 'Aviso' })
            ]),
            // Si la descripción solo repite la categoría, no se escribe dos veces.
            descripcionUtil(a) ? el('p', { class: 'descripcion-corta', text: descripcionUtil(a) }) : null,
            el('span', { class: 'texto-secundario', text:
              `${gruposTexto(a)} · ${a.estado === 'resuelto' ? 'resuelto ' + fechaCorta(a.resuelto_en) : haceDias(a)}` +
              ` · ${a.abierto_por_nombre || '—'}` })
          ]),
          el('div', { class: 'info-secundaria' }, [
            el('span', { class: 'pill ' + sevClase, text: a.severidad }),
            el('span', { class: 'pill ' + estClase, text: a.estado.replace('_', ' ') })
          ])
        ]);
      })
    );

    poner(zona,
      el('p', { class: 'ayuda', text:
        `${avisos.filter(a => a.estado !== 'resuelto').length} sin resolver de ${avisos.length} mostrados.` }),
      listaAvisos);
  }
}

const esOtroAviso = cat => /^Otro/i.test(cat || '');
const diasAbierto = a => Math.max(0, Math.floor((Date.now() - new Date(a.abierto_en)) / 86400e3));
const haceDias = a => { const d = diasAbierto(a); return d === 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`; };
const descripcionUtil = a => {
  const d = (a.descripcion || '').trim();
  if (!d) return esOtroAviso(a.categoria) ? 'Sin descripción' : '';
  return d.replace(/[.\s]+$/, '').toLowerCase() === String(a.categoria || '').toLowerCase() ? '' : d;
};

/* ---------------- PDF de avisos pendientes ----------------
   Blanco y negro, A4, para adjuntar a los informes por grupo. Lo arma el navegador
   con "Guardar como PDF" (igual que el informe de consumos). Pendiente = abierto o en
   gestión. Orden: grupo → severidad (alta primero) → antigüedad (el más viejo primero).
   El N.º es el id del aviso: sirve para referirse a él en el seguimiento. */
async function pdfAvisosPendientes(grupo = '') {
  if (!navigator.onLine) return toast('El PDF necesita señal para traer los avisos', true);
  const { data, error } = await sb.from('v_avisos').select('*').neq('estado', 'resuelto')
    .order('abierto_en').limit(2000);
  if (error) return toast(error.message, true);
  let avisos = data || [];
  if (grupo) avisos = avisos.filter(a => (a.grupos || []).includes(grupo));
  if (!avisos.length) return toast('No hay avisos pendientes' + (grupo ? ` en ${grupo}` : ''));

  const SEV = { alta: 0, media: 1, baja: 2 };
  const secciones = new Map();
  for (const a of avisos) {
    // Un punto puede estar en varios grupos: en "Todos" se lista una vez, en su primer grupo.
    const g = grupo || ((a.grupos && a.grupos.length) ? [...a.grupos].sort(compararGrupos)[0] : 'Sin grupo');
    if (!secciones.has(g)) secciones.set(g, []);
    secciones.get(g).push(a);
  }
  const filas = [];
  for (const g of [...secciones.keys()].sort(compararGrupos)) {
    const lista = secciones.get(g).sort((x, y) =>
      (SEV[x.severidad] ?? 3) - (SEV[y.severidad] ?? 3) ||
      new Date(x.abierto_en) - new Date(y.abierto_en) ||
      String(x.punto).localeCompare(String(y.punto)));
    if (!grupo) filas.push(el('tr', { class: 'grupo-av' }, [
      el('td', { colspan: '6', text: `${g} · ${lista.length} pendiente${lista.length === 1 ? '' : 's'}` })]));
    for (const a of lista) {
      const otro = esOtroAviso(a.categoria);
      // "Sin equipo instalado" + "Sin equipo instalado." no se repite dos veces.
      const repite = !otro && a.descripcion && a.categoria &&
        a.descripcion.trim().replace(/[.\s]+$/, '').toLowerCase() === a.categoria.toLowerCase();
      filas.push(el('tr', {}, [
        el('td', { class: 'num', text: '#' + a.id }),
        el('td', {}, [el('b', { text: a.punto }), a.tag ? el('br') : null, a.tag ? el('span', { class: 'tenue', text: a.tag }) : null]),
        el('td', {}, [
          otro ? null : el('b', { text: a.categoria || 'Aviso' }),
          otro || repite || !a.descripcion ? null : el('br'),
          repite ? null : el('span', { text: a.descripcion || (otro ? 'Sin descripción' : '') }),
          a.estado === 'en_gestion' ? el('span', { class: 'tenue', text: ' (en gestión)' }) : null
        ]),
        el('td', { text: a.severidad === 'alta' ? 'ALTA' : a.severidad }),
        el('td', { class: 'num', text: `${fechaCorta(a.abierto_en)}\n${diasAbierto(a)} d` }),
        el('td', { text: a.abierto_por_nombre || '—' })
      ]));
    }
  }

  const altas = avisos.filter(a => a.severidad === 'alta').length;
  const masViejo = Math.max(...avisos.map(diasAbierto));
  const titulo = grupo || 'Todos los grupos';
  const hoy = new Date();
  const hoja = el('div', { class: 'hoja hoja-informe hoja-avisos' }, [
    el('table', { class: 'cab-informe' }, [el('tbody', {}, [el('tr', {}, [
      el('td', {}, [
        el('h1', { text: 'Avisos pendientes · ' + titulo }),
        el('p', { text: `${avisos.length} sin resolver · ${altas} de severidad alta · ` +
          `${new Set(avisos.map(a => a.punto_id)).size} punto(s) · el más antiguo lleva ${masViejo} día(s) abierto` })
      ]),
      el('td', { class: 'num', html:
        `Algorta Norte<br>${esc(S.usuario.nombre)}<br>${fechaCorta(hoy.toISOString())}` })
    ])])]),
    el('table', { class: 'planilla' }, [
      el('thead', {}, [el('tr', {}, [
        el('th', { class: 'num', text: 'N.º' }), el('th', { text: 'Punto' }),
        el('th', { text: 'Aviso' }), el('th', { text: 'Sev.' }),
        el('th', { class: 'num', text: 'Abierto' }), el('th', { text: 'Reportó' })])]),
      el('tbody', {}, filas)
    ]),
    el('div', { class: 'pie-informe' }, [
      el('p', { text: 'Avisos sin resolver (abiertos o en gestión) a la fecha de emisión, ordenados por ' +
        'severidad y antigüedad. El N.º identifica el aviso en la app Volta.' })
    ])
  ]);

  // El nombre del PDF lo toma el navegador del título de la página.
  const tituloPrevio = document.title;
  document.title = `Avisos pendientes - ${titulo} - ${hoy.toISOString().slice(0, 10)}`;
  const cont = document.getElementById('impresion');
  cont.replaceChildren(hoja);
  document.body.classList.add('imprimiendo');
  const limpiar = () => {
    document.body.classList.remove('imprimiendo');
    cont.replaceChildren();
    document.title = tituloPrevio;
    window.removeEventListener('afterprint', limpiar);
  };
  window.addEventListener('afterprint', limpiar);
  setTimeout(() => window.print(), 120);
}

function verDetalleAviso(a, alGuardar) {
  const puedo = S.usuario.rol === 'admin' || S.usuario.rol === 'supervisor'
              || (a.abierto_por === S.usuario.id && a.estado !== 'resuelto');
  const sevClase = { alta: 'bad', media: 'warn', baja: 'neutro' }[a.severidad] || 'neutro';
  const estClase = a.estado === 'resuelto' ? 'ok' : 'warn';

  // Fotos sacadas junto con este aviso (hasta 3), en el orden en que se sacaron.
  const zonaFotosAviso = el('div', { class: 'fotos-aviso' });
  if (navigator.onLine) {
    (async () => {
      const { data } = await sb.from('fotos').select('id, storage_path, orden')
        .eq('aviso_id', a.id).order('orden');
      for (const f of (data || [])) {
        const { data: url } = await sb.storage.from(C.BUCKET).createSignedUrl(f.storage_path, 600);
        if (url?.signedUrl) zonaFotosAviso.append(el('img', { src: url.signedUrl, alt: `Foto ${f.orden} del aviso` }));
      }
    })().catch(() => {});
  }

  const contenido = el('div', {}, [
    el('div', { class: 'anterior', style: 'margin-bottom:12px' }, [
      el('span', { html: `<b>${esc(a.punto)}</b><br><small>${esc(esOtroAviso(a.categoria) ? 'Aviso general' : (a.categoria || 'Aviso'))}</small>` }),
      el('span', { html: `<span class="pill ${sevClase}">${esc(a.severidad)}</span> <span class="pill ${estClase}">${esc(a.estado)}</span>` })
    ]),
    el('p', { class: 'ayuda', text: `Abierto por ${a.abierto_por_nombre || '—'} el ${fechaHora(a.abierto_en)}` }),
    a.descripcion ? el('div', { class: 'card', style: 'margin:12px 0; padding:12px; font-size:14px; background:var(--ground)' }, [
      el('strong', { text: 'Descripción:' }),
      el('p', { style: 'margin:6px 0 0; white-space:pre-wrap', text: a.descripcion })
    ]) : el('p', { class: 'ayuda', text: 'Sin descripción detallada.' }),
    a.estado === 'resuelto' ? el('div', { class: 'card', style: 'margin:12px 0; padding:12px; font-size:14px; background:var(--ok-bg)' }, [
      el('strong', { text: `Resuelto por ${a.resuelto_por_nombre || '—'} · ${fechaHora(a.resuelto_en)}` }),
      a.obs_resolucion ? el('p', { style: 'margin:6px 0 0', text: a.obs_resolucion }) : null
    ]) : null,
    zonaFotosAviso,
    el('div', { class: 'fila', style: 'margin-top:16px; gap:8px; flex-wrap:wrap' }, [
      a.estado !== 'resuelto' ? el('button', { class: 'btn ok crece', text: 'Resolver aviso', onclick: () => { cerrarModal(); resolverAviso(a, alGuardar); } }) : null,
      puedo ? el('button', { class: 'btn chico', text: 'Editar', onclick: () => { cerrarModal(); editarAviso(a, alGuardar); } }) : null,
      puedo ? el('button', { class: 'btn chico peligro', text: 'Borrar', onclick: () => { cerrarModal(); borrarAviso(a, alGuardar); } }) : null
    ].filter(Boolean))
  ]);

  modal('Detalle del aviso', contenido);
}

function verDetalleObservacion(o) {
  const contenido = el('div', {}, [
    el('div', { class: 'anterior', style: 'margin-bottom:12px' }, [
      el('span', { html: `<b>${esc(o.punto)}</b><br><small>${esc(o.variable)}</small>` }),
      el('span', { html: `<b>${o.sin_dato ? 'Sin dato' : num(o.valor_display)}</b><br><small>${nombrePeriodo(o.periodo)}</small>` })
    ]),
    el('p', { class: 'ayuda', text: `Registrado por ${o.tomada_por_nombre || '—'} el ${fechaHora(o.fecha_lectura)}` }),
    o.observacion ? el('div', { class: 'card', style: 'margin:12px 0; padding:12px; font-size:14px; background:var(--ground)' }, [
      el('strong', { text: 'Observación:' }),
      el('p', { style: 'margin:6px 0 0; white-space:pre-wrap', text: o.observacion })
    ]) : null
  ]);

  modal('Observación de terreno', contenido);
}

// Lo que un jefe quiere ver de un vistazo: dónde se concentran y qué lleva
// abierto demasiado tiempo.
function informeAvisos(zona, avisos, grupo = '') {
  if (!avisos.length) return poner(zona, el('p', { class: 'vacio', text: 'No hay avisos con este filtro.' }));
  const abiertos = avisos.filter(a => a.estado !== 'resuelto');
  const dias = a => Math.floor((Date.now() - new Date(a.abierto_en)) / 86400e3);
  const viejos = abiertos.filter(a => dias(a) > 30).sort((x, y) => dias(y) - dias(x));

  const contar = (arr, clave) => {
    const m = new Map();
    for (const a of arr) m.set(a[clave] || '—', (m.get(a[clave] || '—') || 0) + 1);
    return [...m.entries()].sort((x, y) => y[1] - x[1]);
  };
  const kpi = (n, t) => el('div', { class: 'kpi' }, [el('b', { text: String(n) }), el('span', { text: t })]);

  poner(zona,
    el('div', { class: 'kpis' }, [
      kpi(abiertos.length, 'avisos abiertos'),
      kpi(abiertos.filter(a => a.severidad === 'alta').length, 'de severidad alta'),
      kpi(viejos.length, 'abiertos hace más de 30 días'),
      kpi(new Set(abiertos.map(a => a.punto_id)).size, 'puntos afectados')
    ]),

    el('h3', { text: 'Por categoría', style: 'margin-top:22px' }),
    tabla(['Categoría', 'Abiertos', 'Total'],
      contar(abiertos, 'categoria').map(([k, n]) =>
        [k, String(n), String(avisos.filter(a => (a.categoria || '—') === k).length)])),

    el('h3', { text: 'Por grupo', style: 'margin-top:22px' }),
    // un aviso cuenta en cada grupo de su punto (un punto puede estar en varios)
    tabla(['Grupo', 'Abiertos'], contar(abiertos.flatMap(a =>
      (gruposDe(a).length ? gruposDe(a) : ['Sin grupo']).map(g => ({ g }))), 'g')
      .sort((x, y) => compararGrupos(x[0], y[0])).map(([k, n]) => [k, String(n)])),

    el('h3', { text: 'Puntos con más avisos abiertos', style: 'margin-top:22px' }),
    tabla(['Punto', 'Grupos', 'Abiertos'],
      contar(abiertos, 'punto').slice(0, 15).map(([k, n]) =>
        [k, gruposTexto(abiertos.find(a => a.punto === k)), String(n)])),

    viejos.length ? el('h3', { text: 'Los que llevan más tiempo abiertos', style: 'margin-top:22px' }) : null,
    viejos.length ? tabla(['Días', 'Punto', 'Categoría', 'Severidad', 'Descripción'],
      viejos.slice(0, 20).map(a => [
        String(dias(a)), a.punto, a.categoria || '—',
        el('span', { class: 'pill ' + ({ alta: 'bad', media: 'warn', baja: 'neutro' }[a.severidad] || 'neutro'),
                     text: a.severidad }),
        a.descripcion || '—'])) : null,

    // (El botón "Imprimir" de antes mandaba una hoja en blanco: imprimía #impresion vacío.)
    el('div', { class: 'fila', style: 'margin-top:20px' }, [
      el('button', { class: 'btn', text: '📄 PDF de avisos pendientes', onclick: () => pdfAvisosPendientes(grupo) })
    ]));
}

function editarAviso(a, alGuardar) {
  const sel = el('select');
  for (const cat of S.catalogo.catalogoAvisos)
    sel.append(el('option', { value: cat.id, selected: cat.id === a.categoria_id || null, text: cat.categoria }));
  const sev = el('select');
  for (const sv of ['baja', 'media', 'alta'])
    sev.append(el('option', { value: sv, selected: sv === a.severidad || null, text: sv }));
  const txt = el('textarea', { value: a.descripcion || '' });

  modal('Editar aviso', el('div', {}, [
    el('p', { class: 'ayuda', text: `${a.punto} · abierto ${fechaCorta(a.abierto_en)} por ${a.abierto_por_nombre || '—'}` }),
    el('label', { text: 'Categoría' }, [sel]),
    el('label', { text: 'Severidad' }, [sev]),
    el('label', { text: 'Descripción' }, [txt]),
    el('button', { class: 'btn guardar grande', style: 'margin-top:14px', text: 'Guardar',
      onclick: async e => {
        e.target.disabled = true;
        const { error } = await sb.rpc('editar_aviso', {
          p_id: a.id, p_categoria_id: Number(sel.value),
          p_descripcion: txt.value.trim() || null, p_severidad: sev.value
        });
        e.target.disabled = false;
        if (error) return toast(error.message, true);
        cerrarModal(); toast('Aviso actualizado'); alGuardar && alGuardar();
      } })
  ]));
}

async function borrarAviso(a, alGuardar) {
  if (!confirm(`Borrar el aviso "${a.categoria}" de ${a.punto}? No se puede deshacer.`)) return;
  const { error } = await sb.rpc('borrar_aviso', { p_id: a.id, p_motivo: 'borrado desde Avisos' });
  if (error) return toast(error.message, true);
  toast('Aviso borrado'); alGuardar && alGuardar();
}

function resolverAviso(a, alGuardar) {
  const obs = el('textarea', { placeholder: 'Qué se hizo para resolverlo' });
  modal('Resolver aviso', el('div', {}, [
    el('p', { class: 'ayuda', text: `${a.punto} · ${a.categoria || ''}` }),
    el('label', { text: 'Observación de la solución' }, [obs]),
    el('button', { class: 'btn primario grande', text: 'Marcar como resuelto', onclick: async () => {
      const { error } = await sb.from('avisos').update({
        estado: 'resuelto', resuelto_por: S.usuario.id,
        resuelto_en: new Date().toISOString(), obs_resolucion: obs.value.trim() || null
      }).eq('id', a.id);
      if (error) return toast(error.message, true);
      cerrarModal(); toast('Aviso resuelto');
      if (alGuardar) alGuardar(); else render();
    } })
  ]));
}

/* ===================================================================
   CONFIGURACIÓN · EQUIPOS
   El equipo existe por sí solo. Se asigna a un punto, y esa asignación
   tiene fecha: por eso se puede saber dónde estuvo cada medidor.
   =================================================================== */
const ESTADO_EQUIPO = {
  en_servicio:   ['ok',     'en servicio'],
  bodega:        ['neutro', 'en bodega'],
  en_reparacion: ['warn',   'en reparación'],
  baja:          ['bad',    'dado de baja']
};

async function vistaEquipos(c) {
  const filtro = el('input', { type: 'search', placeholder: 'Buscar por TAG, marca, serie o punto…',
    oninput: e => { S.filtro = sinAcentos(e.target.value); pintar(); } });
  const selEstado = el('select', { onchange: pintar });
  selEstado.append(el('option', { value: '', text: 'Todos los estados' }));
  for (const [k, v] of Object.entries(ESTADO_EQUIPO))
    selEstado.append(el('option', { value: k, text: v[1] }));

  c.append(
    el('div', { class: 'fila entre seccion' }, [
      el('p', { class: 'ayuda crece', text: 'El inventario de aparatos. Un equipo puede estar instalado, en bodega, en reparación o dado de baja.' }),
      el('button', { class: 'btn', text: '+ Equipo nuevo', onclick: () => editarEquipo(null) })
    ]),
    el('div', { class: 'buscador fila' }, [el('div', { class: 'crece' }, [filtro]), selEstado])
  );
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando equipos…' })]);
  c.append(zona);

  let equipos = [];
  const { data, error } = await sb.from('v_equipos').select('*').order('tag', { nullsFirst: false });
  if (error) { zona.replaceChildren(el('p', { class: 'error', text: error.message })); return; }
  equipos = data;

  function pintar() {
    const f = S.filtro, est = selEstado.value;
    const lista = equipos.filter(e =>
      (!est || e.estado === est) &&
      (!f || sinAcentos(`${e.tag} ${e.marca} ${e.modelo} ${e.n_serie} ${e.punto_actual}`).includes(f)));

    const filas = lista.map(e => [
      e.tag || el('span', { class: 'pill warn', text: 'sin TAG' }),
      e.marca || '—',
      e.modelo || '—',
      e.n_serie || el('span', { class: 'pill warn', text: 'falta' }),
      e.tipo || '—',
      e.punto_actual || el('span', { class: 'pill neutro', text: 'sin instalar' }),
      el('span', { class: 'pill ' + (ESTADO_EQUIPO[e.estado]?.[0] || 'neutro'),
                   text: ESTADO_EQUIPO[e.estado]?.[1] || e.estado }),
      e.certificado
        ? el('span', { class: 'pill ' + (e.certificado_vencido ? 'bad' : 'ok'),
                       text: e.certificado_vencido ? 'vencido' : 'sí' })
        : el('span', { class: 'pill neutro', text: 'no' }),
      el('button', { class: 'btn chico', text: 'Abrir', onclick: () => editarEquipo(e) })
    ]);
    poner(zona,
      el('p', { class: 'ayuda', text:
        `${lista.length} equipos · ${equipos.filter(e => !e.punto_actual_id).length} sin instalar · ` +
        `${equipos.filter(e => e.certificado_vencido).length} con certificado vencido` }),
      tabla(['TAG', 'Marca', 'Modelo', 'Serie', 'Tipo', 'Instalado en', 'Estado', 'Cert.', ''],
            filas, { etiquetas: true }));
  }
  pintar();
}

async function editarEquipo(eq) {
  const nuevo = !eq;
  const f = {
    tag:   el('input', { value: eq?.tag || '' }),
    marca: el('input', { value: eq?.marca || '' }),
    modelo: el('input', { value: eq?.modelo || '' }),
    serie: el('input', { value: eq?.n_serie || '' }),
    desc:  el('input', { value: eq?.descripcion || '' }),
    tipo:  el('select'),
    cert:  el('input', { type: 'checkbox', checked: eq?.certificado || null }),
    ncert: el('input', { value: eq?.n_certificado || '' }),
    vence: el('input', { type: 'date', value: eq?.vence_certificado || '' })
  };
  const tipos = {};
  for (const v of S.catalogo.variables) tipos[v.punto.tipo.id] = v.punto.tipo.nombre;
  f.tipo.append(el('option', { value: '', text: '— sin tipo —' }));
  for (const [id, nombre] of Object.entries(tipos))
    f.tipo.append(el('option', { value: id, selected: eq?.tipo_equipo_id == id || null, text: nombre }));

  const cuerpo = el('div', {}, [
    el('label', { text: 'TAG' }, [f.tag]),
    el('label', { text: 'Marca' }, [f.marca]),
    el('label', { text: 'Modelo' }, [f.modelo]),
    el('label', { text: 'N° de serie' }, [f.serie]),
    el('label', { text: 'Descripción' }, [f.desc]),
    el('label', { text: 'Tipo de equipo' }, [f.tipo]),
    el('label', { class: 'fila' }, [f.cert, el('span', { text: 'Certificado' })]),
    el('label', { text: 'N° de certificado' }, [f.ncert]),
    el('label', { text: 'Vence el' }, [f.vence]),
    el('button', { class: 'btn guardar grande', style: 'margin-top:14px', text: 'Guardar', onclick: guardar })
  ]);

  // --- instalación y su historial ---
  if (!nuevo) {
    const zonaHist = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando historial…' })]);
    cuerpo.append(el('h3', { text: 'Dónde está instalado', style: 'margin-top:26px' }), zonaHist);

    const { data: hist } = await sb.from('asignaciones')
      .select('id, desde, hasta, motivo, punto:puntos(id, nombre)')
      .eq('equipo_id', eq.id).order('desde', { ascending: false });

    const selPunto = el('select');
    selPunto.append(el('option', { value: '', text: '— elegir punto —' }));
    const puntosOrdenados = [...new Map(S.catalogo.variables.map(v => [v.punto.id, v.punto])).values()]
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
    for (const p of puntosOrdenados)
      selPunto.append(el('option', { value: p.id,
        text: p.nombre + (p.equipo?.tag ? ` (hoy: ${p.equipo.tag})` : ' (sin equipo)') }));
    const fechaMov = el('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
    const motivoMov = el('input', { placeholder: 'Motivo del movimiento' });

    poner(zonaHist,
      eq.punto_actual
        ? el('div', { class: 'anterior' }, [
            el('span', { html: `Instalado en<br><b>${esc(eq.punto_actual)}</b>` }),
            el('span', { html: `desde<br><b>${fechaCorta(eq.instalado_desde)}</b>` })
          ])
        : el('p', { class: 'banda warn', text: 'Este equipo no está instalado en ningún punto.' }),
      el('label', { text: 'Instalar o mover a' }, [selPunto]),
      el('label', { text: 'Fecha del movimiento' }, [fechaMov]),
      el('label', { text: 'Motivo' }, [motivoMov]),
      el('div', { class: 'fila' }, [
        el('button', { class: 'btn', text: 'Asignar a este punto', onclick: async () => {
          if (!selPunto.value) return toast('Elige un punto', true);
          const r = await sb.rpc('asignar_equipo', {
            p_equipo_id: eq.id, p_punto_id: Number(selPunto.value),
            p_desde: fechaMov.value, p_motivo: motivoMov.value.trim() || null });
          if (r.error) return toast(r.error.message, true);
          cerrarModal(); toast('Equipo asignado');
          S.catalogo = await DB.descargarCatalogo(); render();
        } }),
        eq.punto_actual_id ? el('button', { class: 'btn peligro', text: 'Retirar', onclick: async () => {
          if (!motivoMov.value.trim()) return toast('Escribe el motivo del retiro', true);
          const r = await sb.rpc('retirar_equipo', {
            p_equipo_id: eq.id, p_hasta: fechaMov.value,
            p_estado: 'bodega', p_motivo: motivoMov.value.trim() });
          if (r.error) return toast(r.error.message, true);
          cerrarModal(); toast('Equipo retirado a bodega');
          S.catalogo = await DB.descargarCatalogo(); render();
        } }) : null
      ]),
      (hist && hist.length)
        ? el('div', {}, [
            el('h4', { text: 'Historial' }),
            tabla(['Punto', 'Desde', 'Hasta', 'Motivo'], hist.map(a => [
              a.punto?.nombre || '—',
              fechaCorta(a.desde),
              a.hasta ? fechaCorta(a.hasta) : el('span', { class: 'pill ok', text: 'instalado' }),
              a.motivo || '—'
            ]))
          ])
        : null
    );
  }

  async function guardar() {
    const datos = {
      tag: f.tag.value.trim() || null, marca: f.marca.value.trim() || null,
      modelo: f.modelo.value.trim() || null, n_serie: f.serie.value.trim() || null,
      descripcion: f.desc.value.trim() || null,
      tipo_equipo_id: f.tipo.value ? Number(f.tipo.value) : null,
      certificado: f.cert.checked,
      n_certificado: f.ncert.value.trim() || null,
      vence_certificado: f.vence.value || null
    };
    const r = nuevo
      ? await sb.from('equipos').insert(datos)
      : await sb.from('equipos').update(datos).eq('id', eq.id);
    if (r.error) return toast(r.error.message, true);
    cerrarModal(); toast('Guardado');
    S.catalogo = await DB.descargarCatalogo(); render();
  }

  if (!nuevo && S.usuario.rol !== 'colaborador') cuerpo.append(
    el('button', { class: 'btn peligro', style: 'margin-top:18px', text: 'Eliminar este equipo',
      onclick: () => eliminarCosa({
        rpc: 'eliminar_equipo', id: { p_id: eq.id }, nombre: eq.tag || 'equipo', que: 'el equipo',
        desactivar: async () => (await sb.from('equipos').update({ activo: false, estado: 'baja' }).eq('id', eq.id)).error
      }) }));
  modal(nuevo ? 'Equipo nuevo' : (eq.tag || 'Equipo'), cuerpo);
}

/* ===================================================================
   CONFIGURACIÓN · PUNTOS DE MEDICIÓN
   =================================================================== */
// "Instalaciones" se unió a Puntos de medición: un enlace viejo cae en Puntos.
function vistaPuntosSiInstalaciones() { return S.vista === 'instalaciones' ? vistaPuntos : vistaTerreno; }

/* ===================================================================
   PUNTOS DE MEDICIÓN · lista compacta + ficha en página completa
   La lista muestra solo lo necesario para encontrar un punto; el resto vive
   en la ficha, que es una página y no un popup (en el teléfono el popup
   quedaba largo y apretado, y en el PC angosto).
   Los puntos dados de baja (activo = false) no se mezclan con los activos:
   antes salían como "sin lecturas" y parecían datos perdidos.
   =================================================================== */
function etiquetaLectura(v) {
  if (/exportada/i.test(v.nombre)) return 'kWh−';
  if (/importada/i.test(v.nombre)) return 'kWh+';
  if (/^horas/i.test(v.nombre)) return 'horas';
  return UNIDAD[v.unidad_reporte] || v.unidad_reporte;
}

async function vistaPuntos(c) {
  if (S.puntoAbierto) return fichaPunto(c, S.puntoAbierto);
  c.append(
    el('div', { class: 'fila entre puntos-cab' }, [
      el('p', { class: 'ayuda crece', text: 'El lugar donde se mide. La serie histórica cuelga del punto aunque se cambie el equipo.' }),
      el('button', { class: 'btn', text: '+ Punto nuevo', onclick: () => editarPunto(null) })
    ]),
    el('div', { class: 'buscador' }, [
      el('input', { type: 'search', placeholder: 'Buscar punto, grupo, tipo o TAG…', value: S.filtro || '',
        oninput: e => { S.filtro = sinAcentos(e.target.value); pintar(); } })
    ])
  );
  const zonaChips = el('div', { class: 'filtros-terreno' });
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando puntos…' })]);
  c.append(zonaChips, zona);

  const [{ data, error }, { data: gp }] = await Promise.all([
    sb.from('v_puntos').select('*').order('nombre'),
    sb.from('v_grupos_punto').select('punto_id, grupos')
  ]);
  if (error) { zona.replaceChildren(el('p', { class: 'error', text: error.message })); return; }
  const gruposPorPunto = Object.fromEntries((gp || []).map(x => [x.punto_id, x.grupos || []]));
  for (const p of data) p.grupos = gruposPorPunto[p.id] || [];
  const varsPorPunto = {};
  for (const v of (S.catalogo?.variables || [])) (varsPorPunto[v.punto.id] = varsPorPunto[v.punto.id] || []).push(v);

  const hoy = new Date().toISOString().slice(0, 10);
  const en60 = new Date(Date.now() + 60 * 86400e3).toISOString().slice(0, 10);
  const vencido = p => p.certificado && p.vence_certificado && p.vence_certificado < hoy;
  const porVencer = p => p.certificado && p.vence_certificado && p.vence_certificado >= hoy && p.vence_certificado <= en60;
  // [texto, condición, se muestra siempre]. Los demás chips aparecen solo si hay algo.
  const FILTROS = {
    activos:  ['Activos', p => p.activo, true],
    sin:      ['Sin equipo', p => p.activo && !p.equipo_id, true],
    singrupo: ['Sin grupo', p => p.activo && !p.grupos.length, true],
    cert:     ['Certificado vencido o por vencer', p => p.activo && (vencido(p) || porVencer(p))],
    sinlect:  ['Sin nada que leer', p => p.activo && !p.n_variables],
    baja:     ['Dados de baja', p => !p.activo, true]
  };
  if (!FILTROS[S.filtroPuntos]) S.filtroPuntos = 'activos';

  function fila(p) {
    const vs = (varsPorPunto[p.id] || []).slice().sort((a, b) => b.principal - a.principal);
    const grupos = gruposDe(p);
    const lee = vs.length ? [...new Set(vs.map(etiquetaLectura))].join(' · ')
      : p.n_variables ? `${p.n_variables} lecturas` : 'nada que leer';
    const der = [];
    if (!p.activo) der.push(el('span', { class: 'pill neutro', text: 'dado de baja' }));
    else if (p.tag) der.push(el('b', { class: 'tag', text: p.tag }));
    else der.push(el('span', { class: 'pill warn', text: 'sin equipo' }));
    if (p.activo && vencido(p)) der.push(el('span', { class: 'pill bad', text: 'cert. vencido' }));
    else if (p.activo && porVencer(p)) der.push(el('span', { class: 'pill warn', text: 'cert. por vencer' }));
    return el('button', { class: 'item punto-fila' + (p.activo ? '' : ' baja'), onclick: () => editarPunto(p) }, [
      el('span', { class: 'txt' }, [
        el('span', { class: 'n' }, [el('span', { class: 'n-nom', text: p.nombre })]),
        el('span', { class: 'd', text: [p.tipo, lee,
          grupos.length > 1 ? 'también en ' + grupos.slice(1).join(', ') : null].filter(Boolean).join(' · ') })
      ]),
      el('span', { class: 'der' }, der),
      el('span', { class: 'chev', text: '›', 'aria-hidden': 'true' })
    ]);
  }

  function pintar() {
    const f = S.filtro || '';
    poner(zonaChips, Object.entries(FILTROS)
      .filter(([k, [, fn, siempre]]) => siempre || k === S.filtroPuntos || data.some(fn))
      .map(([k, [txt, fn]]) => el('button', { class: 'chip-filtro' + (S.filtroPuntos === k ? ' sel' : ''),
        text: `${txt} · ${data.filter(fn).length}`, onclick: () => { S.filtroPuntos = k; pintar(); } })));
    const lista = data.filter(p => FILTROS[S.filtroPuntos][1](p) && (!f ||
      sinAcentos(`${p.nombre} ${gruposTexto(p)} ${p.tipo || ''} ${p.tag || ''} ${p.marca || ''} ${p.n_serie || ''}`).includes(f)));
    // Ordenados como el informe: por su primer grupo. Un punto en varios grupos sale una vez.
    const porGrupo = new Map();
    for (const p of lista) {
      const g = gruposDe(p)[0] || null;
      if (!porGrupo.has(g)) porGrupo.set(g, []);
      porGrupo.get(g).push(p);
    }
    const activos = data.filter(p => p.activo);
    poner(zona,
      el('p', { class: 'ayuda', text: S.filtroPuntos === 'baja'
        ? `${lista.length} puntos dados de baja. No se piden en terreno y su historia se conserva; se pueden reactivar desde su ficha.`
        : `${lista.length} de ${activos.length} puntos activos · ${activos.filter(p => !p.equipo_id).length} sin equipo instalado` }),
      lista.length
        ? [...porGrupo.keys()].sort(compararGrupos).flatMap(g => [
            el('h3', { class: 'grupo-sitio', text: `${g || 'Sin grupo'} · ${porGrupo.get(g).length}` }),
            el('div', { class: 'lista-puntos' },
              porGrupo.get(g).sort((a, b) => a.nombre.localeCompare(b.nombre)).map(fila))
          ])
        : el('p', { class: 'vacio', text: f ? 'Ningún punto calza con la búsqueda.' : 'No hay puntos en este filtro.' })
    );
  }
  pintar();
  if (S.scrollPuntos != null) { window.scrollTo(0, S.scrollPuntos); S.scrollPuntos = null; }
}

/* ---------------- Lecturas de un punto, con preguntas simples ----------------
   En vez de "unidad del display / unidad de informe / formato / decimales", tres
   preguntas: qué se lee, cómo lo muestra el display y cuál va al informe.
   Una lectura que se desmarca no se borra (tiene historia): queda inactiva.
   Las lecturas que no calzan con un tipo estándar quedan en "Otras" y se editan
   con el formulario avanzado. */
const TIPOS_LECTURA = [
  { k: 'imp', etiqueta: 'Energía importada (kWh+)', nombre: 'Energía activa importada (kWh+)', reporte: 'kWh', energia: true,
    es: v => /importada/i.test(v.nombre) },
  { k: 'exp', etiqueta: 'Energía exportada (kWh-)', nombre: 'Energía activa exportada (kWh-)', reporte: 'kWh', energia: true,
    es: v => /exportada/i.test(v.nombre), opcionalPorDefecto: true },
  { k: 'gen', etiqueta: 'Energía generada (kWh)', nombre: 'Energía generada (kWh)', reporte: 'kWh', energia: true,
    es: v => /generada/i.test(v.nombre) },
  { k: 'hrs', etiqueta: 'Horas de marcha', nombre: 'Horas de marcha', reporte: 'Hrs', es: v => /^horas/i.test(v.nombre) },
  { k: 'kw', etiqueta: 'Potencia del momento (kW)', nombre: 'Potencia (kW)', reporte: 'kW',
    es: v => /^potencia/i.test(v.nombre), opcionalPorDefecto: true },
  { k: 'agua', etiqueta: 'Volumen de agua (m³)', nombre: 'Volumen', reporte: 'm3',
    es: v => v.nombre === 'Volumen' && v.unidad_reporte === 'm3' },
  { k: 'gas', etiqueta: 'Volumen de gas (m³)', nombre: 'Volumen gas', reporte: 'm3', es: v => /^volumen gas$/i.test(v.nombre) },
  { k: 'lt', etiqueta: 'Litros (L)', nombre: 'Volumen', reporte: 'L',
    es: v => v.nombre === 'Volumen' && v.unidad_reporte === 'L' }
];
const DISPLAY_ENERGIA = [['kWh', 'kWh'], ['MWh', 'MWh'], ['doble', 'MWh y kWh (dos campos)']];
const displayDe = v => v.formato_lectura === 'doble_mwh_kwh' ? 'doble' : (v.unidad_display === 'MWh' ? 'MWh' : 'kWh');
const displayA = d => d === 'doble' ? { unidad_display: 'MWh', formato_lectura: 'doble_mwh_kwh' }
                    : { unidad_display: d, formato_lectura: 'simple' };

function armarConfigLecturas(existentes, punto) {
  existentes = existentes || [];
  const usadas = new Set();
  const filas = TIPOS_LECTURA.map(t => {
    // Preferir la activa si hay varias que calzan.
    const cand = existentes.filter(v => !usadas.has(v.id) && t.es(v)).sort((a, b) => b.activo - a.activo);
    const ex = cand[0] || null;
    if (ex) usadas.add(ex.id);
    return {
      t, ex,
      quiere: !!(ex && ex.activo),
      display: ex ? displayDe(ex) : 'kWh',
      informe: ex ? !!ex.en_informe : !t.opcionalPorDefecto,
      opcional: ex ? !!ex.opcional : !!t.opcionalPorDefecto
    };
  });
  const otras = existentes.filter(v => !usadas.has(v.id));
  const nuevo = !existentes.length;
  // Punto nuevo: lo más común es un medidor de energía con importada.
  if (nuevo) { filas[0].quiere = true; filas[0].informe = true; }

  const zona = el('div', { class: 'config-lecturas' });
  function pintar() {
    poner(zona,
      el('p', { class: 'ayuda', text: 'Marca lo que se lee en este punto y, de eso, lo que va al informe (puede ser más de una: por ejemplo kWh+ y horas en un variador). El informe queda en kWh, m³, L u horas: si el display muestra MWh, la app convierte sola.' }),
      ...filas.map(r => {
        const chk = el('input', { type: 'checkbox', checked: r.quiere || null,
          onchange: e => { r.quiere = e.target.checked; pintar(); } });
        const extra = [];
        if (r.quiere && r.t.energia) {
          const sel = el('select', { onchange: e => { r.display = e.target.value; } });
          for (const [v, txt] of DISPLAY_ENERGIA) sel.append(el('option', { value: v, selected: r.display === v || null, text: txt }));
          extra.push(el('label', { class: 'mini', text: 'El display muestra' }, [sel]));
        }
        if (r.quiere) extra.push(el('label', { class: 'fila mini' }, [
          el('input', { type: 'checkbox', checked: r.informe || null, onchange: e => { r.informe = e.target.checked; } }),
          el('span', { text: 'Va al informe' })]));
        if (r.quiere) extra.push(el('label', { class: 'fila mini' }, [
          el('input', { type: 'checkbox', checked: r.opcional || null, onchange: e => { r.opcional = e.target.checked; } }),
          el('span', { text: 'Opcional', title: 'No cuenta como pendiente del mes' })]));
        return el('div', { class: 'tipo-lectura' + (r.quiere ? ' sel' : '') }, [
          el('label', { class: 'fila' }, [chk, el('b', { text: r.t.etiqueta }),
            r.ex && !r.ex.activo ? el('small', { class: 'tenue-b', text: ' (estaba desactivada)' }) : null]),
          extra.length ? el('div', { class: 'tipo-extra' }, extra) : null
        ]);
      }),
      (otras.length || punto) ? el('details', { class: 'plegable', open: otras.length ? '' : null }, [
        el('summary', { text: `Otras lecturas (avanzado)${otras.length ? ' · ' + otras.length : ''}` }),
        otras.length ? tabla(['Lectura', 'Display', 'Informe', ''], otras.map(x => [
          x.nombre + (x.activo ? '' : ' (inactiva)'),
          UNIDAD[x.unidad_display] || x.unidad_display, UNIDAD[x.unidad_reporte] || x.unidad_reporte,
          punto ? el('button', { class: 'btn chico', text: 'Editar',
            onclick: () => editarVariable(x, punto, () => editarPunto(punto)) }) : ''
        ])) : el('p', { class: 'ayuda', text: 'Para algo que no está en la lista (otra unidad, otro nombre).' }),
        punto ? el('button', { class: 'btn chico', style: 'margin-top:8px', text: '+ Otra lectura',
          onclick: () => editarVariable(null, punto, () => editarPunto(punto)) }) : null
      ]) : null
    );
  }
  pintar();

  return {
    nodo: zona,
    hayAlguna: () => filas.some(r => r.quiere) || otras.some(v => v.activo),
    // "Va al informe" (en_informe) lo decide la persona y puede haber varias.
    // "Principal" es interno: una por unidad, la que se muestra en la lista de terreno
    // y a la que se cuelgan fotos y avisos. Se calcula sola: la primera que va al
    // informe en cada unidad (importada antes que exportada).
    // Se aplica en un orden que respeta "una principal por unidad": primero lo que se
    // apaga o deja de ser principal, después el resto.
    async aplicar(puntoId) {
      const ops = [];
      const principalPorUnidad = {};
      for (const v of otras) if (v.activo && v.principal) principalPorUnidad[v.unidad_reporte] = true;
      for (const pasada of [true, false]) {
        for (const r of filas) {
          if (!r.quiere || r.principalFinal !== undefined && r.principalFinal) continue;
          if (pasada && !r.informe) continue;
          r.principalFinal = !principalPorUnidad[r.t.reporte];
          if (r.principalFinal) principalPorUnidad[r.t.reporte] = true;
        }
      }
      for (const r of filas) {
        const d = r.t.energia ? displayA(r.display) : { unidad_display: r.t.reporte, formato_lectura: 'simple' };
        if (!r.quiere) {
          if (r.ex && r.ex.activo) ops.push({ orden: 0, args: { ...base(r.ex), p_principal: false, p_activo: false }, informe: false });
          continue;
        }
        const args = {
          p_id: r.ex ? r.ex.id : null, p_punto_id: puntoId,
          p_nombre: r.ex ? r.ex.nombre : r.t.nombre,
          p_unidad_display: d.unidad_display, p_unidad_reporte: r.t.reporte,
          p_decimales: r.ex ? (r.ex.decimales_display ?? 0) : 0, p_formato: d.formato_lectura,
          p_principal: r.principalFinal, p_activo: true, p_opcional: r.opcional
        };
        if (r.ex) {
          const igual = r.ex.activo && r.ex.unidad_display === d.unidad_display && r.ex.formato_lectura === d.formato_lectura &&
            !!r.ex.principal === r.principalFinal && !!r.ex.opcional === r.opcional;
          if (igual) {
            if (!!r.ex.en_informe !== r.informe) ops.push({ orden: 4, soloInforme: r.ex.id, informe: r.informe });
            continue;
          }
          ops.push({ orden: r.principalFinal ? 2 : 1, args, informe: r.informe });
        } else ops.push({ orden: 3, args, informe: r.informe });
      }
      for (const o of ops.sort((a, b) => a.orden - b.orden)) {
        let id = o.soloInforme;
        if (!id) {
          const { data, error } = await sb.rpc('guardar_variable', o.args);
          if (error) throw new Error(/variables_una_principal_por_unidad/.test(error.message)
            ? 'Hay dos lecturas principales en la misma unidad: revisa las "Otras lecturas" de este punto.' : error.message);
          id = data || o.args.p_id;
        }
        if (id) {
          const { error: e2 } = await sb.from('variables').update({ en_informe: o.informe }).eq('id', id);
          if (e2) throw e2;
        }
      }
      return ops.length;
      function base(v) {
        return { p_id: v.id, p_punto_id: puntoId, p_nombre: v.nombre, p_unidad_display: v.unidad_display,
                 p_unidad_reporte: v.unidad_reporte, p_decimales: v.decimales_display ?? 0,
                 p_formato: v.formato_lectura, p_opcional: v.opcional };
      }
    }
  };
}

/* ---------------- Ficha del punto (página, no popup) ----------------
   Orden: equipo instalado (lo que más se toca en terreno), datos del punto,
   grupos y qué se lee; al final, dar de baja o eliminar. En el PC va en dos
   columnas: configuración a la izquierda, equipo a la derecha.
   Los datos, grupos y lecturas se guardan con la barra de abajo; el equipo
   tiene sus propios botones porque cada cambio queda en el historial.
   Se lee la fila completa de `puntos`: v_puntos no trae la instrucción de lectura,
   y guardar desde ahí la borraba sin aviso. */
function editarPunto(puntoLista) {
  S.vista = 'puntos';
  if (!S.puntoAbierto) {
    S.scrollPuntos = window.scrollY;
    // El botón "atrás" del teléfono o del navegador vuelve a la lista, no sale de la app.
    try { history.pushState({ fichaPunto: true }, ''); S.puntoEnHistorial = true; } catch (_) {}
  }
  S.puntoAbierto = puntoLista || { nuevo: true };
  S.fichaSucia = false;
  if (!$('#modal').hidden) cerrarModal();
  render();
  window.scrollTo(0, 0);
}
function cerrarFicha(forzar) {
  if (!forzar && S.fichaSucia && !confirm('Hay cambios sin guardar en este punto. ¿Salir igual?')) return;
  S.puntoAbierto = null; S.fichaSucia = false;
  if (S.puntoEnHistorial) { S.puntoEnHistorial = false; try { history.back(); } catch (_) {} }
  render();
}
window.addEventListener('popstate', () => {
  if (!S.puntoAbierto) return;
  if (S.fichaSucia && !confirm('Hay cambios sin guardar en este punto. ¿Salir igual?')) {
    try { history.pushState({ fichaPunto: true }, ''); } catch (_) {}
    return;
  }
  S.puntoEnHistorial = false;
  cerrarFicha(true);
});

async function fichaPunto(c, puntoLista) {
  const nuevo = !!puntoLista.nuevo;
  c.append(el('p', { class: 'cargando', text: nuevo ? 'Preparando…' : 'Cargando el punto…' }));
  const [{ data: fila }, { data: vp }, { data: tiposDb }, { data: misGrupos }, { data: vars }] = await Promise.all([
    nuevo ? Promise.resolve({ data: null }) : sb.from('puntos').select('*').eq('id', puntoLista.id).maybeSingle(),
    nuevo ? Promise.resolve({ data: null }) : sb.from('v_puntos').select('*').eq('id', puntoLista.id).maybeSingle(),
    sb.from('tipos_equipo').select('id, nombre').order('nombre'),
    nuevo ? Promise.resolve({ data: [] }) : sb.from('grupo_puntos').select('grupo_id').eq('punto_id', puntoLista.id),
    nuevo ? Promise.resolve({ data: [] }) : sb.from('variables')
      .select('id, nombre, unidad_display, unidad_reporte, decimales_display, formato_lectura, principal, activo, opcional, en_informe')
      .eq('punto_id', puntoLista.id).order('id')
  ]);
  if (!c.isConnected) return;
  const volver = el('button', { class: 'btn chico volver', text: '‹ Puntos', onclick: () => cerrarFicha() });
  if (!nuevo && !fila) {
    poner(c, el('div', { class: 'ficha-cab' }, [volver]),
      el('p', { class: 'error', text: 'No se encontró el punto, o tu cuenta no tiene acceso a él.' }));
    return;
  }
  const punto = nuevo ? null : { ...puntoLista, ...(vp || {}), ...fila };
  const cfgLecturas = armarConfigLecturas(vars || [], punto);

  const f = {
    nombre: el('input', { value: punto?.nombre || '', placeholder: 'Ej.: Agua Mar 1' }),
    tipo:   el('select'),
    // Un punto nuevo nace exigiendo foto; la excepción (combustibles) se destilda a mano.
    foto:   el('input', { type: 'checkbox', checked: (punto ? punto.foto_obligatoria : true) || null }),
    calidad: el('select'),
    instruccion: el('textarea', { rows: 2, value: punto?.instruccion_lectura || '',
      placeholder: 'Horas de marcha: menú 730 · Energía: menú 732' })
  };
  const tipos = (tiposDb && tiposDb.length) ? tiposDb
    : [...new Map(S.catalogo.variables.map(v => [v.punto.tipo.id, v.punto.tipo])).values()];
  for (const t of tipos)
    f.tipo.append(el('option', { value: t.id, selected: punto?.tipo_equipo_id == t.id || null, text: t.nombre }));
  for (const [v_, t] of [['normal', 'Normal · ~300 KB'], ['alta', 'Alta · ~500 KB']])
    f.calidad.append(el('option', { value: v_, selected: (punto?.foto_calidad || 'normal') === v_ || null, text: t }));

  // Grupos de reporte: también al crear. Un punto puede estar en varios.
  const enGrupo = new Set((misGrupos || []).map(x => x.grupo_id));
  const zonaGrupos = el('div', { class: 'grupos-check' });
  for (const g of [...S.catalogo.grupos].sort((a, b) => compararGrupos(a.nombre, b.nombre))) {
    const chk = el('input', { type: 'checkbox', checked: enGrupo.has(g.id) || null,
      onchange: e => { e.target.checked ? enGrupo.add(g.id) : enGrupo.delete(g.id); } });
    zonaGrupos.append(el('label', { class: 'fila' }, [chk, el('span', { text: g.nombre })]));
  }
  const nombresGrupos = () => [...S.catalogo.grupos].filter(g => enGrupo.has(g.id))
    .sort((a, b) => compararGrupos(a.nombre, b.nombre)).map(g => g.nombre);

  const tarjeta = (clase, titulo, ayuda, ...hijos) => el('section', { class: 'ficha-card ' + clase },
    [el('h3', { text: titulo }), ayuda ? el('p', { class: 'ayuda intro', text: ayuda }) : null, ...hijos.flat()]);

  const colCfg = el('div', { class: 'ficha-cfg' }, [
    tarjeta('', 'Datos del punto', null,
      el('div', { class: 'par' }, [
        el('label', { text: 'Nombre del punto' }, [f.nombre]),
        el('label', { text: 'Tipo de equipo que va acá' }, [f.tipo])
      ]),
      el('label', { text: 'Cómo se toma la lectura (opcional)' }, [f.instruccion,
        el('span', { class: 'ayuda', text: 'Aparece arriba al abrir el punto en terreno: de qué menú sale cada valor.' })]),
      el('div', { class: 'par' }, [
        el('label', { class: 'fila', style: 'align-self:center' }, [f.foto, el('span', { text: 'La foto es obligatoria' })]),
        el('label', { text: 'Calidad de la foto' }, [f.calidad])
      ]),
      el('p', { class: 'ayuda', style: 'margin-top:-6px', text: 'Normal alcanza para leer un display. Alta: solo para puntos de facturación o del reporte de la Ley 21.305.' })
    ),
    tarjeta('', 'Grupos de reporte', 'El punto sale en el informe de cada grupo que marques. Puede estar en varios.', zonaGrupos),
    tarjeta('', 'Qué se lee en este punto', null, cfgLecturas.nodo)
  ]);

  const estado = el('span', { class: 'estado', text: nuevo ? '' : 'Sin cambios' });
  const btnGuardar = el('button', { class: 'btn guardar', text: nuevo ? 'Crear el punto' : 'Guardar cambios', onclick: guardar });
  const barra = el('div', { class: 'ficha-barra' }, [estado,
    el('button', { class: 'btn', text: nuevo ? 'Cancelar' : 'Volver', onclick: () => cerrarFicha() }), btnGuardar]);
  const marcarSucio = () => {
    if (S.fichaSucia) return;
    S.fichaSucia = true; barra.classList.add('sucia'); estado.textContent = 'Cambios sin guardar';
  };
  colCfg.addEventListener('input', marcarSucio);
  colCfg.addEventListener('change', marcarSucio);

  async function guardarGrupos(idPunto) {
    const del = await sb.from('grupo_puntos').delete().eq('punto_id', idPunto);
    if (del.error) throw del.error;
    if (enGrupo.size) {
      const ins = await sb.from('grupo_puntos')
        .insert([...enGrupo].map(grupo_id => ({ grupo_id, punto_id: idPunto })));
      if (ins.error) throw ins.error;
    }
  }

  async function guardar() {
    const datos = {
      nombre: f.nombre.value.trim(),
      tipo_equipo_id: Number(f.tipo.value),
      foto_obligatoria: f.foto.checked,
      foto_calidad: f.calidad.value,
      instruccion_lectura: f.instruccion.value.trim() || null
    };
    if (!datos.nombre) return toast('El punto necesita un nombre', true);
    if (punto?.activo !== false && !cfgLecturas.hayAlguna())
      return toast('Marca al menos una lectura: sin lecturas el punto no aparece en terreno', true);
    if (!enGrupo.size && !confirm('El punto no está en ningún grupo: no va a salir en los informes por grupo. ¿Guardar igual?')) return;
    btnGuardar.disabled = true;
    try {
      const r = nuevo
        ? await sb.from('puntos').insert(datos).select('id').single()
        : await sb.from('puntos').update(datos).eq('id', punto.id);
      if (r.error) throw r.error;
      const idPunto = nuevo ? r.data.id : punto.id;
      await guardarGrupos(idPunto);
      await cfgLecturas.aplicar(idPunto);
      S.catalogo = await DB.descargarCatalogo();
      S.fichaSucia = false;
      const { data: fresco } = await sb.from('v_puntos').select('*').eq('id', idPunto).maybeSingle();
      toast(nuevo ? 'Punto creado. Si ya tiene medidor, instálalo en "Equipo instalado".' : 'Guardado');
      editarPunto(fresco || { id: idPunto, nombre: datos.nombre });
    } catch (err) {
      toast(err.message || String(err), true);
    } finally { btnGuardar.disabled = false; }
  }

  const cab = el('div', { class: 'ficha-cab' }, [
    volver,
    el('div', { class: 'ficha-tit' }, [
      el('h2', { text: nuevo ? 'Punto nuevo' : punto.nombre }),
      nuevo ? null : el('p', { class: 'ayuda', text:
        [punto.tipo, nombresGrupos().join(' · ') || 'sin grupo'].filter(Boolean).join(' · ') })
    ])
  ]);

  let colEq = null, colZona = null, avisoBaja = null;
  if (!nuevo) {
    const zonaEq = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando…' })]);
    colEq = tarjeta('ficha-eq', 'Equipo instalado', null, zonaEq);
    pintarEquipoDelPunto(punto, zonaEq);

    const darDeBaja = async () => {
      if (!confirm(`¿Dar de baja "${punto.nombre}"?\n\nDeja de pedirse en terreno y sale de la lista de activos. Su historia se conserva y se puede reactivar.`)) return;
      // Se apagan también sus lecturas: si no, el punto seguiría saliendo pendiente en terreno.
      const e1 = (await sb.from('variables').update({ activo: false }).eq('punto_id', punto.id).eq('activo', true)).error;
      const e2 = e1 || (await sb.from('puntos').update({ activo: false }).eq('id', punto.id)).error;
      if (e2) return toast(e2.message, true);
      S.catalogo = await DB.descargarCatalogo().catch(() => S.catalogo);
      toast('Punto dado de baja');
      cerrarFicha(true);
    };
    const reactivar = async () => {
      const { error } = await sb.from('puntos').update({ activo: true }).eq('id', punto.id);
      if (error) return toast(error.message, true);
      S.catalogo = await DB.descargarCatalogo().catch(() => S.catalogo);
      toast('Punto reactivado. Revisa qué se lee en él y guarda.');
      editarPunto({ ...punto, activo: true });
    };
    if (punto.activo === false) avisoBaja = el('div', { class: 'banda warn ficha-baja' }, [
      el('span', { text: 'Este punto está dado de baja: no se pide en terreno ni sale en la lista de activos. Su historia se conserva.' }),
      S.usuario.rol !== 'colaborador' ? el('button', { class: 'btn chico', text: 'Reactivar', onclick: reactivar }) : null
    ]);
    if (S.usuario.rol !== 'colaborador') colZona = tarjeta('ficha-zona', 'Dar de baja o eliminar',
      'Dar de baja lo saca de terreno y de los activos, pero conserva su historia. Eliminar solo funciona si el punto nunca tuvo lecturas.',
      el('div', { class: 'fila' }, [
        punto.activo === false
          ? el('button', { class: 'btn', text: 'Reactivar el punto', onclick: reactivar })
          : el('button', { class: 'btn', text: 'Dar de baja el punto', onclick: darDeBaja }),
        el('button', { class: 'btn peligro', text: 'Eliminar', onclick: () => eliminarCosa({
          rpc: 'eliminar_punto', id: { p_id: punto.id }, nombre: punto.nombre, que: 'el punto',
          alTerminar: () => cerrarFicha(true),
          desactivar: async () => {
            const e1 = (await sb.from('variables').update({ activo: false }).eq('punto_id', punto.id).eq('activo', true)).error;
            return e1 || (await sb.from('puntos').update({ activo: false }).eq('id', punto.id)).error;
          } }) })
      ]));
  }

  poner(c, cab, avisoBaja,
    el('div', { class: 'ficha-grid' + (nuevo ? ' nuevo' : '') }, [colEq, colCfg, colZona].filter(Boolean)),
    barra);
}

/* El cruce punto ↔ equipo, en un solo lugar. Tres acciones visibles:
   reemplazar (el anterior vuelve a bodega), instalar si no hay, y retirar SIN
   reemplazo eligiendo a dónde va el equipo: bodega, reparación o baja. Antes el
   retiro estaba escondido dentro de "Cambiar" y solo mandaba a bodega. */
async function pintarEquipoDelPunto(punto, zona, alCambiar) {
  const [{ data: hist }, { data: libres }, { data: actual }, { data: varsPunto }] = await Promise.all([
    sb.from('asignaciones').select('id, desde, hasta, motivo, equipo:equipos(id, tag, marca, modelo, n_serie)')
      .eq('punto_id', punto.id).order('desde', { ascending: false }),
    sb.from('v_equipos').select('id, tag, marca, modelo, tipo, tipo_equipo_id, estado')
      .is('punto_actual_id', null).eq('activo', true).order('tag'),
    sb.from('v_puntos').select('equipo_id, tag, marca, modelo, n_serie, certificado, vence_certificado, equipo_desde, tipo_equipo_id')
      .eq('id', punto.id).maybeSingle(),
    sb.from('variables').select('id, nombre, unidad_display, unidad_reporte, decimales_display, formato_lectura, principal, activo, opcional, en_informe')
      .eq('punto_id', punto.id).eq('activo', true)
  ]);
  if (!zona.isConnected) return;
  // La unidad del display es del MEDIDOR: si el nuevo muestra MWh y el viejo kWh y
  // nadie lo cambia, la lectura siguiente sale mil veces más chica y el consumo, absurdo.
  const energia = (varsPunto || []).filter(v => v.unidad_reporte === 'kWh');
  const displayActual = energia.length ? displayDe(energia[0]) : null;
  const selDisplay = el('select');
  for (const [v, txt] of DISPLAY_ENERGIA) selDisplay.append(el('option', { value: v, selected: displayActual === v || null, text: txt }));
  async function ajustarDisplay() {
    if (!energia.length || selDisplay.value === displayActual) return false;
    const d = displayA(selDisplay.value);
    for (const v of energia) {
      const { error } = await sb.rpc('guardar_variable', {
        p_id: v.id, p_punto_id: punto.id, p_nombre: v.nombre, p_unidad_display: d.unidad_display,
        p_unidad_reporte: v.unidad_reporte, p_decimales: v.decimales_display ?? 0, p_formato: d.formato_lectura,
        p_principal: v.principal, p_activo: true, p_opcional: v.opcional });
      if (error) throw error;
    }
    return true;
  }
  const a = actual || {};
  const despues = async (msg) => {
    toast(msg);
    S.catalogo = await DB.descargarCatalogo().catch(() => S.catalogo);
    pintarEquipoDelPunto(punto, zona, alCambiar);
    alCambiar && alCambiar();
  };
  // Fecha local: toISOString() da la de UTC y después de las 21:00 en Chile ya es mañana.
  const _h = new Date();
  const hoyISO = `${_h.getFullYear()}-${String(_h.getMonth() + 1).padStart(2, '0')}-${String(_h.getDate()).padStart(2, '0')}`;

  // Equipos libres: los del mismo tipo primero. Los que están en reparación no se ofrecen.
  const libresOrd = (libres || []).filter(e => e.estado !== 'en_reparacion').sort((x, y) =>
    (y.tipo_equipo_id === a.tipo_equipo_id) - (x.tipo_equipo_id === a.tipo_equipo_id) ||
    String(x.tag || '').localeCompare(String(y.tag || '')));
  const selEquipo = el('select');
  selEquipo.append(el('option', { value: '', text: '— elegir equipo en bodega —' }));
  for (const e of libresOrd)
    selEquipo.append(el('option', { value: e.id,
      text: [e.tag || 'sin TAG', e.marca, e.modelo, e.tipo].filter(Boolean).join(' · ') }));
  const fechaC = el('input', { type: 'date', value: hoyISO });
  const motivoC = el('input', { placeholder: a.equipo_id ? 'Ej.: reemplazo por daño del display' : 'Ej.: instalación inicial' });

  const panelCambiar = el('div', { class: 'panel-equipo', hidden: '' }, libresOrd.length ? [
    el('label', { text: a.equipo_id ? 'Reemplazar por' : 'Equipo a instalar' }, [selEquipo]),
    el('div', { class: 'par' }, [
      el('label', { text: 'Fecha' }, [fechaC]),
      el('label', { text: 'Motivo' }, [motivoC])
    ]),
    energia.length ? el('label', { text: '¿Cómo muestra la energía el equipo nuevo?' }, [selDisplay]) : null,
    a.equipo_id ? el('p', { class: 'ayuda', text: `${a.tag || 'El equipo actual'} vuelve a bodega. Si está dañado, mejor usa "Retirar sin reemplazo" y elige "Se da de baja".` }) : null,
    el('button', { class: 'btn guardar', text: a.equipo_id ? 'Reemplazar' : 'Instalar', onclick: async ev => {
      if (!selEquipo.value) return toast('Elige un equipo', true);
      ev.target.disabled = true;
      const r = await sb.rpc('asignar_equipo', {
        p_equipo_id: Number(selEquipo.value), p_punto_id: punto.id,
        p_desde: fechaC.value, p_motivo: motivoC.value.trim() || null });
      ev.target.disabled = false;
      if (r.error) return toast(r.error.message, true);
      let cambio = false;
      try { cambio = await ajustarDisplay(); }
      catch (err) { return toast('El equipo quedó instalado, pero no se pudo cambiar la unidad: ' + err.message, true); }
      despues((a.equipo_id ? 'Equipo reemplazado; el anterior quedó en bodega' : 'Equipo instalado') +
              (cambio ? ' · las lecturas ahora se toman en ' + DISPLAY_ENERGIA.find(x => x[0] === selDisplay.value)[1] : ''));
    } })
  ] : [
    el('p', { class: 'banda warn', text: 'No hay equipos libres en bodega.' }),
    el('p', { class: 'ayuda', text: 'Para instalar uno, primero dalo de alta en Configuración → Equipos (o retíralo del punto donde está). ' +
      (a.equipo_id ? 'Si este equipo hay que sacarlo igual, usa "Retirar sin reemplazo".' : '') })
  ]);

  const fechaR = el('input', { type: 'date', value: hoyISO });
  const motivoR = el('input', { placeholder: 'Ej.: display quemado, se llevó a revisión…' });
  const nombreRadio = 'destino-' + punto.id;
  const destinos = [
    ['bodega', 'Vuelve a bodega', 'Queda libre para instalarlo en otro punto.'],
    ['en_reparacion', 'Va a reparación', 'No se ofrece para instalar hasta que vuelva.'],
    ['baja', 'Se da de baja', 'Dañado, perdido o descartado. No se usa más.']
  ];
  const panelRetirar = el('div', { class: 'panel-equipo', hidden: '' }, [
    el('p', { class: 'ayuda', style: 'margin:0 0 10px', text: '¿Qué pasa con el equipo?' }),
    el('div', { class: 'destinos' }, destinos.map(([v, t, d], i) => el('label', { class: 'fila opcion' }, [
      el('input', { type: 'radio', name: nombreRadio, value: v, checked: i === 0 || null }),
      el('span', {}, [el('b', { text: t }), el('small', { text: d })])
    ]))),
    el('div', { class: 'par' }, [
      el('label', { text: 'Fecha del retiro' }, [fechaR]),
      el('label', { text: 'Motivo (obligatorio)' }, [motivoR])
    ]),
    el('p', { class: 'ayuda', text: 'El punto queda sin equipo y se sigue pidiendo en terreno. Mientras no tenga, márcalo como "No se pudo leer" en la toma del mes.' }),
    el('button', { class: 'btn cancelar', text: 'Retirar ' + (a.tag || 'el equipo'), onclick: async ev => {
      const est = zona.querySelector(`input[name="${nombreRadio}"]:checked`)?.value || 'bodega';
      if (!motivoR.value.trim()) return toast('Escribe el motivo del retiro', true);
      const txt = { bodega: 'y devolverlo a bodega', en_reparacion: 'y mandarlo a reparación', baja: 'y DARLO DE BAJA' }[est];
      if (!confirm(`¿Retirar ${a.tag || 'el equipo'} de "${punto.nombre}" ${txt}?\n\nEl punto queda sin equipo.`)) return;
      ev.target.disabled = true;
      const r = await sb.rpc('retirar_equipo', {
        p_equipo_id: a.equipo_id, p_hasta: fechaR.value, p_estado: est, p_motivo: motivoR.value.trim() });
      ev.target.disabled = false;
      if (r.error) return toast(r.error.message, true);
      despues({ bodega: 'Equipo retirado a bodega', en_reparacion: 'Equipo retirado a reparación', baja: 'Equipo retirado y dado de baja' }[est]);
    } })
  ]);

  const botones = [];
  const alternar = (panel, boton) => {
    const abrir = panel.hidden;
    panelCambiar.hidden = true; panelRetirar.hidden = true;
    botones.forEach(b => b.classList.remove('sel'));
    if (abrir) { panel.hidden = false; boton.classList.add('sel'); }
  };
  const bCambiar = el('button', { class: 'btn', text: a.equipo_id ? 'Reemplazar' : 'Instalar un equipo',
    onclick: () => alternar(panelCambiar, bCambiar) });
  botones.push(bCambiar);
  if (a.equipo_id) {
    const bRetirar = el('button', { class: 'btn', text: 'Retirar sin reemplazo', onclick: () => alternar(panelRetirar, bRetirar) });
    botones.push(bRetirar);
  }
  const vencido = a.certificado && a.vence_certificado && a.vence_certificado < hoyISO;

  poner(zona,
    a.equipo_id
      ? el('div', { class: 'equipo-actual' }, [
          el('div', {}, [
            el('b', { text: a.tag || 'sin TAG' }),
            el('small', { text: [a.marca, a.modelo, a.n_serie ? 'serie ' + a.n_serie : null].filter(Boolean).join(' · ') || '—' })
          ]),
          el('div', { class: 'der' }, [
            el('small', { text: 'instalado desde' }), el('b', { text: fechaCorta(a.equipo_desde) }),
            a.certificado ? el('span', { class: 'pill ' + (vencido ? 'bad' : 'ok'),
              text: vencido ? 'certificado vencido' : 'certificado al ' + fechaCorta(a.vence_certificado) }) : null
          ])
        ])
      : el('p', { class: 'banda warn', style: 'margin-top:0', text: 'Este punto no tiene equipo instalado.' }),
    el('div', { class: 'fila acciones-equipo' }, botones),
    panelCambiar,
    a.equipo_id ? panelRetirar : null,
    (hist && hist.length) ? el('details', { class: 'plegable historial-eq' }, [
      el('summary', { text: `Historial de equipos en este punto · ${hist.length}` }),
      el('ul', { class: 'lista-hist' }, hist.map(h => el('li', {}, [
        el('div', { class: 'fila entre' }, [
          el('b', { text: [h.equipo?.tag || 'sin TAG', h.equipo?.marca].filter(Boolean).join(' · ') }),
          h.hasta ? el('small', { text: `${fechaCorta(h.desde)} → ${fechaCorta(h.hasta)}` })
                  : el('span', { class: 'pill ok', text: 'instalado desde ' + fechaCorta(h.desde) })
        ]),
        h.motivo ? el('small', { class: 'tenue-b', text: h.motivo.replace(/^ · /, '') }) : null
      ])))
    ]) : null
  );
}

// Un medidor puede mostrar MWh y el informe necesita kWh: eso se declara acá,
// una vez, y el cálculo convierte solo.
const UNIDADES = ['kWh', 'MWh', 'm3', 'L', 'Hrs'];
function editarVariable(x, punto, alGuardar) {
  const nuevo = !x;
  const f = {
    nombre: el('input', { value: x?.nombre || '', placeholder: 'Energía activa exportada (kWh-)' }),
    display: el('select'), reporte: el('select'),
    dec: el('input', { type: 'number', min: '0', max: '3', value: String(x?.decimales_display ?? 0) }),
    formato: el('select'),
    principal: el('input', { type: 'checkbox', checked: (x ? x.principal : true) || null }),
    informe: el('input', { type: 'checkbox', checked: (x ? x.en_informe : true) || null }),
    opcional: el('input', { type: 'checkbox', checked: (x ? x.opcional : false) || null }),
    activo: el('input', { type: 'checkbox', checked: (x ? x.activo : true) || null })
  };
  for (const u of UNIDADES) {
    f.display.append(el('option', { value: u, selected: (x?.unidad_display || 'kWh') === u || null,
      text: UNIDAD[u] || u }));
    f.reporte.append(el('option', { value: u, selected: (x?.unidad_reporte || 'kWh') === u || null,
      text: UNIDAD[u] || u }));
  }
  for (const [v_, t] of [['simple', 'Un solo número'], ['doble_mwh_kwh', 'Dos campos: MWh y kWh']])
    f.formato.append(el('option', { value: v_, selected: (x?.formato_lectura || 'simple') === v_ || null, text: t }));

  modal(nuevo ? 'Nueva lectura del punto' : x.nombre, el('div', {}, [
    el('p', { class: 'ayuda', text: punto.nombre }),
    el('label', { text: 'Nombre de la lectura' }, [f.nombre]),
    el('label', { text: 'Unidad que muestra el display' }, [f.display]),
    el('label', { text: 'Unidad en la que se informa' }, [f.reporte]),
    el('p', { class: 'ayuda', text:
      'Si el display muestra MWh y el informe va en kWh, la app convierte sola: en terreno se ' +
      'escribe tal cual se lee en el equipo. Si cambias la unidad del display de un punto que ya tiene ' +
      'lecturas (kWh \u2194 MWh), las lecturas guardadas se convierten solas: el valor en kWh no cambia, ' +
      'solo cómo se muestra.' }),
    el('label', { text: 'Decimales del display' }, [f.dec]),
    el('label', { text: 'Formato de la lectura' }, [f.formato]),
    el('label', { class: 'fila' }, [f.informe,
      el('span', { text: 'Va al informe (puede haber varias por punto)' })]),
    el('label', { class: 'fila' }, [f.principal,
      el('span', { text: 'Es la principal de su unidad (la que se muestra en la lista de terreno)' })]),
    el('label', { class: 'fila' }, [f.opcional,
      el('span', { text: 'Opcional (se puede cargar, pero no cuenta como pendiente del mes)' })]),
    el('label', { class: 'fila' }, [f.activo,
      el('span', { text: 'Activa (se pide en terreno)' })]),
    el('button', { class: 'btn primario grande', style: 'margin-top:14px',
      text: nuevo ? 'Crear la lectura' : 'Guardar', onclick: async e => {
        if (!f.nombre.value.trim()) return toast('Ponle un nombre', true);
        e.target.disabled = true;
        const { data: idVar, error } = await sb.rpc('guardar_variable', {
          p_id: x?.id ?? null, p_punto_id: punto.id, p_nombre: f.nombre.value.trim(),
          p_unidad_display: f.display.value, p_unidad_reporte: f.reporte.value,
          p_decimales: Number(f.dec.value || 0), p_formato: f.formato.value,
          p_principal: f.principal.checked, p_activo: f.activo.checked,
          p_opcional: f.opcional.checked
        });
        e.target.disabled = false;
        if (error) {
          return toast(/variables_una_principal_por_unidad/.test(error.message)
            ? 'Ya hay otra lectura principal en esa unidad para este punto. Desmarca "principal" aquí (puede ir igual al informe), o cambia la otra.'
            : error.message, true);
        }
        const { error: e2 } = await sb.from('variables').update({ en_informe: f.informe.checked }).eq('id', idVar || x?.id);
        if (e2) return toast(e2.message, true);
        cerrarModal();
        await DB.descargarCatalogo().catch(() => {});
        S.catalogo = await DB.catalogo();
        toast('Lectura guardada');
        alGuardar && alGuardar();
      } })
  ]));
}

/* ===================================================================
   CONFIGURACIÓN · GRUPOS
   =================================================================== */
async function vistaGrupos(c) {
  c.append(el('div', { class: 'fila entre seccion' }, [
    el('p', { class: 'ayuda crece', text: 'Los grupos son la unidad de reporte: a cada uno se le envía su informe mensual.' }),
    el('button', { class: 'btn', text: '+ Grupo nuevo', onclick: () => editarGrupo(null) })
  ]));
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando grupos…' })]);
  c.append(zona);

  const [{ data: grupos, error }, { data: gp }] = await Promise.all([
    sb.from('grupos').select('*').order('orden').order('nombre'),
    sb.from('grupo_puntos').select('grupo_id, punto_id')
  ]);
  if (error) { zona.replaceChildren(el('p', { class: 'error', text: error.message })); return; }
  const cuenta = {};
  for (const x of (gp || [])) cuenta[x.grupo_id] = (cuenta[x.grupo_id] || 0) + 1;

  // Mover un grupo cambia el orden en que sale en TODOS lados: informes y Excel.
  // Por eso se edita acá y no en cada pantalla.
  async function mover(i, delta) {
    const j = i + delta;
    if (j < 0 || j >= grupos.length) return;
    const a = grupos[i], b = grupos[j];
    const { error } = await sb.from('grupos').upsert([
      { id: a.id, nombre: a.nombre, orden: j + 1 },
      { id: b.id, nombre: b.nombre, orden: i + 1 }
    ]);
    if (error) return toast(error.message, true);
    await DB.descargarCatalogo().catch(() => {});
    S.catalogo = await DB.catalogo();
    toast('Orden actualizado');
    render();
  }

  zona.replaceChildren(
    el('p', { class: 'ayuda', text:
      'El orden de esta lista es el orden en que salen los grupos en los informes y en el Excel.' }),
    tabla(
    ['#', 'Grupo', 'Qué incluye', 'Destinatario', 'Correos', 'Puntos', 'Frecuencia', ''],
    grupos.map((g, i) => [
      String(i + 1),
      g.nombre, g.descripcion || '—', g.destinatario || el('span', { class: 'pill warn', text: 'falta' }),
      (g.correos && g.correos.length) ? g.correos.join(', ') : el('span', { class: 'pill warn', text: 'faltan' }),
      cuenta[g.id] || 0, g.frecuencia,
      el('div', { class: 'fila' }, [
        el('button', { class: 'btn chico', text: '▲', title: 'Subir',
          disabled: i === 0 || null, onclick: () => mover(i, -1) }),
        el('button', { class: 'btn chico', text: '▼', title: 'Bajar',
          disabled: i === grupos.length - 1 || null, onclick: () => mover(i, 1) }),
        el('button', { class: 'btn chico', text: 'Editar', onclick: () => editarGrupo(g) })
      ])
    ]), { num: [0, 5], etiquetas: true }));
}

async function editarGrupo(g) {
  const nuevo = !g;
  const f = {
    nombre: el('input', { value: g?.nombre || '' }),
    desc:   el('input', { value: g?.descripcion || '' }),
    dest:   el('input', { value: g?.destinatario || '' }),
    correos: el('input', { value: (g?.correos || []).join(', '), placeholder: 'separados por coma' }),
    frec:   el('input', { value: g?.frecuencia || 'Mensual' }),
    notas:  el('input', { value: g?.notas || '' })
  };

  const cuerpo = el('div', {}, [
    el('label', { text: 'Nombre del grupo' }, [f.nombre]),
    el('label', { text: 'Qué incluye' }, [f.desc]),
    el('label', { text: 'Destinatario del reporte' }, [f.dest]),
    el('label', { text: 'Correos' }, [f.correos]),
    el('label', { text: 'Frecuencia' }, [f.frec]),
    el('label', { text: 'Notas' }, [f.notas]),
    el('button', { class: 'btn primario grande', style: 'margin-top:14px',
                   text: nuevo ? 'Crear grupo' : 'Guardar', onclick: guardar })
  ]);

  if (!nuevo) {
    const { data: gp } = await sb.from('grupo_puntos').select('punto_id').eq('grupo_id', g.id);
    const dentro = new Set((gp || []).map(x => x.punto_id));
    const puntos = [...new Map(S.catalogo.variables.map(v => [v.punto.id, v.punto])).values()]
      .sort((a, b) => a.nombre.localeCompare(b.nombre));

    const lista = el('div', { style: 'max-height:340px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:10px' });
    const contador = el('p', { class: 'ayuda' });
    const buscar = el('input', { type: 'search', placeholder: 'Filtrar puntos…', oninput: pintarPuntos });

    function pintarPuntos() {
      const q = sinAcentos(buscar.value);
      lista.replaceChildren();
      for (const p of puntos) {
        if (q && !sinAcentos(`${p.nombre} ${gruposTexto(p)}`).includes(q)) continue;
        const chk = el('input', { type: 'checkbox', checked: dentro.has(p.id) || null,
          onchange: e => { e.target.checked ? dentro.add(p.id) : dentro.delete(p.id); actualizar(); } });
        lista.append(el('label', { class: 'fila', style: 'margin-bottom:6px' },
          [chk, el('span', {}, [el('span', { text: p.nombre }),
            el('small', { class: 'tenue-b', text: (p.grupos || []).length ? '  · ' + gruposTexto(p) : '' })])]));
      }
      actualizar();
    }
    function actualizar() { contador.textContent = `${dentro.size} puntos en el grupo`; }

    cuerpo.append(
      el('h3', { text: 'Puntos del grupo', style: 'margin-top:26px' }),
      buscar, contador, lista,
      el('button', { class: 'btn', style: 'margin-top:12px', text: 'Guardar los puntos', onclick: async () => {
        const del = await sb.from('grupo_puntos').delete().eq('grupo_id', g.id);
        if (del.error) return toast(del.error.message, true);
        if (dentro.size) {
          const ins = await sb.from('grupo_puntos')
            .insert([...dentro].map(punto_id => ({ grupo_id: g.id, punto_id })));
          if (ins.error) return toast(ins.error.message, true);
        }
        cerrarModal(); toast('Puntos del grupo actualizados');
        // Sin esto el grupo no aparecía en Consumos e informes hasta la siguiente descarga del catálogo.
        S.catalogo = await DB.descargarCatalogo().catch(() => S.catalogo);
        render();
      } })
    );
    pintarPuntos();
  }

  async function guardar() {
    const datos = {
      nombre: f.nombre.value.trim(),
      descripcion: f.desc.value.trim() || null,
      destinatario: f.dest.value.trim() || null,
      correos: f.correos.value.split(',').map(x => x.trim()).filter(Boolean),
      frecuencia: f.frec.value.trim() || 'Mensual',
      notas: f.notas.value.trim() || null
    };
    if (!datos.nombre) return toast('El grupo necesita un nombre', true);
    const r = nuevo
      ? await sb.from('grupos').insert(datos)
      : await sb.from('grupos').update(datos).eq('id', g.id);
    if (r.error) return toast(r.error.message, true);
    cerrarModal(); toast('Guardado');
    S.catalogo = await DB.descargarCatalogo(); render();
  }

  if (!nuevo && S.usuario.rol !== 'colaborador') cuerpo.append(
    el('button', { class: 'btn peligro', style: 'margin-top:18px', text: 'Eliminar este grupo',
      onclick: () => eliminarCosa({
        rpc: 'eliminar_grupo', id: { p_id: g.id }, nombre: g.nombre, que: 'el grupo' }) }));
  modal(nuevo ? 'Grupo nuevo' : g.nombre, cuerpo);
}

/* ===================================================================
   VISTA · RESPALDO
   Cada lectura y cada foto llevan la marca de cuándo se respaldaron.
   Por eso "solo lo nuevo" es exacto y, además, verificable.
   =================================================================== */
let respaldoEnCurso = false;
async function vistaRespaldo(c) {
  c.append(el('p', { class: 'ayuda seccion', text:
    'El archivo se arma en este navegador y se descarga a tu PC. Trae una carpeta por grupo con su planilla Excel ' +
    '(la misma de Consumos e informes), el PDF del detalle mensual y las fotos por año y mes de cierre. ' +
    'Afuera queda el Excel técnico con todos los datos.' }));

  const zonaEstado = el('div', {}, [el('p', { class: 'cargando', text: 'Revisando qué falta por respaldar…' })]);
  // El avance va arriba de todo y se queda pegado al borde superior: se ve sin hacer scroll.
  // (El avance ahora vive en una barra fija de toda la app, ver paso(): se ve desde cualquier pantalla.)
  const progreso = { hidden: true, scrollIntoView() {} };
  c.append(zonaEstado);

  const [{ data: pend }, { data: hechos }] = await Promise.all([
    sb.from('v_pendiente_respaldo').select('*'),
    sb.from('respaldos').select('*').order('creado_en', { ascending: false }).limit(6)
  ]);

  const sinRespaldo = (pend || []).reduce((a, p) => a + Number(p.lecturas_sin_respaldo), 0);
  const fotosSin    = (pend || []).reduce((a, p) => a + Number(p.fotos_sin_respaldo), 0);
  const mesesSin    = (pend || []).filter(p => Number(p.lecturas_sin_respaldo) > 0);

  const hoy = new Date();
  const mesActual = primerDiaDelMes(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
  const selDesde = el('select'), selHasta = el('select');
  for (let i = 0; i < 36; i++) {
    const p = primerDiaDelMes(new Date(hoy.getFullYear(), hoy.getMonth() - i, 1));
    selDesde.append(el('option', { value: p, selected: i === 11 || null, text: nombrePeriodo(mesAnterior(p)) }));
    selHasta.append(el('option', { value: p, selected: i === 0 || null, text: nombrePeriodo(mesAnterior(p)) }));
  }

  poner(zonaEstado,
    el('div', { class: 'kpis seccion' }, [
      kpi(sinRespaldo, 'lecturas sin respaldar', sinRespaldo ? 'aviso' : ''),
      kpi(fotosSin, 'fotos sin respaldar', fotosSin ? 'aviso' : ''),
      kpi(mesesSin.length, 'meses con algo pendiente'),
      kpi((hechos || []).length ? fechaCorta(hechos[0].creado_en) : '—', 'último respaldo')
    ]),
    el('div', { class: 'grid2' }, [
      el('div', { class: 'card' }, [
        el('h4', { style: 'margin-top:0', text: 'Solo lo nuevo' }),
        el('p', { class: 'ayuda', text: sinRespaldo
          ? `${sinRespaldo} lecturas que nunca se respaldaron, de cualquier mes. Es el que vas a usar todos los meses.`
          : 'No hay nada pendiente: todo lo cargado ya está respaldado.' }),
        el('button', { class: 'btn primario', disabled: !sinRespaldo || null,
          text: 'Descargar lo nuevo', onclick: () => generar('nuevo') })
      ]),
      el('div', { class: 'card' }, [
        el('h4', { style: 'margin-top:0', text: 'El último cierre' }),
        el('p', { class: 'ayuda', text: `Todo el cierre de ${nombrePeriodo(mesAnterior(mesActual))} (la toma de ${nombrePeriodo(mesActual)}), esté respaldado o no.` }),
        el('button', { class: 'btn', text: 'Descargar el cierre', onclick: () => generar('mes', mesActual, mesActual) })
      ]),
      el('div', { class: 'card' }, [
        el('h4', { style: 'margin-top:0', text: 'Un rango' }),
        el('p', { class: 'ayuda', text: 'Meses de cierre: la foto del 1 de octubre va en septiembre.' }),
        el('div', { class: 'fila' }, [
          el('label', { class: 'crece', text: 'Desde el cierre de' }, [selDesde]),
          el('label', { class: 'crece', text: 'Hasta el cierre de' }, [selHasta])
        ]),
        el('button', { class: 'btn', text: 'Descargar el rango',
          onclick: () => generar('rango', selDesde.value, selHasta.value) })
      ]),
      el('div', { class: 'card' }, [
        el('h4', { style: 'margin-top:0', text: 'Todo' }),
        el('p', { class: 'ayuda', text: 'El histórico completo en un solo archivo. Con muchas fotos puede tardar varios minutos.' }),
        el('button', { class: 'btn', text: 'Descargar todo', onclick: () => generar('todo') })
      ])
    ]),
    mesesSin.length ? el('div', { class: 'seccion' }, [
      el('h2', { text: 'Pendiente por mes' }),
      tabla(['Cierre de', 'Lecturas', 'Sin respaldar', 'Fotos sin respaldar'],
        mesesSin.map(p => [nombrePeriodo(mesAnterior(p.periodo)), p.lecturas,
          el('span', { class: 'pill warn', text: String(p.lecturas_sin_respaldo) }),
          p.fotos_sin_respaldo]), { num: [1, 3] })
    ]) : null,
    (hechos && hechos.length) ? el('div', { class: 'seccion' }, [
      el('h2', { text: 'Últimos 6 respaldos' }),
      tabla(['Cuándo', 'Usuario', 'Tipo', 'Cierres', 'Lecturas', 'Fotos', 'Archivo'],
        hechos.map(r => [fechaHora(r.creado_en), (S.catalogo?.gente || {})[r.creado_por] || '—', r.tipo,
          r.periodo_desde ? `${nombrePeriodo(mesAnterior(r.periodo_desde))} → ${nombrePeriodo(mesAnterior(r.periodo_hasta))}` : 'todo',
          r.n_lecturas, r.n_fotos, r.archivo || '—']), { num: [4, 5] })
    ]) : null
  );

  // ---------------------------------------------------------------
  // Un respaldo corre en segundo plano: se puede cambiar de pantalla y sigue, con su barra siempre visible.
  // Solo se avisa si se intenta cerrar o recargar la app, que sí lo cortaría.
  async function generar(tipo, desde = null, hasta = null) {
    if (respaldoEnCurso) return toast('Ya hay un respaldo en curso: espera a que termine', true);
    respaldoEnCurso = true;
    const avisarSalida = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', avisarSalida);
    try { await generarRespaldo(tipo, desde, hasta); }
    finally {
      respaldoEnCurso = false;
      window.removeEventListener('beforeunload', avisarSalida);
      paso('');
    }
  }
  async function generarRespaldo(tipo, desde = null, hasta = null) {
    if (typeof JSZip === 'undefined') {
      paso('Cargando el compresor…');
      await new Promise((ok, mal) => {
        const s = document.createElement('script');
        s.src = 'jszip.js'; s.onload = ok; s.onerror = mal;
        document.head.append(s);
      }).catch(() => { paso(''); return toast('No se pudo cargar el compresor', true); });
    }
    progreso.hidden = false;
    progreso.scrollIntoView({ block: 'nearest' });
    try {
      paso('Consultando las lecturas…');
      // traerTodo pagina: PostgREST corta en 1.000 filas y un respaldo truncado
      // es peor que no tenerlo.
      const filas = await traerTodo(() => {
        let q = sb.from('v_respaldo').select('*');
        if (tipo === 'nuevo') q = q.or('respaldado_en.is.null,and(foto_id.not.is.null,foto_respaldado_en.is.null)');
        if (desde) q = q.gte('periodo', desde);
        if (hasta) q = q.lte('periodo', hasta);
        return q.order('periodo').order('punto').order('lectura_id').order('foto_n');
      });
      if (!filas.length) { paso(''); progreso.hidden = true; return toast('No hay nada que respaldar con ese criterio'); }

      const periodos = [...new Set(filas.map(f => f.periodo))].sort();
      const rangoDesde = periodos[0], rangoHasta = periodos[periodos.length - 1];

      paso('Calculando consumos…');
      const consumos = await traerTodo(() => sb.from('v_consumos').select('*')
        .gte('mes', rangoDesde).lte('mes', rangoHasta).order('mes'));

      paso('Trayendo inventario, avisos y auditoría…');
      const [inv, avs, aud, rec, mov] = await Promise.all([
        sb.from('v_puntos').select('*'),
        sb.from('avisos').select('id, descripcion, severidad, estado, abierto_en, resuelto_en, obs_resolucion, punto:puntos(nombre), categoria:catalogo_avisos(categoria)'),
        sb.from('auditoria').select('*').gte('ocurrido_en', rangoDesde).order('ocurrido_en').limit(5000),
        sb.from('v_recargas').select('*').gte('periodo', rangoDesde).lte('periodo', rangoHasta).order('fecha_hora'),
        sb.from('generador_movimientos').select('*, generador:generadores(n_equipo)').order('fecha')
      ]);

      const zip = new JSZip();
      const R = window.RESPALDO;
      // Mes de cierre de una toma: la de octubre cierra septiembre. Manda en las carpetas de
      // fotos aunque la foto se haya subido otro día (p. ej. en octubre a un registro de marzo):
      // la foto cuelga de su lectura, y la lectura sabe qué mes cierra.
      const cierreDe = periodo => mesAnterior(String(periodo).slice(0, 10));
      const etqMes = m => { const d = new Date(m + 'T00:00:00Z'); return [d.getUTCFullYear(), R.MESES_N[d.getUTCMonth()]]; };

      // Grupos en su orden; cada uno con número delante para que el explorador los ordene igual.
      const gruposZip = [...new Set(filas.map(f => f.grupo || 'Sin grupo'))].sort(compararGrupos);
      // Nombre de grupo tal cual (con paréntesis y guiones): solo se quitan acentos y lo que Windows no acepta.
      const nombreG = g => String(g).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[<>:"/\\|?*]/g, '-').trim().slice(0, 60);
      const carpetaDe = g => `${String(gruposZip.indexOf(g) + 1).padStart(2, '0')} ${nombreG(g)}`;

      // ---- por grupo: la planilla de Consumos e informes y el PDF del detalle mensual ----
      // Cubren desde enero (del año del último cierre) hasta el último mes cerrado del respaldo:
      // así cada respaldo mensual trae la planilla anual al día, como las planillas de siempre.
      const hastaC = [cierreDe(rangoHasta), ultimoMesCerrado()].sort()[0];
      const desdeC = [cierreDe(rangoDesde), hastaC.slice(0, 4) + '-01-01'].sort()[0];
      const archivosGrupo = [];
      for (const [i, g] of gruposZip.entries()) {
        if (g === 'Sin grupo') continue;
        const r = await descargarPlanilla(desdeC, hastaC, { grupo: g, devolver: true, conPdf: true,
          paso: t => paso(`Grupo ${i + 1} de ${gruposZip.length} · ${g} · ${t || ''}`) });
        if (!r) continue;
        const nXlsx = `Consumos_${desdeC.slice(0, 7)}_a_${hastaC.slice(0, 7)}_${nombreG(g)}.xlsx`;
        zip.file(`${carpetaDe(g)}/${nXlsx}`, r.blob);
        const nPdf = `Detalle_mensual_${desdeC.slice(0, 7)}_a_${hastaC.slice(0, 7)}_${nombreG(g)}.pdf`;
        if (r.pdf) zip.file(`${carpetaDe(g)}/${nPdf}`, r.pdf);
        archivosGrupo.push({ grupo: g, excel: `${carpetaDe(g)}/${nXlsx}`, pdf: r.pdf ? `${carpetaDe(g)}/${nPdf}` : null });
      }

      // ---- Casa de Fuerza: informe de generación y combustible del mismo periodo ----
      // (las tomas y fotos de los generadores ya van en las carpetas de sus grupos)
      const dirCF = `${String(gruposZip.length + 1).padStart(2, '0')} Casa de Fuerza`;
      try {
        paso('Casa de Fuerza · generación…');
        const mesesCF = listaMeses(desdeC, hastaC);
        const dCF = await datosGeneradores(mesesCF);
        const xg = await excelGeneracion({ meses: mesesCF, d: dCF, filas: filasGeneracion(dCF, mesesCF) }, { equipos: [], propiedad: '' },
          t => paso('Casa de Fuerza · ' + t), { devolver: true });
        zip.file(`${dirCF}/${xg.nombre}`, xg.blob);
        paso('Casa de Fuerza · combustible…');
        const xc = await excelCombustibleRango(desdeC, hastaC);
        zip.file(`${dirCF}/${xc.nombre}`, xc.blob);
      } catch (e) { console.warn('Casa de Fuerza en el respaldo', e); toast('El respaldo sigue, pero sin la carpeta de Casa de Fuerza: ' + (e.message || e), true); }

      // ---- Excel técnico con todos los datos (lecturas, inventario, avisos, auditoría) ----
      paso('Armando el Excel técnico…');
      const xlsx = await R.construirExcel(armarHojas(filas, consumos, inv.data || [], avs.data || [],
        aud.data || [], rec.data || [], mov.data || []));
      const nombreXlsx = `00 Datos completos_${rangoDesde.slice(0,7)}_a_${rangoHasta.slice(0,7)}.xlsx`;
      zip.file(nombreXlsx, xlsx);

      // ---- fotos: Grupo / Fotos / Año / Mes de cierre ----
      // En un respaldo "nuevo" no se repiten las fotos que ya se descargaron antes.
      const conFoto = filas.filter(f => f.storage_path && !(tipo === 'nuevo' && f.foto_respaldado_en));
      const idsFoto = [];
      const nombresUsados = new Set();
      for (let i = 0; i < conFoto.length; i++) {
        const f = conFoto[i];
        paso(`Descargando fotos… ${i + 1} de ${conFoto.length}`);
        const { data: url } = await sb.storage.from(C.BUCKET).createSignedUrl(f.storage_path, 900);
        if (!url?.signedUrl) continue;
        const blob = await (await fetch(url.signedUrl)).blob();
        const g = f.grupo || 'Sin grupo';
        const [anio, mesN] = etqMes(cierreDe(f.periodo));
        const carpeta = `${carpetaDe(g)}/Fotos/${anio}/${mesN}`;
        // El archivo lleva el nombre del PUNTO: el TAG es del medidor y el medidor se cambia.
        const varias = (f.variable && !/^energ[ií]a activa importada\b/i.test(f.variable))
          ? '_' + R.limpio(f.variable) : '';
        // Varias fotos de una lectura se numeran en el orden en que se sacaron (_foto1, _foto2…).
        const sufijo = Number(f.foto_total) > 1 ? `_foto${f.foto_n}` : '';
        let nombre = `${String(f.fecha_dia).slice(0,10)}_${R.limpio(f.punto)}${varias}_${f.valor ?? 'sd'}${sufijo}.jpg`;
        if (nombresUsados.has(`${carpeta}/${nombre}`)) nombre = nombre.replace(/\.jpg$/, `_l${f.lectura_id}.jpg`);
        nombresUsados.add(`${carpeta}/${nombre}`);
        zip.file(`${carpeta}/${nombre}`, blob);
        idsFoto.push(f.foto_id);
      }
      // ---- manifiesto ----
      const idsLectura = [...new Set(filas.map(f => f.lectura_id))];
      zip.file('manifiesto.json', JSON.stringify({
        generado_en: new Date().toISOString(), generado_por: S.usuario.nombre,
        tipo, periodo_desde: rangoDesde, periodo_hasta: rangoHasta,
        planillas_desde: desdeC, planillas_hasta: hastaC,
        lecturas: idsLectura.length, fotos: idsFoto.length,
        grupos: archivosGrupo, excel_completo: nombreXlsx,
        estructura: 'NN Grupo / Fotos / Año / MM-Mes de cierre / fecha_Punto_valor[_fotoN].jpg'
      }, null, 2));

      paso('Comprimiendo…');
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' },
        m => paso(`Comprimiendo… ${Math.round(m.percent)}%`));
      const archivo = `Respaldo_${tipo}_cierres_${cierreDe(rangoDesde).slice(0,7)}_a_${cierreDe(rangoHasta).slice(0,7)}.zip`;
      descargar(blob, archivo);

      paso('Registrando el respaldo…');
      const { error: e2 } = await sb.rpc('registrar_respaldo', {
        p_tipo: tipo, p_desde: rangoDesde, p_hasta: rangoHasta,
        p_lecturas: idsLectura, p_fotos: idsFoto,
        p_archivo: archivo, p_bytes: blob.size, p_notas: null });
      if (e2) toast('Se descargó, pero no se pudo registrar: ' + e2.message, true);

      paso('');
      progreso.hidden = true;
      toast(`Respaldo listo: ${idsLectura.length} lecturas y ${idsFoto.length} fotos`);
      if (S.vista === 'respaldo') render();   // solo si sigue en esta pantalla: no pisar otra
    } catch (e) {
      paso(''); progreso.hidden = true;
      toast('Falló el respaldo: ' + (e.message || e), true);
    }
  }

  // Texto del paso + barra: se llena con "27 de 255"; en los pasos sin cifras corre una barra indeterminada.
  function paso(t) {
    let barra = document.getElementById('progreso-global');
    if (!barra) {
      barra = el('div', { id: 'progreso-global', class: 'progreso progreso-global', role: 'status', 'aria-live': 'polite', hidden: '' });
      document.body.append(barra);
    }
    if (!t) { barra.hidden = true; barra.replaceChildren(); return; }
    barra.hidden = false;
    const m = /(\d+) de (\d+)/.exec(t);
    const pct = m && Number(m[2]) ? Math.min(100, Math.round(100 * Number(m[1]) / Number(m[2]))) : null;
    barra.replaceChildren(
      el('div', { class: 'progreso-fila' }, [el('span', { text: t }), pct != null ? el('b', { text: pct + '%' }) : null]),
      el('div', { class: 'barra-prog' + (pct == null ? ' indet' : ''), role: 'progressbar',
        'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': pct != null ? String(pct) : null },
        [el('i', { style: pct != null ? `width:${pct}%` : '' })]));
  }
}

function descargar(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nombre;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ---------- las hojas del Excel ---------- */
function armarHojas(filas, consumos, inventario, avisos, auditoria, recargas = [], movimientos = []) {
  const meses = [...new Set(consumos.map(c => c.mes))].sort();
  const nMes = m => nombrePeriodo(m).split(' ')[0];

  // 1 · con el formato de las planillas de siempre: totalizador, total del mes y variación
  const porVar = new Map();
  for (const f of filas) {
    if (!porVar.has(f.variable_id))
      porVar.set(f.variable_id, { f, lect: {}, cons: {} });
    porVar.get(f.variable_id).lect[f.periodo] = f.valor;
  }
  for (const c of consumos) {
    if (porVar.has(c.variable_id)) porVar.get(c.variable_id).cons[c.mes] = Number(c.consumo);
  }
  // Se rotula por el MES DEL CONSUMO, igual que tus planillas: la columna "Enero"
  // lleva el totalizador leído el 1 de febrero y el consumo de enero.
  const mesesC = [...new Set(consumos.map(c => c.mes))].sort();
  const sigMes = m => { const d = new Date(m + 'T00:00:00Z');
                        d.setUTCMonth(d.getUTCMonth() + 1);
                        return d.toISOString().slice(0, 10); };
  const planilla = [['TAG', 'Grupo', 'Punto', 'Variable', 'Unidad', 'Fila', ...mesesC.map(nMes)]];
  for (const { f, lect, cons } of porVar.values()) {
    planilla.push([f.tag || '', f.grupo || 'Sin grupo', f.punto, f.variable, f.unidad, 'Totalizador',
      ...mesesC.map(m => lect[sigMes(m)] ?? '')]);
    planilla.push(['', '', '', '', '', filaConsumoTxt(f.grupo),
      ...mesesC.map(m => cons[m] ?? '')]);
    planilla.push(['', '', '', '', '', 'Var. %',
      ...mesesC.map((m, i) => {
        if (i === 0) return '';
        const va = cons[mesesC[i - 1]], vb = cons[m];
        return (va && vb) ? Number(((vb - va) / va).toFixed(4)) : '';
      })]);
  }

  return [
    { nombre: 'Formato planilla', filas: planilla },
    { nombre: 'Lecturas', filas: [
      ['ID','Periodo','Fecha de lectura','Fecha estimada','Grupo','Punto','TAG','Variable','Unidad',
       'Valor','Sin dato','Reinicio','Consumo declarado','Estado','Origen','Tomada por','Validada por',
       'Observación','Obs. validación','Fotos'],
      // una fila por lectura (la vista trae una por foto)
      ...[...new Map(filas.map(f => [f.lectura_id, f])).values()].map(f => [f.lectura_id, f.periodo, String(f.fecha_lectura).slice(0,19).replace('T',' '),
        f.fecha_estimada ? 'sí' : 'no', f.grupo || '', f.punto, f.tag || '', f.variable, f.unidad,
        f.valor === null ? '' : Number(f.valor), f.sin_dato ? 'sí' : 'no',
        f.es_reset ? (f.tipo_reset || 'sí') : 'no',
        f.consumo_manual === null ? '' : Number(f.consumo_manual),
        f.estado, f.origen, f.tomada_por || '', f.validada_por || '',
        f.observacion || '', f.obs_validacion || '', Number(f.foto_total) || 0])
    ]},
    { nombre: 'Consumos', filas: [
      ['Mes','Grupo','Punto','TAG','Variable','Unidad','Consumo','Días','Método','Estado'],
      ...consumos.map(c => [c.mes, c.grupo || '', c.punto, c.tag || '', c.variable,
        c.unidad_reporte, Number(c.consumo), c.dias_asignados, c.metodo,
        c.completo ? 'cerrado' : 'provisional'])
    ]},
    { nombre: 'Inventario', filas: [
      ['Punto','Tipo','TAG','Marca','Modelo','Serie','Certificado','Vence','Variables','Equipos históricos'],
      ...inventario.map(p => [p.nombre, p.tipo, p.tag || '', p.marca || '',
        p.modelo || '', p.n_serie || '', p.certificado ? 'sí' : 'no', p.vence_certificado || '',
        p.n_variables, p.n_equipos_historicos])
    ]},
    { nombre: 'Avisos', filas: [
      ['Punto','Categoría','Severidad','Estado','Abierto','Resuelto','Descripción','Solución'],
      ...avisos.map(a => [a.punto?.nombre || '',
        a.categoria?.categoria || '', a.severidad, a.estado,
        String(a.abierto_en || '').slice(0,10), String(a.resuelto_en || '').slice(0,10),
        a.descripcion || '', a.obs_resolucion || ''])
    ]},
    { nombre: 'Recargas', filas: [
      ['Fecha y hora','Generador','Litros','Combustible','Origen','Guía','Camión','Horómetro',
       'Recibió','Quién registró','Anulada','Motivo anulación','Observaciones'],
      ...recargas.map(r => [String(r.fecha_hora).slice(0,19).replace('T',' '), r.n_equipo,
        Number(r.litros), r.combustible, r.origen || '', r.guia || '', r.camion || '',
        r.horometro === null ? '' : Number(r.horometro), r.operador || '',
        r.registrado_por_nombre || '', r.anulada ? 'sí' : 'no', r.motivo_anulacion || '',
        r.observaciones || ''])
    ]},
    { nombre: 'Generadores', filas: [
      ['Fecha','Generador','Movimiento','Horómetro','kWh','Ubicación','Motivo','Observaciones'],
      ...movimientos.map(m => [String(m.fecha).slice(0,10), m.generador?.n_equipo || m.generador_id,
        m.tipo, m.horometro === null ? '' : Number(m.horometro),
        m.kwh === null ? '' : Number(m.kwh), m.ubicacion || '', m.motivo || '', m.observaciones || ''])
    ]},
    { nombre: 'Auditoría', filas: [
      ['Cuándo','Tabla','Registro','Acción','Campos','Motivo'],
      ...auditoria.map(a => [String(a.ocurrido_en).slice(0,19).replace('T',' '), a.tabla,
        a.registro_id, a.accion, (a.campos_cambiados || []).join(', '), a.motivo || ''])
    ]},
    { nombre: 'No corresponde', filas: [
      ['Punto', 'Desde', 'Hasta', 'Motivo'],
      ...(S.nc || []).map(r => [
        (S.catalogo.variables.find(v => v.punto.id === r.punto_id)?.punto.nombre) || ('Punto ' + r.punto_id),
        nombrePeriodo(r.desde), r.hasta ? nombrePeriodo(r.hasta) : 'en adelante', r.motivo])
    ]}
  ];
}

/* ===================================================================
   VISTA · USUARIOS
   =================================================================== */
/* ===================================================================
   SUGERENCIAS Y FALLAS
   Cualquiera las envía desde el ícono del globo (barra superior); solo el
   admin las lee. La sección viene preseleccionada con la pantalla de donde se tocó.
   =================================================================== */
function formSugerencia() {
  // Las secciones que esta persona realmente ve en el menú.
  const secciones = [];
  $$('#menu button[data-vista]').forEach(b => {
    if (b.closest('[hidden]') || b.hidden) return;
    const nombre = b.textContent.trim();
    if (nombre && !secciones.includes(nombre)) secciones.push(nombre);
  });
  secciones.push('General / otra cosa');
  // La sección preseleccionada es la del botón de menú de la pantalla actual.
  const btnActual = $(`#menu button[data-vista="${S.vista}"]`);
  const textoActual = btnActual ? btnActual.textContent.trim() : '';
  const coincide = secciones.includes(textoActual) ? textoActual : 'General / otra cosa';
  const selSec = el('select', {});
  for (const n of secciones) selSec.append(el('option', { value: n, selected: n === coincide || null, text: n }));

  let tipo = 'falla';
  const bFalla = el('button', { type: 'button', class: 'btn chico sel', text: 'Algo no funciona', onclick: () => marcar('falla') });
  const bMejora = el('button', { type: 'button', class: 'btn chico', text: 'Se puede mejorar', onclick: () => marcar('mejora') });
  function marcar(t) { tipo = t; bFalla.classList.toggle('sel', t === 'falla'); bMejora.classList.toggle('sel', t === 'mejora'); }

  const msg = el('textarea', { placeholder: '¿Qué pasó o qué mejorarías? Basta con una línea.', maxlength: 2000 });
  const enviar = el('button', { type: 'button', class: 'btn primario grande', text: 'Enviar', onclick: async () => {
    const texto = msg.value.trim();
    if (texto.length < 3) { msg.focus(); return toast('Escribe qué pasó', true); }
    if (!navigator.onLine) return toast('Sin señal: no se pudo enviar. Tu texto sigue aquí.', true);
    enviar.disabled = true;
    const { error } = await sb.from('sugerencias').insert({ seccion: selSec.value, tipo, mensaje: texto, version: C.VERSION || null });
    enviar.disabled = false;
    if (error) return toast('No se pudo enviar: ' + error.message, true);
    cerrarModal(); toast('Gracias, el aviso llegó');
  } });
  modal('Cuéntanos', el('div', { class: 'form-sugerencia' }, [
    el('div', { class: 'fila' }, [bFalla, bMejora]),
    el('label', { text: 'Sección' }, [selSec]),
    el('label', { text: 'Mensaje' }, [msg]),
    enviar
  ]));
  setTimeout(() => msg.focus(), 50);
}

/* ===================================================================
   ADMINISTRACIÓN · SUGERENCIAS (PC, pantalla completa)
   Lo que el equipo cuenta desde el ícono del globo. Filtros arriba,
   cifras, y cada aviso como fila con su estado cambiable en un clic.
   =================================================================== */
async function vistaSugerencias(c) {
  S.sug = S.sug || { estado: 'pendientes', tipo: '', seccion: '', buscar: '' };
  const F = S.sug;
  const zonaF = el('div'), kpis = el('div'), zona = el('div');
  c.append(zonaF, kpis, zona);
  let datos = [];
  const ESTADOS = { nueva: 'Nueva', vista: 'Vista', resuelta: 'Resuelta' };
  const buscar = el('input', { type: 'search', value: F.buscar, placeholder: 'Texto del mensaje o persona…',
    oninput: e => { F.buscar = e.target.value; clearTimeout(buscar._t); buscar._t = setTimeout(pintar, 200); } });

  async function cargar() {
    zona.replaceChildren(el('p', { class: 'cargando', text: 'Cargando…' }));
    const { data, error } = await sb.from('sugerencias').select('*, usuarios(nombre)').order('creado_en', { ascending: false }).limit(1000);
    if (error) return zona.replaceChildren(el('p', { class: 'error', text: error.message }));
    datos = data || [];
    pintarF(); pintar();
  }
  function pintarF() {
    const secciones = [...new Set(datos.map(r => r.seccion).filter(Boolean))].sort();
    zonaF.replaceChildren(el('div', { class: 'filtros-rep filtros-admin seccion' }, [
      campoF('', 'Ver', segF([['pendientes', 'Por revisar'], ['resueltas', 'Resueltas'], ['todas', 'Todas']], F.estado, k => { F.estado = k; pintarF(); pintar(); })),
      campoF('', 'Tipo', selF([['', 'Fallas y mejoras'], ['falla', 'Solo fallas'], ['mejora', 'Solo mejoras']], F.tipo, v => { F.tipo = v; pintar(); })),
      campoF('', 'Sección', selF([['', 'Todas'], ...secciones.map(s => [s, s])], F.seccion, v => { F.seccion = v; pintar(); })),
      campoF('f-buscar', 'Buscar', buscar),
      el('div', { class: 'f-acciones' }, [el('button', { class: 'btn', text: 'Marcar nuevas como vistas', onclick: async () => {
        const ids = datos.filter(r => r.estado === 'nueva').map(r => r.id);
        if (!ids.length) return toast('No hay nuevas');
        const { error } = await sb.from('sugerencias').update({ estado: 'vista' }).in('id', ids);
        if (error) toast(error.message, true); else cargar(); } })])]));
  }
  const pasa = r => (F.estado === 'todas' || (F.estado === 'pendientes' ? r.estado !== 'resuelta' : r.estado === 'resuelta')) &&
    (!F.tipo || (F.tipo === 'falla') === (r.tipo === 'falla')) && (!F.seccion || r.seccion === F.seccion) &&
    (!F.buscar || sinAcentos(`${r.mensaje} ${r.usuarios?.nombre || ''}`).includes(sinAcentos(F.buscar)));
  async function cambiar(r, estado) {
    const { error } = await sb.from('sugerencias').update({ estado }).eq('id', r.id);
    if (error) return toast(error.message, true);
    r.estado = estado; pintar();
  }
  function pintar() {
    const n = e => datos.filter(r => r.estado === e).length;
    kpis.replaceChildren(el('div', { class: 'kpis seccion kpis-cf' }, [
      kpi(n('nueva'), 'nuevas', n('nueva') ? 'aviso' : ''), kpi(n('vista'), 'vistas, sin resolver'),
      kpi(datos.filter(r => r.tipo === 'falla' && r.estado !== 'resuelta').length, 'fallas abiertas',
        datos.some(r => r.tipo === 'falla' && r.estado !== 'resuelta') ? 'alerta' : 'ok'),
      kpi(n('resuelta'), 'resueltas')]));
    const vis = datos.filter(pasa);
    if (!vis.length) return zona.replaceChildren(el('p', { class: 'vacio', text: 'No hay nada con esos filtros.' }));
    zona.replaceChildren(el('div', { class: 'tabla-caja tabla-admin' }, [el('table', {}, [
      el('thead', {}, [el('tr', {}, ['Fecha', 'Quién', 'Sección', 'Tipo', 'Mensaje', 'Versión', 'Estado', ''].map(h => el('th', { text: h })))]),
      el('tbody', {}, vis.map(r => el('tr', { class: 'sug-' + r.estado }, [
        el('td', { class: 'nowrap', text: fechaHora(r.creado_en) }),
        el('td', { class: 'nowrap', text: r.usuarios?.nombre || '—' }),
        el('td', { text: r.seccion || '—' }),
        el('td', {}, [el('span', { class: 'pill ' + (r.tipo === 'falla' ? 'bad' : 'warn'), text: r.tipo === 'falla' ? 'Falla' : 'Mejora' })]),
        el('td', { class: 'sug-msg' }, [el('span', { text: r.mensaje })]),
        el('td', { class: 'nowrap tenue-b', text: r.version || '—' }),
        el('td', {}, [segF(Object.entries(ESTADOS), r.estado, k => cambiar(r, k))]),
        el('td', { class: 'nowrap' }, [
          el('button', { class: 'btn-texto chico', text: 'Copiar', title: 'Copiar el texto', onclick: async () => {
            try { await navigator.clipboard.writeText(`[${r.tipo}] ${r.seccion}: ${r.mensaje}`); toast('Copiado'); } catch { toast('No se pudo copiar', true); } } }),
          el('button', { class: 'btn-texto chico peligro', text: 'Borrar', onclick: async () => {
            if (!confirm('¿Borrar este aviso?')) return;
            const { error } = await sb.from('sugerencias').delete().eq('id', r.id);
            if (error) toast(error.message, true); else { datos = datos.filter(x => x.id !== r.id); pintar(); } } })])])))])]));
  }
  cargar();
}

/* ===================================================================
   ADMINISTRACIÓN · USUARIOS (PC, pantalla completa)
   Una fila por persona: rol, qué puntos ve, permisos y acciones a la vista.
   Lo que más se olvida (dar acceso) se marca en rojo y tiene su propio filtro.
   =================================================================== */
const ROLES_DESC = {
  admin: 'Todo, incluido usuarios', supervisor: 'Valida, ve informes y configura sus puntos',
  colaborador: 'Toma lecturas en terreno', casa_fuerza: 'Generadores y combustible', visualizador: 'Solo mira'
};
async function vistaUsuarios(c) {
  S.usr = S.usr || { rol: '', estado: 'activos', acceso: '', buscar: '' };
  const F = S.usr;
  const zonaF = el('div'), kpis = el('div'), zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando…' })]);
  c.append(zonaF, kpis, zona);
  const [{ data, error }, { data: ug }, { data: up }] = await Promise.all([
    sb.from('usuarios').select('*').order('nombre'),
    sb.from('usuario_grupos').select('usuario_id, grupo_id'),
    sb.from('usuario_puntos').select('usuario_id, punto_id')
  ]);
  if (error) { zona.replaceChildren(el('p', { class: 'error', text: error.message })); return; }
  const usuarios = data || [];
  const nombreGrupo = Object.fromEntries((S.catalogo.grupos || []).map(g => [g.id, g.nombre]));
  const gruposDeU = id => (ug || []).filter(x => x.usuario_id === id).map(x => nombreGrupo[x.grupo_id]).filter(Boolean).sort(compararGrupos);
  const puntosDeU = id => (up || []).filter(x => x.usuario_id === id).length;
  const sinAcceso = u => u.rol !== 'admin' && !gruposDeU(u.id).length && !puntosDeU(u.id);
  const buscar = el('input', { type: 'search', value: F.buscar, placeholder: 'Nombre o correo…',
    oninput: e => { F.buscar = e.target.value; clearTimeout(buscar._t); buscar._t = setTimeout(pintar, 200); } });

  zonaF.replaceChildren(el('div', { class: 'filtros-rep filtros-admin seccion' }, [
    campoF('', 'Estado', selF([['activos', 'Activos'], ['inactivos', 'Inactivos'], ['', 'Todos']], F.estado, v => { F.estado = v; pintar(); })),
    campoF('', 'Rol', selF([['', 'Todos los roles'], ...Object.keys(ROLES_DESC).map(r => [r, r])], F.rol, v => { F.rol = v; pintar(); })),
    campoF('', 'Acceso', selF([['', 'Cualquiera'], ['sin', 'Sin acceso a puntos']], F.acceso, v => { F.acceso = v; pintar(); })),
    campoF('f-buscar', 'Buscar', buscar),
    el('div', { class: 'f-acciones' }, [el('button', { class: 'btn primario', text: '＋ Persona nueva', onclick: () => nuevoUsuario() })])]));

  const actualizar = async (u, cambio, txt) => {
    const { error } = await sb.from('usuarios').update(cambio).eq('id', u.id);
    if (error) { toast(error.message, true); return false; }
    Object.assign(u, cambio); toast(txt || 'Actualizado'); pintar(); return true;
  };
  const interruptor = (u, campo, titulo) => el('label', { class: 'switch', title: titulo }, [
    el('input', { type: 'checkbox', checked: u[campo] || null, onchange: e => actualizar(u, { [campo]: e.target.checked }, `${u.nombre}: ${titulo.toLowerCase()} ${e.target.checked ? 'sí' : 'no'}`) }),
    el('span', { class: 'switch-pista' })]);

  function pintar() {
    const activos = usuarios.filter(u => u.activo);
    const porRol = r => activos.filter(u => u.rol === r).length;
    kpis.replaceChildren(el('div', { class: 'kpis seccion kpis-cf' }, [
      kpi(activos.length, 'personas activas'),
      kpi(porRol('admin') + porRol('supervisor'), 'admin y supervisores'),
      kpi(porRol('colaborador'), 'colaboradores'),
      kpi(activos.filter(u => u.rol === 'casa_fuerza' || u.casa_fuerza).length, 'en Casa de Fuerza'),
      kpi(activos.filter(sinAcceso).length, 'sin acceso a puntos', activos.some(sinAcceso) ? 'alerta' : 'ok')]));
    const vis = usuarios.filter(u => (F.estado === '' || (F.estado === 'activos') === !!u.activo) && (!F.rol || u.rol === F.rol) &&
      (!F.acceso || sinAcceso(u)) && (!F.buscar || sinAcentos(`${u.nombre} ${u.correo}`).includes(sinAcentos(F.buscar))));
    const orden = Object.keys(ROLES_DESC);
    const grupos = orden.map(r => ({ nombre: `${r} · ${ROLES_DESC[r]}`, filas: vis.filter(u => u.rol === r).map(u => {
      const rol = selF(orden.map(x => [x, x]), u.rol, async v => {
        if (u.id === S.usuario.id && v !== 'admin' && !confirm('Te vas a quitar el rol de admin a ti mismo. ¿Seguro?')) return pintar();
        await actualizar(u, { rol: v }, `${u.nombre} ahora es ${v}`); });
      const gs = gruposDeU(u.id), np = puntosDeU(u.id);
      const acceso = u.rol === 'admin' ? el('span', { class: 'pill ok', text: 'Todo (admin)' })
        : sinAcceso(u) ? el('span', { class: 'pill bad', text: 'Sin acceso: no ve ningún punto' })
        : el('div', { class: 'chips-acceso' }, [...gs.map(g => el('span', { class: 'pill neutro', text: g })), np ? el('span', { class: 'pill acento', text: `+${np} punto(s)` }) : null]);
      return [
        el('div', { class: 'persona' }, [el('b', { text: u.nombre }), el('small', { class: 'tenue-b', text: u.correo }),
          u.id === S.usuario.id ? el('span', { class: 'pill acento', text: 'tú' }) : null]),
        rol, acceso,
        interruptor(u, 'casa_fuerza', 'Casa de Fuerza'), interruptor(u, 'ver_historico', 'Ve meses anteriores'), interruptor(u, 'activo', 'Activo'),
        el('div', { class: 'acciones-fila' }, [
          u.rol !== 'admin' ? el('button', { class: 'btn chico', text: 'Acceso…', onclick: () => editarAccesoUsuario(u) }) : null,
          el('button', { class: 'btn chico', text: 'Clave…', onclick: () => cambiarClaveUsuario(u) }),
          u.id !== S.usuario.id ? el('button', { class: 'btn-texto chico peligro', text: 'Eliminar', onclick: () => eliminarCosa({
            rpc: 'eliminar_usuario', id: { p_id: u.id }, nombre: u.nombre, que: 'al usuario', alTerminar: () => render(),
            desactivar: async () => (await sb.from('usuarios').update({ activo: false }).eq('id', u.id)).error }) }) : null])];
    }) })).filter(g => g.filas.length);
    const cab = ['Persona', 'Rol', 'Qué puntos ve', 'Casa de Fuerza', 'Meses anteriores', 'Activo', ''];
    poner(zona,
      activos.some(sinAcceso) && F.acceso !== 'sin' ? el('p', { class: 'banda warn', text:
        `${activos.filter(sinAcceso).length} persona(s) activa(s) sin grupos ni puntos: entran a la app pero no ven ningún punto. Usa "Acceso…" para asignarles grupos.` }) : null,
      grupos.length ? tablaInforme(cab, grupos, ['c-punto c-ancha', '', '', 'c-centro', 'c-centro', 'c-centro', ''])
        : el('p', { class: 'vacio', text: 'Nadie con esos filtros.' }),
      el('p', { class: 'ayuda', text: 'El rol define qué puede hacer cada persona; los grupos, qué puntos ve. El admin ve todo. ' +
        'Los supervisores siempre ven los meses anteriores. Los cambios de rol y de interruptores se guardan al instante.' }));
  }
  pintar();
}

const vistaUsuariosRefrescar = () => { if (S.vista === 'usuarios') render(); };

// Casillas de grupos (y, plegado, puntos sueltos) para dar acceso a una persona.
function selectorAcceso(gruposSel = new Set(), puntosSel = new Set()) {
  const cajaGrupos = el('div', { class: 'grupos-check' });
  for (const g of [...(S.catalogo.grupos || [])].sort((a, b) => compararGrupos(a.nombre, b.nombre))) {
    const n = new Set(S.catalogo.variables.filter(v => (v.punto.grupos || []).includes(g.nombre)).map(v => v.punto.id)).size;
    cajaGrupos.append(el('label', { class: 'fila' }, [
      el('input', { type: 'checkbox', checked: gruposSel.has(g.id) || null,
        onchange: e => { e.target.checked ? gruposSel.add(g.id) : gruposSel.delete(g.id); } }),
      el('span', { text: `${g.nombre}` }), el('small', { class: 'tenue-b', text: `${n} pts` })
    ]));
  }
  const puntos = [...new Map(S.catalogo.variables.map(v => [v.punto.id, v.punto])).values()]
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
  const lista = el('div', { class: 'lista-puntos-acceso' });
  const buscar = el('input', { type: 'search', placeholder: 'Filtrar puntos…', oninput: () => pintar() });
  const pintar = () => {
    const q = sinAcentos(buscar.value);
    poner(lista, puntos.filter(p => !q || sinAcentos(p.nombre).includes(q)).map(p =>
      el('label', { class: 'fila' }, [
        el('input', { type: 'checkbox', checked: puntosSel.has(p.id) || null,
          onchange: e => { e.target.checked ? puntosSel.add(p.id) : puntosSel.delete(p.id); } }),
        el('span', { text: p.nombre })])));
  };
  pintar();
  return el('div', {}, [
    el('h3', { class: 'sub-form', text: 'Grupos que puede ver' }),
    el('p', { class: 'ayuda', text: 'Ve todos los puntos de los grupos marcados, también los que se agreguen al grupo más adelante.' }),
    cajaGrupos,
    el('details', { class: 'plegable', open: puntosSel.size ? '' : null }, [
      el('summary', { text: `Puntos sueltos (fuera de sus grupos)${puntosSel.size ? ' · ' + puntosSel.size : ''}` }),
      el('p', { class: 'ayuda', text: 'Solo si necesita uno o dos puntos de otro grupo sin ver el grupo entero.' }),
      buscar, lista
    ])
  ]);
}

async function editarAccesoUsuario(u) {
  const [{ data: g }, { data: p }] = await Promise.all([
    sb.from('usuario_grupos').select('grupo_id').eq('usuario_id', u.id),
    sb.from('usuario_puntos').select('punto_id').eq('usuario_id', u.id)
  ]);
  const gruposSel = new Set((g || []).map(x => x.grupo_id));
  const puntosSel = new Set((p || []).map(x => x.punto_id));
  modal(`Acceso · ${u.nombre}`, el('div', { class: 'form-punto' }, [
    el('p', { class: 'ayuda', text: `${u.correo} · rol ${u.rol}` }),
    selectorAcceso(gruposSel, puntosSel),
    el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Guardar acceso', onclick: async e => {
      e.target.disabled = true;
      try {
        for (const [tabla, col, sel] of [['usuario_grupos', 'grupo_id', gruposSel], ['usuario_puntos', 'punto_id', puntosSel]]) {
          const del = await sb.from(tabla).delete().eq('usuario_id', u.id);
          if (del.error) throw del.error;
          if (sel.size) {
            const ins = await sb.from(tabla).insert([...sel].map(id => ({ usuario_id: u.id, [col]: id })));
            if (ins.error) throw ins.error;
          }
        }
        cerrarModal(); toast(`Acceso de ${u.nombre} actualizado`); render();
      } catch (err) { toast(err.message || String(err), true); }
      finally { e.target.disabled = false; }
    } })
  ]));
}

// Alta completa desde la app: cuenta, rol y grupos en un solo paso (función crear_usuario).
function nuevoUsuario() {
  const f = {
    nombre: el('input', { placeholder: 'Nombre y apellido' }),
    correo: el('input', { type: 'email', autocomplete: 'off', placeholder: 'correo@algortanorte.cl' }),
    clave: el('input', { type: 'text', autocomplete: 'off', placeholder: 'Mínimo 6 caracteres' }),
    rol: el('select'),
    cf: el('input', { type: 'checkbox' }),
    hist: el('input', { type: 'checkbox' })
  };
  const DESC = {
    colaborador: 'colaborador · toma lecturas en terreno',
    supervisor: 'supervisor · valida, ve informes y configura sus puntos',
    visualizador: 'visualizador · solo mira',
    casa_fuerza: 'casa_fuerza · generadores y recargas',
    admin: 'admin · todo, incluido usuarios'
  };
  for (const r of ['colaborador', 'supervisor', 'visualizador', 'casa_fuerza', 'admin'])
    f.rol.append(el('option', { value: r, text: DESC[r] }));
  const gruposSel = new Set(), puntosSel = new Set();
  const zonaAcceso = el('div', {}, [selectorAcceso(gruposSel, puntosSel)]);
  f.rol.addEventListener('change', () => { zonaAcceso.hidden = f.rol.value === 'admin'; });
  const err = el('p', { class: 'error', hidden: true });

  modal('Persona nueva', el('div', { class: 'form-punto' }, [
    el('label', { text: 'Nombre' }, [f.nombre]),
    el('label', { text: 'Correo' }, [f.correo]),
    el('label', { text: 'Clave inicial' }, [f.clave]),
    el('p', { class: 'ayuda', text: 'Se la entregas tú. Si el correo ya tiene cuenta en el proyecto (por la app de instrumentación), se usa esa cuenta y su clave no cambia.' }),
    el('label', { text: 'Rol' }, [f.rol]),
    el('label', { class: 'fila' }, [f.cf, el('span', { text: 'También trabaja en Casa de Fuerza' })]),
    el('label', { class: 'fila' }, [f.hist, el('span', { text: 'Puede ver meses anteriores (los supervisores siempre pueden)' })]),
    zonaAcceso,
    err,
    el('button', { class: 'btn guardar grande', style: 'margin-top:16px', text: 'Crear', onclick: async e => {
      err.hidden = true;
      const nombre = f.nombre.value.trim(), correo = f.correo.value.trim().toLowerCase();
      if (!nombre) { err.textContent = 'Falta el nombre.'; err.hidden = false; return; }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) { err.textContent = 'El correo no es válido.'; err.hidden = false; return; }
      if (f.rol.value !== 'admin' && !gruposSel.size && !puntosSel.size &&
          !confirm('No marcaste ningún grupo: la persona va a entrar pero no verá ningún punto. ¿Crear igual?')) return;
      e.target.disabled = true; e.target.textContent = 'Creando…';
      try {
        const { data, error } = await sb.functions.invoke('crear_usuario', { body: {
          nombre, correo, clave: f.clave.value, rol: f.rol.value,
          grupos: f.rol.value === 'admin' ? [] : [...gruposSel],
          puntos: f.rol.value === 'admin' ? [] : [...puntosSel],
          casa_fuerza: f.cf.checked, ver_historico: f.hist.checked } });
        if (error) {
          let msg = error.message || 'No se pudo crear.';
          try { const cuerpo = await error.context.json(); if (cuerpo?.error) msg = cuerpo.error; } catch {}
          throw new Error(msg);
        }
        if (data?.error) throw new Error(data.error);
        cerrarModal();
        toast(data?.cuenta_nueva ? `${nombre} creado. Entrégale su correo y la clave inicial.`
                                 : `${nombre} dado de alta con la cuenta que ya tenía (su clave no cambió).`);
        render();
      } catch (ex) {
        err.textContent = ex.message; err.hidden = false;
        e.target.disabled = false; e.target.textContent = 'Crear';
      }
    } })
  ]));
}

function cambiarClaveUsuario(u) {
  const clave1 = el('input', { type: 'password', minlength: 6, autocomplete: 'new-password', placeholder: 'Mínimo 6 caracteres' });
  const clave2 = el('input', { type: 'password', minlength: 6, autocomplete: 'new-password', placeholder: 'Repetir la clave' });
  const err = el('p', { class: 'error', hidden: true });
  const btn = el('button', { class: 'btn primario', type: 'submit', text: 'Cambiar clave' });
  const form = el('form', { onsubmit: async e => {
    e.preventDefault();
    err.hidden = true;
    if (clave1.value.length < 6) { err.textContent = 'La clave debe tener al menos 6 caracteres.'; err.hidden = false; return; }
    if (clave1.value !== clave2.value) { err.textContent = 'Las claves no coinciden.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = 'Cambiando…';
    try {
      const { data, error } = await sb.functions.invoke('cambiar_clave', {
        body: { usuario_id: u.id, clave_nueva: clave1.value }
      });
      if (error) {
        // El error de una edge function no siempre trae el mensaje del cuerpo; intentamos leerlo.
        let msg = error.message || 'No se pudo cambiar la clave.';
        try { const cuerpo = await error.context.json(); if (cuerpo?.error) msg = cuerpo.error; } catch {}
        throw new Error(msg);
      }
      if (data?.error) throw new Error(data.error);
      toast(`Clave de ${data?.nombre || u.nombre} actualizada.`);
      cerrarModal();
    } catch (ex) {
      err.textContent = ex.message || 'No se pudo cambiar la clave.';
      err.hidden = false;
      btn.disabled = false; btn.textContent = 'Cambiar clave';
    }
  } }, [
    el('label', { text: 'Nueva clave' }, [clave1]),
    el('label', { text: 'Repetir clave' }, [clave2]),
    err,
    el('div', { class: 'fila fin' }, [btn])
  ]);
  modal(`Cambiar clave · ${u.nombre}`, form);
}

/* ===================================================================
   VISTA · AUDITORÍA
   =================================================================== */
/* ===================================================================
   VISTA · AUDITORÍA (Configuración)
   Para responder preguntas concretas sobre un dato:
   · ¿qué pasó con esta lectura? → historial del registro, valor por valor
   · ¿qué se cambió en tal mes o en tal hora? → filtros de "cuándo" y "mes del dato"
   · ¿cuántas veces se modificó? → vista "Por registro"
   Se lee de v_auditoria, que ya trae punto, lectura y mes del dato de cada cambio.
   =================================================================== */
const AUD_QUE = {
  lecturas: 'Lectura', variables: 'Config. de lectura', puntos: 'Punto', equipos: 'Equipo',
  avisos: 'Aviso', revisiones_consumo: 'Revisión de consumo', generadores: 'Generador',
  generador_movimientos: 'Mov. de generador', recargas: 'Recarga de combustible',
  grupos: 'Grupo', usuarios: 'Usuario', periodos: 'Periodo'
};
const AUD_ACCION = { INSERT: 'Creó', UPDATE: 'Modificó', DELETE: 'Borró' };
const AUD_CAMPO = {
  valor: 'Valor', valor_display: 'Valor en display', valor_kwh: 'Valor kWh', valor_mwh: 'Valor MWh',
  estado: 'Estado', sin_dato: 'No se pudo leer', es_reset: 'Reinicio del medidor', tipo_reset: 'Tipo de reinicio',
  valor_apertura: 'Valor de apertura', observacion: 'Observación', fecha_dia: 'Fecha de toma',
  fecha_lectura: 'Fecha y hora de toma', fecha_estimada: 'Fecha estimada', periodo: 'Mes de la toma',
  consumo_manual: 'Consumo declarado', tomada_por: 'Tomada por', validada_por: 'Validada por',
  validada_en: 'Validada el', obs_validacion: 'Obs. de validación', origen: 'Origen', dispositivo: 'Dispositivo',
  nombre: 'Nombre', activo: 'Activo', principal: 'Principal', opcional: 'Opcional', en_informe: 'Va al informe',
  unidad_display: 'Unidad en display', unidad_reporte: 'Unidad de informe', decimales_display: 'Decimales',
  formato_lectura: 'Formato de lectura', tipo_acumulacion: 'Acumulación', descripcion: 'Descripción',
  severidad: 'Severidad', punto_id: 'Punto', variable_id: 'Lectura', mes: 'Mes', tipo: 'Tipo', motivo: 'Motivo',
  rol: 'Rol', correo: 'Correo', orden: 'Orden', tag: 'TAG', marca: 'Marca', modelo: 'Modelo', n_serie: 'N° serie',
  observaciones: 'Observaciones', categoria_id: 'Categoría', abierto_por: 'Abierto por', resuelto_por: 'Resuelto por',
  resuelto_en: 'Resuelto el', obs_resolucion: 'Obs. de resolución', por: 'Por', en: 'El', litros: 'Litros',
  horometro: 'Horómetro', kwh: 'kWh', fecha: 'Fecha', fecha_hora: 'Fecha y hora', ubicacion: 'Ubicación',
  potencia_nominal_kw: 'Potencia kW', n_equipo: 'Equipo', n_interno: 'N° interno', proveedor: 'Proveedor',
  instruccion_lectura: 'Instrucción de lectura', foto_obligatoria: 'Foto obligatoria', area: 'Área'
};
// Campos que cambian solos o que no dicen nada a quien revisa.
const AUD_RUIDO = new Set(['actualizado_en', 'creado_en', 'respaldado_en', 'id']);
// Un cambio que solo toca estos campos es una validación o una marca del sistema.
const AUD_VALIDACION = new Set(['estado', 'validada_en', 'validada_por', 'obs_validacion', 'respaldado_en', 'actualizado_en']);
// En un alta o una baja se muestran primero estos campos, si existen.
const AUD_CLAVE = ['valor', 'valor_display', 'sin_dato', 'consumo_manual', 'observacion', 'periodo', 'fecha_dia',
  'nombre', 'tag', 'descripcion', 'tipo', 'motivo', 'estado', 'litros', 'horometro', 'kwh', 'fecha', 'rol', 'correo'];

async function vistaAuditoria(c) {
  S.aud = S.aud || { rango: '30d', desde: '', hasta: '', que: '', accion: '', usuario: '', grupo: '',
                     mesDato: '', buscar: '', ocultarValid: true, vista: 'lista' };
  const A = S.aud;
  let filas = [], limite = 400;

  const { data: us } = await sb.from('usuarios').select('id, nombre').order('nombre');
  const nombreDe = {};
  for (const u of us || []) nombreDe[u.id] = u.nombre;
  const varPorId = new Map(S.catalogo.variables.map(v => [v.id, v]));
  const puntoPorId = new Map(S.catalogo.variables.map(v => [v.punto.id, v.punto]));

  // ---------------- filtros ----------------
  const sel = (opciones, valor, alCambiar) => {
    const s = el('select', { onchange: e => alCambiar(e.target.value) });
    for (const [v, t] of opciones) s.append(el('option', { value: v, text: t, selected: String(valor) === String(v) || null }));
    return s;
  };
  const RANGOS = [['1h', 'Última hora'], ['hoy', 'Hoy'], ['7d', 'Últimos 7 días'], ['30d', 'Últimos 30 días'],
                  ['mes', 'Este mes'], ['todo', 'Todo'], ['pers', 'Elegir fechas y horas…']];
  const inDesde = el('input', { type: 'datetime-local', value: A.desde, onchange: e => { A.desde = e.target.value; cargar(); } });
  const inHasta = el('input', { type: 'datetime-local', value: A.hasta, onchange: e => { A.hasta = e.target.value; cargar(); } });
  const zonaPers = el('div', { class: 'aud-pers' }, [
    el('label', { text: 'Desde' }, [inDesde]), el('label', { text: 'Hasta' }, [inHasta])]);
  zonaPers.hidden = A.rango !== 'pers';

  const meses = [];
  for (let i = -1; i < 24; i++) {
    const h = new Date(); const p = primerDiaDelMes(new Date(h.getFullYear(), h.getMonth() - i, 1));
    meses.push([p, nombrePeriodo(p)]);
  }
  const grupos = [...new Set(S.catalogo.variables.flatMap(v => v.punto.grupos || []))].sort(compararGrupos);

  const buscar = el('input', { type: 'search', value: A.buscar, placeholder: 'Punto, lectura, TAG, motivo, persona o N° de registro',
    oninput: e => { A.buscar = e.target.value; clearTimeout(buscar._t); buscar._t = setTimeout(pintar, 200); } });
  const chkValid = el('input', { type: 'checkbox', checked: A.ocultarValid || null,
    onchange: e => { A.ocultarValid = e.target.checked; pintar(); } });

  const segVista = el('div', { class: 'seg', role: 'group', 'aria-label': 'Cómo ver' },
    [['lista', 'Cada cambio'], ['registro', 'Por registro']].map(([k, t]) =>
      el('button', { type: 'button', class: 'seg-op' + (A.vista === k ? ' sel' : ''), 'data-v': k, text: t,
        'aria-pressed': A.vista === k ? 'true' : 'false',
        onclick: () => { A.vista = k; $$('.seg-op', segVista).forEach(b => {
          const on = b.dataset.v === k; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }); pintar(); } })));

  const barra = el('div', { class: 'aud-filtros' }, [
    el('label', { text: 'Cuándo se hizo' }, [sel(RANGOS, A.rango, v => { A.rango = v; zonaPers.hidden = v !== 'pers'; if (v !== 'pers') cargar(); })]),
    zonaPers,
    el('label', { text: 'Mes del dato' }, [sel([['', 'Cualquiera'], ...meses], A.mesDato, v => { A.mesDato = v; cargar(); })]),
    el('label', { text: 'Qué' }, [sel([['', 'Todo'], ...Object.entries(AUD_QUE)], A.que, v => { A.que = v; cargar(); })]),
    el('label', { text: 'Acción' }, [sel([['', 'Todas'], ...Object.entries(AUD_ACCION)], A.accion, v => { A.accion = v; cargar(); })]),
    el('label', { text: 'Quién' }, [sel([['', 'Todos'], ['sistema', 'Sistema / importación'], ...(us || []).map(u => [u.id, u.nombre])], A.usuario, v => { A.usuario = v; cargar(); })]),
    el('label', { text: 'Grupo' }, [sel([['', 'Todos'], ...grupos.map(g => [g, g])], A.grupo, v => { A.grupo = v; pintar(); })]),
    el('label', { class: 'aud-buscar', text: 'Buscar' }, [buscar])
  ]);
  const barra2 = el('div', { class: 'aud-barra2' }, [
    el('label', { class: 'check-linea' }, [chkValid, el('span', { text: ' Ocultar validaciones y marcas automáticas' })]),
    el('div', { class: 'aud-der' }, [
      el('span', { class: 'seg-tit', text: 'Ver' }), segVista,
      el('button', { class: 'btn chico', text: 'Limpiar filtros', onclick: () => { delete S.aud; render(); } }),
      el('button', { class: 'btn chico', text: 'Descargar CSV', onclick: () => exportar() })])
  ]);
  const resumen = el('div', { class: 'aud-kpis' });
  const zona = el('div');
  c.append(barra, barra2, resumen, zona);

  // ---------------- consulta ----------------
  function rangoFechas() {
    const ahora = new Date();
    if (A.rango === '1h') return [new Date(ahora - 3600e3), null];
    if (A.rango === 'hoy') return [new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate()), null];
    if (A.rango === '7d') return [new Date(ahora - 7 * 864e5), null];
    if (A.rango === '30d') return [new Date(ahora - 30 * 864e5), null];
    if (A.rango === 'mes') return [new Date(ahora.getFullYear(), ahora.getMonth(), 1), null];
    if (A.rango === 'pers') return [A.desde ? new Date(A.desde) : null, A.hasta ? new Date(A.hasta) : null];
    return [null, null];
  }
  async function cargar() {
    zona.replaceChildren(el('p', { class: 'cargando', text: 'Buscando cambios…' }));
    resumen.replaceChildren();
    const [d, h] = rangoFechas();
    try {
      filas = await traerTodo(() => {
        let q = sb.from('v_auditoria').select('id, ocurrido_en, usuario_id, usuario_nombre, tabla, accion, registro_id, ' +
          'campos_cambiados, datos_antes, datos_despues, motivo, variable_id, punto_id, punto_nombre, variable_nombre, ' +
          'generador, periodo_dato, etiqueta, veces_registro').order('ocurrido_en', { ascending: false }).order('id', { ascending: false });
        if (d) q = q.gte('ocurrido_en', d.toISOString());
        if (h) q = q.lte('ocurrido_en', h.toISOString());
        if (A.que) q = q.eq('tabla', A.que);
        if (A.accion) q = q.eq('accion', A.accion);
        if (A.usuario === 'sistema') q = q.is('usuario_id', null);
        else if (A.usuario) q = q.eq('usuario_id', A.usuario);
        if (A.mesDato) q = q.eq('periodo_dato', A.mesDato);
        return q;
      });
    } catch (e) { zona.replaceChildren(el('p', { class: 'error', text: e.message || String(e) })); return; }
    limite = 400;
    pintar();
  }

  // ---------------- filtros que se aplican en el navegador ----------------
  const esValidacion = a => a.accion === 'UPDATE' && (a.campos_cambiados || []).every(k => AUD_VALIDACION.has(k));
  const gruposDePunto = id => puntoPorId.get(id)?.grupos || [];
  const textoDe = a => [a.punto_nombre, a.variable_nombre, a.generador, a.etiqueta, a.motivo, a.usuario_nombre,
    a.registro_id, AUD_QUE[a.tabla], puntoPorId.get(a.punto_id)?.equipo?.tag].filter(Boolean).join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function visibles() {
    const t = sinAcentos(A.buscar.trim());
    return filas.filter(a =>
      (!A.ocultarValid || !esValidacion(a)) &&
      (!A.grupo || gruposDePunto(a.punto_id).includes(A.grupo)) &&
      (!t || textoDe(a).includes(t)));
  }

  // ---------------- piezas de presentación ----------------
  const nomCampo = k => AUD_CAMPO[k] || k.replace(/_/g, ' ');
  const esUuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(v);
  function valorTxt(k, v) {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? 'Sí' : 'No';
    if (esUuid(v)) return nombreDe[v] || 'otra persona';
    if (k === 'variable_id') { const x = varPorId.get(Number(v)); return x ? `${x.punto.nombre} · ${x.nombre}` : `#${v}`; }
    if (k === 'punto_id') return puntoPorId.get(Number(v))?.nombre || `#${v}`;
    if (k === 'periodo' || k === 'mes') return nombrePeriodo(String(v).slice(0, 10));
    if (typeof v === 'number') return num(v, Number.isInteger(v) ? 0 : 2);
    if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && /valor|kwh|mwh|litros|horometro|consumo/.test(k)) {
      const n = Number(v); return num(n, Number.isInteger(n) ? 0 : 2); }
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return fechaHora(v);
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fechaCorta(v);
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }
  const camposDe = a => a.accion === 'UPDATE'
    ? (a.campos_cambiados || []).filter(k => !AUD_RUIDO.has(k))
    : AUD_CLAVE.filter(k => (a.datos_despues || a.datos_antes || {})[k] !== undefined &&
                            (a.datos_despues || a.datos_antes)[k] !== null);
  // "Valor: 89.833 → 997.756"
  const diff = (a, k) => {
    const antes = a.datos_antes?.[k], desp = a.datos_despues?.[k];
    return el('div', { class: 'aud-diff' }, [
      el('span', { class: 'aud-campo', text: nomCampo(k) + ': ' }),
      a.accion !== 'INSERT' ? el('span', { class: 'aud-antes', text: valorTxt(k, antes) }) : null,
      a.accion === 'UPDATE' ? el('span', { class: 'aud-flecha', text: ' → ' }) : null,
      a.accion !== 'DELETE' ? el('span', { class: 'aud-desp', text: valorTxt(k, desp) }) : null]);
  };
  const resumenCambio = (a, max = 3) => {
    const ks = camposDe(a);
    if (!ks.length) return el('span', { class: 'ayuda', text: a.accion === 'UPDATE' ? 'solo campos internos' : '—' });
    const prior = [...ks].sort((x, y) => (AUD_CLAVE.indexOf(x) + 1 || 99) - (AUD_CLAVE.indexOf(y) + 1 || 99));
    return el('div', { class: 'aud-diffs' }, [...prior.slice(0, max).map(k => diff(a, k)),
      prior.length > max ? el('span', { class: 'ayuda', text: `+${prior.length - max} campo(s) más` }) : null]);
  };
  const queTxt = a => AUD_QUE[a.tabla] || a.tabla;
  const registroTxt = a => a.punto_nombre || a.generador || a.etiqueta || `#${a.registro_id}`;
  const lecturaTxt = a => a.variable_nombre || (a.tabla === 'generador_movimientos' || a.tabla === 'recargas' ? queTxt(a) : '');
  const pillAccion = a => el('span', { class: 'pill ' + ({ INSERT: 'ok', UPDATE: 'warn', DELETE: 'bad' }[a.accion] || ''),
    text: AUD_ACCION[a.accion] || a.accion });
  const quien = a => a.usuario_nombre || (a.usuario_id ? 'otra persona' : 'Sistema');
  const botonVeces = a => el('button', { class: 'aud-veces' + (a.veces_registro > 2 ? ' muchas' : ''), type: 'button',
    title: 'Ver todo el historial de este registro', text: `${a.veces_registro}×`,
    onclick: e => { e.stopPropagation(); historialRegistro(a); } });

  // ---------------- pintar ----------------
  function pintar() {
    const vis = visibles();
    const regs = new Set(vis.map(a => a.tabla + '|' + a.registro_id));
    const personas = new Set(vis.map(a => a.usuario_id || 'sistema'));
    const sinMotivo = vis.filter(a => a.accion !== 'INSERT' && !a.motivo && a.usuario_id).length;
    const cambiosValor = vis.filter(a => a.tabla === 'lecturas' && a.accion === 'UPDATE' && (a.campos_cambiados || []).includes('valor')).length;
    const ocultas = filas.length - filas.filter(a => !esValidacion(a)).length;
    resumen.replaceChildren(
      kpi(vis.length, 'cambios'), kpi(regs.size, 'registros distintos'), kpi(personas.size, 'personas'),
      kpi(cambiosValor, 'valores de lectura corregidos', cambiosValor ? 'aviso' : ''),
      kpi(sinMotivo, 'cambios sin motivo', sinMotivo ? 'alerta' : ''),
      A.ocultarValid && ocultas ? el('p', { class: 'ayuda aud-nota', text: `${ocultas} validaciones ocultas` }) : null);

    if (!vis.length) { zona.replaceChildren(el('p', { class: 'vacio', text: 'No hay cambios con esos filtros.' })); return; }
    if (A.vista === 'registro') return pintarPorRegistro(vis);

    const cab = ['Cuándo', 'Quién', 'Qué', 'Punto / registro', 'Lectura', 'Mes del dato', 'Acción', 'Cambio', 'Motivo', 'Veces'];
    const tb = el('tbody', {}, vis.slice(0, limite).map(a => el('tr', { class: 'aud-fila', onclick: () => historialRegistro(a) }, [
      el('td', { class: 'nowrap', text: fechaHora(a.ocurrido_en) }),
      el('td', { class: 'nowrap', text: quien(a) }),
      el('td', { class: 'nowrap', text: queTxt(a) }),
      el('td', {}, [el('b', { text: registroTxt(a) })]),
      el('td', { class: 'aud-lect', text: lecturaTxt(a) || '—' }),
      el('td', { class: 'nowrap', text: a.periodo_dato ? nombrePeriodo(a.periodo_dato) : '—' }),
      el('td', {}, [pillAccion(a)]),
      el('td', { class: 'aud-cambio' }, [resumenCambio(a)]),
      el('td', { class: 'aud-motivo', text: a.motivo || '—' }),
      el('td', { class: 'num' }, [botonVeces(a)])])));
    zona.replaceChildren(
      el('div', { class: 'tabla-caja tabla-aud' }, [el('table', {}, [
        el('thead', {}, [el('tr', {}, cab.map(h => el('th', { text: h })))]), tb])]),
      vis.length > limite ? el('div', { class: 'fila seccion' }, [
        el('p', { class: 'ayuda crece', text: `Se muestran ${limite} de ${vis.length}. Acota con los filtros o` }),
        el('button', { class: 'btn', text: 'Mostrar 400 más', onclick: () => { limite += 400; pintar(); } })]) : null,
      el('p', { class: 'ayuda', text: 'Toca una fila para ver el historial completo de ese registro, cambio por cambio.' }));
  }

  // Una fila por registro: cuántas veces se tocó, quiénes y cuándo.
  function pintarPorRegistro(vis) {
    const g = new Map();
    for (const a of vis) {
      const k = a.tabla + '|' + a.registro_id;
      if (!g.has(k)) g.set(k, { a, n: 0, personas: new Set(), primero: a.ocurrido_en, ultimo: a.ocurrido_en, valor: 0 });
      const x = g.get(k);
      x.n++; x.personas.add(quien(a));
      if (a.ocurrido_en < x.primero) x.primero = a.ocurrido_en;
      if (a.ocurrido_en > x.ultimo) { x.ultimo = a.ocurrido_en; x.a = a; }
      if ((a.campos_cambiados || []).includes('valor')) x.valor++;
    }
    const lista = [...g.values()].sort((x, y) => y.n - x.n || (y.ultimo > x.ultimo ? 1 : -1));
    const cab = ['Qué', 'Punto / registro', 'Lectura', 'Mes del dato', 'Cambios (filtro)', 'Cambios de valor', 'Total histórico', 'Personas', 'Primero', 'Último', ''];
    zona.replaceChildren(el('div', { class: 'tabla-caja tabla-aud' }, [el('table', {}, [
      el('thead', {}, [el('tr', {}, cab.map(h => el('th', { text: h })))]),
      el('tbody', {}, lista.slice(0, limite).map(x => el('tr', { class: 'aud-fila', onclick: () => historialRegistro(x.a) }, [
        el('td', { class: 'nowrap', text: queTxt(x.a) }),
        el('td', {}, [el('b', { text: registroTxt(x.a) })]),
        el('td', { class: 'aud-lect', text: lecturaTxt(x.a) || '—' }),
        el('td', { class: 'nowrap', text: x.a.periodo_dato ? nombrePeriodo(x.a.periodo_dato) : '—' }),
        el('td', { class: 'num' }, [el('b', { text: String(x.n) })]),
        el('td', { class: 'num', text: x.valor ? String(x.valor) : '—' }),
        el('td', { class: 'num' }, [botonVeces(x.a)]),
        el('td', { text: [...x.personas].join(', ') }),
        el('td', { class: 'nowrap', text: fechaHora(x.primero) }),
        el('td', { class: 'nowrap', text: fechaHora(x.ultimo) }),
        el('td', {}, [el('button', { class: 'btn chico', text: 'Historial', onclick: e => { e.stopPropagation(); historialRegistro(x.a); } })])])))])]),
      lista.length > limite ? el('button', { class: 'btn', text: 'Mostrar más', onclick: () => { limite += 400; pintar(); } }) : null);
  }

  // ---------------- historial de un registro ----------------
  async function historialRegistro(a) {
    modal(`${queTxt(a)} · ${registroTxt(a)}`, el('p', { class: 'cargando', text: 'Cargando historial…' }),
      { subtitulo: [lecturaTxt(a), a.periodo_dato ? nombrePeriodo(a.periodo_dato) : '', `registro #${a.registro_id}`].filter(Boolean).join(' · '), completo: true });
    const { data, error } = await sb.from('v_auditoria').select('*')
      .eq('tabla', a.tabla).eq('registro_id', a.registro_id).order('ocurrido_en').order('id');
    if (error) return poner($('#modal-cuerpo'), el('p', { class: 'error', text: error.message }));
    // Otras tomas del mismo punto y mes (una lectura borrada y vuelta a tomar, o un duplicado).
    let otras = [];
    if (a.tabla === 'lecturas' && a.variable_id && a.periodo_dato) {
      const r = await sb.from('v_auditoria').select('registro_id, accion, ocurrido_en, usuario_nombre')
        .eq('tabla', 'lecturas').eq('variable_id', a.variable_id).eq('periodo_dato', a.periodo_dato)
        .neq('registro_id', a.registro_id).order('ocurrido_en');
      otras = r.data || [];
    }
    const ev = data || [];
    const partes = [];

    // Evolución del valor: lo que más se pregunta de una lectura.
    if (a.tabla === 'lecturas') {
      const pasos = [];
      for (const e of ev) {
        const v = e.accion === 'DELETE' ? null : e.datos_despues?.valor;
        const sd = e.datos_despues?.sin_dato;
        if (e.accion === 'INSERT' || (e.campos_cambiados || []).some(k => ['valor', 'sin_dato'].includes(k)) || e.accion === 'DELETE')
          pasos.push({ e, txt: e.accion === 'DELETE' ? 'borrada' : sd ? 'no se pudo leer' : valorTxt('valor', v) });
      }
      if (pasos.length)
        partes.push(el('div', { class: 'aud-evolucion' }, [
          el('span', { class: 'aud-ev-tit', text: 'Evolución del valor' }),
          ...pasos.flatMap((p, i) => [i ? el('span', { class: 'aud-flecha', text: '→' }) : null,
            el('span', { class: 'aud-ev-paso' + (i === pasos.length - 1 ? ' actual' : ''), title: `${fechaHora(p.e.ocurrido_en)} · ${quien(p.e)}` }, [
              el('b', { text: p.txt }), el('small', { text: `${fechaHora(p.e.ocurrido_en)} · ${quien(p.e)}` })])])]));
    }
    partes.push(el('p', { class: 'ayuda', text: `${ev.length} evento(s) registrados para este registro, del más antiguo al más reciente.` }));

    for (const e of ev) {
      const ks = e.accion === 'UPDATE' ? (e.campos_cambiados || []).filter(k => !AUD_RUIDO.has(k))
        : Object.keys(e.datos_despues || e.datos_antes || {}).filter(k => !AUD_RUIDO.has(k));
      const orden = [...ks].sort((x, y) => (AUD_CLAVE.indexOf(x) + 1 || 99) - (AUD_CLAVE.indexOf(y) + 1 || 99));
      const filasT = orden.map(k => el('tr', {}, [
        el('td', { class: 'aud-campo', text: nomCampo(k) }),
        el('td', { class: 'aud-antes', text: e.accion === 'INSERT' ? '' : valorTxt(k, e.datos_antes?.[k]) }),
        el('td', { class: 'aud-desp', text: e.accion === 'DELETE' ? '' : valorTxt(k, e.datos_despues?.[k]) })]));
      partes.push(el('div', { class: 'aud-evento ' + e.accion.toLowerCase() + (e.id === a.id ? ' este' : '') }, [
        el('div', { class: 'aud-ev-cab' }, [
          pillAccion(e), el('b', { text: fechaHora(e.ocurrido_en) }), el('span', { text: quien(e) }),
          esValidacion(e) ? el('span', { class: 'pill neutro', text: 'validación' }) : null,
          e.id === a.id ? el('span', { class: 'pill acento', text: 'el que tocaste' }) : null]),
        e.motivo ? el('p', { class: 'aud-ev-motivo', text: 'Motivo: ' + e.motivo }) : null,
        filasT.length ? el('table', { class: 'aud-ev-tabla' }, [
          el('thead', {}, [el('tr', {}, [el('th', { text: 'Campo' }),
            el('th', { text: e.accion === 'INSERT' ? '' : 'Antes' }), el('th', { text: e.accion === 'DELETE' ? '' : 'Después' })])]),
          el('tbody', {}, filasT)]) : null]));
    }
    if (otras.length) {
      const regs = [...new Set(otras.map(o => o.registro_id))];
      partes.push(el('div', { class: 'banda warn' }, [
        el('b', { text: `Este punto tiene otras ${regs.length} toma(s) registradas para el mismo mes. ` }),
        el('span', { text: 'Puede ser una lectura que se borró y se volvió a tomar, o un duplicado.' }),
        el('div', { class: 'fila', style: 'margin-top:6px' }, regs.map(r => el('button', { class: 'btn chico', text: `Ver registro #${r}`,
          onclick: () => historialRegistro({ ...a, registro_id: r, id: null }) })))]));
    }
    poner($('#modal-cuerpo'), el('div', { class: 'hist-aud' }, partes));
  }

  // ---------------- CSV de lo filtrado ----------------
  function exportar() {
    const vis = visibles();
    if (!vis.length) return toast('No hay nada que descargar con esos filtros', true);
    const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const lineas = [['Fecha y hora', 'Quién', 'Qué', 'Registro', 'Punto', 'Lectura', 'Mes del dato', 'Acción', 'Campo', 'Antes', 'Después', 'Motivo'].map(q).join(';')];
    for (const a of vis) {
      const ks = camposDe(a);
      for (const k of (ks.length ? ks : [''])) lineas.push([
        new Date(a.ocurrido_en).toLocaleString('es-CL'), quien(a), queTxt(a), a.registro_id, registroTxt(a), lecturaTxt(a),
        a.periodo_dato ? nombrePeriodo(a.periodo_dato) : '', AUD_ACCION[a.accion] || a.accion, k ? nomCampo(k) : '',
        k && a.accion !== 'INSERT' ? valorTxt(k, a.datos_antes?.[k]) : '', k && a.accion !== 'DELETE' ? valorTxt(k, a.datos_despues?.[k]) : '',
        a.motivo || ''].map(q).join(';'));
    }
    descargar(new Blob(['﻿' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
      `Auditoria_${new Date().toISOString().slice(0, 10)}.csv`);
  }

  cargar();
}

/* ===================================================================
   VISTA · CASA DE FUERZA · GENERADORES
   El parque cambia: los arrendados entran y se devuelven. Lo que importa
   registrar es la fecha y el horómetro/kWh con que entra y con que sale,
   porque de ahí sale lo que generó durante su estadía.
   =================================================================== */
const TIPOS_MOV = {
  ingreso:    'Ingreso a faena',
  lectura:    'Lectura de horómetro / kWh',
  traslado:   'Traslado dentro de la faena',
  devolucion: 'Devolución al proveedor',
  baja:       'Baja definitiva'
};
const ESTADOS_GEN = ['Operando', 'Disponible', 'En revisión', 'Fuera de servicio',
                     'Para devolución', 'Devuelto', 'De baja'];

/* ===================================================================
   CASA DE FUERZA · piezas comunes de las tres pantallas (PC, pantalla completa)
   =================================================================== */
// Selector de varios equipos, con buscador, "Marcar/Desmarcar todos" y "solo este".
// items: [{ id, nombre, sub }]. elegidos: [] = todos.
function selectorMulti({ items, elegidos, todosTxt = 'Todos', unidad = 'equipos', ayudaTxt = '', alAplicar }) {
  const btn = el('button', { type: 'button', class: 'sel-multi', 'aria-haspopup': 'true' });
  const caja = el('div', { class: 'multi-caja' }, [btn]);
  const texto = () => {
    const n = elegidos.length;
    btn.textContent = !n ? `${todosTxt} (${items.length})` : n === 1 ? (items.find(i => i.id === elegidos[0])?.nombre || '1') : `${n} ${unidad}`;
    btn.classList.toggle('activo', n > 0);
  };
  btn.addEventListener('click', () => {
    const viejo = $('.pop-puntos', caja); if (viejo) { viejo.remove(); return; }
    const marc = new Set(elegidos.length ? elegidos : items.map(i => i.id));
    const lista = el('div', { class: 'pop-lista' });
    const buscar = el('input', { type: 'search', placeholder: 'Buscar…', oninput: () => pintar() });
    const cerrar = () => { pop.remove(); document.removeEventListener('click', fuera, true); };
    const aplicar = ids => { cerrar(); alAplicar(ids.length === items.length ? [] : ids); };
    function pintar() {
      const t = sinAcentos(buscar.value.trim());
      lista.replaceChildren(...items.filter(i => !t || sinAcentos(i.nombre + ' ' + (i.sub || '')).includes(t)).map(i => el('div', { class: 'pop-fila' }, [
        el('label', { class: 'check-linea' }, [el('input', { type: 'checkbox', checked: marc.has(i.id) || null,
          onchange: e => { e.target.checked ? marc.add(i.id) : marc.delete(i.id); } }),
          el('span', { text: ' ' + i.nombre }), i.sub ? el('small', { class: 'tenue-b', text: ' ' + i.sub }) : null]),
        el('button', { type: 'button', class: 'btn-texto chico', text: 'solo este', onclick: () => aplicar([i.id]) })])));
    }
    const pop = el('div', { class: 'pop-puntos', role: 'dialog' }, [buscar,
      el('div', { class: 'fila' }, [
        el('button', { type: 'button', class: 'btn chico', text: 'Marcar todos', onclick: () => { items.forEach(i => marc.add(i.id)); pintar(); } }),
        el('button', { type: 'button', class: 'btn chico', text: 'Desmarcar todos', onclick: () => { marc.clear(); pintar(); } })]),
      lista,
      el('div', { class: 'fila entre' }, [el('span', { class: 'ayuda', text: ayudaTxt }),
        el('button', { type: 'button', class: 'btn primario chico', text: 'Aplicar', onclick: () => {
          if (!marc.size) return toast('Marca al menos uno', true);
          aplicar(items.filter(i => marc.has(i.id)).map(i => i.id)); } })])]);
    const fuera = e => { if (!caja.contains(e.target)) cerrar(); };
    caja.append(pop); pintar(); buscar.focus();
    setTimeout(() => document.addEventListener('click', fuera, true), 0);
  });
  texto();
  return caja;
}
const campoF = (cls, titulo, control) => el('div', { class: 'f-campo ' + cls }, [el('span', { class: 'f-tit', text: titulo }), control]);
const selF = (opciones, valor, alCambiar) => {
  const s = el('select', { onchange: e => alCambiar(e.target.value) });
  for (const [v, t] of opciones) s.append(el('option', { value: v, text: t, selected: String(v) === String(valor) || null }));
  return s;
};
const segF = (opciones, valor, alCambiar) => el('div', { class: 'seg', role: 'group' }, opciones.map(([k, t]) =>
  el('button', { type: 'button', class: 'seg-op' + (valor === k ? ' sel' : ''), 'aria-pressed': valor === k ? 'true' : 'false', text: t,
    onclick: () => alCambiar(k) })));
// Meses de consumo YA cerrados, del más reciente al más antiguo.
function mesesCerrados(n = 36) {
  const out = []; let m = ultimoMesCerrado();
  for (let i = 0; i < n; i++) { out.push(m); m = mesAnterior(m); }
  return out;
}
function listaMeses(desde, hasta) {
  const out = []; for (let m = desde; m <= hasta; m = mesSiguiente(m)) out.push(m);
  return out;
}
const cargarJSZip = () => cargarScript('jszip.js', () => typeof JSZip !== 'undefined');
const fechaHoraCL = iso => new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit',
  year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '');
const potTxt = kw => kw >= 1000 ? num(kw / 1000, 1) + ' MW' : num(kw) + ' kW';
const energiaTxt = kwh => kwh >= 1e6 ? num(kwh / 1e6, 2) + ' GWh' : kwh >= 1e4 ? num(kwh / 1000) + ' MWh' : num(kwh) + ' kWh';

/* ===================================================================
   CASA DE FUERZA · CIERRE DEL MES (informe de generación)
   Igual que Consumos e informes, pero para el parque de generadores:
   periodo · propiedad · equipos · tabla, cifras clave, un gráfico (del parque
   o de un equipo), y Excel / vista para imprimir con lo que está en pantalla.
   Cada generador es un punto de Terreno (grupo "Generadores") con tres lecturas:
   kWh generado, horas de marcha y potencia. La toma del día 1 cierra el mes anterior.
   =================================================================== */
const VAR_GEN = { kwh: /generada/i, horas: /^horas/i, kw: /^potencia/i };
const METRICAS_GEN = {
  kwh:    { t: 'Energía generada', u: 'kWh', dec: 0 },
  horas:  { t: 'Horas de marcha', u: 'h', dec: 0 },
  litros: { t: 'Combustible cargado', u: 'L', dec: 0 },
  lkwh:   { t: 'Consumo específico', u: 'L/kWh', dec: 3 },
  factor: { t: 'Factor de carga', u: '%', dec: 0 }
};
// Agrega una lista de resúmenes (de uno o varios equipos, en un mes) en la métrica pedida.
function agregarGen(items, metrica) {
  const s = k => items.reduce((a, x) => a + (x.r[k] || 0), 0);
  const conDato = k => items.some(x => x.r[k] != null);
  if (metrica === 'kwh') return conDato('kwhMes') ? s('kwhMes') : null;
  if (metrica === 'horas') return conDato('horasMes') ? s('horasMes') : null;
  if (metrica === 'litros') return conDato('litros') ? s('litros') : null;
  if (metrica === 'lkwh') {
    const c = items.filter(x => x.r.litros && x.r.kwhMes > 0);
    const kwh = c.reduce((a, x) => a + x.r.kwhMes, 0), lt = c.reduce((a, x) => a + x.r.litros, 0);
    return kwh ? lt / kwh : null;
  }
  if (metrica === 'factor') {
    const c = items.filter(x => x.r.kwhMes != null && x.r.horasMes > 0 && Number(x.g.potencia_nominal_kw));
    const cap = c.reduce((a, x) => a + x.r.horasMes * Number(x.g.potencia_nominal_kw), 0);
    return cap ? 100 * c.reduce((a, x) => a + x.r.kwhMes, 0) / cap : null;
  }
  return null;
}
const AYUDA_GEN = {
  kwh: 'kWh del mes = lectura de energía de la toma de cierre − la del mes anterior.',
  horas: 'Horas del mes = horómetro de la toma de cierre − el del mes anterior.',
  litros: 'Suma de las cargas de combustible registradas en Combustible para ese mes.',
  lkwh: 'Litros ÷ kWh, solo con los equipos y meses que tienen cargas registradas. Menor es más eficiente.',
  factor: 'kW medio (kWh ÷ horas) sobre la potencia nominal. Bajo 30% el equipo trabaja holgado; sobre 85%, exigido.'
};

async function vistaCierreCF(c) {
  S.cf = S.cf || { modo: 'anio', mes: ultimoMesCerrado(), anio: ultimoMesCerrado().slice(0, 4),
    desde: mesAnterior(mesAnterior(mesAnterior(mesAnterior(mesAnterior(ultimoMesCerrado()))))), hasta: ultimoMesCerrado(),
    propiedad: '', equipos: [], tabla: 'resumen', metricaTabla: 'kwh',
    graf: { metrica: 'kwh', tipo: 'barras', capas: { promedio: true, tendencia: true } } };
  const F = S.cf;
  const cerrados = mesesCerrados();
  const anios = [...new Set(cerrados.map(m => m.slice(0, 4)))];
  const zonaFiltros = el('div');
  const resumenTxt = el('p', { class: 'ayuda crece' });
  const paso = el('span', { class: 'ayuda' });
  const zona = el('div');
  let datos = null;                 // lo último consultado: meses, d, filas (equipos con su resumen por mes)

  const btnExcel = el('button', { class: 'btn', text: 'Descargar Excel', onclick: async e => {
    if (!datos) return; e.target.disabled = true;
    try { await excelGeneracion(datos, F, t => { paso.textContent = t; }); }
    catch (err) { toast('No se pudo armar el Excel: ' + (err.message || err), true); }
    finally { e.target.disabled = false; paso.textContent = ''; } } });
  const btnImp = el('button', { class: 'btn', text: 'Vista para imprimir', onclick: () => datos && imprimirGeneracion(datos, F) });
  const btnResp = el('button', { class: 'btn', text: 'Respaldo del mes (fotos + Excel)', onclick: async e => {
    if (!datos) return; e.target.disabled = true;
    try { await respaldoCF(datos.meses[0], datos.d, t => { paso.textContent = t; }); }
    catch (err) { toast('Falló el respaldo: ' + (err.message || err), true); }
    finally { e.target.disabled = false; paso.textContent = ''; } } });
  c.append(zonaFiltros, el('div', { class: 'fila entre seccion acciones-rep' }, [resumenTxt, paso, btnExcel, btnResp, btnImp]), zona);

  function limitesCF() {
    if (F.modo === 'mes') return [F.mes, F.mes];
    if (F.modo === 'anio') { const h = [`${F.anio}-12-01`, ultimoMesCerrado()].sort()[0]; return [`${F.anio}-01-01`, h]; }
    return F.desde <= F.hasta ? [F.desde, F.hasta] : [F.hasta, F.desde];
  }
  function pintarFiltros() {
    const gens = (S.catalogo.generadores || []).slice().sort(ordenGen)
      .filter(g => !F.propiedad || (F.propiedad === 'Propio') === (g.propiedad === 'Propio'));
    const periodo = F.modo === 'mes' ? campoF('f-periodo', 'Mes', selF(cerrados.map(m => [m, nombrePeriodo(m)]), F.mes, v => { F.mes = v; cargar(); }))
      : F.modo === 'anio' ? campoF('f-periodo', 'Año', selF(anios.map(a => [a, a]), F.anio, v => { F.anio = v; cargar(); }))
      : el('div', { class: 'f-periodo f-doble' }, [
          campoF('', 'Desde', selF(cerrados.map(m => [m, nombrePeriodo(m)]), F.desde, v => { F.desde = v; cargar(); })),
          campoF('', 'Hasta', selF(cerrados.map(m => [m, nombrePeriodo(m)]), F.hasta, v => { F.hasta = v; cargar(); }))]);
    zonaFiltros.replaceChildren(el('div', { class: 'filtros-rep filtros-cf seccion' }, [
      campoF('f-ver', 'Ver', selF([['mes', 'Un mes'], ['anio', 'Un año'], ['rango', 'Un rango']], F.modo, v => { F.modo = v; pintarFiltros(); cargar(); })),
      periodo,
      campoF('f-grupo', 'Propiedad', selF([['', 'Todos'], ['Propio', 'Propios'], ['Arriendo', 'Arriendo']], F.propiedad,
        v => { F.propiedad = v; F.equipos = []; pintarFiltros(); cargar(); })),
      campoF('f-puntos', 'Equipos', selectorMulti({ items: gens.map(g => ({ id: g.id, nombre: genNombre(g), sub: g.propiedad === 'Propio' ? 'propio' : g.proveedor || '' })),
        elegidos: F.equipos, todosTxt: 'Todos los equipos', ayudaTxt: 'Con uno solo, el gráfico es de ese equipo.',
        alAplicar: ids => { F.equipos = ids; pintarFiltros(); pintar(); } })),
      campoF('f-tabla', 'Tabla', segF([['resumen', 'Resumen'], ['mensual', 'Mes a mes'], ['detalle', 'Totalizadores']], F.tabla, k => { F.tabla = k; pintarFiltros(); pintar(); }))
    ]));
  }

  let pedido = 0;
  async function cargar() {
    const n = ++pedido;
    zona.replaceChildren(el('p', { class: 'cargando', text: 'Calculando…' }));
    const [d0, h0] = limitesCF();
    const meses = listaMeses(d0, h0);
    let d;
    try { d = await datosGeneradores(meses); }
    catch (e) { return zona.replaceChildren(el('p', { class: 'error', text: e.message || String(e) })); }
    // Lo que acompaña a cada registro: validaciones, avisos abiertos, rango habitual y fotos.
    const puntoDe = new Map(d.gens.flatMap(g => Object.values(d.idsDe[g.id] || {}).filter(Boolean).map(v => [v.id, g.punto_id])));
    const conFoto = new Set(d.lects.filter(l => l.fotos?.length).map(l => puntoDe.get(l.variable_id) + '|' + l.periodo));
    const revisiones = new Map();
    let avisos = [], bandas = {};
    const ids = [...puntoDe.keys()];
    const [rv, av, bd] = await Promise.allSettled([
      traerTodo(() => sb.from('revisiones_consumo').select('*').in('variable_id', ids.length ? ids : [0])
        .gte('mes', d0).lte('mes', h0).order('id')),
      sb.from('avisos').select('id, punto_id, descripcion, severidad, abierto_en, categoria:catalogo_avisos(categoria)')
        .neq('estado', 'resuelto').in('punto_id', [...new Set(puntoDe.values())]),
      DB.bandasCache()]);
    if (rv.status === 'fulfilled') for (const x of rv.value) revisiones.set(x.variable_id + '|' + x.mes, x);
    else toast('No se pudieron traer las validaciones: ' + (rv.reason?.message || rv.reason), true);
    if (av.status === 'fulfilled') avisos = av.value.data || [];
    if (bd.status === 'fulfilled') bandas = bd.value || {};
    if (n !== pedido) return;        // mientras tanto se pidió otro periodo
    datos = { meses, d, ctx: { filas: d.cons, avisos, bandas, revisiones, conFoto, alCambiar: cargar, repintar: () => pintar() } };
    pintar();
  }

  /* Un valor de la tabla que abre la ficha del registro (la misma de Consumos e informes):
     ahí se ve la foto, se corrige, se valida o se carga la lectura que falta. */
  function celdaReg(x, k, mes, texto, { juzgar = false, fuerte = false } = {}) {
    const { d, ctx } = datos;
    const v = (d.idsDe[x.g.id] || {})[k];
    const f = v && d.cons.find(y => y.variable_id === v.id && y.mes === mes);
    // Sin la variable en el catálogo (equipo dado de baja) la ficha solo abre si hay consumo.
    if (!v || (!f && !S.catalogo.variables.some(y => y.id === v.id))) return texto;
    const rev = ctx.revisiones.get(v.id + '|' + mes);
    const j = juzgar && f ? juzgarConsumo(f, ctx.bandas) : null;
    const nc = texto === 'n/c';
    return el('button', { type: 'button',
      class: 'celda-cons' + (rev ? ' rev' : j ? ' ' + j.nivel : '') + (nc ? ' falta nc' : texto === 's/d' ? (rev ? ' falta' : ' falta pend') : ''),
      title: rev ? `${({ corregido: 'Corregido', desestimado: 'Desestimado', validado: 'Validado' })[rev.tipo] || rev.tipo}: ${rev.motivo || ''}`
        : j ? j.texto : texto === 's/d' ? 'Falta este dato: toca para cargarlo' : 'Ver, corregir o validar',
      onclick: () => verConsumo({ variable_id: v.id, mes }, ctx)
    }, [el(fuerte ? 'b' : 'span', { text: texto }),
        rev ? el('span', { class: 'marca-rev', text: ' ✓' }) : null,
        ctx.conFoto.has(x.g.punto_id + '|' + mesSiguiente(mes))
          ? el('span', { class: 'ico-foto', title: 'Tiene registro fotográfico', html: ICONO_FOTO }) : null]);
  }

  // Por equipo y mes: el totalizador de cierre y lo generado, las horas y la potencia.
  function tablaTotalizadores(grupos, meses, nombreCelda) {
    const varios = new Set(meses.map(m => m.slice(0, 4))).size > 1;
    const cabMes = m => nombrePeriodo(m).split(' ')[0].slice(0, 3) + (varios ? '-' + m.slice(2, 4) : '');
    const FILAS = [
      { t: 'Totalizador kWh', k: 'kwh', dato: 'kwhAcum' },
      { t: 'Generado kWh', k: 'kwh', dato: 'kwhMes', cons: true },
      { t: 'Horómetro', k: 'horas', dato: 'horAcum' },
      { t: 'Horas del mes', k: 'horas', dato: 'horasMes', cons: true },
      { t: 'Potencia kW', k: 'kw', dato: 'kw' }];
    const tb = el('tbody');
    for (const [nombre, arr] of grupos) {
      tb.append(el('tr', { class: 'fila-grupo' }, [
        el('td', { colspan: String(meses.length + 3) }, [el('span', { text: `${nombre} · ${arr.length}` })])]));
      arr.forEach((x, i) => FILAS.forEach((fila, n) => {
        const suma = fila.cons && x.por.some(p => p.r[fila.dato] != null)
          ? num(x.por.reduce((a, p) => a + (p.r[fila.dato] || 0), 0)) : '';
        tb.append(el('tr', { class: 'd-fila-tr' + (i % 2 ? '' : ' gris') + (fila.cons ? ' d-cons' : '') + (n === FILAS.length - 1 ? ' fin' : '') }, [
          el('td', { class: 'd-punto' }, n === 0 ? [nombreCelda(x)] : []),
          el('td', { class: 'd-fila', text: fila.t }),
          ...x.por.map(p => {
            const val = p.r[fila.dato];
            const c = celdaReg(x, fila.k, p.m, val != null ? num(val) : p.r.vacio, { juzgar: !!fila.cons });
            return el('td', { class: 'num' + (fila.cons ? '' : ' d-tot') }, [c]);
          }),
          el('td', { class: 'num', text: suma })]));
      }));
    }
    return el('div', { class: 'tabla-caja tabla-detalle' }, [el('table', {}, [
      el('thead', {}, [el('tr', {}, [el('th', { class: 'd-punto', text: 'Equipo' }), el('th', { text: 'Dato' }),
        ...meses.map(m => el('th', { class: 'num', text: cabMes(m) })), el('th', { class: 'num', text: 'Total' })])]), tb])]);
  }

  // Cuántos registros del periodo ya se revisaron y cuántos meses tienen foto.
  function resumenRevision(filas) {
    const { d, ctx } = datos;
    let reg = 0, val = 0, otros = 0, tomas = 0, fotos = 0;
    for (const x of filas) for (const p of x.por) {
      if (p.r.toma) { tomas++; if (ctx.conFoto.has(x.g.punto_id + '|' + mesSiguiente(p.m))) fotos++; }
      for (const v of Object.values(d.idsDe[x.g.id] || {})) {
        if (!v || !d.cons.some(y => y.variable_id === v.id && y.mes === p.m)) continue;
        reg++;
        const t = ctx.revisiones.get(v.id + '|' + p.m)?.tipo;
        if (t === 'validado') val++; else if (t) otros++;
      }
    }
    return el('p', { class: 'ayuda pista-rep', text:
      `Validados ${val} de ${reg} registros` + (otros ? ` (y ${otros} corregidos o desestimados)` : '') +
      ` · con foto ${fotos} de ${tomas} tomas. Toca un valor para ver su foto, corregirlo, validarlo o cargar el que falta.` });
  }

  function pintar() {
    if (!datos) return;
    const { meses, d } = datos;
    const filas = filasGeneracion(d, meses, F);
    datos.filas = filas;
    const todos = filas.flatMap(x => x.por.map(p => ({ g: x.g, r: p.r })));
    const tot = k => agregarGen(todos, k);
    const unMes = meses.length === 1;
    const activos = filas.filter(x => x.g.activo);
    const sinToma = unMes ? activos.filter(x => !x.ultimo.tomado) : [];
    resumenTxt.textContent = `${filas.length} equipos · ${meses.length === 1 ? nombrePeriodo(meses[0]) : nombrePeriodo(meses[0]) + ' a ' + nombrePeriodo(meses[meses.length - 1])} · solo meses cerrados`;
    btnResp.hidden = !unMes;

    const kpis = el('div', { class: 'kpis seccion kpis-cf' }, [
      kpi(tot('kwh') != null ? energiaTxt(tot('kwh')) : '—', 'energía generada'),
      kpi(tot('horas') != null ? num(tot('horas')) : '—', 'horas de marcha'),
      kpi(tot('litros') != null ? num(tot('litros')) + ' L' : '—', 'combustible cargado'),
      kpi(tot('lkwh') != null ? num(tot('lkwh'), 3) : '—', 'L/kWh'),
      kpi(tot('factor') != null ? num(tot('factor')) + '%' : '—', 'factor de carga medio'),
      unMes ? kpi(sinToma.length, 'sin toma de cierre', sinToma.length ? 'aviso' : 'ok')
            : kpi(`${activos.filter(x => x.g.estado === 'Operando').length} / ${activos.length}`, 'operando hoy')
    ]);

    // ---- gráfico: del equipo elegido o del conjunto filtrado ----
    const uno = filas.length === 1 ? filas[0] : null;
    const panel = meses.length > 1 && filas.length ? panelGeneracion(filas, meses, F.graf, { uno, alCambiar: () => pintar() }) : null;

    // ---- tabla ----
    const grupos = [['Generadores propios', filas.filter(x => x.g.propiedad === 'Propio')],
                    ['Generadores de arriendo', filas.filter(x => x.g.propiedad !== 'Propio')]].filter(([, a]) => a.length);
    const nombreCelda = x => el('div', { class: 'gen-nombre' }, [
      el('button', { class: 'celda-cons', title: 'Ficha del equipo', text: x.g.n_interno ? `${x.g.n_interno} · ${x.g.n_equipo}` : x.g.n_equipo, onclick: () => fichaGenerador(x.g) }),
      !uno ? el('button', { class: 'btn-texto chico', title: 'Analizar solo este equipo', text: 'analizar', onclick: () => { F.equipos = [x.g.id]; pintarFiltros(); pintar(); } }) : null]);
    const pillF = v => v != null ? el('span', { class: 'pill ' + (v > 85 ? 'warn' : v < 30 ? 'neutro' : 'ok'), text: num(v) + '%' }) : '—';
    let tablaEl;
    if (F.tabla === 'detalle') {
      tablaEl = tablaTotalizadores(grupos, meses, nombreCelda);
    } else if (F.tabla === 'mensual' && !unMes) {
      const mt = F.metricaTabla, M = METRICAS_GEN[mt];
      const fmt = v => v == null ? '—' : mt === 'factor' ? num(v) + '%' : num(v, M.dec);
      const cab = ['Equipo', 'Pot. kW', ...meses.map(m => nombrePeriodo(m).split(' ')[0].slice(0, 3) + (new Set(meses.map(x => x.slice(0, 4))).size > 1 ? '-' + m.slice(2, 4) : '')),
        ['kwh', 'horas', 'litros'].includes(mt) ? 'Total' : 'Periodo'];
      const g2 = grupos.map(([n, arr]) => ({ nombre: n, filas: [
        ...arr.map(x => [nombreCelda(x), num(x.g.potencia_nominal_kw), ...x.por.map(p => fmt(agregarGen([{ g: x.g, r: p.r }], mt))), el('b', { text: fmt(x.tot[mt]) })]),
        [el('b', { text: 'Subtotal' }), '', ...meses.map((m, i) => el('b', { text: fmt(agregarGen(arr.map(x => ({ g: x.g, r: x.por[i].r })), mt)) })),
          el('b', { text: fmt(agregarGen(arr.flatMap(x => x.por.map(p => ({ g: x.g, r: p.r }))), mt)) })]] }));
      tablaEl = el('div', {}, [
        el('div', { class: 'fila seccion-chica' }, [el('span', { class: 'seg-tit', text: 'Dato de la tabla' }),
          segF(Object.entries(METRICAS_GEN).map(([k, m]) => [k, m.t]), mt, k => { F.metricaTabla = k; pintar(); })]),
        tablaInforme(cab, g2, ['c-punto c-ancha', 'num c-mes', ...meses.map(() => 'num c-mes'), 'num c-mes c-total'])]);
    } else {
      const cab = unMes
        ? ['Equipo', 'Marca', 'Pot. kW', 'kW toma', 'kWh acum.', 'kWh mes', 'Horómetro', 'Horas mes', 'Factor carga', 'Litros', 'L/kWh', 'Estado', 'Ubicación']
        : ['Equipo', 'Marca', 'Pot. kW', 'kWh', 'Horas', 'Factor carga', 'Litros', 'L/kWh', 'Meses con dato', 'Estado', 'Ubicación'];
      const fila = x => unMes ? [nombreCelda(x), x.g.proveedor || '—', num(x.g.potencia_nominal_kw),
          celdaReg(x, 'kw', meses[0], x.ultimo.kw != null ? num(x.ultimo.kw) : x.ultimo.vacio),
          x.ultimo.kwhAcum != null ? celdaReg(x, 'kwh', meses[0], num(x.ultimo.kwhAcum)) : (x.ultimo.vacio === 'n/c' ? 'n/c' : x.g.activo ? el('span', { class: 'pill warn', text: 'sin toma' }) : 's/d'),
          celdaReg(x, 'kwh', meses[0], x.tot.kwh != null ? num(x.tot.kwh) : x.ultimo.vacio, { juzgar: true, fuerte: true }),
          celdaReg(x, 'horas', meses[0], x.ultimo.horAcum != null ? num(x.ultimo.horAcum) : x.ultimo.vacio),
          celdaReg(x, 'horas', meses[0], x.tot.horas != null ? num(x.tot.horas) : x.ultimo.vacio, { juzgar: true }),
          pillF(x.tot.factor), x.tot.litros != null ? num(x.tot.litros) : '—', x.tot.lkwh != null ? num(x.tot.lkwh, 3) : '—',
          pillEstadoGen(x.g.estado), x.g.ubicacion || '—']
        : [nombreCelda(x), x.g.proveedor || '—', num(x.g.potencia_nominal_kw),
          x.tot.kwh != null ? el('b', { text: num(x.tot.kwh) }) : '—', x.tot.horas != null ? num(x.tot.horas) : '—',
          pillF(x.tot.factor), x.tot.litros != null ? num(x.tot.litros) : '—', x.tot.lkwh != null ? num(x.tot.lkwh, 3) : '—',
          `${x.nMeses} / ${meses.length}`, pillEstadoGen(x.g.estado), x.g.ubicacion || '—'];
      const sub = arr => { const it = arr.flatMap(x => x.por.map(p => ({ g: x.g, r: p.r }))); const t = k => agregarGen(it, k);
        return unMes ? [el('b', { text: 'Subtotal' }), '', '', '', '', el('b', { text: num(t('kwh')) }), '', el('b', { text: num(t('horas')) }),
            pillF(t('factor')), t('litros') != null ? el('b', { text: num(t('litros')) }) : '—', t('lkwh') != null ? num(t('lkwh'), 3) : '—', '', '']
          : [el('b', { text: 'Subtotal' }), '', '', el('b', { text: num(t('kwh')) }), el('b', { text: num(t('horas')) }), pillF(t('factor')),
            t('litros') != null ? el('b', { text: num(t('litros')) }) : '—', t('lkwh') != null ? num(t('lkwh'), 3) : '—', '', '', '']; };
      const nums = unMes ? [2, 3, 4, 5, 6, 7, 9, 10] : [2, 3, 4, 6, 7];
      tablaEl = tablaInforme(cab, grupos.map(([n, arr]) => ({ nombre: n, filas: [...arr.map(fila), sub(arr)] })),
        cab.map((_, i) => i === 0 ? 'c-punto c-ancha' : nums.includes(i) ? 'num c-mes' : ''));
    }
    poner(zona, kpis, F.tabla === 'detalle' ? null : panel, filas.length && (unMes || F.tabla === 'detalle') ? resumenRevision(filas) : null, filas.length ? tablaEl : el('p', { class: 'vacio', text: 'No hay equipos con esos filtros.' }),
      F.tabla === 'detalle' ? panel : null,      // en Totalizadores la tabla va primero
      el('p', { class: 'ayuda', text: 'kWh y horas de un mes salen de la toma del día 1 del mes siguiente. Factor de carga = kW medio sobre la potencia nominal. ' +
        'L/kWh solo con los meses que tienen cargas de combustible. Toca un equipo para ver su ficha.' }));
  }

  pintarFiltros();
  cargar();
}


// Equipos con su resumen por mes y sus totales del periodo (lo usan la pantalla, el Excel y el respaldo).
function filasGeneracion(d, meses, F = { propiedad: '', equipos: [] }) {
    const sel = new Set(F.equipos);
    const filas = d.gens.map(g => ({ g, por: meses.map(m => ({ m, r: resumenGenerador(g, m, d) })) }))
      .filter(x => !F.propiedad || (F.propiedad === 'Propio') === (x.g.propiedad === 'Propio'))
      .filter(x => !sel.size || sel.has(x.g.id))
      .filter(x => x.g.activo || x.por.some(p => p.r.kwhMes != null || p.r.tomado))
      .sort((a, b) => ordenGen(a.g, b.g));
    for (const x of filas) {
      const it = x.por.map(p => ({ g: x.g, r: p.r }));
      x.tot = Object.fromEntries(Object.keys(METRICAS_GEN).map(k => [k, agregarGen(it, k)]));
      x.nMeses = x.por.filter(p => p.r.kwhMes != null).length;
      x.ultimo = x.por[x.por.length - 1].r;
    }
  return filas;
}

// Gráfico + cifras de la generación: de un equipo (uno) o de todo lo filtrado.
function panelGeneracion(filas, meses, cfg, { uno, alCambiar, imprimir = false }) {
  // "Las tres juntas" no es una métrica más: dibuja kWh, horas y kW en un solo gráfico.
  if (cfg.metrica === 'todas') return panelGeneracionCombinado(filas, meses, cfg, { uno, alCambiar, imprimir });
  const met = METRICAS_GEN[cfg.metrica] ? cfg.metrica : 'kwh', M = METRICAS_GEN[met];
  const serie = meses.map((m, i) => ({ mes: m, v: agregarGen(filas.map(x => ({ g: x.g, r: x.por[i].r })), met) }));
  const est = estadisticas(serie);
  const variosAnios = new Set(meses.map(m => m.slice(0, 4))).size > 1;
  const etiquetaMes = m => { const t = nombrePeriodo(m).split(' ')[0].slice(0, 3); return variosAnios ? `${t}-${m.slice(2, 4)}` : t; };
  const quien = uno ? genNombre(uno.g) : `${filas.length} equipos`;
  const titulo = `${quien} · ${M.t}`;
  const fx = v => met === 'factor' ? num(v) + '%' : num(v, M.dec);
  const cifra = (v, k, extra = '', cl = '') => el('div', { class: 'cifra ' + cl, 'data-ayuda': imprimir ? null : AYUDA_CIFRA[k] || null }, [
    el('div', { class: 'v', text: v }), el('div', { class: 'k', text: k }), extra ? el('div', { class: 's', text: extra }) : null]);
  const sumable = ['kwh', 'horas', 'litros'].includes(met);
  const cifras = est ? el('div', { class: 'cifras-punto' }, [
    sumable ? cifra(fx(est.suma), 'Total del periodo', `${est.n} meses con dato`) : null,
    cifra(fx(est.media), 'Promedio mensual', 'Mediana ' + fx(est.mediana)),
    cifra(fx(est.max.v), 'Máximo', nombrePeriodo(est.max.mes)),
    cifra(fx(est.min.v), 'Mínimo', nombrePeriodo(est.min.mes)),
    cifra(num(est.cv, 0) + '%', 'Variabilidad (CV)', 'Desv. estándar ' + fx(est.sigma), est.cv > 30 ? 'alerta' : ''),
    est.n > 1 && est.media ? cifra((est.pend >= 0 ? '+' : '') + num(100 * est.pend / est.media, 1) + '%', 'Tendencia por mes', est.pend >= 0 ? 'al alza' : 'a la baja') : null,
    est.media ? cifra((est.ultimo.v >= est.media ? '+' : '') + num(100 * (est.ultimo.v - est.media) / est.media, 1) + '%', 'Último vs promedio', nombrePeriodo(est.ultimo.mes)) : null
  ]) : null;
  const grafico = graficoSerie(serie, { titulo, unidad: M.u, tipo: cfg.tipo, capas: cfg.capas, est, etiquetaMes, imprimir });
  if (imprimir) return el('div', { class: 'analisis-punto imp' }, [cifras, grafico]);
  const controles = el('div', { class: 'controles-punto' }, [
    el('label', { text: 'Métrica', 'data-ayuda': null }, [selF([...Object.entries(METRICAS_GEN).map(([k, m]) => [k, `${m.t} (${m.u})`]),
      ['todas', 'Las tres juntas (kWh + h + kW)']], met, x => { cfg.metrica = x; alCambiar(); })]),
    el('label', { text: 'Gráfico' }, [selF([['barras', 'Barras'], ['linea', 'Línea']], cfg.tipo, x => { cfg.tipo = x; alCambiar(); })]),
    el('div', { class: 'capas-punto' }, [el('span', { class: 'seg-tit', text: 'Mostrar' }),
      el('div', { class: 'capas-ops' }, Object.entries(CAPAS_PUNTO).map(([k, t]) => el('label', { class: 'check-linea capa-op', 'data-ayuda': AYUDA_CAPA[k] }, [
        el('input', { type: 'checkbox', checked: cfg.capas[k] || null, onchange: e => { cfg.capas[k] = e.target.checked; alCambiar(); } }),
        el('span', { text: ' ' + t }), el('span', { class: 'info', 'aria-hidden': 'true', text: 'i' })])))])
  ]);
  return el('section', { class: 'analisis-punto seccion' }, [
    el('div', { class: 'analisis-cab' }, [el('h3', { text: 'Análisis · ' + (uno ? genNombre(uno.g) : 'parque filtrado') }),
      el('span', { class: 'ayuda', 'data-ayuda': AYUDA_GEN[met], tabindex: '0', text: 'ⓘ Cómo se calcula ' + M.t.toLowerCase() })]),
    controles, cifras, grafico]);
}

/* Las tres medidas de los generadores en un gráfico: energía en barras, horas y
   potencia en líneas sobre su propio eje. Sirve para ver de una mirada si un mes
   generó menos porque estuvo menos horas o porque estuvo menos cargado. */
function panelGeneracionCombinado(filas, meses, cfg, { uno, alCambiar, imprimir = false }) {
  const variosAnios = new Set(meses.map(m => m.slice(0, 4))).size > 1;
  const etiquetaMes = m => { const t = nombrePeriodo(m).split(' ')[0].slice(0, 3); return variosAnios ? `${t}-${m.slice(2, 4)}` : t; };
  const porMes = meses.map((m, i) => {
    const items = filas.map(x => ({ g: x.g, r: x.por[i].r }));
    // El kW de varios equipos se suma: es la potencia que estaba dando el parque.
    const kw = items.some(x => x.r.kw != null) ? items.reduce((a, x) => a + (x.r.kw || 0), 0) : null;
    return { etiqueta: etiquetaMes(m), valores: { kwh: agregarGen(items, 'kwh'), horas: agregarGen(items, 'horas'), kw } };
  });
  const quien = uno ? genNombre(uno.g) : `${filas.length} equipos`;
  const grafico = graficoCombinado(porMes, {
    titulo: `${quien} · energía, horas y potencia`,
    series: [{ clave: 'kwh', nombre: 'Energía generada', unidad: 'kWh', tipo: 'barra' },
             { clave: 'horas', nombre: 'Horas de marcha', unidad: 'h', tipo: 'linea' },
             { clave: 'kw', nombre: 'Potencia leída', unidad: 'kW', tipo: 'linea' }] });
  const tot = k => porMes.reduce((a, p) => a + (p.valores[k] || 0), 0);
  const cifra = (v, k, extra) => el('div', { class: 'cifra' }, [
    el('div', { class: 'v', text: v }), el('div', { class: 'k', text: k }),
    extra ? el('div', { class: 's', text: extra }) : null]);
  const horas = tot('horas');
  const cifras = el('div', { class: 'cifras-punto' }, [
    cifra(num(tot('kwh')) + ' kWh', 'Energía del periodo'),
    cifra(num(horas) + ' h', 'Horas del periodo'),
    horas ? cifra(num(tot('kwh') / horas) + ' kW', 'Potencia media', 'Energía ÷ horas') : null
  ]);
  if (imprimir) return el('div', { class: 'analisis-punto imp' }, [cifras, grafico]);
  const controles = el('div', { class: 'controles-punto' }, [
    el('label', { text: 'Métrica' }, [selF([...Object.entries(METRICAS_GEN).map(([k, m]) => [k, `${m.t} (${m.u})`]),
      ['todas', 'Las tres juntas (kWh + h + kW)']], 'todas', x => { cfg.metrica = x; alCambiar(); })])
  ]);
  return el('section', { class: 'analisis-punto seccion' }, [
    el('div', { class: 'analisis-cab' }, [el('h3', { text: 'Análisis · ' + (uno ? genNombre(uno.g) : 'parque filtrado') }),
      el('span', { class: 'ayuda', text: 'Las barras y el eje izquierdo son kWh; las líneas y el eje derecho, horas y kW.' })]),
    controles, cifras, grafico]);
}

// ---------- Excel del informe de generación (lo que está en pantalla) ----------
async function excelGeneracion(datos, F, paso, opts = {}) {
  await cargarJSZip();
  const R = window.RESPALDO;
  const { meses, d, filas } = datos;
  const desde = meses[0], hasta = meses[meses.length - 1];
  paso('Consultando combustible y movimientos…');
  const ids = new Set(filas.map(x => x.g.id));
  const [rec, mov, est] = await Promise.all([
    sb.from('v_recargas').select('*').gte('periodo', desde).lte('periodo', hasta).order('fecha_hora'),
    sb.from('generador_movimientos').select('*, generador:generadores(n_equipo, n_interno)').order('fecha'),
    // El estado que se vio el día de cada toma: no es el estado de todo el mes.
    sb.from('generador_estado_toma').select('*').order('periodo')
  ]);
  for (const r of [rec, mov]) if (r.error) throw r.error;
  const estados = est.error ? [] : (est.data || []);
  const estadoEn = (gid, mes) => estados.find(e => e.generador_id === gid && String(e.periodo).slice(0, 10) === mesSiguiente(mes));
  const ultimoEstado = gid => estados.filter(e => e.generador_id === gid).slice(-1)[0] || null;
  // Las lecturas importadas no traen usuario: el responsable viaja en la observación.
  const quienTomo = l => !l ? '' : (S.catalogo?.gente?.[l.tomada_por] || (l.origen === 'importacion'
    ? ((l.observacion || '').split(' · ').find(t => t.startsWith('Responsable en planilla: '))?.slice(25) || 'Planilla')
    : ''));
  const rango = desde === hasta ? nombrePeriodo(desde) : `${nombrePeriodo(desde)} a ${nombrePeriodo(hasta)}`;
  const sel = F.equipos.length === 1 ? genNombre(filas[0].g) : F.propiedad ? (F.propiedad === 'Propio' ? 'Generadores propios' : 'Generadores de arriendo') : 'Todo el parque';
  const cabM = meses.map(m => nombrePeriodo(m).split(' ')[0].slice(0, 3) + '-' + m.slice(2, 4));
  const r3 = v => v == null ? '' : Math.round(v * 1000) / 1000;
  const r1 = v => v == null ? '' : Math.round(v * 10) / 10;
  const porMes = mt => [['N° interno', 'Equipo', 'Propiedad', 'Pot. nominal kW', ...cabM, ['kwh', 'horas', 'litros'].includes(mt) ? 'Total' : 'Periodo'],
    ...filas.map(x => [x.g.n_interno || '', x.g.n_equipo, x.g.propiedad || '', Number(x.g.potencia_nominal_kw) || '',
      ...x.por.map(p => { const v = agregarGen([{ g: x.g, r: p.r }], mt); return mt === 'lkwh' ? r3(v) : mt === 'factor' ? r1(v) : (v ?? ''); }),
      mt === 'lkwh' ? r3(x.tot[mt]) : mt === 'factor' ? r1(x.tot[mt]) : (x.tot[mt] ?? '')])];
  const tomas = [];
  for (const x of filas) for (const p of x.por) {
    const r = p.r; if (!r.toma) continue;
    tomas.push([nombrePeriodo(p.m), x.g.n_interno || '', x.g.n_equipo, r.toma.fecha_lectura ? fechaHoraCL(r.toma.fecha_lectura) : '',
      r.kwhAcum ?? '', r.horAcum ?? '', r.kw ?? '', S.catalogo?.gente?.[r.toma.tomada_por] || '']);
  }
  /* ---- Estado del parque: la foto de hoy, una fila por equipo ----
     Es la hoja con la que trabaja Casa de Fuerza: el acumulado que marca cada
     equipo en su última toma, con su estado, ubicación y sincronismo. */
  const ultimaToma = x => [...x.por].reverse().find(p => p.r.toma) || null;
  const parque = [['N° interno', 'Equipo', 'Marca', 'Propiedad', 'Pot. nominal kW', 'Carga base kW',
                   'POT. leída kW', 'kWh generado (acumulado)', 'Horómetro', 'Ubicación', 'Sincronismo',
                   'Estado', 'Estado visto en', 'Combustible', 'Observaciones']];
  for (const x of filas) {
    const u = ultimaToma(x), rr = u ? u.r : null;
    const e = ultimoEstado(x.g.id);
    parque.push([x.g.n_interno || '', x.g.n_equipo, x.g.proveedor || '', x.g.propiedad || '',
      Number(x.g.potencia_nominal_kw) || '', Number(x.g.carga_base_kw) || '',
      rr && rr.kw != null ? rr.kw : '', rr && rr.kwhAcum != null ? rr.kwhAcum : '',
      rr && rr.horAcum != null ? rr.horAcum : '',
      x.g.ubicacion || '', x.g.sincronismo || '', x.g.estado || '',
      e ? fechaCorta(e.observado_en) : (rr && rr.toma ? fechaCorta(rr.toma.fecha_lectura) : ''),
      x.g.combustible || '', x.g.observaciones || '']);
  }

  /* ---- una hoja por generador ----
     La planilla que Casa de Fuerza lleva a mano: un mes por fila, con lo que marcaba
     el equipo en cada toma y lo que generó ese mes, más el gráfico de las tres curvas. */
  const usadas = new Set(['Portada', 'Estado del parque', 'Resumen', 'kWh por mes', 'Horas por mes',
    'Litros por mes', 'L-kWh por mes', 'Factor por mes', 'Tomas', 'Combustible', 'Movimientos']);
  const hojasGen = filas.map(x => {
    const g = x.g;
    const cuerpo = x.por.map(({ m, r }) => {
      const e = estadoEn(g.id, m);
      return [nombrePeriodo(m).replace(/^./, c => c.toUpperCase()),
        r.toma ? fechaCorta(r.toma.fecha_lectura) : r.vacio,
        r.kw != null ? r.kw : '', r.kwhAcum != null ? r.kwhAcum : '',
        r.kwhMes != null ? { v: r.kwhMes, fuente: 'b' } : '',
        r.horAcum != null ? r.horAcum : '', r.horasMes != null ? r.horasMes : '',
        r.litros != null ? r.litros : '',
        r.factor != null ? { v: r1(r.factor), s: 'pct' } : '',
        e ? e.estado : '', quienTomo(r.toma)];
    });
    const ficha = [g.proveedor, g.propiedad,
      g.potencia_nominal_kw ? `Potencia nominal ${num(g.potencia_nominal_kw)} kW` : null,
      g.carga_base_kw ? `Carga base ${num(g.carga_base_kw)} kW` : null,
      g.ubicacion ? `Ubicación ${g.ubicacion}` : null,
      g.sincronismo, g.combustible, g.estado ? `Estado hoy: ${g.estado}` : null
    ].filter(Boolean).join(' · ');
    return {
      nombre: nombreHoja(genNombre(g), usadas), encabezado: 'Casa de Fuerza',
      tabla: { nombre: 'G' + g.id, franjas: false },
      intro: [`${genNombre(g)} · ${rango}`, ficha,
        'kWh acumulado y horómetro: lo que marcaba el equipo en la toma. kWh y horas del mes: la diferencia con la toma anterior.',
        'La potencia en kW es la del momento de la toma, y el estado es el que se vio ese día.'],
      filas: [['Mes', 'Fecha de la toma', 'POT. (kW)', 'kWh acumulado', 'kWh del mes',
               'Horómetro', 'Horas del mes', 'Litros del mes', 'Factor de carga %',
               'Estado en la toma', 'Responsable'], ...cuerpo],
      grafico: { titulo: `${genNombre(g)} · energía, horas y potencia`, cat: 0,
        ejeIzq: 'kWh del mes', ejeDer: 'Horas y kW',
        series: [
          { col: 4, nombre: 'kWh del mes', tipo: 'bar',  eje: 1, color: '4F6F7A' },
          { col: 6, nombre: 'Horas del mes', tipo: 'line', eje: 2, color: 'C08A2E' },
          { col: 2, nombre: 'POT. leída (kW)', tipo: 'line', eje: 2, color: '2E7D6B' }
        ] }
    };
  });

  const hojas = [
    { nombre: 'Portada', portada: true, anchos: [24, 70], encabezado: 'Casa de Fuerza', filas: [
      [{ v: 'Volta · Casa de Fuerza', fuente: 'nota' }], [{ v: 'Informe de generación', fuente: 'grande' }],
      [{ v: `${sel} · ${rango}`, fuente: 'titulo' }], [],
      [{ v: 'Generado', fuente: 'b' }, fechaHoraCL(new Date().toISOString())], [{ v: 'Por', fuente: 'b' }, S.usuario.nombre], [],
      [{ v: 'Contenido', fuente: 'titulo' }],
      [{ v: 'Estado del parque', fuente: 'b' }, 'La foto de hoy: acumulado, potencia leída, estado, ubicación y sincronismo de cada equipo.'],
      [{ v: 'Resumen', fuente: 'b' }, 'Un equipo por fila con lo del periodo: kWh, horas, factor de carga, litros y L/kWh.'],
      [{ v: 'kWh por mes · Horas por mes · Litros por mes', fuente: 'b' }, 'Un equipo por fila y un mes por columna.'],
      [{ v: 'L-kWh por mes · Factor por mes', fuente: 'b' }, 'Indicadores de eficiencia y carga, mes a mes.'],
      [{ v: 'Tomas', fuente: 'b' }, 'Las tomas de cierre de cada mes: kWh acumulado, horómetro y kW.'],
      [{ v: 'Combustible', fuente: 'b' }, 'Cada carga del periodo.'], [{ v: 'Movimientos', fuente: 'b' }, 'Ingresos, devoluciones y traslados.'],
      [{ v: 'Una hoja por equipo', fuente: 'b' }, `${filas.length} hoja(s) al final: la historia mes a mes de cada generador, con su gráfico.`], [],
      [{ v: 'Solo meses cerrados: un mes cierra con la toma del día 1 del mes siguiente.', fuente: 'nota' }]] },
    { nombre: 'Resumen', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Resumen', totales: { etiqueta: 'Total filtrado', desde: 5, hasta: 8 } },
      intro: [`Casa de Fuerza · ${sel} · ${rango}`, 'kWh y horas = toma de cierre − toma anterior. Factor de carga = kW medio ÷ potencia nominal.'],
      filas: [['N° interno', 'Equipo', 'Propiedad', 'Marca', 'Pot. nominal kW', 'kWh', 'Horas', 'Litros', 'Factor de carga %', 'L/kWh', 'Meses con dato', 'Estado', 'Ubicación'],
        ...filas.map(x => [x.g.n_interno || '', x.g.n_equipo, x.g.propiedad || '', x.g.proveedor || '', Number(x.g.potencia_nominal_kw) || '',
          x.tot.kwh ?? '', x.tot.horas ?? '', x.tot.litros ?? '', x.tot.factor != null ? { v: r1(x.tot.factor), s: 'pct' } : '', r3(x.tot.lkwh),
          { v: x.nMeses, s: 'ent' }, x.g.estado || '', x.g.ubicacion || ''])] },
    ...['kwh', 'horas', 'litros', 'lkwh', 'factor'].map(mt => ({
      nombre: { kwh: 'kWh por mes', horas: 'Horas por mes', litros: 'Litros por mes', lkwh: 'L-kWh por mes', factor: 'Factor por mes' }[mt],
      encabezado: 'Casa de Fuerza', tabla: { nombre: 'T_' + mt, ...(['kwh', 'horas', 'litros'].includes(mt) ? { totales: { etiqueta: 'Total', desde: 4 } } : {}) },
      intro: [`${METRICAS_GEN[mt].t} (${METRICAS_GEN[mt].u}) · ${rango}`, AYUDA_GEN[mt]], filas: porMes(mt) })),
    { nombre: 'Tomas', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Tomas' },
      intro: ['Tomas de cierre', 'El mes es el que cierra la toma (la del 1 de octubre cierra septiembre).'],
      filas: [['Mes que cierra', 'N° interno', 'Equipo', 'Fecha de la toma', 'kWh acumulado', 'Horómetro', 'kW', 'Tomada por'],
        ...(tomas.length ? tomas : [['', '', 'Sin tomas en el periodo']])] },
    { nombre: 'Combustible', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Combustible', totales: { etiqueta: 'Total', desde: 3 } },
      intro: [`Combustible · ${rango}`, 'Cada carga registrada.'],
      filas: [['Fecha', 'Generador', 'Combustible', 'Litros', 'Origen', 'Guía', 'Anotó', 'Registró'],
        ...((rec.data || []).filter(r => !r.anulada && ids.has(r.generador_id)).map(r => [fechaHoraCL(r.fecha_hora), r.n_equipo, r.combustible || '',
          Number(r.litros), r.origen || '', r.guia || '', r.operador || '', r.registrado_por_nombre || '']))] },
    { nombre: 'Movimientos', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Movimientos' },
      intro: ['Movimientos de equipos', 'Ingresos, devoluciones y traslados.'],
      filas: [['Fecha', 'Generador', 'Movimiento', 'Horómetro', 'kWh', 'Ubicación', 'Observaciones'],
        ...((mov.data || []).filter(m => ids.has(m.generador_id)).map(m => [m.fecha, m.generador ? (m.generador.n_interno ? m.generador.n_interno + ' · ' : '') + m.generador.n_equipo : '',
          m.tipo, m.horometro != null ? Number(m.horometro) : '', m.kwh != null ? Number(m.kwh) : '', m.ubicacion || '', m.observaciones || '']))] },
    ...hojasGen
  ];
  // la foto del parque va justo después de la portada: es lo primero que se mira
  hojas.splice(1, 0, { nombre: 'Estado del parque', encabezado: 'Casa de Fuerza',
    tabla: { nombre: 'Parque' },
    intro: ['Casa de Fuerza · Estado del parque', `Al ${fechaCorta(new Date().toISOString())}.`,
      'El acumulado y la potencia son los de la ÚLTIMA toma de cada equipo dentro del periodo.',
      'El estado es el que se vio ese día: un equipo pudo cambiar de condición después.'],
    filas: parque });
  for (const h of hojas) if (h.filas.length === 1) h.filas.push(['', 'Sin datos en el periodo']);
  paso('Escribiendo el archivo…');
  const blob = await R.construirExcel(hojas);
  const nombre = `Generacion_${desde.slice(0, 7)}_a_${hasta.slice(0, 7)}_${R.limpio(sel)}.xlsx`;
  if (opts.devolver) return { blob, nombre };
  descargar(blob, nombre);
}

// ---------- vista para imprimir del informe de generación ----------
function imprimirGeneracion(datos, F) {
  const { meses, filas } = datos;
  const rango = meses.length === 1 ? nombrePeriodo(meses[0]) : `${nombrePeriodo(meses[0])} a ${nombrePeriodo(meses[meses.length - 1])}`;
  const uno = filas.length === 1 ? filas[0] : null;
  const sel = uno ? genNombre(uno.g) : F.propiedad ? (F.propiedad === 'Propio' ? 'Generadores propios' : 'Generadores de arriendo') : 'Todo el parque';
  const todos = filas.flatMap(x => x.por.map(p => ({ g: x.g, r: p.r })));
  const t = k => agregarGen(todos, k);
  const f0 = v => v == null ? '—' : num(v), f3 = v => v == null ? '—' : num(v, 3), fp = v => v == null ? '—' : num(v) + '%';
  const cuerpo = [];
  for (const [titulo, arr] of [['GENERADORES PROPIOS', filas.filter(x => x.g.propiedad === 'Propio')], ['GENERADORES DE ARRIENDO', filas.filter(x => x.g.propiedad !== 'Propio')]]) {
    if (!arr.length) continue;
    cuerpo.push(el('tr', { class: 'grupo' }, [el('td', { colspan: 10, text: titulo })]));
    for (const x of arr) cuerpo.push(el('tr', {}, [tdx(x.g.n_interno || '—'), tdx(x.g.n_equipo), tdx(num(x.g.potencia_nominal_kw), 1),
      tdx(f0(x.tot.kwh), 1, 'total'), tdx(f0(x.tot.horas), 1), tdx(fp(x.tot.factor), 1), tdx(f0(x.tot.litros), 1), tdx(f3(x.tot.lkwh), 1),
      tdx(`${x.nMeses}/${meses.length}`, 1), tdx(x.g.estado || '—')]));
    const it = arr.flatMap(x => x.por.map(p => ({ g: x.g, r: p.r })));
    cuerpo.push(el('tr', { class: 'suma' }, [el('td', { colspan: 3, text: 'Subtotal' }), tdx(f0(agregarGen(it, 'kwh')), 1), tdx(f0(agregarGen(it, 'horas')), 1),
      tdx(fp(agregarGen(it, 'factor')), 1), tdx(f0(agregarGen(it, 'litros')), 1), tdx(f3(agregarGen(it, 'lkwh')), 1), el('td', { colspan: 2 })]));
  }
  const matriz = meses.length > 1 ? el('table', { class: 'planilla' }, [
    el('thead', {}, [el('tr', {}, [thx('Equipo'), ...meses.map(m => thx(nombrePeriodo(m).split(' ')[0].slice(0, 3), 1)), thx('Total kWh', 1)])]),
    el('tbody', {}, [...filas.map(x => el('tr', {}, [tdx(genNombre(x.g)), ...x.por.map(p => tdx(p.r.kwhMes != null ? num(p.r.kwhMes) : p.r.vacio, 1)), tdx(f0(x.tot.kwh), 1, 'total')])),
      el('tr', { class: 'suma' }, [tdx('Total'), ...meses.map((m, i) => tdx(f0(agregarGen(filas.map(x => ({ g: x.g, r: x.por[i].r })), 'kwh')), 1)), tdx(f0(t('kwh')), 1)])])]) : null;
  const hoja = el('div', { class: 'hoja hoja-informe' }, [
    cabHoja('Casa de Fuerza · Generación · ' + sel, rango + ' · solo meses cerrados'),
    el('p', { style: 'margin-bottom:6px', html: `<b>Energía:</b> ${t('kwh') != null ? num(t('kwh')) + ' kWh' : '—'} &nbsp;·&nbsp; <b>Horas:</b> ${f0(t('horas'))} &nbsp;·&nbsp; ` +
      `<b>Combustible:</b> ${t('litros') != null ? num(t('litros')) + ' L' : '—'} &nbsp;·&nbsp; <b>L/kWh:</b> ${f3(t('lkwh'))} &nbsp;·&nbsp; <b>Factor de carga:</b> ${fp(t('factor'))}` }),
    meses.length > 1 ? panelGeneracion(filas, meses, F.graf, { uno, imprimir: true }) : null,
    el('table', { class: 'planilla' }, [
      el('thead', {}, [el('tr', {}, [thx('N° int.'), thx('Equipo'), thx('Pot. kW', 1), thx('kWh', 1), thx('Horas', 1), thx('F. carga', 1),
        thx('Litros', 1), thx('L/kWh', 1), thx('Meses', 1), thx('Estado')])]),
      el('tbody', {}, cuerpo)]),
    !uno && matriz ? el('h2', { text: 'Energía generada por mes (kWh)' }) : null, !uno ? matriz : null,
    el('div', { class: 'pie-informe' }, [
      el('p', { text: 'kWh y horas del mes = toma del día 1 del mes siguiente − toma anterior. Factor de carga = kW medio ÷ potencia nominal. L/kWh solo con meses con cargas registradas.' }),
      el('p', { style: 'margin-top:14px', text: 'Revisado por: ______________________________     Firma: ____________________' })])
  ]);
  imprimirHoja(hoja, true);
}

/* ===================================================================
   CASA DE FUERZA · GENERADORES (el parque)
   Inventario del parque con filtros, a pantalla completa; Excel e impresión.
   =================================================================== */
async function vistaGeneradores(c) {
  S.parque = S.parque || { estado: 'faena', propiedad: '', buscar: '' };
  const P = S.parque;
  const zona = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando el parque…' })]);
  const zonaF = el('div');
  c.append(zonaF, zona);

  let gens = [];
  try {
    const { data, error } = await sb.from('v_generadores').select('*').order('n_equipo');
    if (error) throw error;
    gens = data || [];
    await idb.guardar('catalogo', { clave: 'generadores', datos: gens });
  } catch (e) {
    const local = await idb.leer('catalogo', 'generadores');
    gens = local ? local.datos : (S.catalogo.generadores || []);
    if (!navigator.onLine) toast('Sin señal: se muestra el parque de la última vez.');
  }
  const puedeAdmin = ['admin', 'supervisor', 'casa_fuerza'].includes(S.usuario.rol);
  const fuera = g => ['Devuelto', 'De baja'].includes(g.estado);
  const ESTADOS = [['faena', 'En faena'], ['Operando', 'Operando'], ['detenidos', 'En faena sin operar'], ['fuera', 'Devueltos / de baja'], ['', 'Todos']];
  const pasa = g => (P.estado === '' || (P.estado === 'faena' && !fuera(g)) || (P.estado === 'Operando' && g.estado === 'Operando') ||
      (P.estado === 'detenidos' && !fuera(g) && g.estado !== 'Operando') || (P.estado === 'fuera' && fuera(g))) &&
    (!P.propiedad || (P.propiedad === 'Propio') === (g.propiedad === 'Propio')) &&
    (!P.buscar || sinAcentos([g.n_interno, g.n_equipo, g.proveedor, g.modelo, g.ubicacion].join(' ')).includes(sinAcentos(P.buscar)));

  const buscar = el('input', { type: 'search', value: P.buscar, placeholder: 'N° interno, equipo, marca, ubicación…',
    oninput: e => { P.buscar = e.target.value; clearTimeout(buscar._t); buscar._t = setTimeout(pintar, 200); } });
  function pintarF() {
    zonaF.replaceChildren(el('div', { class: 'filtros-rep filtros-parque seccion' }, [
      campoF('f-ver', 'Estado', selF(ESTADOS, P.estado, v => { P.estado = v; pintar(); })),
      campoF('f-grupo', 'Propiedad', selF([['', 'Todos'], ['Propio', 'Propios'], ['Arriendo', 'Arriendo']], P.propiedad, v => { P.propiedad = v; pintar(); })),
      campoF('f-buscar', 'Buscar', buscar),
      el('div', { class: 'f-acciones' }, [
        el('button', { class: 'btn', text: 'Descargar Excel', onclick: () => excelParque(gens.filter(pasa)) }),
        el('button', { class: 'btn', text: 'Vista para imprimir', onclick: () => imprimirParque(gens.filter(pasa)) }),
        puedeAdmin ? el('button', { class: 'btn primario', text: '＋ Generador nuevo', onclick: () => editarGenerador(null) }) : null])
    ]));
  }
  function pintar() {
    const vivos = gens.filter(g => !fuera(g));
    const operando = vivos.filter(g => g.estado === 'Operando');
    const sinIngreso = vivos.filter(g => !g.ingreso_fecha);
    const vis = gens.filter(pasa).sort(ordenGen);
    // Las acciones van bajo el nombre: así la tabla cabe en pantalla y no hay columna escondida a la derecha.
    const fila = g => [
      el('div', { class: 'gen-celda' }, [
        el('button', { class: 'celda-cons gen-titulo', title: 'Ficha del equipo', text: g.n_interno ? `${g.n_interno} · ${g.n_equipo}` : g.n_equipo, onclick: () => fichaGenerador(g) }),
        el('div', { class: 'gen-acc' }, [
          el('button', { class: 'btn-texto chico', text: 'Registrar', title: 'Ingreso, traslado o devolución', onclick: () => movimientoGenerador(g) }),
          el('button', { class: 'btn-texto chico', text: 'Historial', onclick: () => historialGenerador(g) }),
          fuera(g) ? null : el('button', { class: 'btn-texto chico', text: 'QR', title: 'Etiqueta QR del equipo', onclick: () => abrirEtiquetaGenerador(g) }),
          puedeAdmin ? el('button', { class: 'btn-texto chico', text: 'Editar', onclick: () => editarGenerador(g) }) : null])]),
      g.propiedad === 'Arriendo' ? `Arriendo · ${g.proveedor || '—'}` : (g.proveedor || 'Propio'), g.modelo || '—',
      num(g.potencia_nominal_kw), pillEstadoGen(g.estado), g.ubicacion || '—',
      g.ingreso_fecha ? fechaCorta(g.ingreso_fecha) : (fuera(g) ? '—' : el('span', { class: 'pill warn', text: 'sin ingreso' })),
      g.dias_en_faena ?? '—', g.horas_estadia != null ? num(g.horas_estadia) : '—',
      g.kwh_estadia != null ? num(g.kwh_estadia) : '—', g.litros_estadia != null ? num(g.litros_estadia) : '—'
    ];
    const cab = ['Equipo', 'Propiedad · marca', 'Modelo', 'Pot. kW', 'Estado', 'Ubicación', 'Ingreso', 'Días en faena',
                 'Horas estadía', 'kWh estadía', 'Litros estadía'];
    const grupos = [['Generadores propios', vis.filter(g => g.propiedad === 'Propio')], ['Generadores de arriendo', vis.filter(g => g.propiedad !== 'Propio')]]
      .filter(([, a]) => a.length).map(([n, a]) => ({ nombre: n, filas: a.map(fila) }));
    poner(zona,
      el('div', { class: 'kpis seccion kpis-cf' }, [
        kpi(operando.length, 'operando'),
        kpi(vivos.length - operando.length, 'en faena sin operar', vivos.length - operando.length ? 'aviso' : ''),
        kpi(potTxt(operando.reduce((a, g) => a + Number(g.potencia_nominal_kw || 0), 0)), 'potencia operando'),
        kpi(potTxt(vivos.reduce((a, g) => a + Number(g.potencia_nominal_kw || 0), 0)), 'potencia en faena'),
        kpi(sinIngreso.length, 'sin fecha de ingreso', sinIngreso.length ? 'aviso' : 'ok')
      ]),
      sinIngreso.length ? el('p', { class: 'banda warn', text: `${sinIngreso.length} generador(es) en faena sin movimiento de ingreso: ` +
        'sin esa fecha y ese horómetro no se puede saber cuánto generó cada uno en su estadía.' }) : null,
      vis.length ? tablaInforme(cab, grupos, cab.map((_, i) => i === 0 ? 'c-punto c-ancha' : [3, 7, 8, 9, 10].includes(i) ? 'num c-mes' : ''))
                 : el('p', { class: 'vacio', text: 'No hay equipos con esos filtros.' }),
      el('p', { class: 'ayuda', text: 'La toma mensual (kWh, horómetro y kW) se hace desde Terreno, grupo "Generadores", escaneando el QR del equipo. ' +
        'Aquí se registran el ingreso, los traslados y la devolución de cada equipo. Toca un equipo para ver su ficha.' }));
  }
  pintarF(); pintar();
}

async function excelParque(gens) {
  await cargarJSZip();
  const R = window.RESPALDO;
  const { data: mov } = await sb.from('generador_movimientos').select('*, generador:generadores(n_equipo, n_interno)').order('fecha');
  const ids = new Set(gens.map(g => g.id));
  const hojas = [
    { nombre: 'Parque', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Parque', totales: { etiqueta: 'Total', desde: 5, hasta: 6 } },
      intro: ['Casa de Fuerza · Parque de generadores', `Al ${fechaCorta(new Date().toISOString())}. Estadía = desde el ingreso a faena hasta la última toma.`],
      filas: [['N° interno', 'Equipo', 'Propiedad', 'Marca', 'Modelo', 'Pot. nominal kW', 'Estado', 'Combustible', 'Ubicación', 'Ingreso',
               'Días en faena', 'Horas estadía', 'kWh estadía', 'Litros estadía', 'Observaciones'],
        ...gens.slice().sort(ordenGen).map(g => [g.n_interno || '', g.n_equipo, g.propiedad || '', g.proveedor || '', g.modelo || '',
          Number(g.potencia_nominal_kw) || '', g.estado || '', g.combustible || '', g.ubicacion || '', g.ingreso_fecha || '',
          g.dias_en_faena ?? '', g.horas_estadia ?? '', g.kwh_estadia ?? '', g.litros_estadia ?? '', g.observaciones || ''])] },
    { nombre: 'Movimientos', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Movimientos' },
      intro: ['Movimientos de equipos', 'Ingresos, devoluciones y traslados.'],
      filas: [['Fecha', 'Generador', 'Movimiento', 'Horómetro', 'kWh', 'Ubicación', 'Observaciones'],
        ...((mov || []).filter(m => ids.has(m.generador_id)).map(m => [m.fecha, m.generador ? (m.generador.n_interno ? m.generador.n_interno + ' · ' : '') + m.generador.n_equipo : '',
          m.tipo, m.horometro != null ? Number(m.horometro) : '', m.kwh != null ? Number(m.kwh) : '', m.ubicacion || '', m.observaciones || '']))] }
  ];
  for (const h of hojas) if (h.filas.length === 1) h.filas.push(['', 'Sin datos']);
  descargar(await R.construirExcel(hojas), `Parque_generadores_${hoyISO()}.xlsx`);
}
function imprimirParque(gens) {
  const cuerpo = [];
  for (const [t, arr] of [['GENERADORES PROPIOS', gens.filter(g => g.propiedad === 'Propio')], ['GENERADORES DE ARRIENDO', gens.filter(g => g.propiedad !== 'Propio')]]) {
    if (!arr.length) continue;
    cuerpo.push(el('tr', { class: 'grupo' }, [el('td', { colspan: 11, text: t })]));
    for (const g of arr.sort(ordenGen)) cuerpo.push(el('tr', {}, [tdx(g.n_interno || '—'), tdx(g.n_equipo), tdx(g.proveedor || '—'), tdx(num(g.potencia_nominal_kw), 1),
      tdx(g.estado || '—'), tdx(g.ubicacion || '—'), tdx(g.ingreso_fecha ? fechaCorta(g.ingreso_fecha) : '—'), tdx(g.dias_en_faena ?? '—', 1),
      tdx(g.horas_estadia != null ? num(g.horas_estadia) : '—', 1), tdx(g.kwh_estadia != null ? num(g.kwh_estadia) : '—', 1),
      tdx(g.litros_estadia != null ? num(g.litros_estadia) : '—', 1)]));
  }
  imprimirHoja(el('div', { class: 'hoja hoja-informe' }, [
    cabHoja('Casa de Fuerza · Parque de generadores', `Al ${fechaCorta(new Date().toISOString())} · ${gens.length} equipos`),
    el('table', { class: 'planilla' }, [el('thead', {}, [el('tr', {}, [thx('N° int.'), thx('Equipo'), thx('Marca'), thx('Pot. kW', 1), thx('Estado'),
      thx('Ubicación'), thx('Ingreso'), thx('Días', 1), thx('Horas estadía', 1), thx('kWh estadía', 1), thx('Litros estadía', 1)])]), el('tbody', {}, cuerpo)]),
    el('div', { class: 'pie-informe' }, [el('p', { text: 'Estadía = desde el ingreso a faena hasta la última toma registrada.' })])]), true);
}

/* ===================================================================
   CASA DE FUERZA · COMBUSTIBLE · resumen del mes
   Debajo de la planilla del día: litros por día y por equipo, con filtro de
   equipos, gráfico, Excel e impresión. Mes de calendario de las cargas.
   =================================================================== */
async function resumenCombustible(cont) {
  S.comb = S.comb || { mes: hoyISO().slice(0, 7) + '-01', equipos: [] };
  const K = S.comb;
  const zona = el('div');
  const zonaF = el('div');
  cont.append(el('h3', { class: 'titulo-seccion', text: 'Resumen del mes' }), zonaF, zona);
  const meses = []; for (let i = 0; i < 24; i++) { const h = new Date(); meses.push(primerDiaDelMes(new Date(h.getFullYear(), h.getMonth() - i, 1))); }
  const gensTodos = (S.catalogo.generadores || []).slice().sort(ordenGen);
  let recs = [];
  function pintarF() {
    zonaF.replaceChildren(el('div', { class: 'filtros-rep filtros-comb seccion' }, [
      campoF('f-ver', 'Mes', selF(meses.map(m => [m, nombrePeriodo(m)]), K.mes, v => { K.mes = v; cargar(); })),
      campoF('f-puntos', 'Equipos', selectorMulti({ items: gensTodos.map(g => ({ id: g.id, nombre: genNombre(g), sub: g.combustible || '' })),
        elegidos: K.equipos, todosTxt: 'Todos los equipos', alAplicar: ids => { K.equipos = ids; pintarF(); pintar(); } })),
      el('div', { class: 'f-acciones' }, [
        el('button', { class: 'btn', text: 'Descargar Excel', onclick: () => excelComb() }),
        el('button', { class: 'btn', text: 'Vista para imprimir', onclick: () => imprimirComb() })])
    ]));
  }
  async function cargar() {
    zona.replaceChildren(el('p', { class: 'cargando', text: 'Cargando…' }));
    const { data, error } = await sb.from('v_recargas').select('*').eq('periodo', K.mes).order('fecha_hora');
    if (error) return zona.replaceChildren(el('p', { class: 'error', text: error.message }));
    recs = (data || []).filter(r => !r.anulada);
    pintar();
  }
  const filtradas = () => { const s = new Set(K.equipos); return recs.filter(r => !s.size || s.has(r.generador_id)); };
  const diasMes = () => {
    const fin = new Date(K.mes.slice(0, 4), +K.mes.slice(5, 7), 0).getDate();
    const ult = K.mes.slice(0, 7) === hoyISO().slice(0, 7) ? +hoyISO().slice(8, 10) : fin;
    return Array.from({ length: ult }, (_, i) => i + 1);
  };
  const gensDe = rs => { const ids = new Set(rs.map(r => r.generador_id)); const s = new Set(K.equipos);
    return gensTodos.filter(g => ids.has(g.id) || (s.size ? s.has(g.id) : g.activo !== false && !/gnl|gas/i.test(g.combustible || ''))); };
  const litrosDe = (rs, gid, d) => rs.filter(r => (gid == null || r.generador_id === gid) && (d == null || +r.fecha_dia.slice(8, 10) === d))
    .reduce((a, r) => a + Number(r.litros), 0);
  function pintar() {
    const rs = filtradas(), dias = diasMes(), gs = gensDe(rs);
    const total = litrosDe(rs), conCarga = dias.filter(d => litrosDe(rs, null, d)).length;
    const maxEq = gs.map(g => ({ g, l: litrosDe(rs, g.id) })).sort((a, b) => b.l - a.l)[0];
    const kpis = el('div', { class: 'kpis seccion kpis-cf' }, [
      kpi(num(total) + ' L', 'cargados en ' + nombrePeriodo(K.mes)), kpi(rs.length, 'cargas'),
      kpi(conCarga ? num(total / conCarga) + ' L' : '—', 'promedio por día con carga'),
      kpi(maxEq && maxEq.l ? genNombre(maxEq.g) : '—', maxEq && maxEq.l ? `más cargó · ${num(maxEq.l)} L` : 'más cargó')]);
    const graf = graficoBarras(dias.map(d => ({ etiqueta: String(d), valor: litrosDe(rs, null, d) })),
      { titulo: 'Litros por día' + (K.equipos.length === 1 ? ' · ' + genNombre(gs[0] || {}) : ''), unidad: 'L', alto: 220 });
    if (graf) graf.classList.add('fig-ancha');
    const celdaDia = d => el('button', { class: 'celda-cons', text: String(d), title: 'Abrir la planilla de ese día',
      onclick: () => { S.diaCF = K.mes.slice(0, 8) + String(d).padStart(2, '0'); render(); } });
    const grilla = el('div', { class: 'tabla-caja grilla-mes tabla-comb' }, [el('table', {}, [
      el('thead', {}, [el('tr', {}, [el('th', { class: 'c-punto', text: 'Generador' }), ...dias.map(d => el('th', {}, [celdaDia(d)])), el('th', { text: 'Total' })])]),
      el('tbody', {}, [
        ...gs.map(g => el('tr', {}, [el('td', { class: 'c-punto', text: g.n_interno ? `${g.n_interno} · ${g.n_equipo}` : g.n_equipo }),
          ...dias.map(d => { const v = litrosDe(rs, g.id, d); return el('td', { class: 'num', text: v ? num(v) : '' }); }),
          el('td', { class: 'num' }, [el('b', { text: (t => t ? num(t) : '')(litrosDe(rs, g.id)) })])])),
        el('tr', { class: 'fila-total' }, [el('td', { class: 'c-punto', text: 'Total del día' }),
          ...dias.map(d => { const v = litrosDe(rs, null, d); return el('td', { class: 'num', text: v ? num(v) : '' }); }),
          el('td', { class: 'num' }, [el('b', { text: num(total) })])])])])]);
    poner(zona, kpis, graf, grilla,
      el('p', { class: 'ayuda', text: 'Para revisar contra las hojas de papel. Toca un día para abrir su planilla arriba. Los L/kWh y el factor de carga están en Cierre del mes.' }));
  }
  async function excelComb() {
    await cargarJSZip();
    const R = window.RESPALDO, rs = filtradas(), dias = diasMes(), gs = gensDe(rs);
    const hojas = [
      { nombre: 'Por día', encabezado: 'Casa de Fuerza', tabla: { nombre: 'PorDia', totales: { etiqueta: 'Total', desde: 1 } },
        intro: [`Combustible · ${nombrePeriodo(K.mes)}`, 'Litros por generador y día.'],
        filas: [['Generador', ...dias.map(String), 'Total'], ...gs.map(g => [genNombre(g), ...dias.map(d => litrosDe(rs, g.id, d) || ''), litrosDe(rs, g.id)])] },
      { nombre: 'Cargas', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Cargas', totales: { etiqueta: 'Total', desde: 3 } },
        intro: [`Combustible · ${nombrePeriodo(K.mes)}`, 'Cada carga registrada.'],
        filas: [['Fecha', 'Generador', 'Combustible', 'Litros', 'Origen', 'Guía', 'Camión', 'Anotó', 'Registró'],
          ...rs.map(r => [fechaHoraCL(r.fecha_hora), r.n_equipo, r.combustible || '', Number(r.litros), r.origen || '', r.guia || '', r.camion || '',
            r.operador || '', r.registrado_por_nombre || ''])] }];
    for (const h of hojas) if (h.filas.length === 1) h.filas.push(['Sin cargas en el mes']);
    descargar(await R.construirExcel(hojas), `Combustible_${K.mes.slice(0, 7)}.xlsx`);
  }
  function imprimirComb() {
    const rs = filtradas(), dias = diasMes(), gs = gensDe(rs);
    const graf = graficoBarras(dias.map(d => ({ etiqueta: String(d), valor: litrosDe(rs, null, d) })), { titulo: 'Litros por día', unidad: 'L', alto: 150 });
    imprimirHoja(el('div', { class: 'hoja hoja-informe' }, [
      cabHoja('Casa de Fuerza · Combustible', `${nombrePeriodo(K.mes)} · ${num(litrosDe(rs))} L en ${rs.length} cargas`),
      graf,
      el('table', { class: 'planilla grilla-imp' }, [el('thead', {}, [el('tr', {}, [thx('Generador'), ...dias.map(d => thx(String(d), 1)), thx('Total', 1)])]),
        el('tbody', {}, [...gs.map(g => el('tr', {}, [tdx(g.n_interno || g.n_equipo), ...dias.map(d => tdx((v => v ? num(v) : '')(litrosDe(rs, g.id, d)), 1)),
          tdx(num(litrosDe(rs, g.id)), 1, 'total')])),
          el('tr', { class: 'suma' }, [tdx('Total'), ...dias.map(d => tdx((v => v ? num(v) : '')(litrosDe(rs, null, d)), 1)), tdx(num(litrosDe(rs)), 1)])])]),
      el('div', { class: 'pie-informe' }, [el('p', { style: 'margin-top:14px', text: 'Revisado por: ______________________________     Firma: ____________________' })])]), true);
  }
  pintarF(); cargar();
}

async function datosGeneradores(meses) {
  const { data: gens, error } = await sb.from('generadores').select('*');
  if (error) throw error;
  const puntos = gens.filter(g => g.punto_id).map(g => g.punto_id);
  const { data: vars, error: e2 } = await sb.from('variables').select('id, punto_id, nombre, unidad_display, formato_lectura')
    .in('punto_id', puntos.length ? puntos : [0]);
  if (e2) throw e2;
  const idsDe = {};                       // generador → { kwh, horas, kw } (ids de variable)
  for (const g of gens) {
    const suyas = (vars || []).filter(v => v.punto_id === g.punto_id);
    idsDe[g.id] = Object.fromEntries(Object.entries(VAR_GEN).map(([k, re]) => [k, suyas.find(v => re.test(v.nombre))]));
  }
  const ids = (vars || []).map(v => v.id);
  const tomas = meses.map(mesSiguiente);
  const [cons, lects, recs] = await Promise.all([
    traerTodo(() => sb.from('v_consumos').select('*')
      .in('variable_id', ids.length ? ids : [0]).in('mes', meses).order('variable_id').order('mes')),
    traerTodo(() => sb.from('lecturas').select('id, variable_id, periodo, valor, valor_display, valor_mwh, valor_kwh, fecha_lectura, sin_dato, es_reset, tomada_por, origen, observacion, fotos(id)')
      .in('variable_id', ids.length ? ids : [0]).in('periodo', tomas).neq('estado', 'descartada').order('id')),
    sb.from('v_recargas').select('generador_id, periodo, litros').in('periodo', meses).eq('anulada', false)
  ]);
  if (recs.error) throw recs.error;
  return { gens, idsDe, cons, lects, recs: recs.data || [] };
}

// Lo de un generador en un mes de consumo (la toma que lo cierra es la del mes siguiente).
function resumenGenerador(g, mes, d) {
  const iv = d.idsDe[g.id] || {};
  const c = k => iv[k] && d.cons.find(x => x.variable_id === iv[k].id && x.mes === mes);
  const l = k => iv[k] && d.lects.find(x => x.variable_id === iv[k].id && x.periodo === mesSiguiente(mes));
  const kwhMes = c('kwh') ? Number(c('kwh').consumo) : null;
  const horasMes = c('horas') ? Number(c('horas').consumo) : null;
  const litros = d.recs.filter(r => r.generador_id === g.id && r.periodo === mes).reduce((a, r) => a + Number(r.litros), 0) || null;
  const lk = l('kwh'), lh = l('horas'), lw = l('kw');
  const kwMedio = kwhMes != null && horasMes > 0 ? kwhMes / horasMes : null;
  return {
    kwhMes, horasMes, litros, kwMedio,
    factor: kwMedio != null && g.potencia_nominal_kw ? 100 * kwMedio / Number(g.potencia_nominal_kw) : null,
    lPorKwh: litros && kwhMes > 0 ? litros / kwhMes : null,
    kwhAcum: lk && !lk.sin_dato ? Number(lk.valor) : null,
    horAcum: lh && !lh.sin_dato ? Number(lh.valor) : null,
    kw: lw && !lw.sin_dato ? Number(lw.valor) : null,
    toma: lk || lh || lw || null,
    vacio: vacioTxt(g.punto_id, mes),
    tomado: !!(lk || lh)
  };
}

const genNombre = g => g.n_interno ? `${g.n_interno} · ${g.n_equipo}` : g.n_equipo;
const ordenGen = (a, b) => (a.propiedad === 'Propio' ? 0 : 1) - (b.propiedad === 'Propio' ? 0 : 1) ||
  String(a.n_interno || a.n_equipo).localeCompare(String(b.n_interno || b.n_equipo), 'es', { numeric: true });
const pillEstadoGen = e => el('span', { class: 'pill ' + (e === 'Operando' ? 'ok'
  : ['Devuelto', 'De baja'].includes(e) ? 'neutro' : ['Fuera de servicio', 'Para devolución'].includes(e) ? 'bad' : 'warn'), text: e || '—' });

/* ---------- ficha del generador ----------
   Reemplaza la hoja por equipo: datos, ingreso y devolución, la tabla mensual
   (kW, kWh y horómetro de cada toma, con lo generado en el mes) y el gráfico. */
async function fichaGenerador(g) {
  modal(genNombre(g), el('p', { class: 'cargando', text: 'Cargando…' }), { completo: true, subtitulo: `${g.propiedad || ''} · ${g.proveedor || ''}` });
  const hoy = new Date();
  const meses = [];
  for (let i = 12; i >= 1; i--) meses.push(primerDiaDelMes(new Date(hoy.getFullYear(), hoy.getMonth() - i, 1)));
  let d, movs = [];
  try {
    d = await datosGeneradores(meses);
    const r = await sb.from('generador_movimientos').select('*').eq('generador_id', g.id).order('fecha');
    movs = r.data || [];
  } catch (e) { return modal(genNombre(g), el('p', { class: 'error', text: e.message || String(e) })); }
  g = d.gens.find(x => x.id === g.id) || g;
  const gente = S.catalogo?.gente || {};
  const filas = meses.map(m => ({ m, r: resumenGenerador(g, m, d) }));
  const conDato = filas.filter(x => x.r.tomado || x.r.kwhMes != null);
  const dato = (k, v) => el('div', { class: 'dato-gen' }, [el('small', { text: k }), el('b', { text: v ?? '—' })]);
  const ingreso = movs.filter(m => m.tipo === 'ingreso').pop();
  const devol = movs.filter(m => m.tipo === 'devolucion').pop();
  const mov = (titulo, m) => el('div', { class: 'card' }, [
    el('h4', { style: 'margin-top:0', text: titulo }),
    m ? el('p', { class: 'ayuda', text: `${fechaCorta(m.fecha)} · horómetro ${m.horometro != null ? num(m.horometro) : '—'} · ${m.kwh != null ? num(m.kwh) + ' kWh' : 'kWh —'}` +
      (m.observaciones ? ` · ${m.observaciones}` : '') }) : el('p', { class: 'ayuda', text: 'Sin registro.' })
  ]);
  // Las importadas no tienen usuario: el responsable de la planilla viaja en la observación.
  const autor = l => l ? (gente[l.tomada_por] || (l.origen === 'importacion'
    ? ((l.observacion || '').split(' · ').find(t => t.startsWith('Responsable en planilla: '))?.slice(25) || 'Planilla')
    : '—')) : '—';

  const cuerpo = el('div', {}, [
    el('div', { class: 'datos-gen' }, [
      dato('N° interno', g.n_interno), dato('TAG / N° equipo', g.n_equipo), dato('Marca', g.proveedor),
      dato('Propiedad', g.propiedad), dato('Potencia nominal', g.potencia_nominal_kw ? num(g.potencia_nominal_kw) + ' kW' : null),
      dato('Carga base', g.carga_base_kw ? num(g.carga_base_kw) + ' kW' : null), dato('Ubicación', g.ubicacion),
      dato('Sincronismo', g.sincronismo), dato('Combustible', g.combustible), dato('Estado', g.estado)
    ]),
    g.observaciones ? el('p', { class: 'banda neutro', text: g.observaciones }) : null,
    el('div', { class: 'grid2' }, [mov('Ingreso a faena', ingreso), mov('Devolución', devol)]),
    graficoCombinado(conDato.map(x => ({ etiqueta: nombrePeriodo(x.m).split(' ')[0].slice(0, 3),
      valores: { kwh: x.r.kwhMes, horas: x.r.horasMes, kw: x.r.kw } })), {
      titulo: 'Energía, horas y potencia por mes',
      series: [{ clave: 'kwh', nombre: 'Energía generada', unidad: 'kWh', tipo: 'barra' },
               { clave: 'horas', nombre: 'Horas de marcha', unidad: 'h', tipo: 'linea' },
               { clave: 'kw', nombre: 'Potencia leída', unidad: 'kW', tipo: 'linea' }] }),
    tabla(['Mes', 'Toma', 'kW', 'kWh acumulado', 'kWh del mes', 'Horómetro', 'Horas del mes', 'Factor carga', 'Litros', 'L/kWh', 'Tomada por'],
      [...filas].reverse().map(({ m, r }) => [
        nombrePeriodo(m), r.toma ? fechaCorta(r.toma.fecha_lectura) : '—', r.kw != null ? num(r.kw) : r.vacio,
        r.kwhAcum != null ? num(r.kwhAcum) : r.vacio, r.kwhMes != null ? el('b', { text: num(r.kwhMes) }) : r.vacio,
        r.horAcum != null ? num(r.horAcum) : r.vacio, r.horasMes != null ? num(r.horasMes) : r.vacio,
        r.factor != null ? num(r.factor) + '%' : '—', r.litros != null ? num(r.litros) : '—',
        r.lPorKwh != null ? num(r.lPorKwh, 3) : '—', autor(r.toma)]),
      { num: [2, 3, 4, 5, 6, 7, 8, 9] }),
    el('div', { class: 'fila', style: 'margin-top:12px' }, [
      el('button', { class: 'btn chico', text: 'PDF de la ficha', onclick: () => imprimirFichaGenerador(g, filas, ingreso, devol, autor) }),
      g.activo === false ? null : el('button', { class: 'btn chico', text: 'Etiqueta QR', onclick: () => abrirEtiquetaGenerador(g) }),
      el('button', { class: 'btn chico', text: 'Registrar ingreso / devolución', onclick: () => movimientoGenerador(g) }),
      ['admin', 'supervisor', 'casa_fuerza'].includes(S.usuario.rol)
        ? el('button', { class: 'btn chico', text: 'Editar datos', onclick: () => editarGenerador(g) }) : null,
      esSupervisor() ? el('button', { class: 'btn chico', text: 'No corresponde (n/c)…',
        onclick: () => gestionarNC(g.punto_id, genNombre(g), { alCambiar: () => fichaGenerador(g) }) }) : null
    ])
  ]);
  modal(genNombre(g), cuerpo, { completo: true, subtitulo: `${g.propiedad || ''} · ${g.proveedor || ''}` });
}

/* ---------- PDF y respaldo de Casa de Fuerza ----------
   Mismo mecanismo que el informe de consumos: una hoja en blanco y negro que el
   navegador guarda como PDF. El cierre va en A4 horizontal (son muchas columnas). */
/* El navegador propone el nombre del PDF a partir del título de la pestaña.
   Pasando `nombre` el archivo sale ya bautizado y los informes se pueden
   guardar todos en una carpeta sin tener que renombrarlos uno por uno. */
function imprimirHoja(hoja, horizontal = false, nombre = null) {
  const cont = document.getElementById('impresion');
  const pagina = horizontal ? el('style', { id: 'pagina-h', text: '@page{size:letter landscape;margin:9mm 10mm}' }) : null;
  if (pagina) document.head.append(pagina);
  const tituloPrevio = document.title;
  if (nombre) document.title = nombre;
  cont.replaceChildren(hoja);
  document.body.classList.add('imprimiendo');
  const limpiar = () => {
    document.body.classList.remove('imprimiendo');
    cont.replaceChildren();
    if (pagina) pagina.remove();
    if (nombre) document.title = tituloPrevio;
    window.removeEventListener('afterprint', limpiar);
  };
  window.addEventListener('afterprint', limpiar);
  setTimeout(() => window.print(), 150);
}

const cabHoja = (titulo, sub) => el('table', { class: 'cab-informe' }, [el('tbody', {}, [el('tr', {}, [
  el('td', {}, [el('h1', { text: titulo }), el('p', { text: sub })]),
  el('td', { class: 'num', html: `Algorta Norte · Casa de Fuerza<br>${esc(S.usuario.nombre)}<br>${fechaCorta(new Date().toISOString())}` })
])])]);
const thx = (t, n) => el('th', { class: n ? 'num' : null, text: t });
const tdx = (t, n, cl) => el('td', { class: [n ? 'num' : '', cl || ''].join(' ').trim() || null, text: t ?? '—' });

async function imprimirCierreCF(mes, d) {
  const filas = d.gens.map(g => ({ g, r: resumenGenerador(g, mes, d) }))
    .filter(({ g, r }) => g.activo || r.kwhMes != null || r.tomado).sort((a, b) => ordenGen(a.g, b.g));
  const suma = (arr, k) => arr.reduce((a, x) => a + (x.r[k] || 0), 0);
  let avisos = [];
  try {
    const ids = d.gens.filter(g => g.punto_id).map(g => g.punto_id);
    const r = await sb.from('avisos').select('punto_id, descripcion, severidad, abierto_en, categoria:catalogo_avisos(categoria)')
      .neq('estado', 'resuelto').in('punto_id', ids.length ? ids : [0]);
    avisos = r.data || [];
  } catch { /* el PDF sale igual */ }
  const cuerpo = [];
  for (const [titulo, arr] of [['GENERADORES PROPIOS', filas.filter(x => x.g.propiedad === 'Propio')],
                               ['GENERADORES DE ARRIENDO', filas.filter(x => x.g.propiedad !== 'Propio')]]) {
    if (!arr.length) continue;
    cuerpo.push(el('tr', { class: 'grupo' }, [el('td', { colspan: 13, text: titulo })]));
    for (const { g, r } of arr) cuerpo.push(el('tr', {}, [
      tdx(g.n_interno || '—'), tdx(g.n_equipo), tdx(num(g.potencia_nominal_kw), 1), tdx(r.kw != null ? num(r.kw) : r.vacio, 1),
      tdx(r.kwhAcum != null ? num(r.kwhAcum) : (r.vacio === 'n/c' ? 'n/c' : g.activo ? 'sin toma' : 's/d'), 1),
      tdx(r.kwhMes != null ? num(r.kwhMes) : r.vacio, 1, 'total'), tdx(r.horAcum != null ? num(r.horAcum) : r.vacio, 1),
      tdx(r.horasMes != null ? num(r.horasMes) : r.vacio, 1), tdx(r.factor != null ? num(r.factor) + '%' : '—', 1),
      tdx(r.litros != null ? num(r.litros) : '—', 1), tdx(r.lPorKwh != null ? num(r.lPorKwh, 3) : '—', 1),
      tdx(g.estado || '—'), tdx(g.ubicacion || '—')]));
    cuerpo.push(el('tr', { class: 'suma' }, [el('td', { colspan: 5, text: 'Subtotal' }), tdx(num(suma(arr, 'kwhMes')), 1),
      tdx(''), tdx(num(suma(arr, 'horasMes')), 1), tdx(''), tdx(suma(arr, 'litros') ? num(suma(arr, 'litros')) : '—', 1),
      el('td', { colspan: 3 })]));
  }
  const kwh = suma(filas, 'kwhMes'), lit = suma(filas, 'litros');
  const kwhD = filas.filter(x => x.r.litros).reduce((a, x) => a + (x.r.kwhMes || 0), 0);
  const nomGen = id => { const g = d.gens.find(x => x.punto_id === id); return g ? genNombre(g) : '—'; };
  const hoja = el('div', { class: 'hoja hoja-informe' }, [
    cabHoja('Casa de Fuerza · Cierre de generadores', nombrePeriodo(mes).replace(/^./, c => c.toUpperCase()) +
      ` · toma del ${fechaCorta(mesSiguiente(mes))}`),
    el('p', { style: 'margin-bottom:8px', html:
      `<b>Energía generada:</b> ${num(kwh)} kWh &nbsp;·&nbsp; <b>Horas de marcha:</b> ${num(suma(filas, 'horasMes'))} h &nbsp;·&nbsp; ` +
      `<b>Combustible:</b> ${lit ? num(lit) + ' L' : '—'} &nbsp;·&nbsp; <b>L/kWh (diésel):</b> ${lit && kwhD ? num(lit / kwhD, 3) : '—'}` }),
    el('table', { class: 'planilla' }, [
      el('thead', {}, [el('tr', {}, [thx('N° int.'), thx('Equipo'), thx('Pot. nom. kW', 1), thx('kW toma', 1), thx('kWh acumulado', 1),
        thx('kWh del mes', 1), thx('Horómetro', 1), thx('Horas mes', 1), thx('F. carga', 1), thx('Litros', 1), thx('L/kWh', 1),
        thx('Estado'), thx('Ubicación')])]),
      el('tbody', {}, cuerpo)
    ]),
    avisos.length ? el('div', {}, [el('h2', { text: `Avisos abiertos (${avisos.length})` }),
      el('table', { class: 'planilla' }, [
        el('thead', {}, [el('tr', {}, [thx('Generador'), thx('Categoría'), thx('Severidad'), thx('Abierto'), thx('Descripción')])]),
        el('tbody', {}, avisos.map(a => el('tr', {}, [tdx(nomGen(a.punto_id)), tdx(a.categoria?.categoria), tdx(a.severidad),
          tdx(fechaCorta(a.abierto_en)), tdx(a.descripcion)])))])]) : null,
    el('div', { class: 'pie-informe' }, [
      el('p', { text: 'kWh y horas del mes = toma del día 1 del mes siguiente − toma anterior. Factor de carga = kW medio (kWh ÷ horas) sobre la potencia nominal. ' +
        'Litros = cargas de combustible registradas en el mes.' }),
      el('p', { style: 'margin-top:18px', text: 'Revisado por: ______________________________     Firma: ____________________' })
    ])
  ]);
  imprimirHoja(hoja, true);
}

function imprimirFichaGenerador(g, filas, ingreso, devol, autor) {
  const dato = (k, v) => el('tr', {}, [el('th', { text: k }), el('td', { text: v ?? '—' })]);
  const mov = m => m ? `${fechaCorta(m.fecha)} · horómetro ${m.horometro != null ? num(m.horometro) : '—'} · ${m.kwh != null ? num(m.kwh) + ' kWh' : 'kWh —'}` : 'Sin registro';
  const conKwh = filas.filter(x => x.r.kwhMes != null);
  const hoja = el('div', { class: 'hoja hoja-informe' }, [
    cabHoja('Ficha del generador · ' + genNombre(g), `${g.propiedad || ''} · ${g.proveedor || ''}`),
    el('table', { class: 'planilla', style: 'width:60%' }, [el('tbody', {}, [
      dato('N° interno', g.n_interno), dato('TAG / N° equipo', g.n_equipo), dato('Marca', g.proveedor),
      dato('Potencia nominal', g.potencia_nominal_kw ? num(g.potencia_nominal_kw) + ' kW' : null),
      dato('Carga base', g.carga_base_kw ? num(g.carga_base_kw) + ' kW' : null), dato('Ubicación', g.ubicacion),
      dato('Sincronismo', g.sincronismo), dato('Combustible', g.combustible), dato('Estado', g.estado),
      dato('Ingreso a faena', mov(ingreso)), dato('Devolución', mov(devol)), dato('Observaciones', g.observaciones)])]),
    conKwh.length > 1 ? graficoBarras(conKwh.map(x => ({ etiqueta: nombrePeriodo(x.m).split(' ')[0].slice(0, 3), valor: x.r.kwhMes })),
      { titulo: 'Energía generada por mes', unidad: 'kWh', alto: 170 }) : null,
    el('h2', { text: 'Tomas mensuales' }),
    el('table', { class: 'planilla' }, [
      el('thead', {}, [el('tr', {}, [thx('Mes'), thx('Toma'), thx('kW', 1), thx('kWh acumulado', 1), thx('kWh del mes', 1),
        thx('Horómetro', 1), thx('Horas del mes', 1), thx('F. carga', 1), thx('Litros', 1), thx('L/kWh', 1), thx('Tomada por')])]),
      el('tbody', {}, [...filas].reverse().map(({ m, r }) => el('tr', {}, [
        tdx(nombrePeriodo(m)), tdx(r.toma ? fechaCorta(r.toma.fecha_lectura) : '—'), tdx(r.kw != null ? num(r.kw) : r.vacio, 1),
        tdx(r.kwhAcum != null ? num(r.kwhAcum) : r.vacio, 1), tdx(r.kwhMes != null ? num(r.kwhMes) : r.vacio, 1, 'total'),
        tdx(r.horAcum != null ? num(r.horAcum) : r.vacio, 1), tdx(r.horasMes != null ? num(r.horasMes) : r.vacio, 1),
        tdx(r.factor != null ? num(r.factor) + '%' : '—', 1), tdx(r.litros != null ? num(r.litros) : '—', 1),
        tdx(r.lPorKwh != null ? num(r.lPorKwh, 3) : '—', 1), tdx(autor(r.toma))])))
    ]),
    el('div', { class: 'pie-informe' }, [el('p', { text: 'Generado con la app Volta (beta).' })])
  ]);
  imprimirHoja(hoja, false);
}

// ZIP del mes: Excel (portada, cierre, lecturas, combustible, movimientos) y las
// fotos de la toma que cierra el mes, una carpeta por generador.
async function respaldoCF(mes, d, paso) {
  if (typeof JSZip === 'undefined') {
    paso('Cargando el compresor…');
    await new Promise((ok, mal) => { const sc = document.createElement('script'); sc.src = 'jszip.js'; sc.onload = ok; sc.onerror = mal; document.head.append(sc); });
  }
  const R = window.RESPALDO;
  const toma = mesSiguiente(mes);
  const ids = Object.values(d.idsDe).flatMap(x => Object.values(x).filter(Boolean).map(v => v.id));
  paso('Consultando lecturas y combustible…');
  const [lec, rec, mov] = await Promise.all([
    sb.from('lecturas').select('id, variable_id, periodo, valor, valor_display, valor_mwh, valor_kwh, fecha_lectura, sin_dato, es_reset, tomada_por, origen, observacion, fotos(id, storage_path, orden)')
      .in('variable_id', ids.length ? ids : [0]).eq('periodo', toma).neq('estado', 'descartada'),
    sb.from('v_recargas').select('*').eq('periodo', mes).order('fecha_hora'),
    sb.from('generador_movimientos').select('*, generador:generadores(n_equipo, n_interno)').order('fecha')
  ]);
  for (const r of [lec, rec, mov]) if (r.error) throw r.error;
  const genDeVar = {};
  for (const g of d.gens) for (const v of Object.values(d.idsDe[g.id] || {})) if (v) genDeVar[v.id] = { g, v };
  const gente = S.catalogo?.gente || {};
  const quien = l => gente[l.tomada_por] || (l.origen === 'importacion'
    ? ((l.observacion || '').split(' · ').find(t => t.startsWith('Responsable en planilla: '))?.slice(25) || 'Planilla') : '');
  const fecha = iso => new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit',
    year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '');

  const filas = d.gens.map(g => ({ g, r: resumenGenerador(g, mes, d) }))
    .filter(({ g, r }) => g.activo || r.kwhMes != null || r.tomado).sort((a, b) => ordenGen(a.g, b.g));
  const nm = nombrePeriodo(mes);
  const hojas = [
    { nombre: 'Portada', portada: true, anchos: [24, 70], encabezado: 'Casa de Fuerza', filas: [
      [{ v: 'Volta · Casa de Fuerza', fuente: 'nota' }], [{ v: 'Generadores', fuente: 'grande' }],
      [{ v: nm.replace(/^./, c => c.toUpperCase()) + ` · toma del ${fechaCorta(toma)}`, fuente: 'titulo' }], [],
      [{ v: 'Generado', fuente: 'b' }, fecha(new Date().toISOString())], [{ v: 'Por', fuente: 'b' }, S.usuario.nombre], [],
      [{ v: 'Contenido', fuente: 'titulo' }],
      [{ v: 'Cierre', fuente: 'b' }, 'Un generador por fila: kWh y horas del mes, factor de carga, litros y L/kWh.'],
      [{ v: 'Lecturas', fuente: 'b' }, 'La toma que cierra el mes, con quién la tomó.'],
      [{ v: 'Combustible', fuente: 'b' }, 'Cada carga del mes.'],
      [{ v: 'Movimientos', fuente: 'b' }, 'Ingresos, devoluciones y traslados de equipos.'],
      [{ v: 'Fotos/', fuente: 'b' }, 'Las fotos de la toma, una carpeta por generador.']] },
    { nombre: 'Cierre', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Cierre', totales: { etiqueta: 'Total filtrado', desde: 5, hasta: 8 } },
      intro: [`Casa de Fuerza · Cierre de generadores · ${nm}`, 'kWh y horas del mes = toma del día 1 del mes siguiente − toma anterior.'],
      filas: [['N° interno', 'Equipo', 'Propiedad', 'Marca', 'Pot. nominal kW', 'kWh del mes', 'Horas del mes', 'Litros',
               'kW toma', 'kWh acumulado', 'Horómetro', 'Factor de carga %', 'L/kWh', 'Estado', 'Sincronismo', 'Ubicación', 'Observaciones'],
        ...filas.map(({ g, r }) => [g.n_interno || '', g.n_equipo, g.propiedad || '', g.proveedor || '', Number(g.potencia_nominal_kw) || '',
          r.kwhMes ?? '', r.horasMes ?? '', r.litros ?? '', r.kw ?? '', r.kwhAcum ?? '', r.horAcum ?? '',
          r.factor != null ? { v: Math.round(r.factor * 10) / 10, s: 'pct' } : '', r.lPorKwh != null ? Math.round(r.lPorKwh * 1000) / 1000 : '',
          g.estado || '', g.sincronismo || '', g.ubicacion || '', g.observaciones || ''])] },
    { nombre: 'Lecturas', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Lecturas' },
      intro: [`Casa de Fuerza · Toma del ${fechaCorta(toma)}`, 'Valores en kWh, horas y kW.'],
      filas: [['N° interno', 'Equipo', 'Lectura', 'Valor', 'Fecha', 'Tomada por', 'Fotos', 'Observación'],
        ...(lec.data || []).filter(l => genDeVar[l.variable_id]).map(l => {
          const { g, v } = genDeVar[l.variable_id];
          return [g.n_interno || '', g.n_equipo, v.nombre, l.sin_dato ? 'sin dato' : Number(l.valor), fecha(l.fecha_lectura),
            quien(l), { v: (l.fotos || []).length, s: 'ent' }, l.observacion || ''];
        })] },
    { nombre: 'Combustible', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Combustible', totales: { etiqueta: 'Total', desde: 3 } },
      intro: [`Casa de Fuerza · Combustible de ${nm}`, 'Cada carga registrada en el mes.'],
      filas: [['Fecha', 'Generador', 'Combustible', 'Litros', 'Origen', 'Anotó', 'Registró'],
        ...(rec.data || []).filter(r => !r.anulada).map(r => [fecha(r.fecha_hora), r.n_equipo, r.combustible || '', Number(r.litros),
          r.origen || '', r.operador || '', r.registrado_por_nombre || ''])] },
    { nombre: 'Movimientos', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Movimientos' },
      intro: ['Casa de Fuerza · Movimientos de equipos', 'Ingresos, devoluciones y traslados.'],
      filas: [['Fecha', 'Generador', 'Movimiento', 'Horómetro', 'kWh', 'Ubicación', 'Observaciones'],
        ...(mov.data || []).map(m => [m.fecha, m.generador ? (m.generador.n_interno ? m.generador.n_interno + ' · ' : '') + m.generador.n_equipo : '',
          m.tipo, m.horometro != null ? Number(m.horometro) : '', m.kwh != null ? Number(m.kwh) : '', m.ubicacion || '', m.observaciones || ''])] }
  ];
  if (hojas[2].filas.length === 1) hojas[2].filas.push(['', '', 'Sin lecturas de esta toma']);
  if (hojas[3].filas.length === 1) hojas[3].filas.push(['', 'Sin cargas en el mes', '', 0]);
  if (hojas[4].filas.length === 1) hojas[4].filas.push(['', 'Sin movimientos registrados']);

  const zip = new JSZip();
  paso('Armando el Excel…');
  zip.file(`Casa_de_Fuerza_${mes.slice(0, 7)}.xlsx`, await R.construirExcel(hojas));
  const conFoto = (lec.data || []).filter(l => genDeVar[l.variable_id] && (l.fotos || []).length);
  let n = 0, total = conFoto.reduce((a, l) => a + l.fotos.length, 0);
  for (const l of conFoto) {
    const { g, v } = genDeVar[l.variable_id];
    const carpeta = 'Fotos/' + R.limpio(genNombre(g));
    for (const [i, f] of fotosOrdenadas(l).entries()) {
      paso(`Descargando fotos… ${++n} de ${total}`);
      const { data: url } = await sb.storage.from(C.BUCKET).createSignedUrl(f.storage_path, 900);
      if (!url?.signedUrl) continue;
      const blob = await (await fetch(url.signedUrl)).blob();
      zip.file(`${carpeta}/${String(l.fecha_lectura).slice(0, 10)}_${R.limpio(v.nombre)}${l.fotos.length > 1 ? '_foto' + (i + 1) : ''}.jpg`, blob);
    }
  }
  paso('Comprimiendo…');
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  descargar(blob, `Respaldo_Casa_de_Fuerza_${mes.slice(0, 7)}.zip`);
  toast(`Respaldo listo: ${filas.length} generadores y ${n} fotos`);
}

/* ---------------- alta, edición y baja de generadores ---------------- */
const PROPIEDAD_GEN = ['Arriendo', 'Propio'];
const COMBUSTIBLES_GEN = ['Diesel', 'GNL', 'Bunker'];

function editarGenerador(g) {
  const nuevo = !g;
  g = g || {};
  const f = {
    n_equipo: el('input', { value: g.n_equipo || '', placeholder: 'XCES 442' }),
    n_interno: el('input', { value: g.n_interno || '', placeholder: 'G-10' }),
    propiedad: el('select'),
    proveedor: el('input', { value: g.proveedor || '', placeholder: 'Aggreko, Enerfrost…' }),
    modelo: el('input', { value: g.modelo || '' }),
    potencia: el('input', { type: 'number', step: '1', inputmode: 'numeric',
      value: g.potencia_nominal_kw ?? '', placeholder: 'kW' }),
    ubicacion: el('input', { value: g.ubicacion || '', placeholder: 'CFA, Chancado, Poza Intermedia…' }),
    estado: el('select'),
    sincronismo: el('input', { value: g.sincronismo || '', placeholder: 'Carga Base, Load Sharing…' }),
    combustible: el('select'),
    recargas: el('input', { type: 'checkbox', checked: (nuevo ? true : g.registra_recargas) || null }),
    obs: el('textarea', { value: g.observaciones || '' }),
    activo: el('input', { type: 'checkbox', checked: (nuevo ? true : g.activo) || null })
  };
  for (const p of PROPIEDAD_GEN)
    f.propiedad.append(el('option', { value: p, selected: p === (g.propiedad || 'Arriendo') || null, text: p }));
  for (const e_ of ESTADOS_GEN)
    f.estado.append(el('option', { value: e_, selected: e_ === (g.estado || 'Disponible') || null, text: e_ }));
  for (const cb of COMBUSTIBLES_GEN)
    f.combustible.append(el('option', { value: cb, selected: cb === (g.combustible || 'Diesel') || null, text: cb }));

  const cuerpo = el('div', {}, [
    el('label', { text: 'Número de equipo' }, [f.n_equipo]),
    el('label', { text: 'Número interno' }, [f.n_interno]),
    el('label', { text: 'Propiedad' }, [f.propiedad]),
    el('label', { text: 'Proveedor' }, [f.proveedor]),
    el('label', { text: 'Modelo' }, [f.modelo]),
    el('label', { text: 'Potencia nominal (kW)' }, [f.potencia]),
    el('label', { text: 'Ubicación' }, [f.ubicacion]),
    el('label', { text: 'Estado' }, [f.estado]),
    el('label', { text: 'Sincronismo' }, [f.sincronismo]),
    el('label', { text: 'Combustible' }, [f.combustible]),
    el('label', { class: 'fila' }, [f.recargas, el('span', { text: 'Registra cada carga en la bitácora (si no, se mide una vez al mes en Combustible → Medición mensual)' })]),
    el('label', { text: 'Observaciones' }, [f.obs]),
    el('label', { class: 'fila' }, [f.activo, el('span', { text: 'Activo (aparece en el parque)' })]),
    el('p', { class: 'ayuda', text:
      'El estado que se ve en el parque lo manda el último movimiento registrado. ' +
      'Acá se corrige la ficha del equipo, no su historia.' }),
    el('button', { class: 'btn guardar grande', style: 'margin-top:14px',
      text: nuevo ? 'Crear el generador' : 'Guardar', onclick: async e => {
        if (!f.n_equipo.value.trim()) return toast('Ponle el número de equipo', true);
        e.target.disabled = true;
        const { data: idGen, error } = await sb.rpc('guardar_generador', {
          p_id: g.id ?? null,
          p_n_equipo: f.n_equipo.value.trim(),
          p_n_interno: f.n_interno.value.trim() || null,
          p_propiedad: f.propiedad.value,
          p_proveedor: f.proveedor.value.trim() || null,
          p_modelo: f.modelo.value.trim() || null,
          p_potencia_kw: f.potencia.value === '' ? null : Number(f.potencia.value),
          p_ubicacion: f.ubicacion.value.trim() || null,
          p_estado: f.estado.value,
          p_sincronismo: f.sincronismo.value.trim() || null,
          p_combustible: f.combustible.value,
          p_registra_recargas: f.recargas.checked,
          p_obs: f.obs.value.trim() || null,
          p_activo: f.activo.checked
        });
        if (error) { e.target.disabled = false; return toast(error.message, true); }
        // Cada generador es un punto de Terreno: se crea si falta y se mantiene al día.
        try { await asegurarPuntoGenerador(idGen ?? g.id); }
        catch (err) { toast('Generador guardado, pero no se pudo preparar su punto de Terreno: ' + (err.message || err), true); }
        e.target.disabled = false;
        cerrarModal(); toast(nuevo ? 'Generador creado' : 'Generador actualizado'); render();
      } })
  ]);

  if (!nuevo) cuerpo.append(
    el('button', { class: 'btn peligro', style: 'margin-top:18px', text: 'Eliminar este generador',
      onclick: () => eliminarCosa({
        rpc: 'eliminar_generador', id: { p_id: g.id }, nombre: g.n_equipo, que: 'el generador',
        desactivar: async () => (await sb.rpc('guardar_generador',
          { p_id: g.id, p_n_equipo: g.n_equipo, p_activo: false, p_estado: 'De baja' })).error
      }) }));

  modal(nuevo ? 'Generador nuevo' : g.n_equipo, cuerpo);
}

// El punto de Terreno de un generador: nombre "N° interno · equipo", grupo
// Generadores y tres lecturas (kWh generado, horas de marcha, potencia del momento).
// Si ya existe, solo se pone al día el nombre, la ubicación y si está activo.
async function asegurarPuntoGenerador(id) {
  if (!id) return;
  const { data: g, error } = await sb.from('generadores').select('*').eq('id', id).single();
  if (error) throw error;
  const nombre = (g.n_interno ? g.n_interno + ' · ' : '') + g.n_equipo;
  if (g.punto_id) {
    const r = await sb.from('puntos').update({ nombre, area: g.ubicacion, activo: g.activo }).eq('id', g.punto_id);
    if (r.error) throw r.error;
    return;
  }
  const { data: p, error: e1 } = await sb.from('puntos').insert({
    nombre, sitio_id: 3, area: g.ubicacion, tipo_equipo_id: 4, foto_obligatoria: true, activo: g.activo,
    fuente_origen: 'Casa de Fuerza', instruccion_lectura: 'Anota el kWh acumulado, el horómetro y la potencia del momento. Foto del display.'
  }).select('id').single();
  if (e1) throw e1;
  const grupo = (S.catalogo.grupos || []).find(x => x.nombre === 'Generadores');
  if (grupo) await sb.from('grupo_puntos').insert({ grupo_id: grupo.id, punto_id: p.id });
  const doble = g.formato_lectura === 'doble_mwh_kwh';
  const vars = [
    { p_nombre: 'Energía generada (kWh)', p_unidad_display: doble ? 'MWh' : 'kWh', p_unidad_reporte: 'kWh', p_formato: doble ? 'doble_mwh_kwh' : 'simple', p_opcional: false, informe: true },
    { p_nombre: 'Horas de marcha', p_unidad_display: 'Hrs', p_unidad_reporte: 'Hrs', p_formato: 'simple', p_opcional: false, informe: true },
    { p_nombre: 'Potencia (kW)', p_unidad_display: 'kW', p_unidad_reporte: 'kW', p_formato: 'simple', p_opcional: true, informe: false }
  ];
  for (const { informe, ...v } of vars) {
    const { data: idVar, error: e2 } = await sb.rpc('guardar_variable', { p_id: null, p_punto_id: p.id, p_decimales: 0, p_principal: true, p_activo: true, ...v });
    if (e2) throw e2;
    await sb.from('variables').update({ en_informe: informe, ...(v.p_unidad_reporte === 'kW' ? { tipo_acumulacion: 'instantanea' } : {}) }).eq('id', idVar);
  }
  const r = await sb.from('generadores').update({ punto_id: p.id }).eq('id', id);
  if (r.error) throw r.error;
  await DB.descargarCatalogo().catch(() => {});
  S.catalogo = await DB.catalogo();
}

function movimientoGenerador(g) {
  const hoy = new Date().toISOString().slice(0, 10);
  const cuerpo = el('div');
  const selTipo = el('select', {}, Object.entries(TIPOS_MOV).map(([k, v]) =>
    el('option', { value: k, text: v, selected: (k === (g.ingreso_fecha ? 'lectura' : 'ingreso')) || null })));
  const fecha = el('input', { type: 'date', value: hoy, max: hoy });
  const horom = el('input', { type: 'number', step: '0.1', inputmode: 'decimal',
    placeholder: g.ultimo_horometro != null ? 'anterior: ' + num(g.ultimo_horometro) : '' });
  const kwh = el('input', { type: 'number', step: '1', inputmode: 'decimal',
    placeholder: g.ultimo_kwh != null ? 'anterior: ' + num(g.ultimo_kwh) : '' });
  const ubic = el('input', { type: 'text', value: g.ubicacion || '' });
  const motivo = el('input', { type: 'text', placeholder: 'por qué se registra' });
  const obs = el('textarea', { rows: 2 });
  const aviso = el('p', { class: 'banda warn', hidden: true });

  const revisar = () => {
    const h = Number(horom.value);
    aviso.hidden = true;
    if (horom.value !== '' && g.ultimo_horometro != null && h < Number(g.ultimo_horometro)) {
      aviso.textContent = `El horómetro que anotaste (${num(h)}) es menor que el último registrado ` +
        `(${num(g.ultimo_horometro)}). Puede ser un cambio de motor o un error de tipeo. ` +
        'Se guarda igual, pero explícalo en el motivo.';
      aviso.hidden = false;
    }
  };
  horom.addEventListener('input', revisar);

  const guardar = el('button', { class: 'btn guardar grande', text: 'Guardar movimiento',
    onclick: async () => {
      if (!fecha.value) return toast('Falta la fecha', true);
      const fila = {
        tipo: 'movimiento_generador', generador_id: g.id, movimiento: selTipo.value,
        fecha: fecha.value,
        horometro: horom.value === '' ? null : Number(horom.value),
        kwh: kwh.value === '' ? null : Number(kwh.value),
        ubicacion: ubic.value.trim() || null,
        motivo: motivo.value.trim() || null,
        observaciones: obs.value.trim() || null,
        dispositivo: navigator.userAgent.slice(0, 120)
      };
      guardar.disabled = true;
      if (navigator.onLine) {
        const { error } = await sb.rpc('mover_generador', {
          p_generador_id: fila.generador_id, p_tipo: fila.movimiento, p_fecha: fila.fecha,
          p_horometro: fila.horometro, p_kwh: fila.kwh, p_ubicacion: fila.ubicacion,
          p_motivo: fila.motivo, p_obs: fila.observaciones, p_dispositivo: fila.dispositivo
        });
        guardar.disabled = false;
        if (error) return toast(error.message, true);
        toast('Movimiento registrado');
      } else {
        await DB.encolar(fila);
        await actualizarConexion();
        toast('Guardado en el dispositivo. Se enviará cuando vuelva la señal.');
      }
      cerrarModal();
      render();
    } });

  poner(cuerpo,
    el('p', { class: 'ayuda', html: `<b>${esc(g.n_equipo)}</b> · ${esc(g.proveedor || '')} · ${num(g.potencia_nominal_kw)} kW` }),
    el('label', { text: 'Tipo de movimiento' }, [selTipo]),
    el('label', { text: 'Fecha' }, [fecha]),
    el('label', { text: 'Horómetro (h)' }, [horom]),
    aviso,
    el('label', { text: 'Energía acumulada del equipo (kWh)' }, [kwh]),
    el('label', { text: 'Ubicación' }, [ubic]),
    el('label', { text: 'Motivo' }, [motivo]),
    el('label', { text: 'Observaciones' }, [obs]),
    guardar,
    el('div', { class: 'fila seccion' }, ESTADOS_GEN.filter(e => e !== g.estado).map(e =>
      el('button', { class: 'btn chico', text: 'Marcar ' + e, onclick: async () => {
        const m = prompt(`Motivo para marcar ${g.n_equipo} como ${e}:`) || '';
        const { error } = await sb.rpc('estado_generador',
          { p_generador_id: g.id, p_estado: e, p_motivo: m });
        if (error) return toast(error.message, true);
        cerrarModal(); toast('Estado actualizado'); render();
      } }))),
    el('p', { class: 'ayuda', text: 'Cambiar el estado necesita señal: queda registrado en la auditoría.' })
  );
  modal('Movimiento de generador', cuerpo);
}

async function historialGenerador(g) {
  const cuerpo = el('div', {}, [el('p', { class: 'cargando', text: 'Cargando…' })]);
  modal('Historial · ' + g.n_equipo, cuerpo);
  const [mov, rec] = await Promise.all([
    sb.from('generador_movimientos').select('*').eq('generador_id', g.id).order('fecha', { ascending: false }),
    sb.from('v_recargas').select('*').eq('generador_id', g.id).order('fecha_hora', { ascending: false }).limit(50)
  ]);
  const nombres = S.catalogo.gente || {};
  poner(cuerpo,
    el('h4', { text: 'Movimientos' }),
    (mov.data || []).length
      ? tabla(['Fecha', 'Tipo', 'Horómetro', 'kWh', 'Motivo', 'Quién'],
          mov.data.map(m => [fechaCorta(m.fecha), TIPOS_MOV[m.tipo] || m.tipo,
            m.horometro != null ? num(m.horometro) : '—', m.kwh != null ? num(m.kwh) : '—',
            m.motivo || m.observaciones || '—', nombres[m.registrado_por] || '—']), { num: [2, 3] })
      : el('p', { class: 'vacio', text: 'Sin movimientos registrados.' }),
    el('h4', { text: 'Últimas recargas' }),
    (rec.data || []).length
      ? tabla(['Fecha', 'Litros', 'Origen', 'Guía', 'Quién'],
          rec.data.map(r => [fechaHora(r.fecha_hora), num(r.litros), r.origen || '—', r.guia || '—',
            r.registrado_por_nombre || '—']), { num: [1] })
      : el('p', { class: 'vacio', text: 'Sin recargas registradas.' })
  );
}

/* ===================================================================
   VISTA · CASA DE FUERZA · RECARGAS DE COMBUSTIBLE
   Varias por turno. Se anotan en el momento, con o sin señal.
   Los estanques BBA.4 y BBA.5 siguen midiéndose en el cierre de mes:
   esto es otra cosa, los litros que el camión deja en cada generador.
   =================================================================== */
const ORIGENES = ['BBA.4', 'BBA.5', 'Camión externo', 'Otro'];

/* ---------------- Combustible: la planilla del día ----------------
   Los operadores de Casa de Fuerza anotan a mano, cada día, los litros que le
   cargan a cada generador (una o varias veces). Esta pantalla es para pasar esa
   hoja de una vez: una fila por generador, una casilla por carga. Debajo, la
   grilla del mes (generador × día) para comparar contra el papel. */
const hoyISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/* ===================================================================
   CASA DE FUERZA · COMBUSTIBLE
   Tres pestañas, en el orden en que se usan:
   1. Bitácora del día · se transcribe la hoja del camión (o las dos hojas) tal cual:
      generador, litros, operador y hora. Se escribe el N° interno como viene en la hoja
      ("96", "G-96", "6.96"): la app lo reconoce contra el parque.
   2. Medición mensual · para los equipos que no anotan cada carga (registra_recargas =
      false): lectura inicial y final del medidor; la diferencia es el consumo del mes.
   3. Resumen del mes · litros por día y equipo, gráfico, Excel e impresión.
   =================================================================== */
// Reconoce el código escrito en la hoja: "96", "6.96", "G96", "g-96" → G-96.
function buscarGenerador(txt, gens) {
  const lim = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const t = lim(txt);
  if (!t) return null;
  const exacto = gens.find(g => lim(g.n_interno) === t || lim(g.n_equipo) === t);
  if (exacto) return exacto;
  const dig = t.replace(/^\D*6?(?=\d{2,3}$)/, '').replace(/^\D+/, '');   // "696" de "6.96" → "96"
  const porNum = gens.filter(g => { const n = lim(g.n_interno).replace(/^\D+/, ''); return n && (n === dig || n === t.replace(/^\D+/, '')); });
  return porNum.length === 1 ? porNum[0] : null;
}
const etiquetaGen = g => g ? (g.n_interno ? `${g.n_interno} · ${g.n_equipo}` : g.n_equipo) : '';

async function guardarRecargas(nuevas) {
  let ok = 0, enCola = 0, err = null;
  for (const f of nuevas) {
    if (navigator.onLine) {
      const { error } = await sb.rpc('registrar_recarga', {
        p_generador_id: f.generador_id, p_fecha_hora: f.fecha_hora, p_litros: f.litros, p_combustible: f.combustible || 'Diesel',
        p_origen: f.origen, p_guia: f.guia || null, p_camion: f.camion || null, p_horometro: f.horometro ?? null,
        p_operador: f.operador || null, p_obs: f.observaciones || null, p_dispositivo: f.dispositivo });
      if (error) { err = error; await DB.encolar({ tipo: 'recarga', ...f }); enCola++; } else ok++;
    } else { await DB.encolar({ tipo: 'recarga', ...f }); enCola++; }
  }
  await actualizarConexion();
  return { ok, enCola, err };
}

async function vistaRecargas(c) {
  S.combTab = S.combTab || 'bitacora';
  const tabs = el('div', { class: 'tabs-cf seccion' }, [segF([['bitacora', 'Bitácora del día'], ['mensual', 'Medición mensual'], ['resumen', 'Resumen del mes']],
    S.combTab, k => { S.combTab = k; render(); })]);
  const cola = (await DB.pendientes()).filter(x => x.tipo === 'recarga');
  c.append(tabs,
    cola.length ? el('p', { class: 'banda warn', text: `${cola.length} carga(s) guardadas en este dispositivo, todavía sin enviar: se envían solas con señal.` }) : '');
  const zona = el('div'); c.append(zona);
  if (S.combTab === 'resumen') return resumenCombustible(zona);
  if (S.combTab === 'mensual') return medicionMensual(zona);
  return bitacoraDia(zona);
}

async function bitacoraDia(c) {
  S.diaCF = S.diaCF || hoyISO();
  const dia = S.diaCF;
  const gens = (S.catalogo.generadores || []).filter(g => g.activo !== false).sort(ordenGen);
  const dlGen = el('datalist', { id: 'dl-gen' }, gens.map(g => el('option', { value: g.n_interno || g.n_equipo, text: etiquetaGen(g) })));
  // Operadores de cargas anteriores, para autocompletar el nombre.
  let previas = [], operadores = [];
  try {
    const desde = new Date(Date.now() - 90 * 864e5).toISOString();
    const { data } = await sb.from('v_recargas').select('*').gte('fecha_hora', desde).order('fecha_hora');
    previas = (data || []).filter(r => !r.anulada);
    operadores = [...new Set(previas.map(r => r.operador).filter(Boolean))].sort();
  } catch { /* sin red: igual se puede anotar */ }
  const dlOp = el('datalist', { id: 'dl-op' }, operadores.map(o => el('option', { value: o })));

  const inDia = el('input', { type: 'date', value: dia, max: hoyISO(), onchange: e => { if (e.target.value) { S.diaCF = e.target.value; render(); } } });
  const inCamion = el('input', { type: 'text', placeholder: 'Ej. GYCV-40', value: S.camionCF || '', oninput: e => { S.camionCF = e.target.value; } });
  const inConductor = el('input', { type: 'text', placeholder: 'Nombre del conductor', value: S.conductorCF || '', oninput: e => { S.conductorCF = e.target.value; } });
  const inHoja = el('input', { type: 'text', placeholder: 'N° de hoja (opcional)', value: '' });
  c.append(dlGen, dlOp, el('div', { class: 'filtros-rep filtros-bitacora seccion' }, [
    campoF('', 'Fecha de la hoja', inDia), campoF('', 'Patente del camión', inCamion),
    campoF('', 'Conductor', inConductor), campoF('', 'Hoja', inHoja)]));

  // ---- filas de la hoja ----
  const cuerpo = el('tbody');
  const filas = [];
  const total = el('b'), resumen = el('div', { class: 'chips-gen' });
  function recalcular() {
    let t = 0; const porGen = new Map();
    for (const f of filas) {
      const g = buscarGenerador(f.gen.value, gens), l = Number(f.litros.value);
      f.chip.textContent = f.gen.value ? (g ? etiquetaGen(g) : 'No es un generador del parque') : '';
      f.chip.className = 'chip-gen ' + (f.gen.value ? (g ? 'ok' : 'bad') : '');
      f.tr.classList.toggle('con-error', !!f.gen.value && !g);
      if (g && l > 0) { t += l; porGen.set(g, (porGen.get(g) || 0) + l); }
    }
    total.textContent = num(t) + ' L';
    resumen.replaceChildren(...[...porGen].sort((a, b) => ordenGen(a[0], b[0])).map(([g, l]) =>
      el('span', { class: 'pill neutro', text: `${g.n_interno || g.n_equipo}: ${num(l)} L` })));
  }
  function agregarFila(foco = false) {
    const i = filas.length;
    const f = {
      gen: el('input', { list: 'dl-gen', placeholder: 'G-96', autocomplete: 'off', class: 'in-gen' }),
      litros: el('input', { type: 'number', min: '1', step: '1', inputmode: 'numeric', placeholder: 'L', class: 'in-lit' }),
      operador: el('input', { list: 'dl-op', placeholder: 'Nombre', autocomplete: 'off' }),
      hora: el('input', { type: 'time', class: 'in-hora' }),
      horometro: el('input', { type: 'number', step: '0.1', inputmode: 'decimal', placeholder: 'opcional', class: 'in-hor' }),
      chip: el('span', { class: 'chip-gen' })
    };
    f.tr = el('tr', {}, [
      el('td', { class: 'num tenue-b', text: String(i + 1) }),
      el('td', {}, [f.gen, f.chip]), el('td', {}, [f.litros]), el('td', {}, [f.operador]), el('td', {}, [f.hora]), el('td', {}, [f.horometro]),
      el('td', {}, [el('button', { type: 'button', class: 'btn-texto chico', text: 'Quitar', title: 'Vaciar la fila',
        onclick: () => { for (const k of ['gen', 'litros', 'operador', 'hora', 'horometro']) f[k].value = ''; recalcular(); } })])]);
    for (const k of ['gen', 'litros']) f[k].addEventListener('input', recalcular);
    // En la hoja el operador se repite fila a fila: si se deja vacío, toma el de la fila anterior.
    f.gen.addEventListener('change', () => { if (f.gen.value && !f.operador.value && i > 0) f.operador.value = filas[i - 1].operador.value; });
    // Enter avanza como en una planilla; en el último campo crea la fila siguiente.
    const orden = [f.gen, f.litros, f.operador, f.hora, f.horometro];
    orden.forEach((inp, j) => inp.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return; e.preventDefault();
      if (j < orden.length - 1) return orden[j + 1].focus();
      if (i === filas.length - 1) agregarFila(true); else filas[i + 1].gen.focus();
    }));
    filas.push(f); cuerpo.append(f.tr);
    if (foco) f.gen.focus();
  }
  for (let i = 0; i < 12; i++) agregarFila();

  const btnGuardar = el('button', { class: 'btn guardar grande', text: 'Guardar la hoja', onclick: async () => {
    const malas = filas.filter(f => f.gen.value && !buscarGenerador(f.gen.value, gens));
    if (malas.length) return toast(`${malas.length} fila(s) con un código que no es un generador del parque: corrígelas o vacíalas.`, true);
    const sinLitros = filas.filter(f => f.gen.value && !(Number(f.litros.value) > 0));
    if (sinLitros.length) return toast(`${sinLitros.length} fila(s) sin litros.`, true);
    const nuevas = [];
    filas.forEach((f, k) => {
      const g = buscarGenerador(f.gen.value, gens), l = Number(f.litros.value);
      if (!g || !(l > 0)) return;
      // Sin hora: 08:00, 08:01… para que dos cargas iguales del día no se tomen por la misma.
      const hh = f.hora.value || `08:${String(k).padStart(2, '0')}`;
      nuevas.push({ generador_id: g.id, fecha_hora: new Date(`${dia}T${hh}:00`).toISOString(), litros: l,
        combustible: g.combustible || 'Diesel', origen: 'Bitácora camión', camion: inCamion.value.trim() || null,
        guia: inHoja.value.trim() || null, horometro: f.horometro.value ? Number(f.horometro.value) : null,
        operador: f.operador.value.trim() || null,
        observaciones: inConductor.value.trim() ? 'Conductor: ' + inConductor.value.trim() : null,
        dispositivo: 'Bitácora · ' + navigator.userAgent.slice(0, 80) });
    });
    if (!nuevas.length) return toast('La hoja está vacía', true);
    btnGuardar.disabled = true;
    const r = await guardarRecargas(nuevas);
    toast(`${r.ok} carga(s) guardadas` + (r.enCola ? ` · ${r.enCola} quedaron en el dispositivo y se envían con señal` : ''), !!r.err && !r.ok);
    render();
  } });

  const yaDelDia = previas.filter(r => r.fecha_dia === dia);
  c.append(
    el('div', { class: 'card bitacora seccion' }, [
      el('div', { class: 'fila entre' }, [el('h3', { style: 'margin:0', text: `Hoja del ${fechaCorta(dia)}` }),
        el('span', { class: 'ayuda', text: 'Escribe el N° interno como viene en la hoja (96, 6.96 o G-96). Enter pasa al campo siguiente.' })]),
      el('div', { class: 'tabla-caja tabla-bitacora' }, [el('table', {}, [
        el('thead', {}, [el('tr', {}, ['#', 'Generador', 'Litros', 'Operador', 'Hora', 'Horómetro', ''].map(h => el('th', { text: h })))]), cuerpo])]),
      el('div', { class: 'pie-bitacora' }, [
        el('button', { type: 'button', class: 'btn', text: '+ 5 filas', onclick: () => { for (let i = 0; i < 5; i++) agregarFila(); } }),
        el('div', { class: 'crece' }, [el('div', { class: 'total-hoja' }, [el('span', { text: 'Total de la hoja: ' }), total]), resumen]),
        btnGuardar])]),
    el('div', { class: 'seccion' }, [
      el('h3', { class: 'titulo-seccion', text: `Ya registrado el ${fechaCorta(dia)}` + (yaDelDia.length ? ` · ${num(yaDelDia.reduce((a, r) => a + Number(r.litros), 0))} L` : '') }),
      yaDelDia.length ? tabla(['Hora', 'Generador', 'Litros', 'Operador', 'Origen', 'Camión', 'Registró', ''],
        yaDelDia.map(r => [new Date(r.fecha_hora).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }),
          etiquetaGen(gens.find(g => g.id === r.generador_id)) || r.n_equipo, num(r.litros), r.operador || '—', r.origen || '—', r.camion || '—',
          r.registrado_por_nombre || '—',
          esSupervisor() ? el('button', { class: 'btn chico', text: 'Anular', onclick: () => anularRecarga(r) }) : '']), { num: [2] })
        : el('p', { class: 'ayuda', text: 'Nada todavía para este día.' })]));
  recalcular();
}

// Excel del combustible de varios meses (para el respaldo): cada carga y el total por equipo y mes.
async function excelCombustibleRango(desde, hasta) {
  await cargarJSZip();
  const R = window.RESPALDO;
  const rs = (await traerTodo(() => sb.from('v_recargas').select('*').gte('periodo', desde).lte('periodo', hasta).order('fecha_hora').order('id'))).filter(r => !r.anulada);
  const meses = listaMeses(desde, hasta);
  const gens = (S.catalogo.generadores || []).slice().sort(ordenGen).filter(g => rs.some(r => r.generador_id === g.id));
  const lit = (gid, m) => rs.filter(r => r.generador_id === gid && r.periodo === m).reduce((a, r) => a + Number(r.litros), 0);
  const hojas = [
    { nombre: 'Por equipo y mes', encabezado: 'Casa de Fuerza', tabla: { nombre: 'PorMes', totales: { etiqueta: 'Total', desde: 1 } },
      intro: [`Combustible · ${nombrePeriodo(desde)} a ${nombrePeriodo(hasta)}`, 'Litros cargados por generador y mes (bitácora, guías y mediciones mensuales).'],
      filas: [['Generador', ...meses.map(m => nombrePeriodo(m).split(' ')[0].slice(0, 3) + '-' + m.slice(2, 4)), 'Total'],
        ...gens.map(g => [etiquetaGen(g), ...meses.map(m => lit(g.id, m) || ''), meses.reduce((a, m) => a + lit(g.id, m), 0)])] },
    { nombre: 'Cargas', encabezado: 'Casa de Fuerza', tabla: { nombre: 'Cargas', totales: { etiqueta: 'Total', desde: 3, hasta: 4 } },
      intro: ['Combustible · cada carga', 'Origen: bitácora del camión, guía o medición mensual.'],
      filas: [['Fecha', 'Generador', 'Combustible', 'Litros', 'Origen', 'Hoja / guía', 'Camión', 'Operador', 'Observaciones', 'Registró'],
        ...rs.map(r => [fechaHoraCL(r.fecha_hora), r.n_equipo, r.combustible || '', Number(r.litros), r.origen || '', r.guia || '',
          r.camion || '', r.operador || '', r.observaciones || '', r.registrado_por_nombre || ''])] }];
  for (const h of hojas) if (h.filas.length === 1) h.filas.push(['Sin cargas en el periodo']);
  return { blob: await R.construirExcel(hojas), nombre: `Combustible_${desde.slice(0, 7)}_a_${hasta.slice(0, 7)}.xlsx` };
}

// Equipos sin bitácora de cargas: una vez al mes, lectura inicial y final del medidor.
async function medicionMensual(c) {
  S.mesMed = S.mesMed || ultimoMesCerrado();
  const gensTodos = (S.catalogo.generadores || []).filter(g => g.activo !== false).sort(ordenGen);
  const propios = gensTodos.filter(g => g.registra_recargas === false);
  const meses = mesesCerrados(12);
  if (!meses.includes(primerDiaDelMes(new Date()))) meses.unshift(primerDiaDelMes(new Date()));
  const finMes = m => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7), 0); return `${m.slice(0, 8)}${String(d.getDate()).padStart(2, '0')}`; };
  let regs = [];
  try {
    const { data } = await sb.from('v_recargas').select('*').eq('periodo', S.mesMed).eq('origen', 'Medición mensual');
    regs = (data || []).filter(r => !r.anulada);
  } catch { /* sin red */ }
  const filas = (propios.length ? propios : []).map(g => {
    const ya = regs.find(r => r.generador_id === g.id);
    const ini = el('input', { type: 'number', step: '0.1', placeholder: 'Inicial' });
    const fin = el('input', { type: 'number', step: '0.1', placeholder: 'Final' });
    const dif = el('b', { text: '—' });
    const calc = () => { const d = Number(fin.value) - Number(ini.value); dif.textContent = ini.value && fin.value ? (d >= 0 ? num(d) + ' L' : 'final menor que inicial') : '—'; };
    ini.addEventListener('input', calc); fin.addEventListener('input', calc);
    return { g, ya, ini, fin, dif };
  });
  const btn = el('button', { class: 'btn guardar', text: 'Guardar mediciones', onclick: async () => {
    const nuevas = [];
    for (const f of filas) {
      if (!f.ini.value || !f.fin.value) continue;
      const l = Number(f.fin.value) - Number(f.ini.value);
      if (!(l > 0)) return toast(`${etiquetaGen(f.g)}: la lectura final debe ser mayor que la inicial`, true);
      nuevas.push({ generador_id: f.g.id, fecha_hora: new Date(`${finMes(S.mesMed)}T23:00:00`).toISOString(), litros: l,
        combustible: f.g.combustible || 'Diesel', origen: 'Medición mensual', operador: S.usuario.nombre,
        observaciones: `Medidor: ${f.ini.value} → ${f.fin.value}`, dispositivo: 'Medición mensual · ' + navigator.userAgent.slice(0, 80) });
    }
    if (!nuevas.length) return toast('No hay mediciones completas', true);
    btn.disabled = true;
    const r = await guardarRecargas(nuevas);
    toast(`${r.ok} medición(es) guardadas` + (r.enCola ? ` · ${r.enCola} en el dispositivo` : ''));
    render();
  } });
  c.append(
    el('div', { class: 'filtros-rep filtros-comb seccion' }, [
      campoF('f-ver', 'Mes', selF(meses.map(m => [m, nombrePeriodo(m)]), S.mesMed, v => { S.mesMed = v; render(); })),
      el('p', { class: 'ayuda', style: 'grid-column:span 2;margin:0', text:
        'Para los equipos que no anotan cada carga: se lee el medidor (o el estanque) al inicio y al final del mes, y la diferencia queda como el consumo del mes. ' +
        'Qué equipos aparecen aquí se define en la ficha del generador ("Registra cada carga").' })]),
    propios.length ? el('div', { class: 'card seccion' }, [
      tabla(['Generador', 'Ya registrado', 'Lectura inicial', 'Lectura final', 'Consumo del mes'],
        filas.map(f => [el('b', { text: etiquetaGen(f.g) }),
          f.ya ? el('span', { class: 'pill ok', title: f.ya.observaciones || '', text: `${num(f.ya.litros)} L` }) : '—',
          f.ini, f.fin, f.dif])),
      el('div', { class: 'fila', style: 'margin-top:12px' }, [btn])])
      : el('p', { class: 'vacio', text: 'Todos los generadores registran cada carga en la bitácora. Si alguno se mide una vez al mes, desmarca "Registra cada carga" en su ficha.' }));
}

function nuevaRecarga() {
  const gens = (S.catalogo.generadores || []).filter(g => g.activo !== false);
  if (!gens.length) return toast('No hay generadores en tu alcance.', true);

  const ahora = new Date();
  const local = new Date(ahora.getTime() - ahora.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const selGen = el('select', {}, gens.map(g =>
    el('option', { value: g.id, text: `${g.n_equipo}${g.proveedor ? ' · ' + g.proveedor : ''}` })));
  const cuando = el('input', { type: 'datetime-local', value: local });
  const litros = el('input', { type: 'number', step: '1', inputmode: 'decimal', required: true });
  const selComb = el('select', {}, ['Diesel', 'Bunker', 'GNL', 'Otro'].map(x =>
    el('option', { value: x, text: x })));
  const selOrig = el('select', {}, ORIGENES.map(x => el('option', { value: x, text: x })));
  const guia = el('input', { type: 'text', inputmode: 'text' });
  const camion = el('input', { type: 'text' });
  const horom = el('input', { type: 'number', step: '0.1', inputmode: 'decimal' });
  const operador = el('input', { type: 'text', placeholder: 'si la recibió otra persona' });
  const obs = el('textarea', { rows: 2 });

  const sincronizarComb = () => {
    const g = gens.find(x => String(x.id) === selGen.value);
    const c = String(g?.combustible || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (g && g.combustible) selComb.value = /diesel/i.test(c) ? 'Diesel' : /gnl|gas/i.test(c) ? 'GNL' : /bunker/i.test(c) ? 'Bunker' : 'Otro';
  };
  selGen.addEventListener('change', sincronizarComb);
  sincronizarComb();

  const boton = el('button', { class: 'btn guardar grande', text: 'Guardar recarga', onclick: async () => {
    if (!litros.value || Number(litros.value) <= 0) return toast('Falta cuántos litros se cargaron', true);
    if (!cuando.value) return toast('Falta la fecha y la hora', true);
    const fila = {
      tipo: 'recarga',
      generador_id: Number(selGen.value),
      fecha_hora: new Date(cuando.value).toISOString(),
      litros: Number(litros.value),
      combustible: selComb.value,
      origen: selOrig.value,
      guia: guia.value.trim() || null,
      camion: camion.value.trim() || null,
      horometro: horom.value === '' ? null : Number(horom.value),
      operador: operador.value.trim() || null,
      observaciones: obs.value.trim() || null,
      dispositivo: navigator.userAgent.slice(0, 120)
    };
    boton.disabled = true;
    if (navigator.onLine) {
      const { error } = await sb.rpc('registrar_recarga', {
        p_generador_id: fila.generador_id, p_fecha_hora: fila.fecha_hora, p_litros: fila.litros,
        p_combustible: fila.combustible, p_origen: fila.origen, p_guia: fila.guia,
        p_camion: fila.camion, p_horometro: fila.horometro, p_operador: fila.operador,
        p_obs: fila.observaciones, p_dispositivo: fila.dispositivo
      });
      boton.disabled = false;
      if (error) return toast(error.message, true);
      toast('Recarga registrada');
    } else {
      await DB.encolar(fila);
      await actualizarConexion();
      toast('Guardada en el dispositivo. Se enviará cuando vuelva la señal.');
    }
    cerrarModal();
    render();
  } });

  modal('Registrar recarga', el('div', {}, [
    el('label', { text: 'Generador' }, [selGen]),
    el('label', { text: 'Fecha y hora' }, [cuando]),
    el('label', { text: 'Litros cargados' }, [litros]),
    el('label', { text: 'Combustible' }, [selComb]),
    el('label', { text: 'Origen' }, [selOrig]),
    el('label', { text: 'N° de guía o vale' }, [guia]),
    el('label', { text: 'Camión' }, [camion]),
    el('label', { text: 'Horómetro del generador (opcional)' }, [horom]),
    el('label', { text: 'Quién recibió' }, [operador]),
    el('label', { text: 'Observaciones' }, [obs]),
    boton,
    el('p', { class: 'ayuda', text:
      'Si se envía dos veces la misma carga (mismo generador, misma hora, mismos litros), ' +
      'el sistema la reconoce y no la duplica.' })
  ]));
}

function anularRecarga(r) {
  const motivo = el('input', { type: 'text', placeholder: 'por qué se anula' });
  modal('Anular recarga', el('div', {}, [
    el('p', { class: 'ayuda', html:
      `${esc(r.n_equipo)} · ${num(r.litros)} L · ${esc(fechaHora(r.fecha_hora))}` }),
    el('p', { class: 'banda warn', text: 'No se borra: queda marcada como anulada, con tu nombre y el motivo.' }),
    el('label', { text: 'Motivo' }, [motivo]),
    el('button', { class: 'btn primario', text: 'Anular', onclick: async () => {
      if (!motivo.value.trim()) return toast('El motivo es obligatorio', true);
      const { error } = await sb.rpc('anular_recarga', { p_id: r.id, p_motivo: motivo.value.trim() });
      if (error) return toast(error.message, true);
      cerrarModal(); toast('Recarga anulada'); render();
    } })
  ]));
}


/* ===================================================================
   CÓDIGOS QR
   Dos familias de código, porque el punto y el medidor son cosas
   distintas: el punto se queda, el equipo se cambia.
     CM-P-<id>  · punto de medición  (etiqueta pegada en la estructura)
     CM-E-<id>  · equipo / medidor   (etiqueta pegada en el instrumento)
     BTR-<id>   · batería            (etiqueta pegada en la batería, módulo Baterías)
                  (las primeras etiquetas llevaban CM-B-<id>: se siguen leyendo igual)
     SIS-<id>   · UPS u otro equipo con banco (etiqueta pegada en el gabinete, módulo Baterías)
   El prefijo de un tipo de activo NO lleva el nombre de la app: las etiquetas viven años
   pegadas y el nombre de la app puede cambiar (ya pasó: de Cierre de Mes a Volta).
   Se escanean por separado: primero dónde estoy, después con qué mido.
   Una sola foto con los dos códigos suena cómodo, pero obliga a pegarlos
   juntos y a acertar el encuadre; y si el medidor se cambia, la etiqueta
   del punto se va con él.
   =================================================================== */
const codigoPunto  = id => 'CM-P-' + id;
const codigoEquipo = id => 'CM-E-' + id;
const codigoBateria = id => 'BTR-' + id;

function leerCodigo(txt) {
  if (!txt) return null;
  const t = String(txt).trim().toUpperCase();
  const b = t.match(/(?:BTR|CM-B)-(\d+)/);              // BTR-13 · y el antiguo CM-B-13
  if (b) return { clase: 'bateria', id: Number(b[1]) };
  const s = t.match(/\bSIS-(\d+)/);                       // SIS-4 · una UPS
  if (s) return { clase: 'sistema', id: Number(s[1]) };
  const m = t.match(/CM-([PE])-(\d+)/);
  if (!m) return null;
  return { clase: { P: 'punto', E: 'equipo' }[m[1]], id: Number(m[2]) };
}

// Android lee QR de forma nativa. iOS no: ahí se carga jsQR, que pesa y
// por eso solo se baja cuando de verdad hace falta.
let _jsqr = null;
async function cargarJsQR() {
  if (_jsqr) return _jsqr;
  if (window.jsQR) return (_jsqr = window.jsQR);
  await new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = 'jsqr.js'; s.onload = ok; s.onerror = mal;
    document.head.append(s);
  });
  return (_jsqr = window.jsQR);
}

// Devuelve el texto leído, o null si la persona cancela.
function escanear(titulo = 'Escanear código') {
  return new Promise(async resolve => {
    // El modal es uno solo. Si el escáner se abre desde otro modal (la captura,
    // por ejemplo), hay que devolverlo tal como estaba al cerrarse; si no, la
    // lectura a medio escribir desaparece al escanear el medidor.
    const habiaModal = !$('#modal').hidden;
    const tituloPrevio = $('#modal-titulo').textContent;
    const hijosPrevios = habiaModal ? [...$('#modal-cuerpo').childNodes] : null;
    const optsPrevios = _modalOpts;
    const scrollPrevio = $('#modal-cuerpo').scrollTop;

    const video = el('video', { playsinline: '', muted: '', autoplay: '' });
    const estado = el('p', { class: 'ayuda', text: 'Apunta al código. Se lee solo.' });
    const manual = el('input', { type: 'text', placeholder: 'o escribe el código: CM-P-12' });
    let vivo = true, flujo = null;

    const terminar = valor => {
      if (!vivo) return;
      vivo = false;
      flujo && flujo.getTracks().forEach(t => t.stop());
      if (habiaModal) {
        modal(tituloPrevio, hijosPrevios, optsPrevios);
        $('#modal-cuerpo').scrollTop = scrollPrevio;
      } else {
        cerrarModal();
      }
      resolve(valor);
    };

    modal(titulo, el('div', {}, [
      el('div', { class: 'escaner' }, [video, el('div', { class: 'mira' })]),
      estado,
      el('label', { text: 'Sin cámara' }, [manual]),
      el('div', { class: 'fila' }, [
        el('button', { class: 'btn primario', text: 'Usar el código escrito',
          onclick: () => manual.value.trim() && terminar(manual.value.trim()) }),
        el('button', { class: 'btn', text: 'Cancelar', onclick: () => terminar(null) })
      ])
    ]), { completo: !!(habiaModal && optsPrevios.completo), alPedirCerrar: () => terminar(null) });

    try {
      flujo = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = flujo;
      await video.play();
    } catch (e) {
      estado.className = 'banda warn';
      estado.textContent = 'No se pudo abrir la cámara (' + (e.name || e.message) +
        '). Escribe el código a mano: está impreso debajo del QR.';
      return;
    }

    let detector = null;
    if ('BarcodeDetector' in window) {
      try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { }
    }
    const lienzo = document.createElement('canvas');
    let lector = null;
    if (!detector) {
      estado.textContent = 'Preparando el lector…';
      try { lector = await cargarJsQR(); estado.textContent = 'Apunta al código. Se lee solo.'; }
      catch {
        estado.className = 'banda warn';
        estado.textContent = 'Este navegador no puede leer QR. Escribe el código a mano.';
        return;
      }
    }

    const mirar = async () => {
      if (!vivo) return;
      try {
        if (detector) {
          const r = await detector.detect(video);
          if (r.length) return terminar(r[0].rawValue);
        } else if (video.videoWidth) {
          lienzo.width = video.videoWidth; lienzo.height = video.videoHeight;
          const cx = lienzo.getContext('2d', { willReadFrequently: true });
          cx.drawImage(video, 0, 0);
          const d = cx.getImageData(0, 0, lienzo.width, lienzo.height);
          const r = lector(d.data, d.width, d.height);
          if (r && r.data) return terminar(r.data);
        }
      } catch { /* un cuadro fallido no interrumpe la lectura */ }
      setTimeout(mirar, detector ? 220 : 400);
    };
    mirar();
  });
}

// Del código al punto: acepta el del punto y el del medidor.
function resolverCodigo(codigo) {
  const c = leerCodigo(codigo);
  if (!c) return { error: 'Ese código no es de Volta. Los nuestros empiezan por CM-P-, CM-E-, BTR- o SIS-.' };
  if (c.clase === 'bateria') return { error: 'Ese es el código de una batería; se escanea desde el módulo Baterías.' };
  if (c.clase === 'sistema') return { error: 'Ese es el código de una UPS; se escanea desde el módulo Baterías.' };

  if (c.clase === 'punto') {
    const vs = S.catalogo.variables.filter(v => v.punto.id === c.id);
    if (!vs.length) return { error: `El punto ${codigoPunto(c.id)} no está entre los que puedes tomar.` };
    return { punto: vs[0].punto, variables: vs };
  }

  const vs = S.catalogo.variables.filter(v => v.punto.equipo && v.punto.equipo.equipo_id === c.id);
  if (!vs.length) return { error: `El medidor ${codigoEquipo(c.id)} no está instalado en ninguno de tus puntos. ` +
    'Si lo acaban de instalar, avisa al supervisor para que lo asigne.' };
  return { punto: vs[0].punto, variables: vs, equipoId: c.id };
}

async function escanearYAbrir() {
  const txt = await escanear('Escanear punto o medidor');
  if (!txt) return;
  const c = leerCodigo(txt);
  if (c?.clase === 'bateria') return window.BAT?.abrirCodigo(c.id);
  if (c?.clase === 'sistema') return window.BAT?.abrirCodigoSistema(c.id);
  const r = resolverCodigo(txt);
  if (r.error) return toast(r.error, true);
  // La captura es del punto completo: ya no hay que elegir variable.
  abrirCaptura(r.punto);
}

// Dentro de la captura: confirmar que el medidor que tengo enfrente es el
// que la base cree que está instalado en este punto.
async function verificarMedidor(v, zona) {
  // El resultado reemplaza al botón, así que siempre se vuelve a ofrecer:
  // en terreno es normal escanear dos veces hasta acertar la etiqueta.
  const otraVez = () => el('button', { class: 'btn chico', text: 'Escanear otra vez',
    onclick: () => verificarMedidor(v, zona) });
  const decir = (...nodos) => poner(zona, ...nodos, otraVez());

  const txt = await escanear('Escanear el medidor');
  if (!txt) return;
  const c = leerCodigo(txt);
  if (!c) return toast('Ese código no es de Volta.', true);
  // En un generador la etiqueta del equipo es la del punto: si es la suya, está verificado.
  if (c.clase === 'punto' && generadorDe(v.punto.id)) {
    return decir(c.id === v.punto.id
      ? el('p', { class: 'banda ok', text: `Generador correcto: ${v.punto.nombre}.` })
      : el('p', { class: 'banda bad', text: `Escaneaste ${codigoPunto(c.id)}, que no es este generador (${v.punto.nombre}). ` +
          'Revisa que estés frente al equipo correcto antes de anotar.' }));
  }
  if (c.clase === 'punto') {
    return decir(el('p', { class: 'banda warn', text:
      'Ese es el código del punto, no el del medidor. El del medidor va pegado en el instrumento y empieza por CM-E-.' }));
  }
  // Una batería o una UPS también tienen número: sin esto se tomaría por el medidor de ese número.
  if (c.clase !== 'equipo') return toast('Ese código es de una batería o una UPS, no de un medidor. El del medidor empieza por CM-E-.', true);
  const instalado = v.punto.equipo?.equipo_id || null;
  if (instalado && instalado === c.id) {
    return decir(el('p', { class: 'banda ok', text:
      `Medidor correcto: ${codigoEquipo(c.id)}${v.punto.equipo.tag ? ' · ' + v.punto.equipo.tag : ''}.` }));
  }
  decir(
    el('p', { class: 'banda bad', text: instalado
      ? `El medidor instalado en este punto es ${codigoEquipo(instalado)}` +
        `${v.punto.equipo.tag ? ' (' + v.punto.equipo.tag + ')' : ''}, y escaneaste ${codigoEquipo(c.id)}. ` +
        'Toma la lectura igual: el dato del display es el dato. Y si el medidor se cambió, ' +
        'confírmalo aquí para que el consumo no se compare contra el histórico del medidor viejo.'
      : `Este punto no tiene medidor asignado y escaneaste ${codigoEquipo(c.id)}.` }),
    el('button', { class: 'btn', text: `Sí, ahora este punto tiene el ${codigoEquipo(c.id)}`,
      onclick: () => reasignarMedidor(v, c.id, zona) }),
    el('button', { class: 'btn chico', text: 'No estoy seguro, solo dejar aviso',
      onclick: () => abrirAviso(v.punto, `Se escaneó ${codigoEquipo(c.id)} en este punto` +
        (instalado ? `, pero la asignación vigente es ${codigoEquipo(instalado)}.` : ', que no tiene medidor asignado.')) })
  );
}

// El cambio se aplica directo, sin pasar por el supervisor: quien está parado
// frente al instrumento es quien sabe cuál está instalado. Queda en la cola
// como cualquier otro registro, así que funciona sin señal, y en la auditoría
// con el motivo "Reasignado en terreno por QR".
async function reasignarMedidor(v, equipoId, zona) {
  const anterior = v.punto.equipo?.equipo_id || null;
  if (!confirm(`Vas a dejar el medidor ${codigoEquipo(equipoId)} como el instalado en "${v.punto.nombre}"` +
      (anterior ? `, en reemplazo del ${codigoEquipo(anterior)}` : '') + '. ¿Confirmas?')) return;

  await DB.encolar({
    tipo: 'reasignacion',
    punto_id: v.punto.id,
    equipo_id: equipoId,
    motivo: 'Reasignado en terreno por QR',
    dispositivo: navigator.userAgent.slice(0, 120)
  });

  // El catálogo local se corrige de inmediato para que el resto de la jornada
  // no siga avisando de un cambio que ya se registró.
  // El TAG solo se conoce sin señal si ese medidor está asignado a otro punto
  // del catálogo; si no, queda en blanco hasta la próxima bajada del catálogo.
  const otro = S.catalogo.variables.find(x => x.punto.equipo && x.punto.equipo.equipo_id === equipoId);
  const nuevo = otro ? { ...otro.punto.equipo } : { equipo_id: equipoId, tag: null };
  S.catalogo.variables.forEach(x => {
    if (x.punto.id === v.punto.id) x.punto.equipo = nuevo;
    else if (x.punto.equipo && x.punto.equipo.equipo_id === equipoId) x.punto.equipo = null;
  });

  poner(zona, el('p', { class: 'banda ok', text:
    `Listo: este punto queda con el ${codigoEquipo(equipoId)}${nuevo.tag ? ' · ' + nuevo.tag : ''}. ` +
    'Se envía junto con la lectura.' }));
  if (navigator.onLine) sincronizar(true);
}

/* ---------------- búsqueda tolerante ----------------
   Para encontrar un punto o una batería escribiendo lo que se recuerda:
   "acf area 1", "ag01", "bat-2", "bateria 002". Ignora tildes, mayúsculas,
   guiones y ceros a la izquierda, y perdona una o dos letras mal puestas en
   las palabras largas. Los números nunca se "aproximan": BAT-002 no es BAT-003. */
const sinTildes = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
// "ACF - Área 1" → [acf, area, 1] · "AG-01" → [ag, 01] · "bat002" → [bat, 002]
function palabrasDe(s) {
  return sinTildes(s).toLowerCase()
    .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
}
const sinCeros = w => /^\d+$/.test(w) ? w.replace(/^0+(?=\d)/, '') : w;
// Distancia de edición (con letras intercambiadas contando como un solo error).
function distancia(a, b) {
  const n = a.length, m = b.length;
  if (!n) return m; if (!m) return n;
  const d = Array.from({ length: n + 1 }, (_, i) => [i, ...new Array(m).fill(0)]);
  for (let j = 1; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
      d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[n][m];
}
const toleranciaDe = n => n >= 7 ? 2 : n >= 4 ? 1 : 0;
// Puntaje de una palabra buscada contra una palabra del texto (0 = no calza).
function calzaPalabra(q, h, ultima) {
  if (/\d/.test(q)) {
    if (sinCeros(q) === sinCeros(h)) return 5;
    if (ultima && h.startsWith(q)) return 3;                     // se está escribiendo "00…"
    return 0;
  }
  if (q === h) return 5;
  if (ultima && h.startsWith(q)) return 4;                      // se está escribiendo
  if (q.length >= 4 && !/\d/.test(h)) {
    const tol = toleranciaDe(q.length);
    if (distancia(q, h) <= tol) return 2;
    if (ultima && distancia(q, h.slice(0, q.length)) <= tol) return 1;
  }
  return 0;
}
// Un trozo escrito ("acf-area") debe aparecer como palabras seguidas y en orden.
function calzaFrase(Q, H, cierra = true) {
  let mejor = 0;
  for (let i = 0; i + Q.length <= H.length; i++) {
    let suma = 0;
    for (let j = 0; j < Q.length; j++) {
      const s = calzaPalabra(Q[j], H[i + j], cierra && j === Q.length - 1);
      if (!s) { suma = 0; break; }
      suma += s;
    }
    if (suma > mejor) mejor = suma;
  }
  return mejor;
}
const parecido = (q, h) => (/\d/.test(q) || /\d/.test(h))
  ? (sinCeros(q) === sinCeros(h) ? 1 : 0)
  : (h.startsWith(q) ? 0.9 : 1 - distancia(q, h) / Math.max(q.length, h.length));

/* Filtra y ordena por parecido. textosDe(item) devuelve los textos donde buscar.
   Si nada calza, devuelve los que más se parecen (aprox = true). */
function buscarEn(items, textosDe, consulta) {
  const trozos = String(consulta || '').trim().split(/\s+/).map(palabrasDe).filter(t => t.length);
  if (!trozos.length) return { lista: items, aprox: false, activa: false };
  const todas = trozos.flat();
  const hallados = [];
  const palabrasItems = items.map(it => palabrasDe([].concat(textosDe(it)).filter(Boolean).join(' ')));
  items.forEach((it, i) => {
    const H = palabrasItems[i];
    let total = 0;
    for (const t of trozos) { const s = calzaFrase(t, H); if (!s) return; total += s; }
    if (trozos.length > 1 && calzaFrase(todas, H)) total += 4;    // todo junto y en orden
    hallados.push({ it, s: total });
  });
  if (hallados.length)
    return { lista: hallados.sort((x, y) => y.s - x.s).map(x => x.it), aprox: false, activa: true };
  const cercanos = [];
  items.forEach((it, i) => {
    const H = palabrasItems[i];
    const s = todas.reduce((t, q) => t + Math.max(0, ...H.map(h => parecido(q, h))), 0) / todas.length;
    if (s >= 0.6) cercanos.push({ it, s });
  });
  return { lista: cercanos.sort((x, y) => y.s - x.s).slice(0, 8).map(x => x.it), aprox: true, activa: true };
}

// La caja de búsqueda: se crea una vez y avisa (con una pausa corta) cada vez que se escribe.
function crearBuscador(alCambiar, placeholder) {
  const caja = el('input', { type: 'search', placeholder, autocomplete: 'off', autocapitalize: 'off',
    spellcheck: 'false', 'aria-label': 'Buscar' });
  let t;
  caja.addEventListener('input', () => { clearTimeout(t); t = setTimeout(alCambiar, 140); });
  return { caja, valor: () => caja.value };
}

/* ---------------- copiar la imagen de una etiqueta ----------------
   Un clic sobre la vista previa deja la imagen en el portapapeles, lista para
   pegar en la plantilla de impresión. Si el navegador no deja copiar imágenes
   (páginas sin HTTPS, navegadores viejos), se descarga el PNG. */
async function copiarImagen(hacerLienzo, nombre) {
  const blob = Promise.resolve().then(() => aBlob(hacerLienzo()));
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('sin portapapeles');
    // La promesa va dentro del ClipboardItem: Safari exige pedir el permiso en el mismo gesto del clic.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return 'copiada';
  } catch (e) {
    console.warn('No se pudo copiar la imagen:', e);
    descargar(await blob, nombre.replace(/[^\w.-]+/g, '_') + '.png');
    return 'descargada';
  }
}
// Convierte una vista previa en un botón que copia su imagen. Con Mayús o Alt
// copia la imagen alternativa (por ejemplo, el QR solo), si hay una.
function hacerCopiable(nodo, hacerLienzo, nombre, alternativa = null) {
  nodo.classList.add('copiable');
  nodo.tabIndex = 0;
  nodo.setAttribute('role', 'button');
  nodo.title = alternativa
    ? 'Clic: copiar la imagen · Mayús + clic: copiar solo el QR'
    : 'Clic para copiar la imagen';
  const accion = async ev => {
    const alt = alternativa && (ev.shiftKey || ev.altKey);
    const r = await copiarImagen(alt ? alternativa : hacerLienzo, nombre + (alt ? '_QR' : ''));
    nodo.classList.add('copiada');
    nodo.dataset.aviso = r === 'copiada' ? '✓ Copiada' : '⬇ Descargada';
    setTimeout(() => nodo.classList.remove('copiada'), 1100);
    toast(r === 'copiada'
      ? `${alt ? 'QR' : 'Imagen'} de ${nombre} copiada: pégala en tu plantilla.`
      : 'Este navegador no deja copiar imágenes: se descargó el PNG.', r !== 'copiada');
  };
  nodo.addEventListener('click', accion);
  nodo.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); accion(ev); } });
  return nodo;
}
const etiquetaCopiable = e => hacerCopiable(dibujarEtiqueta(e), () => lienzoEtiqueta(e), e.datos ? e.titulo : e.codigo,
  () => lienzoQR(e.codigo, 560));

/* ---------------- etiqueta de un generador ----------------
   El generador es a la vez el punto y el instrumento: su código es el del punto (CM-P-…). */
const generadorDe = puntoId => (S.catalogo.generadores || []).find(g => g.punto_id === puntoId) || null;
const etiquetaDeGenerador = g => ({ codigo: codigoPunto(g.punto_id), titulo: genNombre(g), que: 'GENERADOR',
  pie: [g.proveedor, g.modelo].filter(Boolean).join(' · ') || 'Punto de medición', clase: 'punto', carpeta: 'generadores' });
function abrirEtiquetaGenerador(g) {
  // La lista del parque no trae el punto: se busca en el catálogo.
  const gen = g.punto_id ? g : (S.catalogo.generadores || []).find(x => x.id === g.id);
  if (!gen?.punto_id) return toast('Este generador no tiene punto de Terreno. Ábrelo en Editar y guárdalo para crearlo.', true);
  const etq = [etiquetaDeGenerador(gen)];
  modal('Etiqueta de ' + genNombre(gen), el('div', {}, [
    el('p', { class: 'ayuda', text: 'Se pega en el generador. Imprímela a 2,5 cm de lado o más y protégela con cinta transparente.' }),
    el('p', { class: 'ayuda', text: 'Clic en la etiqueta para copiar su imagen. Mayús + clic copia solo el QR.' }),
    el('div', { class: 'etiquetas vista-previa' }, etq.map(etiquetaCopiable)),
    el('div', { class: 'fila', style: 'margin-top:14px' }, [
      el('button', { class: 'btn primario', text: 'Imprimir', onclick: () => imprimirEtiquetas(etq) }),
      el('button', { class: 'btn', text: 'Descargar como imágenes', onclick: e => descargarQR(etq, e.target) })
    ]),
    el('p', { class: 'ayuda', id: 'qr-paso' })
  ]));
}

/* ---------------- hoja de etiquetas imprimible ---------------- */
async function vistaEtiquetas(c) {
  const selGrupo = el('select', {}, [el('option', { value: '', text: 'Todos los grupos' }),
    ...[...S.catalogo.grupos].sort((a, b) => (a.orden ?? 999) - (b.orden ?? 999))
        .map(g => el('option', { value: g.nombre, text: g.nombre }))]);
  const cuales = el('select', {}, [
    el('option', { value: 'ambos', text: 'Punto y medidor (dos etiquetas)' }),
    el('option', { value: 'punto', text: 'Solo los puntos' }),
    el('option', { value: 'equipo', text: 'Solo los medidores' })
  ]);
  const zona = el('div');
  const buscador = crearBuscador(() => refrescar(), 'Buscar: ACF Área 1, ME-018, CM-P-11…');

  const refrescar = () => {
    const puntos = new Map();
    for (const v of S.catalogo.variables) {
      if (selGrupo.value && !(v.punto.grupos || []).includes(selGrupo.value)) continue;
      puntos.set(v.punto.id, v.punto);
    }
    let lista = [...puntos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
    const consulta = buscador.valor().trim();
    const busq = buscarEn(lista, p => [p.nombre, codigoPunto(p.id), (p.grupos || []).join(' '),
      p.equipo?.tag, p.equipo?.equipo_id ? codigoEquipo(p.equipo.equipo_id) : '',
      p.equipo?.marca, p.equipo?.modelo, p.equipo?.n_serie], consulta);
    lista = busq.lista;
    const etiquetas = [];
    for (const p of lista) {
      // Un generador lleva UNA sola etiqueta: el medidor viene dentro del equipo. Sale
      // con cualquier opción, también en "Solo los medidores".
      const gen = generadorDe(p.id);
      if (gen) { etiquetas.push(etiquetaDeGenerador(gen)); continue; }
      // La etiqueta del PUNTO no menciona al medidor: el medidor se cambia y la
      // etiqueta quedaría mintiendo pegada en la estructura durante años.
      if (cuales.value !== 'equipo')
        etiquetas.push({ codigo: codigoPunto(p.id), titulo: p.nombre,
                         pie: 'Punto de medición', clase: 'punto' });
      // Y la del EQUIPO no menciona al punto, por lo mismo al revés: el equipo
      // se traslada y se lleva su etiqueta puesta.
      if (cuales.value !== 'punto' && p.equipo?.equipo_id)
        etiquetas.push({ codigo: codigoEquipo(p.equipo.equipo_id),
                         titulo: p.equipo.tag || ('Medidor ' + p.equipo.equipo_id),
                         pie: [p.equipo.marca, p.equipo.modelo,
                               p.equipo.n_serie ? 'serie ' + p.equipo.n_serie : null]
                              .filter(Boolean).join(' · ') || 'Medidor', clase: 'equipo' });
    }
    const tope = busq.activa ? 30 : 12;
    poner(zona,
      busq.activa && busq.aprox
        ? el('p', { class: 'banda warn', text: lista.length
            ? `Nada coincide exacto con «${consulta}». Estos se parecen:`
            : `Nada coincide con «${consulta}», ni parecido.` })
        : null,
      el('p', { class: 'ayuda', text:
        `${etiquetas.length} etiquetas · ${lista.length} puntos` +
        (busq.activa ? ' (solo los de la búsqueda: imprimir y descargar usan estos)' : '') +
        `. Entran unas 21 por hoja A4 (3 por fila): ${Math.ceil(etiquetas.length / 21)} hojas aprox.` }),
      el('div', { class: 'fila' }, [
        el('button', { class: 'btn primario', disabled: !etiquetas.length || null,
          text: 'Imprimir las etiquetas', onclick: () => imprimirEtiquetas(etiquetas) }),
        el('button', { class: 'btn', disabled: !etiquetas.length || null,
          text: 'Descargar los QR como imágenes', onclick: e => descargarQR(etiquetas, e.target) })
      ]),
      el('p', { class: 'ayuda', id: 'qr-paso' }),
      etiquetas.length ? el('p', { class: 'ayuda', text:
        'Clic en una etiqueta para copiar su imagen y pegarla en tu plantilla. Con Mayús + clic se copia solo el QR.' }) : null,
      el('div', { class: 'etiquetas vista-previa' }, etiquetas.slice(0, tope).map(etiquetaCopiable)),
      etiquetas.length > tope ? el('p', { class: 'ayuda', text:
        `Vista previa de ${tope} de ${etiquetas.length}; se imprimen todas, 24 por hoja.` +
        (busq.activa ? '' : ' Para ver una en particular, búscala arriba.') }) : null
    );
  };
  for (const s of [selGrupo, cuales]) s.addEventListener('change', refrescar);

  c.append(
    el('p', { class: 'ayuda', text:
      'Dos etiquetas por punto: una para la estructura (CM-P-…) y otra para el instrumento (CM-E-…). ' +
      'Se escanean por separado, así que si mañana cambian el medidor solo se reemplaza su etiqueta. ' +
      'Los generadores llevan una sola, porque el medidor viene dentro del equipo. ' +
      'Imprímelas en papel adhesivo y protégelas con cinta transparente: en la pampa el sol borra la tinta.' }),
    el('div', { class: 'fila seccion' }, [
      el('label', { class: 'crece', text: 'Grupo' }, [selGrupo]),
      el('label', { class: 'crece', text: 'Qué imprimir' }, [cuales])
    ]),
    el('label', { class: 'seccion', text: 'Buscar un punto o medidor' }, [buscador.caja]),
    zona);
  refrescar();
}

// Dos PNG por código: la etiqueta lista para pegar (QR + nombre + código) y el
// QR solo, para quien ya tiene su propia plantilla con el texto puesto.
// El QR se dibuja módulo a módulo en un canvas: convertir el SVG a PNG en el
// navegador da tamaños distintos según el motor.
function lienzoQR(codigo, lado) {
  const q = qrcode(0, 'M'); q.addData(codigo); q.make();
  const n = q.getModuleCount();
  const escala = Math.max(2, Math.floor(lado / (n + 8)));
  const px = (n + 8) * escala;
  const cv = document.createElement('canvas');
  cv.width = cv.height = px;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, px, px);
  cx.fillStyle = '#000';
  for (let f = 0; f < n; f++)
    for (let c = 0; c < n; c++)
      if (q.isDark(f, c)) cx.fillRect((c + 4) * escala, (f + 4) * escala, escala, escala);
  return cv;
}

// Parte el nombre en líneas que quepan, y baja el tamaño si aun así no cabe.
function acomodarTexto(cx, texto, ancho, maxLineas, desde, hasta) {
  for (let tam = desde; tam >= hasta; tam -= 2) {
    cx.font = `700 ${tam}px system-ui, "Segoe UI", Arial, sans-serif`;
    const lineas = [];
    let actual = '';
    for (const palabra of texto.split(' ')) {
      const prueba = actual ? actual + ' ' + palabra : palabra;
      if (cx.measureText(prueba).width <= ancho) { actual = prueba; }
      else { if (actual) lineas.push(actual); actual = palabra; }
    }
    if (actual) lineas.push(actual);
    if (lineas.length <= maxLineas && lineas.every(l => cx.measureText(l).width <= ancho))
      return { tam, lineas };
  }
  return { tam: hasta, lineas: [texto] };
}

// La etiqueta de las UPS: mismas proporciones que el rótulo del rack (1260 x 450). A la
// izquierda el QR a todo el alto; a la derecha, franja con el TAG y debajo los datos.
function lienzoApaisado(e) {
  const A = 1260, AL = 450, B = 8, R = 30, M = 38, QR = AL - M * 2, X = M * 2 + QR, FR = 140;
  const FUENTE = 'system-ui, "Segoe UI", Arial, sans-serif';
  const cv = document.createElement('canvas');
  cv.width = A; cv.height = AL;
  const cx = cv.getContext('2d');
  const achicar = (t, peso, tam, ancho) => {
    do { cx.font = `${peso} ${tam}px ${FUENTE}`; } while (cx.measureText(t).width > ancho && (tam -= 2) > 20);
  };
  const marco = () => { cx.beginPath(); cx.roundRect(B / 2, B / 2, A - B, AL - B, R); };
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, A, AL);
  cx.save(); marco(); cx.clip();
  cx.fillStyle = '#000'; cx.fillRect(X, 0, A - X, FR);
  cx.restore();

  // El lienzo del QR trae 4 módulos de margen blanco: se recorta, el margen ya lo da la etiqueta.
  const qr = lienzoQR(e.codigo, 720), n = qrcode(0, 'M'); n.addData(e.codigo); n.make();
  const mod = qr.width / (n.getModuleCount() + 8);
  cx.imageSmoothingEnabled = false;
  cx.drawImage(qr, mod * 4, mod * 4, qr.width - mod * 8, qr.height - mod * 8, M, M, QR, QR);

  const x = X + 34, ancho = A - x - 40;
  cx.textBaseline = 'middle'; cx.fillStyle = '#fff';
  // El código (SIS-…) va solo dentro del QR: escrito al lado del TAG parecía un segundo TAG.
  cx.textAlign = 'left'; achicar(e.titulo, 800, 104, ancho); cx.fillText(e.titulo, x, FR / 2 + 6);

  const paso = 84;
  let y = FR + (AL - FR - paso * e.datos.length) / 2 + paso / 2;
  cx.fillStyle = '#000';
  for (const [i, d] of e.datos.entries()) { achicar(d, i ? 500 : 700, i ? 50 : 58, ancho); cx.fillText(d, x, y); y += paso; }
  cx.lineWidth = B; cx.strokeStyle = '#000'; marco(); cx.stroke();
  return cv;
}

function lienzoEtiqueta(e) {
  if (e.datos) return lienzoApaisado(e);
  const A = 1080, AL = 420, M = 30;
  const qr = lienzoQR(e.codigo, 360);
  const cv = document.createElement('canvas');
  cv.width = A; cv.height = AL;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, A, AL);

  const ladoQR = AL - M * 2;
  cx.imageSmoothingEnabled = false;
  cx.drawImage(qr, M, M, ladoQR, ladoQR);

  const x = M + ladoQR + 34;
  const ancho = A - x - M;
  cx.fillStyle = '#000';
  cx.textBaseline = 'top';

  const { tam, lineas } = acomodarTexto(cx, e.titulo, ancho, 3, 62, 30);
  const altoNombre = lineas.length * (tam + 8);
  const altoCodigo = 46;
  let y = Math.max(M, (AL - altoNombre - 18 - altoCodigo) / 2);

  cx.font = `700 ${tam}px system-ui, "Segoe UI", Arial, sans-serif`;
  for (const l of lineas) { cx.fillText(l, x, y); y += tam + 8; }

  y += 18;
  cx.font = '600 42px ui-monospace, Consolas, "Courier New", monospace';
  cx.fillStyle = '#333';
  cx.fillText(e.codigo, x, y);
  return cv;
}

const aBlob = cv => new Promise(r => cv.toBlob(r, 'image/png'));

async function descargarQR(etiquetas, boton) {
  const paso = t => { const n = $('#qr-paso'); if (n) n.textContent = t; };
  boton.disabled = true;
  try {
    if (typeof JSZip === 'undefined') {
      paso('Cargando el compresor…');
      await new Promise((ok, mal) => {
        const s = document.createElement('script');
        s.src = 'jszip.js'; s.onload = ok; s.onerror = mal;
        document.head.append(s);
      });
    }
    const zip = new JSZip();
    const L = window.RESPALDO.limpio;
    for (let i = 0; i < etiquetas.length; i++) {
      const e = etiquetas[i];
      paso(`Dibujando ${i + 1} de ${etiquetas.length}…`);
      const carpeta = e.carpeta || (e.clase === 'punto' ? 'puntos' : 'medidores');
      const nombre = `${e.codigo}_${L(e.titulo.replace(/³/g, '3'))}.png`;
      zip.file(`etiquetas/${carpeta}/${nombre}`, await aBlob(lienzoEtiqueta(e)));
      zip.file(`solo-qr/${carpeta}/${nombre}`, await aBlob(lienzoQR(e.codigo, 560)));
      if (i % 8 === 0) await new Promise(r => setTimeout(r));   // no congelar la pantalla
    }
    zip.file('leeme.txt', (etiquetas[0]?.leeme || '') +
      'etiquetas/  · la etiqueta lista para pegar: QR + nombre + código (' + (etiquetas[0]?.datos ? '1260 x 450' : '1080 x 420') + ' px)\n' +
      'solo-qr/    · el QR solo, para plantillas que ya traen el texto\n\n' +
      'Imprime el QR a ' + (etiquetas[0]?.datos ? '1,7' : '2,5') + ' cm de lado o más; por debajo de eso la cámara del celular sufre.\n' +
      'La etiqueta del punto no nombra al medidor y la del medidor no nombra al punto:\n' +
      'los equipos se cambian y la etiqueta quedaría mintiendo.\n');
    paso('Comprimiendo…');
    descargar(await zip.generateAsync({ type: 'blob' }), `${etiquetas[0]?.zip || 'QR_Cierre_de_Mes'}_${new Date().toISOString().slice(0,10)}.zip`);
    paso('');
    toast(`${etiquetas.length * 2} imágenes listas`);
  } catch (err) {
    paso('');
    toast('No se pudieron generar las imágenes: ' + (err.message || err), true);
  } finally { boton.disabled = false; }
}

function dibujarEtiqueta(e) {
  // La de las UPS se dibuja una sola vez: pantalla, hoja impresa e imagen copiada salen iguales.
  if (e.datos) return el('div', { class: 'etq-lienzo' }, [lienzoApaisado(e)]);
  const q = qrcode(0, 'M');
  q.addData(e.codigo);
  q.make();
  return el('div', { class: 'etiqueta ' + e.clase }, [
    el('div', { class: 'qr', html: q.createSvgTag({ cellSize: 3, margin: 0, scalable: true }) }),
    el('div', { class: 'txt' }, [
      // En terreno hay que distinguir de un vistazo cuál etiqueta es cuál,
      // porque van pegadas a medio metro una de otra.
      el('span', { class: 'que', text: e.que || (e.clase === 'punto' ? 'PUNTO' : 'MEDIDOR') }),
      el('strong', { text: e.titulo }),
      el('span', { class: 'cod', text: e.codigo }),
      el('span', { class: 'pie', text: e.pie })
    ])
  ]);
}

function imprimirEtiquetas(etiquetas) {
  // Una sola rejilla continua: el navegador corta donde corresponde según el
  // papel y los márgenes de cada impresora. Partirla en hojas fijas hace que
  // sobre o falte una fila apenas cambia el margen.
  const cont = document.getElementById('impresion');
  cont.replaceChildren(el('div', { class: 'hoja hoja-etiquetas' }, [
    el('div', { class: 'etiquetas' }, etiquetas.map(dibujarEtiqueta))
  ]));
  document.body.classList.add('imprimiendo');
  const limpiar = () => {
    document.body.classList.remove('imprimiendo');
    cont.replaceChildren();
    window.removeEventListener('afterprint', limpiar);
  };
  window.addEventListener('afterprint', limpiar);
  setTimeout(() => window.print(), 120);
}

/* ===================================================================
   Service worker + arranque
   =================================================================== */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

/* En iPhone, una app agregada a la pantalla de inicio puede quedarse semanas
   con la versión vieja: el navegador revalida el service worker cuando quiere.
   Por eso la app pregunta ella misma, con una URL que ningún caché puede
   responder, y si hay algo nuevo lo dice y lo aplica a pedido del usuario. */
async function revisarVersion() {
  if (!navigator.onLine) return;
  try {
    const r = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const { version } = await r.json();
    if (!version || version === C.VERSION) { try { sessionStorage.removeItem('cm-actualizando'); } catch {} return; }
    // Si se acaba de intentar actualizar a esta misma versión y el aparato sigue con
    // la vieja, no se vuelve a ofrecer en bucle: GitHub Pages guarda los archivos
    // 10 minutos y la versión nueva puede tardar en llegar. Se avisa y se espera.
    let intento = null;
    try { intento = JSON.parse(sessionStorage.getItem('cm-actualizando') || 'null'); } catch {}
    if (intento && intento.version === version && Date.now() - intento.en < 12 * 60e3) {
      toast('La versión nueva aún no llegó a este aparato. Se aplicará sola en unos minutos; tus datos están a salvo.');
      return;
    }

    const barra = el('div', { class: 'banner-version fila' }, [
      el('span', { class: 'crece', text: `Hay una versión nueva de la app (${version}).` }),
      el('button', { class: 'btn chico', text: 'Actualizar ahora', onclick: async e => {
        e.target.disabled = true; e.target.textContent = 'Actualizando…';
        // Los registros sin enviar viven en IndexedDB y la actualización no la toca:
        // no hace falta preguntar. Si hay señal, de paso se intentan enviar (con tope
        // de tiempo, para que un registro trabado no impida actualizar).
        try { if ((await DB.pendientes()).length) await conTope(DB.sincronizar(null, true), 10000); } catch { /* sigue */ }
        try { sessionStorage.setItem('cm-actualizando', JSON.stringify({ version, en: Date.now() })); } catch {}
        try {
          const reg = await navigator.serviceWorker?.getRegistration();
          await reg?.update();
          // Se borra solo el caché de archivos; IndexedDB (las lecturas) no se toca.
          if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
          await reg?.unregister();
        } catch { /* si algo falla, la recarga igual trae lo nuevo */ }
        // El navegador también guarda los archivos (GitHub Pages: 10 min). Se pide
        // cada uno saltándose ese caché para que la recarga traiga lo nuevo de verdad.
        await Promise.all(['./', './index.html', './config.js', './db.js', './app.js', './baterias.js',
          './respaldo.js', './styles.css', './sw.js', './supabase.js']
          .map(u => fetch(u, { cache: 'reload' }).catch(() => {})));
        location.reload();
      } })
    ]);
    document.getElementById('app').prepend(barra);
  } catch { /* sin conexión o sin archivo: no pasa nada */ }
}
// Lo que usan los módulos que viven en otros archivos (baterias.js).
window.APP = { S, sb, DB, el, $, $$, esc, toast, modal, cerrarModal, poner, ir, render, tabla, kpi, num,
  imprimirHoja, descargar, abrirVisorFoto, cargarScript,
  escanear, imprimirEtiquetas, descargarQR, dibujarEtiqueta, lienzoQR, esAdmin, esSupervisor,
  buscarEn, crearBuscador, hacerCopiable, etiquetaCopiable, aBlob };

sb.auth.onAuthStateChange((evento) => {
  if (evento === 'SIGNED_OUT') location.reload();
  // Respaldo por si el enlace llegó con otro formato y no se detectó al cargar.
  if (evento === 'PASSWORD_RECOVERY') window.__recuperacion = true;
});
// Si algo falla al armar la app, se vuelve a la pantalla de entrada con el motivo
// en vez de dejar la pantalla de carga para siempre.
function falloAlArrancar(e) {
  console.error('Falló el arranque:', e);
  mostrarLogin('No se pudo abrir la app: ' + (e?.message || e) + '. Intenta de nuevo.');
}
arrancar().catch(falloAlArrancar);
})();
