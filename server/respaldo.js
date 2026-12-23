// Respaldo diario desde la consola (lo usa ./iniciar-server.sh). El sistema lo hace solo todos los días.
//   node server/respaldo.js            hace ahora el respaldo de hoy y lo copia a Google Drive (si hay una cuenta autorizada)
//   node server/respaldo.js --estado   muestra el último respaldo diario y su copia en Google Drive
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { dirRespaldos, estadoRespaldoDiario, respaldoDiario } from './lib/respaldos.js';

const fechaHora = (iso) => new Intl.DateTimeFormat('es-CL', {
  timeZone: config.zonaHoraria, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(iso)).replace(',', '');
const tamano = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const relativa = (archivo) => {
  const ruta = path.join(dirRespaldos(), archivo);
  const r = path.relative(config.raiz, ruta);
  return r.startsWith('..') ? ruta : r;
};
const CARPETA = `carpeta "${config.respaldo.carpeta}"`;

if (process.argv.includes('--estado')) {
  const e = await estadoRespaldoDiario();
  const ancho = 'Copia en Google Drive:  '.length;
  const linea = (titulo, texto) => console.log(`${titulo.padEnd(ancho)}${texto}`);
  linea('Respaldo diario:', e.ultimo
    ? `${fechaHora(e.ultimo.cuando)} · ${relativa(e.ultimo.archivo)} (${tamano(e.ultimo.bytes)})${e.atrasado ? ' · ATRASADO' : ''}`
    : 'todavía no hay (el sistema lo hace solo todos los días desde las ' + e.hora + ')');
  if (e.error) linea('', `Falló el ${fechaHora(e.error.cuando)}: ${e.error.mensaje}`);
  if (!e.drive.autorizado) linea('Copia en Google Drive:', 'no está activada. Para activarla:  ./iniciar-server.sh --drive');
  else if (e.drive.error) linea('Copia en Google Drive:', `falló el ${fechaHora(e.drive.error.cuando)}: ${e.drive.error.mensaje}`);
  else linea('Copia en Google Drive:', e.drive.ultimo ? `${fechaHora(e.drive.ultimo.cuando)} (${CARPETA})` : `activada; aún no se copia ningún respaldo (${CARPETA})`);
  const [antes] = fs.existsSync(dirRespaldos())
    ? fs.readdirSync(dirRespaldos()).filter((f) => /^antes-de-actualizar-.*\.db$/.test(f)).sort().reverse()
    : [];
  if (antes) linea('Antes de actualizar:', relativa(antes));
  process.exit(0);
}

const r = await respaldoDiario({ forzar: true, avisarFallas: false });
if (!r) {
  console.error('✗ Ya hay un respaldo en curso. Espere un momento y revise con:  ./iniciar-server.sh --estado');
  process.exit(1);
}
let falla = false;
if (r.local.ok) console.log(`✓ Respaldo guardado: ${relativa(r.local.archivo)} (${tamano(r.local.bytes)})`);
else { console.error(`✗ ${r.local.mensaje}`); falla = true; }
if (!r.drive) {
  // No se copió porque el respaldo de hoy no existe (falló arriba).
} else if (r.drive.ok) {
  console.log(`✓ Copiado a Google Drive (${CARPETA})`);
} else if (!r.drive.autorizado) {
  console.log('! No hay una cuenta de Google Drive autorizada: el respaldo queda solo en este servidor. Para copiarlo a Drive:  ./iniciar-server.sh --drive');
} else {
  console.error(`✗ ${r.drive.mensaje}`);
  falla = true;
}
process.exit(falla ? 1 : 0);
