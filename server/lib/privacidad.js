import { leerSeccion } from './configuracion.js';
import { escapar } from './plantillas.js';

// Página pública (sin sesión) con la política de privacidad. Google la exige para publicar «Respaldos Agua Fresca», la
// app con que el servidor copia los respaldos a Google Drive (ver README, «ID de cliente propio»). Toma el nombre y el
// correo de la empresa de Configuración, para no dejar datos de contacto escritos en el código.
export const ACTUALIZADA = '23 de diciembre de 2026';

export function paginaPrivacidad() {
  const empresa = leerSeccion('empresa');
  const proyecto = leerSeccion('proyecto');
  const nombre = escapar(empresa.razon_social || 'Agua Fresca SpA');
  const fundo = escapar(proyecto.nombre || 'Fundo Entre Ríos');
  const contacto = empresa.email
    ? `escriba a <a href="mailto:${escapar(empresa.email)}">${escapar(empresa.email)}</a>`
    : `comuníquese directamente con ${nombre}`;

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Política de privacidad · Gestión ${fundo}</title>
<meta name="description" content="Política de privacidad del sistema de gestión de ${fundo}, de ${nombre}.">
<link rel="icon" href="/logo-48.png">
<style>
  body { margin: 0; background: #f5f5f4; color: #1c1917; font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 44rem; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
  header { display: flex; align-items: center; gap: 1rem; margin-bottom: 1.5rem; }
  header img { height: 3.5rem; width: auto; background: #fff; border-radius: .5rem; padding: .25rem .5rem; box-shadow: 0 1px 3px rgb(0 0 0 / .15); }
  h1 { font-size: 1.6rem; line-height: 1.25; margin: 0; }
  h2 { font-size: 1.15rem; margin: 2rem 0 .5rem; }
  p, li { margin: .5rem 0; }
  a { color: #155e75; }
  .nota { color: #57534e; font-size: .9rem; }
</style>
</head>
<body>
<main>
<header>
  <img src="/logo.png" alt="">
  <div>
    <h1>Política de privacidad</h1>
    <div class="nota">Gestión ${fundo} · ${nombre}</div>
  </div>
</header>

<h2>Qué es este sistema</h2>
<p>Gestión ${fundo} es el sistema interno de ${nombre} para administrar la venta de las parcelas del proyecto ${fundo}:
parcelas, clientes, ventas, pagos, cobranza y documentos. Solo lo usan personas autorizadas por la empresa, con usuario y
contraseña; no está abierto al público.</p>

<h2>Qué datos guarda y para qué</h2>
<p>Guarda los datos de clientes y compradores necesarios para las ventas y la cobranza (por ejemplo nombre, RUT, datos de
contacto y pagos). Se guardan en el servidor propio de la empresa y se usan solo para esa gestión. No se venden, no se
comparten con terceros y no se usan para publicidad.</p>

<h2>Copias de respaldo en Google Drive</h2>
<p>Cada día el sistema hace una copia de respaldo de su información y la guarda en la cuenta de Google Drive de la empresa,
mediante la aplicación «Respaldos Agua Fresca».</p>
<ul>
  <li>Usa el permiso de Google Drive limitado a los archivos que la propia aplicación crea. No puede ver, leer, modificar ni
  borrar ningún otro archivo de la cuenta.</li>
  <li>Solo sube los respaldos a la carpeta «Respaldos Agua Fresca» y borra los que tienen más de 30 días.</li>
  <li>La autorización queda guardada únicamente en el servidor de la empresa. No se usa para nada más ni se entrega a nadie.</li>
  <li>Se puede retirar en cualquier momento desde
  <a href="https://myaccount.google.com/connections">la cuenta de Google → Conexiones con apps de terceros</a>.</li>
</ul>
<p>El uso que hace esta aplicación de la información recibida de las API de Google cumple con la
<a href="https://developers.google.com/terms/api-services-user-data-policy">Política de Datos del Usuario de los Servicios de
las API de Google</a>, incluidos los requisitos de uso limitado.</p>

<h2>Contacto</h2>
<p>Para consultas sobre esta política o sobre sus datos, ${contacto}.</p>

<p class="nota">Última actualización: ${ACTUALIZADA}.</p>
</main>
</body>
</html>
`;
}
