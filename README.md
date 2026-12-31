# CityGLB Roads

Aplicación independiente para seleccionar un punto en el mapa y descargar `roads.geojson` y `terrain.geojson` de un cuadrado de hasta **100 × 100 km**. Los datos de calles se consultan en Overture Maps, la elevación en Terrarium y los archivos se generan en el navegador.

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
3. Genera ambos archivos. Las consultas se dividen en teselas de 10 km; las teselas demasiado densas se subdividen automáticamente. La consulta de elevación se ejecuta en paralelo.

Cada consulta de servidor admite un máximo de 3.000 segmentos. Una tesela que todavía supera ese límite tras subdividirse se informa como error en lugar de producir un archivo incompleto. La API solo acepta teselas de hasta 12 km por lado y coordenadas dentro de las latitudes 85° S–85° N. El área elegida no puede cruzar el antimeridiano ni el borde del mundo.

## Tratamiento de calles

El recorrido está basado en la ruta real de calles de CityGLB (`transportation/segment` de Overture, `attachLandData` y el exportador del game pack):

- Incluye elementos Overture con `subtype=road` y `subtype=rail`, y admite `LineString` y `MultiLineString`.
- Conserva clase, subclase, superficie, ancho de origen y los marcadores de puente/túnel.
- Lee `road_flags` y separa una línea en los intervalos exactos de puente y túnel cuando Overture aporta esos rangos.
- Usa el ancho por clase de CityGLB; cuando existe un ancho real plausible (1,5–40 m), lo limita al intervalo 0,6–2,2 veces el ancho base. Vías férreas mantienen el ancho base de 5 m, como en CityGLB.
- Recorta las geometrías al cuadrado seleccionado, reúne fragmentos cortados por las teselas y devuelve líneas GeoJSON WGS84 con coordenadas a seis decimales.

### Terreno con elevación

`terrain.geojson` contiene una sola geometría `MultiPoint` 3D: cada posición es `[longitud, latitud, elevación_m]`. Los puntos forman una malla regular; `width`, `height` y `row_0: "north"` en las propiedades permiten reconstruirla. La elevación usa la misma fuente Terrarium y el muestreo adaptativo de CityGLB. La malla pasa por el saneado de picos del DEM, el aplanado/perfilado de calles y el tallado de túneles de CityGLB.

No se consultan ni se exportan edificios. Por eso se omiten deliberadamente las correcciones de terreno que CityGLB calcula a partir de huellas de edificios (máscaras de manzanas y plataformas individuales); el resultado aplica las correcciones compatibles con la selección de solo carreteras.

### Propiedades GeoJSON

Cada línea incluye `id`, `class`, `subclass`, `surface`, `width_m`, `source_width_m`, `bridge` y `tunnel`. Las tres propiedades adicionales (`subclass`, `surface`, `source_width_m`) conservan información del origen que el ZIP actual de CityGLB no exporta.

## Datos y atribución

Los datos de calles son de Overture Maps Foundation y sus contribuidores. La elevación usa [Terrain Tiles de AWS / Mapzen Terrarium](https://registry.opendata.aws/terrain-tiles/). Consulta las licencias y atribuciones aplicables a cada fuente. El mapa interactivo usa teselas de OpenStreetMap; © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright).

## Comprobaciones

```sh
npm test
npm run build
```
