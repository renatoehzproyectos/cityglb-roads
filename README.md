# CityGLB Roads

Aplicación independiente para seleccionar un punto en el mapa y descargar `roads.geojson` con una red de calles de un cuadrado de hasta **100 × 100 km**. Los datos se consultan en Overture Maps; el archivo se genera en el navegador y no requiere una base de datos ni claves privadas.

## Desarrollo

```sh
npm install
npm run dev
```

Abre `http://localhost:4173`. La consulta del mapa y de las funciones usa internet; el mapa base es OpenStreetMap.

## Despliegue en Vercel

Importa este repositorio en Vercel y conserva la configuración de `vercel.json`. El comando `npm run build` prepara la aplicación estática; `api/roads.js` se publica como una función Node.js. No se requieren variables de entorno.

## Uso y límites

1. Haz clic en el punto central (o usa el botón de ubicación).
2. Ajusta el ancho total del cuadrado, entre 1 y 100 km.
3. Genera el archivo. Las consultas se dividen en teselas de 10 km; las teselas demasiado densas se subdividen automáticamente.

Cada consulta de servidor admite un máximo de 3.000 segmentos. Una tesela que todavía supera ese límite tras subdividirse se informa como error en lugar de producir un archivo incompleto. La API solo acepta teselas de hasta 12 km por lado y coordenadas dentro de las latitudes 85° S–85° N. El área elegida no puede cruzar el antimeridiano ni el borde del mundo.

## Tratamiento de calles

El recorrido está basado en la ruta real de calles de CityGLB (`transportation/segment` de Overture, `attachLandData` y el exportador del game pack):

- Incluye elementos Overture con `subtype=road` y `subtype=rail`, y admite `LineString` y `MultiLineString`.
- Conserva clase, subclase, superficie, ancho de origen y los marcadores de puente/túnel.
- Lee `road_flags` y separa una línea en los intervalos exactos de puente y túnel cuando Overture aporta esos rangos.
- Usa el ancho por clase de CityGLB; cuando existe un ancho real plausible (1,5–40 m), lo limita al intervalo 0,6–2,2 veces el ancho base. Vías férreas mantienen el ancho base de 5 m, como en CityGLB.
- Recorta las geometrías al cuadrado seleccionado, reúne fragmentos cortados por las teselas y devuelve líneas GeoJSON WGS84 con coordenadas a seis decimales.

CityGLB también ajusta perfiles, cruces, pendientes, mallas de calles, puentes y túneles para su escena 3D. Esos pasos dependen de la elevación y se aplican al modelo, no a las geometrías exportadas de `roads.geojson`; esta herramienta no los simula ni altera las líneas con un DEM.

### Propiedades GeoJSON

Cada línea incluye `id`, `class`, `subclass`, `surface`, `width_m`, `source_width_m`, `bridge` y `tunnel`. Las tres propiedades adicionales (`subclass`, `surface`, `source_width_m`) conservan información del origen que el ZIP actual de CityGLB no exporta.

## Datos y atribución

Los datos de calles son de Overture Maps Foundation y sus contribuidores. Consulta la licencia y atribución aplicables a la versión publicada en [Overture Maps](https://overturemaps.org/). El mapa interactivo usa teselas de OpenStreetMap; © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright).

## Comprobaciones

```sh
npm test
npm run build
```
