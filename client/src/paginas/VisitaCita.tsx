import { Link, useParams } from 'react-router';
import { MessageCircle, Printer } from 'lucide-react';
import { useDatos } from '../api';
import { useConfig } from '../contexto';
import { coordenadas, enlaceGoogleMaps } from '../componentes/MapaParcelas';
import { Membrete } from '../componentes/Membrete';
import { duracion, fechaConDia, hora } from '../formato';
import type { Parcela, VisitaDetalle } from '../tipos';
import { Boton, Carga, Cargando, claseBoton, Encabezado, ESTADOS_VISITA, useNombreArchivo } from '../ui';
import { enlaceWhatsApp } from '../whatsapp';

/** Cita de una visita para enviarla al cliente: por WhatsApp (texto) o en PDF. No incluye las notas, que son internas. */
export function VisitaCitaPagina() {
  const { id } = useParams();
  const { hoy, plano, empresa, proyecto } = useConfig();
  const consulta = useDatos<VisitaDetalle>(`/visitas/${id}`);
  // Para el enlace a Google Maps de la parcela (solo si el plano está georreferenciado).
  const parcelas = useDatos<Parcela[]>(plano?.georreferencia ? '/parcelas' : null);
  // Nombre del PDF: "Visita - <cliente>".
  useNombreArchivo(consulta.datos ? `Visita - ${consulta.datos.nombre}` : null);

  if (parcelas.cargando && !parcelas.datos) return <Cargando />;

  return (
    <Carga consulta={consulta}>
      {(v) => {
        const dia = v.inicio.slice(0, 10);
        const vigente = v.estado === 'programada' || v.estado === 'confirmada';
        const parcela = (parcelas.datos ?? []).find((p) => p.id === v.parcela_ids[0]);
        const punto = parcela ? coordenadas(parcela, plano) : null;
        const mapa = punto ? enlaceGoogleMaps(punto) : null;

        const datos: { etiqueta: string; valor: string; enlace?: string }[] = [
          { etiqueta: 'Fecha', valor: `${fechaConDia(dia)} de ${dia.slice(0, 4)}` },
          { etiqueta: 'Hora', valor: `${hora(v.inicio)} horas (duración aproximada: ${duracion(v.duracion_min)})` },
          { etiqueta: 'Lugar de encuentro', valor: v.lugar },
          { etiqueta: v.parcelas.length === 1 ? 'Parcela de interés' : 'Parcelas de interés', valor: v.parcelas.join(', ') },
          { etiqueta: `Ubicación de la parcela ${parcela?.numero ?? ''}`, valor: mapa ? 'Ver en Google Maps' : '', enlace: mapa ?? undefined },
          { etiqueta: 'Atiende', valor: v.vendedor ?? '' },
          { etiqueta: 'Teléfono de contacto', valor: v.telefono_contacto },
        ].filter((d) => d.valor);

        const aviso = v.telefono_contacto
          ? `Si necesita cambiar la hora o no puede asistir, por favor avísenos al ${v.telefono_contacto}.`
          : 'Si necesita cambiar la hora o no puede asistir, por favor avísenos.';
        const mensaje = [
          `Hola ${v.nombre}:`,
          `Estos son los datos de su visita a ${proyecto.nombre}.`,
          '',
          ...datos.map((d) => `*${d.etiqueta}:* ${d.enlace ?? d.valor}`),
          '',
          aviso,
          empresa.razon_social,
        ].join('\n');

        const falta = [
          !v.lugar && 'el lugar de encuentro',
          !v.vendedor && 'quién atiende',
          !v.telefono_contacto && 'el teléfono de contacto (Configuración → Mi cuenta de quien atiende, o el de la empresa)',
          !v.telefono && 'el celular del cliente (WhatsApp pedirá elegir el contacto)',
        ].filter(Boolean);

        return (
          <>
            <Encabezado volver={{ a: `/visitas?dia=${dia}`, texto: 'Visitas' }} titulo="Cita de visita" descripcion={`Para enviar a ${v.nombre}`}>
              {vigente && (
                <>
                  <Boton icono={Printer} onClick={() => window.print()}>Imprimir o guardar PDF</Boton>
                  <a href={enlaceWhatsApp(v.telefono, mensaje)} target="_blank" rel="noreferrer" className={claseBoton('secundario')}>
                    <MessageCircle className="size-4" />Enviar por WhatsApp
                  </a>
                </>
              )}
            </Encabezado>

            {!vigente && (
              <p className="mx-auto mb-3 max-w-3xl rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Esta visita figura como <strong>{ESTADOS_VISITA[v.estado].etiqueta.toLowerCase()}</strong>: la cita no se envía.
              </p>
            )}
            {vigente && falta.length > 0 && (
              <p className="no-imprimir mx-auto mb-3 max-w-3xl rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Falta {falta.join('; ')}. <Link to={`/visitas?dia=${dia}`} className="font-medium underline">Volver a la visita</Link>
              </p>
            )}

            <div className="hoja mx-auto max-w-3xl rounded-xl border border-stone-200 bg-white p-6 text-stone-900 shadow-sm sm:p-10">
              <Membrete titulo="Cita de visita" fecha={hoy} />
              <p className="text-sm">Señor(a) <strong>{v.nombre}</strong>:</p>
              <p className="mt-2 text-sm">Estos son los datos de su visita a {proyecto.nombre}.</p>
              <table className="mt-4 w-full border-collapse text-sm">
                <tbody>
                  {datos.map((d) => (
                    <tr key={d.etiqueta}>
                      <th className="w-2/5 border border-stone-300 bg-stone-100 px-3 py-2 text-left align-top font-medium">{d.etiqueta}</th>
                      <td className="break-words border border-stone-300 px-3 py-2">
                        {d.enlace
                          ? <a href={d.enlace} target="_blank" rel="noopener noreferrer" className="font-medium text-marca-700 underline!">{d.valor}</a>
                          : <span className="inline-block first-letter:uppercase">{d.valor}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-4 text-sm">{aviso}</p>
            </div>
          </>
        );
      }}
    </Carga>
  );
}
