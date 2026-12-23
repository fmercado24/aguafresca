// Respaldo diario de la carpeta de datos y su copia en Google Drive (con un rclone de mentira que guarda en una carpeta).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aguafresca-respaldos-'));
const datos = path.join(tmp, 'data');
const drive = path.join(tmp, 'drive');
const confRclone = path.join(tmp, 'rclone.json');
const fallaRclone = path.join(tmp, 'falla');
const registroRclone = path.join(tmp, 'rclone.log');
fs.mkdirSync(datos);
fs.mkdirSync(drive);

const rclone = path.join(tmp, 'rclone');
fs.writeFileSync(rclone, `#!/usr/bin/env bash
set -eu
echo "$*" >> "${registroRclone}"
case "$1" in
  config) cat "${confRclone}" ;;
  copyto)
    if [ -e "${fallaRclone}" ]; then
      echo "2026/12/22 03:30:01 CRITICAL: Failed to create file system: couldn't fetch token: invalid_grant: maybe token expired?" >&2
      exit 1
    fi
    destino="\${3#*:}"; mkdir -p "${drive}/$(dirname "$destino")"; cp "$2" "${drive}/$destino" ;;
  lsf) ls -1 "${drive}/\${2#*:}" ;;
  deletefile) rm "${drive}/\${2#*:}" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
const autorizar = (conf) => fs.writeFileSync(confRclone, JSON.stringify(conf));
autorizar({});

process.env.DATA_DIR = datos;
process.env.RCLONE = rclone;
process.env.RESPALDO_HORA = '00:00';
process.env.CLAVE_ADMIN = 'clave-admin-123';
process.env.CLAVE_LDIAZ = 'clave-ldiaz-123';
process.env.CLAVE_PMERCADO = 'clave-pmercado-1';

const { app } = await import('../app.js');
const { db } = await import('../db.js');
const { hoy, sumarDias } = await import('../lib/fechas.js');
const { respaldoDiario, estadoRespaldoDiario, driveAutorizado, mensajeDeRclone, leerEstado, listarDiarios } = await import('../lib/respaldos.js');

const HOY = hoy();
const ARCHIVO = `diario-${HOY}.tar.gz`;
const respaldos = path.join(datos, 'respaldos');
const enDrive = path.join(drive, 'Respaldos Agua Fresca');
const fechasAnteriores = (n) => Array.from({ length: n }, (_, k) => `diario-${sumarDias(HOY, -(k + 1))}.tar.gz`);

let servidor;
let base;
before(async () => {
  // Lo que hay en la carpeta de datos además de la base.
  fs.writeFileSync(path.join(datos, 'plano-loteo.json'), '{"fondo":true}');
  fs.writeFileSync(path.join(datos, 'firma-representante.png'), 'PNG');
  fs.mkdirSync(path.join(datos, 'importacion'));
  fs.writeFileSync(path.join(datos, 'importacion', 'informe.txt'), 'informe');
  servidor = app.listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}/api`;
});

after(() => {
  servidor.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('respaldo diario: guarda toda la carpeta de datos con una copia consistente de la base', async () => {
  const r = await respaldoDiario();
  assert.equal(r.local.ok, true);
  assert.equal(r.local.archivo, ARCHIVO);
  assert.deepEqual(r.drive, { ok: false, autorizado: false });

  const contenido = execFileSync('tar', ['-tzf', path.join(respaldos, ARCHIVO)], { encoding: 'utf8' }).split('\n').filter(Boolean).sort();
  assert.deepEqual(contenido, [
    './', './aguafresca.db', './firma-representante.png', './importacion/', './importacion/informe.txt', './plano-loteo.json',
  ]);
  const abierto = path.join(tmp, 'abierto');
  fs.mkdirSync(abierto);
  execFileSync('tar', ['-xzf', path.join(respaldos, ARCHIVO), '-C', abierto]);
  const copia = new DatabaseSync(path.join(abierto, 'aguafresca.db'), { readOnly: true });
  assert.equal(copia.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n, 3);
  copia.close();

  // Ya está el de hoy y no hay Drive: no queda nada pendiente.
  assert.equal(await respaldoDiario(), null);
  assert.equal(leerEstado().local.archivo, ARCHIVO);
});

test('respaldo diario: con Google Drive autorizado, lo copia y deja solo los últimos 30 en ambos lados', async () => {
  autorizar({ 'aguafresca-drive': { type: 'drive', scope: 'drive.file', token: '{"access_token":"x"}' } });
  assert.equal(await driveAutorizado(), true);
  for (const f of fechasAnteriores(31)) fs.writeFileSync(path.join(respaldos, f), 'viejo');
  fs.mkdirSync(enDrive, { recursive: true });
  for (const f of fechasAnteriores(32)) fs.writeFileSync(path.join(enDrive, f), 'viejo');
  fs.writeFileSync(path.join(enDrive, 'otro archivo.pdf'), 'no se toca');

  const r = await respaldoDiario({ forzar: true });
  assert.equal(r.local.ok, true);
  assert.deepEqual(r.drive, { ok: true, autorizado: true });
  assert.equal(listarDiarios().length, 30);
  assert.equal(listarDiarios()[0], ARCHIVO);
  const remotos = fs.readdirSync(enDrive).sort();
  assert.equal(remotos.filter((f) => f.startsWith('diario-')).length, 30);
  assert.ok(remotos.includes(ARCHIVO) && remotos.includes('otro archivo.pdf'));
  assert.ok(!remotos.includes(fechasAnteriores(32)[31]));
  const llamadas = fs.readFileSync(registroRclone, 'utf8');
  assert.ok(llamadas.includes(`copyto ${path.join(respaldos, ARCHIVO)} aguafresca-drive:Respaldos Agua Fresca/${ARCHIVO}`), llamadas);
  assert.ok(llamadas.includes('lsf aguafresca-drive:Respaldos Agua Fresca --files-only --include diario-*.tar.gz'), llamadas);
  assert.equal(leerEstado().drive.archivo, ARCHIVO);
  assert.equal(await respaldoDiario(), null);

  const e = await estadoRespaldoDiario();
  assert.equal(e.ultimo.archivo, ARCHIVO);
  assert.equal(e.drive.autorizado, true);
  assert.equal(e.drive.ultimo.archivo, ARCHIVO);
  assert.equal(e.error, null);
  assert.equal(e.drive.error, null);
});

test('respaldo diario: si Google Drive falla, lo explica y avisa al super administrador una vez al día', async () => {
  fs.writeFileSync(fallaRclone, '');
  const r = await respaldoDiario({ forzar: true });
  assert.equal(r.local.ok, true);
  assert.equal(r.drive.ok, false);
  assert.match(r.drive.mensaje, /Google rechazó la autorización.*--drive/);
  await respaldoDiario({ forzar: true });
  const avisos = db.all("SELECT u.usuario, n.titulo FROM notificaciones n JOIN usuarios u ON u.id = n.usuario_id WHERE n.tipo = 'respaldo_drive'")
    .map((a) => ({ ...a }));
  assert.deepEqual(avisos, [{ usuario: 'admin', titulo: 'No se pudo copiar el respaldo a Google Drive' }]);
  assert.match((await estadoRespaldoDiario()).drive.error.mensaje, /rechazó/);

  // El de hoy aún no llega a Drive y recién falló: no se reintenta hasta dentro de una hora; pasada la hora, sí.
  const rutaEstado = path.join(respaldos, 'estado.json');
  const estado = leerEstado();
  delete estado.drive;
  fs.writeFileSync(rutaEstado, JSON.stringify(estado));
  assert.equal(await respaldoDiario(), null);
  estado.drive_error.cuando = new Date(Date.now() - 61 * 60_000).toISOString();
  fs.writeFileSync(rutaEstado, JSON.stringify(estado));
  fs.rmSync(fallaRclone);
  const r2 = await respaldoDiario();
  assert.equal(r2.local, null);
  assert.deepEqual(r2.drive, { ok: true, autorizado: true });
  assert.equal((await estadoRespaldoDiario()).drive.error, null);
});

test('respaldo diario: una autorización que no se terminó no cuenta, y no se hacen dos respaldos a la vez', async () => {
  autorizar({ 'aguafresca-drive': { type: 'drive', scope: 'drive.file', client_id: '' } });
  assert.equal(await driveAutorizado(), false);
  assert.equal((await estadoRespaldoDiario()).drive.autorizado, false);

  fs.writeFileSync(path.join(respaldos, '.en-curso'), String(process.ppid));
  assert.equal(await respaldoDiario({ forzar: true }), null);
  fs.rmSync(path.join(respaldos, '.en-curso'));
  assert.equal((await respaldoDiario({ forzar: true })).local.ok, true);
});

test('respaldo diario: Configuración → Sistema lo muestra y permite descargarlo', async () => {
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AF': '1' },
    body: JSON.stringify({ usuario: 'admin', password: 'clave-admin-123' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const pedir = (ruta) => fetch(`${base}${ruta}`, { headers: { 'X-AF': '1', Cookie: cookie } });

  const estado = await (await pedir('/sistema/estado')).json();
  assert.equal(estado.respaldo_diario.ultimo.archivo, ARCHIVO);
  assert.equal(estado.respaldo_diario.guardar, 30);
  assert.equal(estado.respaldos.find((r) => r.archivo === ARCHIVO).tipo, 'diario');
  assert.ok(!estado.respaldos.some((r) => r.archivo === 'estado.json'));

  const descarga = await pedir(`/sistema/respaldos/${ARCHIVO}`);
  assert.equal(descarga.status, 200);
  const bytes = Buffer.from(await descarga.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 2)], [0x1f, 0x8b]);
  assert.equal((await pedir('/sistema/respaldos/estado.json')).status, 404);
});

test('respaldo diario: los errores de rclone se explican en palabras simples', () => {
  assert.match(mensajeDeRclone(Object.assign(new Error('spawn rclone ENOENT'), { code: 'ENOENT' })), /no está instalado/);
  assert.match(mensajeDeRclone(Object.assign(new Error('x'), { killed: true })), /tardó demasiado/);
  assert.match(mensajeDeRclone({ stderr: 'Post "https://oauth2.googleapis.com/token": dial tcp: lookup oauth2.googleapis.com: no such host' }), /No hubo conexión/);
  assert.match(mensajeDeRclone({ stderr: 'googleapi: Error 403: The user\'s Drive storage quota has been exceeded., storageQuotaExceeded' }), /no tiene espacio/);
  assert.equal(
    mensajeDeRclone({ stderr: '2026/12/22 03:30:01 ERROR : diario.tar.gz: Failed to copy: algo raro\n' }),
    'No se pudo copiar a Google Drive: diario.tar.gz: Failed to copy: algo raro',
  );
});
