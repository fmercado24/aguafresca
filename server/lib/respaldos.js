// Respaldo diario automático de la carpeta de datos, con copia a Google Drive.
//  • Todos los días, desde las 3:30 (hora de Chile), se guarda data/respaldos/diario-AAAA-MM-DD.tar.gz con todo lo de la
//    carpeta de datos: la base (una copia consistente aunque el sistema esté en uso), la firma y el plano. Se conservan
//    los últimos 30. Si a esa hora el servidor estaba apagado, el respaldo se hace apenas vuelva a funcionar.
//  • Si el servidor tiene autorizada una cuenta de Google Drive (./iniciar-server.sh --drive, con rclone), cada respaldo
//    se copia a la carpeta "Respaldos Agua Fresca" de esa cuenta, donde también se conservan 30. A Google se le pide el
//    permiso más acotado: el sistema solo ve y modifica los archivos que él mismo sube, no el resto de la cuenta.
//  • Si algo falla se avisa al super administrador (campana y aviso push) y se reintenta cada hora.
// El resultado queda en data/respaldos/estado.json; lo muestran Configuración → Sistema y ./iniciar-server.sh --estado.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { db } from '../db.js';
import { config } from '../config.js';
import { ahora, hoy, sumarDias } from './fechas.js';
import { avisar, usuariosCon } from './avisos.js';

export const DIARIOS_A_GUARDAR = 30;
const REINTENTO_MIN = 60;
const PATRON_DIARIO = /^diario-(\d{4}-\d{2}-\d{2})\.tar\.gz$/;
const FILTRO_DIARIOS = 'diario-*.tar.gz';

export const dirRespaldos = () => path.join(config.dirDatos, 'respaldos');
const rutaEstado = () => path.join(dirRespaldos(), 'estado.json');
const rutaCandado = () => path.join(dirRespaldos(), '.en-curso');
const nombreDiario = (fecha) => `diario-${fecha}.tar.gz`;
const destinoDrive = () => `${config.respaldo.remoto}:${config.respaldo.carpeta}`;
const minutosDesde = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 60_000 : Infinity);

/** Ejecuta un programa; si falla, el error trae lo que el programa escribió en stderr. */
function ejecutar(programa, args, { timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(programa, args, { timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr }));
      else resolve(stdout);
    });
  });
}

// ---------- Estado ----------

export function leerEstado() {
  try {
    return JSON.parse(fs.readFileSync(rutaEstado(), 'utf8'));
  } catch {
    return {};
  }
}

function guardarEstado(estado) {
  const tmp = `${rutaEstado()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(estado, null, 2)}\n`);
  fs.renameSync(tmp, rutaEstado());
}

/** Respaldos diarios guardados en el servidor, del más nuevo al más antiguo. */
export function listarDiarios() {
  const dir = dirRespaldos();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => PATRON_DIARIO.test(f)).sort().reverse();
}

// Solo un respaldo a la vez, aunque se pida desde la consola mientras el sistema hace el suyo.
function tomarCandado() {
  fs.mkdirSync(dirRespaldos(), { recursive: true });
  for (let intento = 0; intento < 2; intento++) {
    try {
      fs.writeFileSync(rutaCandado(), String(process.pid), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let vigente = false;
      try {
        const pid = Number(fs.readFileSync(rutaCandado(), 'utf8'));
        const reciente = Date.now() - fs.statSync(rutaCandado()).mtimeMs < 2 * 3600_000;
        if (reciente && pid && pid !== process.pid) {
          try { process.kill(pid, 0); vigente = true; } catch (err) { vigente = err.code === 'EPERM'; }
        }
      } catch { /* el candado desapareció entretanto */ }
      if (vigente) return false;
      fs.rmSync(rutaCandado(), { force: true });
    }
  }
  return false;
}

const soltarCandado = () => fs.rmSync(rutaCandado(), { force: true });

// ---------- Respaldo en el servidor ----------

function rutaBase() {
  return config.rutaBD && config.rutaBD !== ':memory:' ? config.rutaBD : path.join(config.dirDatos, 'aguafresca.db');
}

/** Lo que va en el respaldo: todo lo de la carpeta de datos, salvo los respaldos y la base en uso (va su copia). */
function seRespalda(nombre) {
  const base = path.basename(rutaBase());
  return !nombre.startsWith('.') && nombre !== 'respaldos' && ![base, `${base}-wal`, `${base}-shm`, `${base}-journal`].includes(nombre);
}

async function crearDiario(fecha) {
  const dir = dirRespaldos();
  const archivo = nombreDiario(fecha);
  const parcial = path.join(dir, `.${archivo}.${process.pid}.parcial`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aguafresca-respaldo-'));
  try {
    const copia = path.join(tmp, 'datos');
    fs.mkdirSync(copia);
    db.exec(`VACUUM INTO '${path.join(copia, 'aguafresca.db').replaceAll("'", "''")}'`);
    for (const nombre of fs.readdirSync(config.dirDatos)) {
      if (seRespalda(nombre)) {
        fs.cpSync(path.join(config.dirDatos, nombre), path.join(copia, nombre), { recursive: true, preserveTimestamps: true });
      }
    }
    await ejecutar('tar', ['-czf', parcial, '-C', copia, '.'], { timeout: 10 * 60_000 });
    fs.renameSync(parcial, path.join(dir, archivo));
    return { archivo, bytes: fs.statSync(path.join(dir, archivo)).size };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(parcial, { force: true });
  }
}

function podarDiarios() {
  for (const f of listarDiarios().slice(DIARIOS_A_GUARDAR)) fs.rmSync(path.join(dirRespaldos(), f), { force: true });
}

// ---------- Copia en Google Drive ----------

/** ¿Hay una cuenta de Google Drive autorizada? (rclone instalado y con la autorización guardada). */
export async function driveAutorizado() {
  try {
    const conf = JSON.parse(await ejecutar(config.respaldo.rclone, ['config', 'dump'], { timeout: 20_000 }));
    const remoto = conf[config.respaldo.remoto];
    // Una autorización que no se completó deja la cuenta sin token.
    return !!remoto && (remoto.type !== 'drive' || !!remoto.token);
  } catch {
    return false;
  }
}

/** Sube el respaldo y deja en Drive solo los últimos 30 (los borrados van a la papelera de Drive). */
async function copiarADrive(archivo) {
  const destino = destinoDrive();
  await ejecutar(config.respaldo.rclone, ['copyto', path.join(dirRespaldos(), archivo), `${destino}/${archivo}`], { timeout: 30 * 60_000 });
  const salida = await ejecutar(config.respaldo.rclone, ['lsf', destino, '--files-only', '--include', FILTRO_DIARIOS]);
  const enDrive = salida.split('\n').map((f) => f.trim()).filter((f) => PATRON_DIARIO.test(f)).sort().reverse();
  for (const f of enDrive.slice(DIARIOS_A_GUARDAR)) {
    await ejecutar(config.respaldo.rclone, ['deletefile', `${destino}/${f}`]);
  }
}

/** Explica en palabras simples por qué falló rclone. */
export function mensajeDeRclone(e) {
  const texto = `${e.stderr || ''}\n${e.message || ''}`;
  if (e.code === 'ENOENT') return 'rclone no está instalado en el servidor. Instálelo y autorice la cuenta con:  ./iniciar-server.sh --drive';
  if (e.killed) return 'La copia a Google Drive tardó demasiado y se canceló. Se reintentará en una hora.';
  if (/invalid_grant|token (has been )?(expired|revoked)|couldn't fetch token|empty token|unauthorized_client/i.test(texto)) {
    return 'Google rechazó la autorización (venció o se revocó). Autorice la cuenta de nuevo en el servidor con:  ./iniciar-server.sh --drive';
  }
  if (/storageQuotaExceeded|quota.{0,20}exceeded/i.test(texto)) return 'La cuenta de Google Drive no tiene espacio disponible.';
  if (/no such host|dial tcp|i\/o timeout|network is unreachable|connection refused|TLS handshake timeout|context deadline exceeded/i.test(texto)) {
    return 'No hubo conexión con Google Drive. Se reintentará en una hora; si se repite, revise la conexión a internet del servidor.';
  }
  const ultima = (e.stderr || e.message || '').trim().split('\n').filter(Boolean).pop() || 'error desconocido';
  return `No se pudo copiar a Google Drive: ${ultima.replace(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} [A-Z]+ ?: ?/, '').slice(0, 300)}`;
}

// ---------- El respaldo del día ----------

function avisarFalla(tipo, fecha, titulo, detalle) {
  try {
    avisar(usuariosCon('sistema').map((u) => u.id), {
      tipo: `respaldo_${tipo}`, titulo, detalle, enlace: '/configuracion?pestana=sistema', clave: `respaldo:${tipo}:${fecha}`,
    });
  } catch (e) {
    console.error('Aviso del respaldo:', e.message);
  }
}

let enCurso = false;
let sinDriveHasta = 0; // sin cuenta de Drive autorizada no se vuelve a revisar hasta dentro de una hora

/**
 * Hace lo pendiente del día: el respaldo en el servidor (si ya es la hora y aún no está) y su copia en Google Drive.
 * Con `forzar` se rehace el de hoy y se copia de inmediato (lo usa ./iniciar-server.sh --respaldo).
 * Devuelve qué se hizo, o null si no había nada pendiente.
 */
export async function respaldoDiario({ forzar = false, avisarFallas = true } = {}) {
  if (enCurso) return null;
  const fecha = hoy();
  const archivo = nombreDiario(fecha);
  const falta = () => !fs.existsSync(path.join(dirRespaldos(), archivo));
  let estado = leerEstado();
  const tocaLocal = forzar || (falta() && ahora().slice(11, 16) >= config.respaldo.hora && minutosDesde(estado.local_error?.cuando) >= REINTENTO_MIN);
  const tocaDrive = () => forzar || (!falta() && estado.drive?.archivo !== archivo && Date.now() >= sinDriveHasta
    && minutosDesde(estado.drive_error?.cuando) >= REINTENTO_MIN);
  if (!tocaLocal && !tocaDrive()) return null;
  if (!tomarCandado()) return null;
  enCurso = true;
  const resultado = { fecha, local: null, drive: null };
  try {
    estado = leerEstado();
    if (tocaLocal) {
      try {
        const r = await crearDiario(fecha);
        podarDiarios();
        estado.local = { archivo: r.archivo, bytes: r.bytes, cuando: new Date().toISOString() };
        delete estado.local_error;
        resultado.local = { ok: true, ...r };
      } catch (e) {
        const mensaje = `No se pudo guardar el respaldo en el servidor: ${e.message}`;
        estado.local_error = { cuando: new Date().toISOString(), mensaje };
        resultado.local = { ok: false, mensaje };
        if (avisarFallas) avisarFalla('local', fecha, 'No se pudo hacer el respaldo diario', `${mensaje}. Se reintentará en una hora.`);
      }
      guardarEstado(estado);
    }
    if (!falta() && tocaDrive()) {
      if (!(await driveAutorizado())) {
        sinDriveHasta = Date.now() + REINTENTO_MIN * 60_000;
        resultado.drive = { ok: false, autorizado: false };
      } else {
        sinDriveHasta = 0;
        try {
          await copiarADrive(archivo);
          estado.drive = { archivo, cuando: new Date().toISOString() };
          delete estado.drive_error;
          resultado.drive = { ok: true, autorizado: true };
        } catch (e) {
          const mensaje = mensajeDeRclone(e);
          estado.drive_error = { cuando: new Date().toISOString(), mensaje };
          resultado.drive = { ok: false, autorizado: true, mensaje };
          if (avisarFallas) avisarFalla('drive', fecha, 'No se pudo copiar el respaldo a Google Drive', mensaje);
        }
        guardarEstado(estado);
      }
    }
    return resultado;
  } finally {
    enCurso = false;
    soltarCandado();
  }
}

/** Una línea para el registro del sistema (journalctl). */
export function describirResultado(r) {
  const partes = [];
  if (r.local) partes.push(r.local.ok ? `guardado ${r.local.archivo}` : r.local.mensaje);
  if (r.drive) partes.push(r.drive.ok ? 'copiado a Google Drive' : r.drive.autorizado ? r.drive.mensaje : 'sin copia en Google Drive (no hay una cuenta autorizada)');
  return partes.join(' · ');
}

/** Lo que muestran Configuración → Sistema y ./iniciar-server.sh --estado. */
export async function estadoRespaldoDiario() {
  const e = leerEstado();
  const [ultimo] = listarDiarios();
  let detalle = null;
  if (ultimo) {
    const st = fs.statSync(path.join(dirRespaldos(), ultimo));
    detalle = { archivo: ultimo, fecha: PATRON_DIARIO.exec(ultimo)[1], cuando: st.mtime.toISOString(), bytes: st.size };
  }
  const autorizado = await driveAutorizado();
  return {
    activo: config.respaldo.activo,
    hora: config.respaldo.hora,
    guardar: DIARIOS_A_GUARDAR,
    ultimo: detalle,
    // Sin respaldo de hoy ni de ayer: algo anda mal (el sistema lo hace solo todos los días).
    atrasado: config.respaldo.activo && !!detalle && detalle.fecha < sumarDias(hoy(), -1),
    error: e.local_error ?? null,
    drive: {
      autorizado,
      carpeta: config.respaldo.carpeta,
      ultimo: autorizado ? e.drive ?? null : null,
      error: autorizado ? e.drive_error ?? null : null,
    },
  };
}
