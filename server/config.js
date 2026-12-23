import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  raiz,
  puerto: Number(process.env.PORT) || 3000,
  // Dirección donde escucha el servidor. En el servidor con túnel de Cloudflare es 127.0.0.1: así solo se
  // llega al sistema por el túnel (con HTTPS) y no directamente por la red. Vacío = todas las interfaces.
  host: process.env.LISTEN_HOST || '',
  // Carpeta donde viven la base de datos y el plano del loteo. Es lo que hay que respaldar.
  dirDatos: path.resolve(process.env.DATA_DIR || path.join(raiz, 'data')),
  rutaBD: process.env.DB_PATH || '',
  zonaHoraria: process.env.TZ_APP || 'America/Santiago',
  // Activar cuando el sistema se publica detrás de HTTPS.
  cookieSegura: process.env.COOKIE_SECURE === 'true',
  confiarProxy: process.env.TRUST_PROXY || '',
  // Respaldo diario de la carpeta de datos (lib/respaldos.js). Funciona en el servidor (NODE_ENV=production) o con
  // RESPALDO_DIARIO=si. La copia a Google Drive usa rclone con la cuenta que se autoriza con ./iniciar-server.sh --drive.
  respaldo: {
    activo: process.env.RESPALDO_DIARIO ? process.env.RESPALDO_DIARIO === 'si' : process.env.NODE_ENV === 'production',
    hora: /^\d{2}:\d{2}$/.test(process.env.RESPALDO_HORA || '') ? process.env.RESPALDO_HORA : '03:30',
    rclone: process.env.RCLONE || 'rclone',
    remoto: process.env.RESPALDO_REMOTO || 'aguafresca-drive',
    carpeta: process.env.RESPALDO_CARPETA || 'Respaldos Agua Fresca',
  },
  // Contraseñas iniciales de las tres cuentas, solo para el primer arranque.
  // Si no se indican, se generan al azar y se muestran una vez en la consola.
  clavesIniciales: {
    admin: process.env.CLAVE_ADMIN || '',
    ldiaz: process.env.CLAVE_LDIAZ || '',
    pmercado: process.env.CLAVE_PMERCADO || '',
  },
};
