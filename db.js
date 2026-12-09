/* ===================================================================
   db.js · cliente Supabase, caché offline (IndexedDB) y cola de envío
   =================================================================== */
(function () {
  const C = window.CONFIG;

  // ---------------- Supabase ----------------
  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, {
    db: { schema: C.SCHEMA },
    auth: { persistSession: true, autoRefreshToken: true }
  });

  // ---------------- IndexedDB ----------------
  const DB_NOMBRE = 'cierre-mes';
  const DB_VER = 1;
  const ALMACENES = {
    catalogo:   { keyPath: 'clave' },              // puntos, sitios, grupos, catálogos
    lecturas:   { keyPath: 'id' },                 // últimas lecturas conocidas por variable
    cola:       { keyPath: 'id', auto: true },     // pendientes de enviar
    fotos:      { keyPath: 'id', auto: true }      // blobs pendientes
  };

  let _db = null;
  function abrir() {
    if (_db) return Promise.resolve(_db);
    return new Promise((res, rej) => {
      const req = indexedDB.open(DB_NOMBRE, DB_VER);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const [n, cfg] of Object.entries(ALMACENES)) {
          if (!d.objectStoreNames.contains(n)) {
            d.createObjectStore(n, cfg.auto
              ? { keyPath: cfg.keyPath, autoIncrement: true }
              : { keyPath: cfg.keyPath });
          }
        }
      };
      req.onsuccess = () => { _db = req.result; res(_db); };
      req.onerror = () => rej(req.error);
    });
  }

  async function tx(almacen, modo, fn) {
    const d = await abrir();
    return new Promise((res, rej) => {
      const t = d.transaction(almacen, modo);
      const store = t.objectStore(almacen);
      let out;
      try { out = fn(store); } catch (e) { rej(e); return; }
      t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
      t.onerror = () => rej(t.error);
    });
  }

  const idb = {
    async guardar(almacen, valor) { return tx(almacen, 'readwrite', s => s.put(valor)); },
    async agregar(almacen, valor) { return tx(almacen, 'readwrite', s => s.add(valor)); },
    async leer(almacen, clave)    { return tx(almacen, 'readonly',  s => s.get(clave)); },
    async todos(almacen)          { return tx(almacen, 'readonly',  s => s.getAll()); },
    async borrar(almacen, clave)  { return tx(almacen, 'readwrite', s => s.delete(clave)); },
    async vaciar(almacen)         { return tx(almacen, 'readwrite', s => s.clear()); }
  };

  // ---------------- Fotos: compresión en el dispositivo ----------------
  async function comprimirFoto(file, calidad = 'normal') {
    const bitmap = await createImageBitmap(file);
    const max = calidad === 'alta' ? C.FOTO_MAX_PX_ALTA : C.FOTO_MAX_PX;
    let { width: w, height: h } = bitmap;
    if (Math.max(w, h) > max) {
      const f = max / Math.max(w, h);
      w = Math.round(w * f); h = Math.round(h * f);
    }
    const lienzo = document.createElement('canvas');
    lienzo.width = w; lienzo.height = h;
    lienzo.getContext('2d').drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    return new Promise(res => lienzo.toBlob(res, 'image/jpeg',
      calidad === 'alta' ? C.FOTO_CALIDAD_ALTA : C.FOTO_CALIDAD));
  }

  // ---------------- Catálogo (se descarga con señal) ----------------
  async function descargarCatalogo() {
    const [puntos, sitios, grupos, avisos, generadores, instalados, gente, gruposPunto] = await Promise.all([
      sb.from('variables').select(`
          id, nombre, unidad_display, unidad_reporte, decimales_display,
          formato_lectura, activo, principal, opcional, en_informe,
          punto:puntos!inner ( id, nombre, foto_obligatoria, foto_calidad, activo,
            instruccion_lectura,
            tipo:tipos_equipo!inner ( id, nombre )
          )`).eq('activo', true),
      // El sitio ya no se usa: los puntos se ordenan y filtran solo por grupo.
      Promise.resolve({ data: [], error: null }),
      sb.from('grupos').select('*').order('orden').order('nombre'),
      sb.from('catalogo_avisos').select('*').eq('activo', true).order('categoria'),
      sb.from('generadores').select('*').eq('activo', true).order('n_equipo'),
      // el equipo ya no cuelga del punto: viene de la asignación vigente
      sb.from('v_puntos').select('id, equipo_id, tag, marca, modelo, n_serie, certificado, vence_certificado, equipo_desde'),
      sb.from('usuarios').select('id, nombre'),
      // El grupo vive en grupo_puntos y un punto puede estar en varios.
      sb.from('v_grupos_punto').select('punto_id, grupos')
    ]);
    for (const r of [puntos, sitios, grupos, avisos, generadores, instalados]) if (r.error) throw r.error;

    const porPunto = {};
    for (const p of instalados.data) porPunto[p.id] = p.equipo_id ? p : null;
    const gruposDe = {};
    for (const g of (gruposPunto.data || [])) gruposDe[g.punto_id] = g.grupos || [];
    // Un punto desactivado (un generador devuelto, un equipo dado de baja) ya no se
    // recorre en terreno ni cuenta como pendiente. Su historia sigue en los informes,
    // que leen los consumos del servidor y no este catálogo.
    puntos.data = puntos.data.filter(v => v.punto.activo !== false);
    for (const v of puntos.data) {
      v.punto.equipo = porPunto[v.punto.id] || null;
      v.punto.grupos = gruposDe[v.punto.id] || [];
    }

    const datos = {
      variables: puntos.data, sitios: sitios.data, grupos: grupos.data,
      catalogoAvisos: avisos.data, generadores: generadores.data,
      gente: Object.fromEntries((gente.data || []).map(u => [u.id, u.nombre])),
      bajadoEn: Date.now()
    };
    await idb.guardar('catalogo', { clave: 'principal', datos });
    return datos;
  }

  // La banda esperada de cada variable tarda unos segundos en calcularse en el
  // servidor. Se baja aparte, sin bloquear el arranque, y queda en el dispositivo:
  // así abrir un punto en terreno no espera a la red nunca.
  async function descargarBandas() {
    const { data, error } = await sb.from('v_bandas').select('*');
    if (error) throw error;
    const mapa = {};
    for (const b of data) mapa[b.variable_id] = { media: Number(b.media), sigma: Number(b.sigma), meses: b.meses };
    await idb.guardar('catalogo', { clave: 'bandas', datos: { mapa, bajadoEn: Date.now() } });
    return mapa;
  }
  async function bandasCache() {
    const r = await idb.leer('catalogo', 'bandas');
    return r ? r.datos.mapa : {};
  }
  // Se refresca sola en segundo plano si está vieja; nadie la espera.
  async function refrescarBandas() {
    if (!navigator.onLine) return;
    const r = await idb.leer('catalogo', 'bandas');
    if (r && Date.now() - r.datos.bajadoEn < 12 * 3600e3) return;
    try { await descargarBandas(); } catch (e) { console.warn('bandas:', e.message); }
  }

  async function catalogo({ forzar = false } = {}) {
    if (!forzar) {
      const local = await idb.leer('catalogo', 'principal');
      if (local && navigator.onLine === false) return local.datos;
      if (local && Date.now() - local.datos.bajadoEn < 6 * 3600e3) return local.datos;
    }
    // Con señal mala el fetch puede quedarse colgado un minuto: si ya hay un
    // catálogo guardado, se espera poco y se usa ese.
    const guardado = await idb.leer('catalogo', 'principal');
    try {
      return guardado
        ? await conLimite(descargarCatalogo(), 8000, 'Tardó demasiado en bajar el catálogo')
        : await descargarCatalogo();
    } catch (e) {
      if (guardado) return guardado.datos;
      throw e;
    }
  }

  // ---------------- Lecturas del periodo ----------------
  async function lecturasDelPeriodo(periodo) {
    const { data, error } = await sb.from('lecturas')
      .select(`id, variable_id, periodo, fecha_lectura, valor, valor_display, valor_mwh, valor_kwh,
               sin_dato, es_reset, tipo_reset, consumo_manual, observacion, estado, obs_validacion,
               tomada_por, validada_por, validada_en, origen,
               fotos ( id, storage_path, orden )`)
      .eq('periodo', periodo);
    if (error) throw error;
    await idb.guardar('catalogo', { clave: 'lecturas:' + periodo, datos: data });
    return data;
  }

  async function lecturasCache(periodo) {
    const r = await idb.leer('catalogo', 'lecturas:' + periodo);
    return r ? r.datos : [];
  }

  // Última lectura conocida de cada variable (para mostrar el valor anterior en terreno)
  async function ultimasLecturas() {
    const { data, error } = await sb.from('v_ultimas_lecturas').select('*');
    if (error) throw error;
    await idb.guardar('catalogo', { clave: 'ultimas', datos: data });
    return data;
  }
  async function ultimasCache() {
    const r = await idb.leer('catalogo', 'ultimas');
    return r ? r.datos : [];
  }

  // ---------------- Cola offline ----------------
  // `fotos` puede ser un Blob o una lista de Blobs, en el orden en que se sacaron.
  // La cola guarda ese orden (fotoIds) y el servidor lo respeta al numerar las fotos.
  async function encolar(registro, fotos) {
    const lista = (Array.isArray(fotos) ? fotos : (fotos ? [fotos] : [])).filter(Boolean);
    const fotoIds = [];
    for (let i = 0; i < lista.length; i++) {
      fotoIds.push(await idb.agregar('fotos', { blob: lista[i], creado: Date.now() + i }));
    }
    // fotoId (la primera) se mantiene por compatibilidad con registros de versiones anteriores.
    await idb.agregar('cola', { ...registro, fotoIds, fotoId: fotoIds[0] ?? null,
                                creado: Date.now(), intentos: 0 });
    return true;
  }

  async function pendientes() { return idb.todos('cola'); }

  // Si se corta la señal a mitad de un pedido, a veces este se queda colgado
  // para siempre en vez de fallar (típico en celulares con señal intermitente).
  // Sin este límite, esa única llamada atascada deja la cola entera esperando
  // para siempre, y "Intentar enviar ahora" no hace nada porque sigue
  // esperando esa misma llamada vieja. Pasado el límite se da por fallida,
  // como cualquier otro error de red: queda con su "Último error" a la vista
  // y la próxima sincronización puede volver a intentarla.
  function conLimite(prom, ms, msg) {
    let t;
    return Promise.race([
      prom,
      new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg || 'Tardó demasiado en responder')), ms); })
    ]).finally(() => clearTimeout(t));
  }

  // ---------------- Sesión y perfil guardados en el aparato ----------------
  // En terreno la señal va y viene. Para abrir la app NO se necesita que el
  // servidor confirme quién eres: el perfil de la última vez que entraste con
  // señal queda guardado aquí. Solo "Salir" lo borra.
  // esErrorDeRed distingue "no hay conexión" de "el servidor dijo que no":
  // lo primero nunca debe sacarte de la app.
  function esErrorDeRed(e) {
    if (!e) return false;
    const msg = String(e.message || e);
    return e instanceof TypeError
      || e.name === 'AuthRetryableFetchError'
      || e.status === 0
      || /failed to fetch|networkerror|network request failed|load failed|fetch|timeout|tardó demasiado/i.test(msg);
  }
  // Errores de sesión (token vencido o ausente): no son culpa del registro, así
  // que no deben gastar sus intentos de envío.
  function esErrorDeSesion(e) {
    if (!e) return false;
    return e.status === 401 || e.code === 'PGRST301' || e.code === 'PGRST302'
      || /jwt expired|invalid jwt|not authenticated|auth session missing/i.test(String(e.message || ''));
  }
  // El servidor no pudo atender en ese momento (caído, recargando, esquema aún no
  // expuesto): el registro no tiene nada de malo y se reintenta.
  function esErrorPasajero(e) {
    if (!e) return false;
    return e.status >= 500 || ['PGRST002', 'PGRST106'].includes(e.code)
      || /schema cache|invalid schema|bad gateway|service unavailable/i.test(String(e.message || ''));
  }
  const perfilCache = {
    guardar: p => idb.guardar('catalogo', { clave: 'perfil', datos: p, guardadoEn: Date.now() }),
    leer: async () => (await idb.leer('catalogo', 'perfil'))?.datos || null,
    borrar: () => idb.borrar('catalogo', 'perfil')
  };
  // Datos chicos que la app pide al abrir y que sin señal quedaban vacíos.
  const guardarCache = (clave, datos) => idb.guardar('catalogo', { clave, datos }).catch(() => {});
  const leerCache = async clave => (await idb.leer('catalogo', clave))?.datos ?? null;
  // ¿Hay una sesión válida en el aparato? Lee solo lo local, no llama al servidor.
  async function haySesion() {
    try { const { data } = await sb.auth.getSession(); return !!data?.session; }
    catch { return false; }
  }

  // Adjuntar una foto a una lectura que YA existe: sirve para completar meses
  // viejos con el archivo fotográfico que estaba en el teléfono.
  async function subirFotoALectura({ lectura_id, periodo, variable_id, blob, tomada_en }) {
    const ruta = `${periodo}/${variable_id}/${crypto.randomUUID()}.jpg`;
    const up = await conLimite(sb.storage.from(C.BUCKET)
      .upload(ruta, blob, { contentType: 'image/jpeg', upsert: false }), 30000, 'La foto tardó demasiado en subir');
    if (up.error) throw up.error;
    const ins = await conLimite(sb.from('fotos').insert({
      lectura_id, storage_path: ruta, bytes: blob.size,
      tomada_en: tomada_en || new Date().toISOString()
    }), 20000, 'Tardó demasiado en guardar el registro de la foto');
    if (ins.error) throw ins.error;
    return ruta;
  }

  // Fotos de un aviso que se abrió SIN lectura (no había nada que leer, solo el problema).
  // Misma carpeta de almacenamiento, pero colgadas de aviso_id en vez de lectura_id.
  async function subirFotoAAviso({ aviso_id, periodo, blob, tomada_en }) {
    const ruta = `${periodo}/aviso-${aviso_id}/${crypto.randomUUID()}.jpg`;
    const up = await conLimite(sb.storage.from(C.BUCKET)
      .upload(ruta, blob, { contentType: 'image/jpeg', upsert: false }), 30000, 'La foto tardó demasiado en subir');
    if (up.error) throw up.error;
    const ins = await conLimite(sb.from('fotos').insert({
      aviso_id, storage_path: ruta, bytes: blob.size,
      tomada_en: tomada_en || new Date().toISOString()
    }), 20000, 'Tardó demasiado en guardar el registro de la foto');
    if (ins.error) throw ins.error;
    return ruta;
  }

  // Dos sincronizaciones al mismo tiempo mandaban el mismo registro dos veces
  // y la segunda volvía con error de duplicado, dejándolo trabado en la cola.
  let sincronizando = null;
  async function sincronizar(alAvanzar, forzado = false) {
    if (sincronizando) return sincronizando;
    sincronizando = sincronizarAhora(alAvanzar, forzado);
    try { return await sincronizando; } finally { sincronizando = null; }
  }

  async function sincronizarAhora(alAvanzar, forzado = false) {
    if (!navigator.onLine) return { enviados: 0, fallidos: 0, sinRed: true };
    const cola = await idb.todos('cola');
    let enviados = 0, fallidos = 0;
    // Sin sesión no se intenta nada: cada intento fallido gastaría uno de los 5
    // que tiene cada registro. Quedan guardados hasta que la persona entre.
    if (cola.length && !(await haySesion())) return { enviados: 0, fallidos: 0, sinSesion: true };

    for (const item of cola) {
      // Un registro que ya falló varias veces no se reintenta solo en cada
      // sincronización: se queda esperando el botón "Intentar enviar ahora",
      // con su error a la vista. Reintentar en bucle esconde el problema.
      if (!forzado && (item.intentos || 0) >= 5) { fallidos++; continue; }
      try {
        const { fotoId, fotoIds, id: idLocal, creado, intentos, _foto, tipo,
                rpcHecho, principalId, principalVar, avisoId, ...fila } = item;

        // Los registros viejos llevan una sola foto (fotoId); los nuevos, hasta tres (fotoIds).
        const ids = (fotoIds && fotoIds.length) ? [...fotoIds] : (fotoId ? [fotoId] : []);
        // Cada foto que sube se saca de la lista guardada: si la segunda falla, al
        // reintentar no se vuelve a subir la primera.
        const hechas = new Set();
        const fotoSubida = async id => {
          hechas.add(id);
          await idb.borrar('fotos', id);
          item.fotoIds = ids.filter(x => !hechas.has(x));
          item.fotoId = item.fotoIds[0] ?? null;
          await idb.guardar('cola', item);
        };

        // La cola lleva dos clases de registro: lecturas del cierre de mes y
        // recargas de combustible de Casa de Fuerza. Las recargas no llevan foto.
        if (tipo === 'foto') {
          for (const id of ids) {
            const f = await idb.leer('fotos', id);
            if (f && f.blob) {
              await subirFotoALectura({
                lectura_id: fila.lectura_id, periodo: fila.periodo,
                variable_id: fila.variable_id, blob: f.blob,
                tomada_en: new Date(f.creado).toISOString() });
            }
            await fotoSubida(id);
          }
          await idb.borrar('cola', idLocal);
          enviados++;
          alAvanzar && alAvanzar(enviados, fallidos, cola.length);
          continue;
        }

        if (tipo === 'recarga') {
          const { error: e2 } = await conLimite(sb.rpc('registrar_recarga', {
            p_generador_id: fila.generador_id,
            p_fecha_hora: fila.fecha_hora,
            p_litros: fila.litros,
            p_combustible: fila.combustible ?? 'Diesel',
            p_origen: fila.origen ?? null,
            p_guia: fila.guia ?? null,
            p_camion: fila.camion ?? null,
            p_horometro: fila.horometro ?? null,
            p_operador: fila.operador ?? null,
            p_obs: fila.observaciones ?? null,
            p_dispositivo: fila.dispositivo ?? null
          }), 20000, 'Tardó demasiado en registrar la recarga');
          if (e2) throw e2;
          await idb.borrar('cola', idLocal);
          enviados++;
          alAvanzar && alAvanzar(enviados, fallidos, cola.length);
          continue;
        }

        // La captura de un punto: varias lecturas del mismo display, sus avisos
        // y UNA foto, todo en una sola llamada y una sola transacción.
        if (tipo === 'captura') {
          // Si la captura ya llegó al servidor y falló una foto, el reintento solo
          // sube las que faltan: guardar_captura no se repite.
          let idPrincipal = principalId, variablePrincipal = principalVar, idAviso = avisoId;
          if (!rpcHecho) {
            const { data, error: e5 } = await conLimite(sb.rpc('guardar_captura', {
              p_punto_id: fila.punto_id,
              p_periodo: fila.periodo,
              p_fecha_lectura: fila.fecha_lectura,
              p_lecturas: fila.lecturas || [],
              p_avisos: fila.avisos || [],
              p_observacion: fila.observacion ?? null,
              p_dispositivo: fila.dispositivo ?? null
            }), 25000, 'Tardó demasiado en guardar la captura');
            if (e5) throw e5;
            idPrincipal = data && data.principal;
            const vp = idPrincipal ? (data.lecturas || []).find(x => x.lectura_id === idPrincipal) : null;
            variablePrincipal = vp ? vp.variable_id : null;
            // Sin lectura (solo un aviso), las fotos se cuelgan del primer aviso abierto.
            idAviso = (data && data.avisos && data.avisos[0]) || null;
            item.rpcHecho = true; item.principalId = idPrincipal; item.principalVar = variablePrincipal;
            item.avisoId = idAviso;
            await idb.guardar('cola', item);
          }
          // Estado del generador visto en esta toma. Va aparte de guardar_captura
          // porque es del EQUIPO, no de una lectura, y se marca una sola vez.
          if (fila.generador && !item.estadoHecho) {
            const { error: e6 } = await conLimite(sb.rpc('registrar_estado_generador', {
              p_generador_id: fila.generador.id,
              p_periodo: fila.periodo,
              p_estado: fila.generador.estado,
              p_obs: fila.generador.observacion ?? null,
              p_observado_en: fila.fecha_lectura
            }), 20000, 'Tardó demasiado en registrar el estado del equipo');
            if (e6) throw e6;
            item.estadoHecho = true;
            await idb.guardar('cola', item);
          }
          if (!idPrincipal && ids.length && idAviso) {
            for (const id of ids) {
              const f = await idb.leer('fotos', id);
              if (f && f.blob) {
                await subirFotoAAviso({
                  aviso_id: idAviso, periodo: fila.periodo,
                  blob: f.blob, tomada_en: new Date(f.creado || creado).toISOString() });
              }
              await fotoSubida(id);
            }
          } else if (!idPrincipal && ids.length) {
            // Ni lectura ni aviso donde colgarlas: se deja el registro en la cola, con su
            // error a la vista, en vez de borrar las fotos en silencio.
            throw new Error('Las fotos no tienen una lectura ni un aviso al que asociarse. ' +
                            'Descarga los pendientes desde "Este dispositivo" para no perderlas.');
          }
          if (idPrincipal) {
            // En el orden en que se sacaron: el servidor las numera por orden de llegada.
            for (const id of ids) {
              const f = await idb.leer('fotos', id);
              if (f && f.blob) {
                await subirFotoALectura({
                  lectura_id: idPrincipal, periodo: fila.periodo,
                  variable_id: variablePrincipal,
                  blob: f.blob, tomada_en: new Date(f.creado || creado).toISOString() });
              }
              await fotoSubida(id);
            }
          }
          await idb.borrar('cola', idLocal);
          enviados++;
          alAvanzar && alAvanzar(enviados, fallidos, cola.length);
          continue;
        }

        // Reasignación de medidor hecha en terreno con el QR del equipo.
        // El servidor la aplica directo y es idempotente, así que reintentarla
        // desde la cola no duplica asignaciones.
        if (tipo === 'reasignacion') {
          const { error: e4 } = await conLimite(sb.rpc('reasignar_medidor', {
            p_punto_id: fila.punto_id,
            p_equipo_id: fila.equipo_id,
            p_motivo: fila.motivo ?? null,
            p_dispositivo: fila.dispositivo ?? null
          }), 20000, 'Tardó demasiado en reasignar el medidor');
          if (e4) throw e4;
          await idb.borrar('cola', idLocal);
          enviados++;
          alAvanzar && alAvanzar(enviados, fallidos, cola.length);
          continue;
        }

        if (tipo === 'movimiento_generador') {
          const { error: e3 } = await conLimite(sb.rpc('mover_generador', {
            p_generador_id: fila.generador_id,
            p_tipo: fila.movimiento,
            p_fecha: fila.fecha,
            p_horometro: fila.horometro ?? null,
            p_kwh: fila.kwh ?? null,
            p_ubicacion: fila.ubicacion ?? null,
            p_motivo: fila.motivo ?? null,
            p_obs: fila.observaciones ?? null,
            p_dispositivo: fila.dispositivo ?? null
          }), 20000, 'Tardó demasiado en registrar el movimiento');
          if (e3) throw e3;
          await idb.borrar('cola', idLocal);
          enviados++;
          alAvanzar && alAvanzar(enviados, fallidos, cola.length);
          continue;
        }

        // En terreno la lectura y el aviso son el mismo gesto: viajan juntos y el
        // servidor los guarda en una sola llamada, o no se guarda ninguno.
        const { data: nuevoId, error } = await conLimite(sb.rpc('guardar_lectura_con_aviso', {
          p_variable_id: fila.variable_id,
          p_periodo: fila.periodo,
          p_fecha_lectura: fila.fecha_lectura,
          p_valor_display: fila.valor_display ?? null,
          p_valor_mwh: fila.valor_mwh ?? null,
          p_valor_kwh: fila.valor_kwh ?? null,
          p_sin_dato: !!fila.sin_dato,
          p_observacion: fila.observacion ?? null,
          p_es_reset: !!fila.es_reset,
          p_tipo_reset: fila.tipo_reset ?? null,
          p_dispositivo: fila.dispositivo ?? null,
          p_aviso_categoria: fila.aviso_categoria ?? null,
          p_aviso_descripcion: fila.aviso_descripcion ?? null
        }), 20000, 'Tardó demasiado en guardar la lectura');
        if (error) throw error;
        const ins = { id: nuevoId };

        if (fotoId) {
          const f = await idb.leer('fotos', fotoId);
          if (f && f.blob) {
            const ruta = `${fila.periodo}/${fila.variable_id}/${crypto.randomUUID()}.jpg`;
            const up = await conLimite(sb.storage.from(C.BUCKET)
              .upload(ruta, f.blob, { contentType: 'image/jpeg', upsert: false }), 30000, 'La foto tardó demasiado en subir');
            if (up.error) throw up.error;
            const ft = await conLimite(sb.from('fotos').insert({
              lectura_id: ins.id, storage_path: ruta, bytes: f.blob.size,
              tomada_en: new Date(f.creado).toISOString()
            }), 20000, 'Tardó demasiado en guardar el registro de la foto');
            if (ft.error) throw ft.error;
            await idb.borrar('fotos', fotoId);
          }
        }

        await idb.borrar('cola', idLocal);
        enviados++;
      } catch (e) {
        console.warn('Falló el envío de un registro:', e);
        // Sin conexión o con la sesión vencida el registro no tiene nada de malo:
        // se deja como estaba y se reintenta cuando se pueda.
        if ((esErrorDeRed(e) && !/tardó demasiado/i.test(String(e.message))) || esErrorPasajero(e)) { fallidos++; alAvanzar && alAvanzar(enviados, fallidos, cola.length); continue; }
        if (esErrorDeSesion(e)) { return { enviados, fallidos: fallidos + 1, sinSesion: true }; }
        item.intentos = (item.intentos || 0) + 1;
        item.ultimoError = e.message || String(e);
        await idb.guardar('cola', item);
        fallidos++;
      }
      alAvanzar && alAvanzar(enviados, fallidos, cola.length);
    }
    return { enviados, fallidos };
  }

  window.__sb = sb; // ayuda de depuración
  // Si la cola no logra sincronizar, se saca del dispositivo a un archivo.
  // Nada queda dependiendo solo del navegador.
  async function exportarPendientes() {
    const cola = await idb.todos('cola');
    const fotos = await idb.todos('fotos');
    const aB64 = b => new Promise(r => {
      const fr = new FileReader();
      fr.onload = () => r(String(fr.result).split(',')[1]);
      fr.readAsDataURL(b);
    });
    const conFotos = [];
    for (const f of fotos) conFotos.push({ id: f.id, creado: f.creado, jpeg_base64: await aB64(f.blob) });
    return {
      exportado_en: new Date().toISOString(),
      pendientes: cola.map(({ blob, ...r }) => r),
      fotos: conFotos
    };
  }

  async function estadoAlmacenamiento() {
    let persistido = false, cuota = null, usado = null;
    try { persistido = await navigator.storage?.persisted?.() ?? false; } catch {}
    try { const e = await navigator.storage?.estimate?.(); cuota = e?.quota; usado = e?.usage; } catch {}
    return { persistido, cuota, usado };
  }
  async function pedirPersistencia() {
    try { return await navigator.storage?.persist?.() ?? false; } catch { return false; }
  }

  window.DB = {
    sb, idb, comprimirFoto, catalogo, descargarCatalogo,
    lecturasDelPeriodo, lecturasCache, ultimasLecturas, ultimasCache,
    encolar, pendientes, sincronizar, exportarPendientes, subirFotoALectura, subirFotoAAviso,
    descargarBandas, bandasCache, refrescarBandas,
    estadoAlmacenamiento, pedirPersistencia,
    esErrorDeRed, esErrorDeSesion, perfilCache, guardarCache, leerCache, haySesion, conLimite
  };
})();
