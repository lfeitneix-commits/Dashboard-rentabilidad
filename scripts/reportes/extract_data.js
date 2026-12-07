// Extrae del Sheet real (vía la lógica real del dashboard, sin reimplementarla)
// los datos que necesita build_report.py para el mes más reciente cargado.
//
// Corre el <script> de index.html directamente en Node (sin navegador): evita
// el problema de que Chromium no confía en el certificado del proxy de este
// entorno, cosa que curl/fetch de Node sí resuelven vía NODE_EXTRA_CA_CERTS.
//
// Uso:
//   NODE_USE_ENV_PROXY=1 node extract_data.js [ruta/a/index.html] [salida.json] [Mes]
//
// El tercer argumento (opcional) elige qué mes cargado es "mesActual" --
// por defecto es el último mes del Sheet. Sirve para generar el reporte de
// un mes pasado (ej. "Marzo") en vez del más reciente. "Evolución" y
// "Excepciones" quedan acotados a Enero..ese mes, no al año completo --
// cada reporte es una foto de lo que se sabía hasta ese momento.
//
// Requiere que el entorno tenga docs.google.com habilitado en Network access
// (si no, ST.meses queda vacío y el script lo avisa en vez de fallar en silencio).
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const indexPath = process.argv[2] || path.join(__dirname, '..', '..', 'index.html');
const outPath = process.argv[3] || path.join(__dirname, 'real_data.json');
const mesOverride = process.argv[4] || null;

function makeFakeEl() {
  const el = {
    style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, removeEventListener() {}, appendChild() {}, insertBefore() {}, remove() {},
    querySelector() { return makeFakeEl(); }, querySelectorAll() { return []; },
    focus() {}, getContext() { return {}; },
    set innerHTML(v) {}, get innerHTML() { return ''; },
    set textContent(v) {}, get textContent() { return ''; },
    children: [], offsetHeight: 0, scrollTop: 0,
  };
  return el;
}
const fakeDocument = {
  getElementById() { return makeFakeEl(); }, querySelectorAll() { return []; },
  querySelector() { return makeFakeEl(); }, createElement() { return makeFakeEl(); },
  addEventListener() {}, body: makeFakeEl(),
};
class ChartStub {
  constructor(ctx, config) { this.config = config; this.data = config.data; }
  destroy() {} static getChart() { return null; }
}
ChartStub.defaults = { font: {}, plugins: { legend: { labels: {} } } };
ChartStub.register = () => {};

const sandbox = {
  document: fakeDocument, window: {}, location: { reload() {} }, Chart: ChartStub, XLSX: {},
  fetch, AbortController, console, setTimeout, clearTimeout, Intl, TextDecoder, Promise, Set, Map,
  Math, JSON, Date, Object, Array, String, Number, RegExp, parseFloat, parseInt, isNaN, URLSearchParams,
};
sandbox.globalThis = sandbox;
sandbox.window = sandbox;

function extractScript(htmlPath) {
  const html = fs.readFileSync(htmlPath, 'utf-8');
  const m = /<script>([\s\S]*)<\/script>/.exec(html);
  if (!m) throw new Error('No se encontró el <script> principal en ' + htmlPath);
  return m[1];
}

let code = extractScript(indexPath);
// vm.runInContext no expone const/let de nivel superior como propiedades del
// contexto (a diferencia de var/function) -- se exportan explícito al final,
// en el mismo scope léxico, para poder usarlos después desde Node.
code += `
this.__APP__ = {
  ST, AREAS, getAreaVal, getClasifRubrosRanking, loadData, loadGastosFijosDetalleLazy, parseNum,
  BASE, SHEETS, parseCSV, getCapNAgg, calcFijosVariables, sueldosTotalDePeriodo, comisionesProductoresDePeriodo,
};`;
const context = vm.createContext(sandbox);
vm.runInContext(code, context, { filename: 'index.html#script' });
const APP = context.__APP__;

(async () => {
  await APP.loadData();
  if (!APP.ST.meses.length) {
    console.error('SIN DATOS -- revisar que este entorno pueda llegar a docs.google.com (Network access) y que las hojas tengan contenido.');
    process.exit(1);
  }
  await APP.loadGastosFijosDetalleLazy();

  const ST = APP.ST;
  const AREAS_ = APP.AREAS;
  const getAreaVal = APP.getAreaVal;
  const meses = ST.meses;
  const idxActual = mesOverride ? meses.indexOf(mesOverride) : meses.length - 1;
  if (idxActual < 0) {
    console.error(`"${mesOverride}" no está entre los meses cargados (${meses.join(', ')}).`);
    process.exit(1);
  }
  const mesActual = meses[idxActual];
  const mesAnterior = idxActual > 0 ? meses[idxActual - 1] : null;
  // Enero..mesActual -- no el año completo: el reporte de un mes es una
  // foto de lo que se sabía hasta ese momento, no debería adelantar meses
  // que todavía no habían pasado.
  const mesesTrend = meses.slice(0, idxActual + 1);

  const kpiFor = (mes) => {
    const d = ST.mesData[mes];
    if (!d) return null;
    const tI = AREAS_.reduce((s, a) => s + d.agg[a].ingresos, 0);
    const tE = AREAS_.reduce((s, a) => s + d.agg[a].egresos, 0);
    const tR = AREAS_.reduce((s, a) => s + d.agg[a].resultado, 0);
    // gastosDirectos: suma de gastos_dir (sin prorrateo de indirectos) de
    // las 4 áreas -- para Cost to Income en build_report.py, mismo cálculo
    // que "totalDirectos" en renderAnalisis() del dashboard. Distinto de
    // "egresos" (que sí incluye indirectos prorrateados).
    const tD = AREAS_.reduce((s, a) => s + d.agg[a].gastos_dir, 0);
    return { ingresos: tI, egresos: tE, resultado: tR, gastosDirectos: tD };
  };
  const kpiForArea = (mes, area) => {
    const d = ST.mesData[mes];
    if (!d) return null;
    const { ingresos, egresos, resultado } = d.agg[area];
    return { ingresos, egresos, resultado };
  };
  const areaVals = (mes, rowKey) => {
    const d = ST.mesData[mes];
    if (!d || !d[rowKey]) return null;
    const row = d[rowKey];
    return Object.fromEntries(AREAS_.map(a => [a, getAreaVal(row, a)]));
  };
  const ingresosPorArea = (mes) => {
    const d = ST.mesData[mes];
    if (!d) return null;
    return Object.fromEntries(AREAS_.map(a => [a, d.agg[a].ingresos]));
  };
  const resultadoPorArea = (mes) => {
    const d = ST.mesData[mes];
    if (!d) return null;
    return Object.fromEntries(AREAS_.map(a => [a, d.agg[a].resultado]));
  };

  // Notas manuales para explicar variaciones puntuales de una cuenta,
  // proveedor o rubro en un mes específico -- a mano, mismo criterio que
  // EXCEPCION_KEYWORDS/PROVEEDOR_MANUAL_2026 en el dashboard: la hoja no
  // tiene un campo de "motivo" para esto, así que se carga una vez acá y
  // de ahí en más el reporte lo explica solo cada vez que ese nombre
  // aparezca en el top de variación (ya sea porque ese fue el mes alto, o
  // porque el mes de comparación lo fue). Agregar una entrada nueva cada
  // vez que haya un "por qué" real que valga la pena que el reporte
  // mencione en vez de dejarlo en el número pelado.
  const NOTAS_CUENTAS = {
    'Gtos Mant de Oficina': {
      Julio: 'hubo una obra de mantenimiento en la oficina ese mes, que no se repitió después',
    },
    'Adicional Obra Social': {
      Septiembre: 'incluye ajustes retroactivos de declaraciones juradas de facturas de meses anteriores (OSDE), no solo el gasto corriente del mes',
    },
    'Suscripciones Mesa': {
      // Corta a propósito -- el detalle completo (OpenAI/Anthropic/GitHub,
      // con monto real de cada uno) ya se ve en el Anexo (ver
      // PROVEEDOR_LEDGER_MANUAL más abajo), no hace falta repetirlo acá.
      Octubre: 'consumos en dólares de tarjetas corporativas (ver desglose por proveedor en el Anexo)',
    },
    'Gimenez Ezequiel': {
      Octubre: 'incluye el pago de Septiembre y Octubre juntos (pago atrasado), no es un aumento real del honorario mensual',
    },
  };
  // Nota ESTACIONAL (a diferencia de NOTAS_CUENTAS, no atada a un año
  // puntual) para "Sueldos y CS" -- en Junio y Diciembre se paga el
  // aguinaldo (SAC) y en Julio y Enero un bono, ambos predecibles y
  // recurrentes cada semestre. Sin esto, el salto se veía como un "rubro
  // atípico"/"racha subiendo" sin explicación, cuando en realidad es
  // esperable todos los años en esos 4 meses. Aplica a "Sueldos y CS" y a
  // sus variantes por área (ej. "Sueldos y CS Mesa", "Sueldos y CS BC" --
  // ver RUBROS_FIJOS en index.html), y a Capital N (mismo concepto en
  // CAPN_FIJOS). Chequea sobre TODO un rango de meses en vez de uno solo --
  // una racha de "viene bajando/subiendo varios meses" (ver rubro_racha en
  // build_report.py) puede arrancar más atrás que mesActual/mesAnterior
  // (ej. la racha Julio→Agosto→Septiembre empieza en Julio, el mes del
  // bono), así que mirar solo esos dos meses no alcanza. Junta aguinaldo
  // y/o bono en una sola frase si el rango pisa más de un tipo de mes
  // estacional.
  function notaEstacionalRango(nombre, meses) {
    if (!/^Sueldos y CS/i.test(nombre)) return null;
    const tieneAguinaldo = meses.some(m => m === 'Junio' || m === 'Diciembre');
    const tieneBono = meses.some(m => m === 'Julio' || m === 'Enero');
    if (!tieneAguinaldo && !tieneBono) return null;
    const partes = [];
    if (tieneAguinaldo) partes.push('el pago del aguinaldo (SAC) en Junio/Diciembre');
    if (tieneBono) partes.push('el pago de un bono en Julio/Enero');
    return `incluye ${partes.join(' y ')} -- estacional, se repite todos los años`;
  }
  function notaParaCuenta(nombre) {
    // [mesAnterior, mesActual] -- NO mesesTrend (todo el año cargado hasta
    // ahora). Esto describe una comparación de UN SOLO período (el rubro
    // que más subió ESTE mes vs. el anterior), no una racha de varios
    // meses -- con mesesTrend, cualquier "Sueldos y CS <área>" que fuera
    // el que más subió terminaba con la nota de aguinaldo/bono SIEMPRE que
    // el año ya hubiera pasado por Junio/Julio/Diciembre/Enero en algún
    // punto, sin importar si el mes que de verdad se compara acá tiene
    // algo que ver (visto en vivo: "Sueldos y CS FAs" en Octubre con la
    // nota de aguinaldo puesta, cuando el SAC no se paga en Octubre). La
    // racha de varios meses (rubro_racha) SÍ usa el rango real de la
    // racha -- ver la otra llamada a notaEstacionalRango, con
    // serie.map(s => s.mes), no esta.
    const estacionalRango = notaEstacionalRango(nombre, [mesAnterior, mesActual].filter(Boolean));
    if (estacionalRango) return { mes: mesActual, texto: estacionalRango };
    const porMes = NOTAS_CUENTAS[nombre];
    if (!porMes) return null;
    if (porMes[mesActual]) return { mes: mesActual, texto: porMes[mesActual] };
    if (mesAnterior && porMes[mesAnterior]) return { mes: mesAnterior, texto: porMes[mesAnterior] };
    return null;
  }

  // Ranking de rubros (Fijo+Variable), mes actual vs anterior -- para "Top
  // rubros que más subieron". Se filtra a rubros con monto > 0 en AMBOS
  // meses (evita el artefacto de "+infinito%" de un rubro que apareció de la
  // nada, y división por cero de uno que desapareció) y, como en
  // proveedores, a que AMBOS meses superen USD 500 -- si no, un rubro casi
  // en cero en el mes base (ej. "IVA No Computable" de 78 a 61.513, un
  // +78.833%) puede salir como "el que más subió" con un % descomunal que
  // no es comparable con el resto de la tabla, aunque el monto actual sí
  // importe en términos absolutos (antes el piso era solo sobre el monto
  // actual, y un caso así pasaba el filtro).
  const RUBRO_MONTO_MIN = 500;

  // Promedio histórico de un rubro (Clasificación de gastos) en los meses
  // PREVIOS a mesActual -- para distinguir "el rubro que más subió en %"
  // de uno que además es un salto atípico en términos absolutos. Un rubro
  // puede dar +292% y aun así estar perfectamente en línea con su propio
  // promedio si el mes base fue inusualmente bajo (caso real: "IVA No
  // Computable" en Agosto 2026 dio +292,7% vs Julio, pero Agosto estaba en
  // línea con el promedio de los 8 meses -- Julio fue el mes atípico, no
  // Agosto). Antes esto se chequeaba a mano para escribir el bullet de
  // "Análisis del mes" vía --bullet; ahora se calcula solo y se suma al
  // bullet automático del rubro que más subió, sin reemplazar NOTAS_CUENTAS
  // (esto es "¿es raro vs su propia historia?", no "por qué pasó").
  const MESES_MIN_HISTORIAL = 3;
  const UMBRAL_DESVIO_HISTORICO = 0.5; // más de 50% por encima/debajo del promedio
  const mesesHistoria = mesesTrend.slice(0, -1); // antes de mesActual
  const rankPorMesHistoria = mesesHistoria.map(m => {
    const porNombre = {};
    APP.getClasifRubrosRanking(m).forEach(r => { porNombre[r.nombre] = r.monto; });
    return porNombre;
  });
  function historialRubro(nombre, actual) {
    if (rankPorMesHistoria.length < MESES_MIN_HISTORIAL) return {};
    const montos = rankPorMesHistoria.map(porNombre => porNombre[nombre] || 0);
    const promedio = montos.reduce((s, v) => s + v, 0) / montos.length;
    if (!promedio) return { historicoMesesCount: montos.length };
    const ratio = actual / promedio;
    const esAtipico = Math.abs(ratio - 1) > UMBRAL_DESVIO_HISTORICO;
    return { promedioHistorico: promedio, ratioVsHistorico: ratio, esAtipico, historicoMesesCount: montos.length };
  }

  let rubrosVariacion = [];
  if (mesAnterior) {
    const rankActual = APP.getClasifRubrosRanking(mesActual);
    const rankAnterior = APP.getClasifRubrosRanking(mesAnterior);
    const byNombreAnterior = Object.fromEntries(rankAnterior.map(r => [r.nombre, r.monto]));
    rubrosVariacion = rankActual
      .map(r => {
        const prev = byNombreAnterior[r.nombre] || 0;
        return { nombre: r.nombre, cat: r.cat, anterior: prev, actual: r.monto, deltaPct: prev ? (r.monto - prev) / prev * 100 : null };
      })
      .filter(r => r.anterior > RUBRO_MONTO_MIN && r.actual > RUBRO_MONTO_MIN)
      .sort((a, b) => b.deltaPct - a.deltaPct)
      .map(r => {
        const nota = notaParaCuenta(r.nombre);
        // notaManualRacha: a diferencia de notaManual (acotado a
        // [mesAnterior, mesActual], para el bullet de "el rubro que más
        // subió ESTE mes"), esto SÍ mira todo mesesTrend -- lo usa
        // rubro_racha() en Python para el bullet de "viene subiendo/
        // bajando varios meses seguidos", donde si la racha misma
        // atraviesa Junio/Julio/Diciembre/Enero (ej. "Sueldos y CS BC"
        // bajando Jul→Oct, reflejo de revertir el bono de Julio) la nota
        // estacional SÍ es relevante aunque mesAnterior/mesActual no lo
        // sean. Mismo "nombre" (Sueldos y CS*), dos ventanas de meses
        // distintas según qué bullet la vaya a usar.
        const notaRacha = notaEstacionalRango(r.nombre, mesesTrend);
        const conNota = {
          ...r,
          ...(nota ? { notaManual: nota.texto, notaMes: nota.mes } : {}),
          ...(notaRacha ? { notaManualRacha: notaRacha } : {}),
        };
        // Serie completa (todos los meses de mesesTrend, no solo
        // anterior/actual) -- para detectar una racha de VARIOS meses
        // subiendo o bajando seguidos, no solo el último cambio. Mismos
        // montos que arman historialRubro()/rankPorMesHistoria arriba,
        // más el valor actual al final.
        const serie = mesesTrend.map((mes, i) => ({
          mes,
          monto: i < mesesHistoria.length ? (rankPorMesHistoria[i][r.nombre] || 0) : r.actual,
        }));
        return { ...conNota, ...historialRubro(r.nombre, r.actual), serie };
      });
  }

  // Mismo ranking que arriba, pero aperturado por área -- "Clasificación de
  // gastos" (la fuente de rubrosVariacion) es un total de TODA la empresa,
  // sin desglose por área, así que esto sale de otra fuente: las filas de
  // ST.mesData[mes].annotated, que sí tienen una columna por área
  // (getAreaVal). Mismo criterio que rubrosVariacion (AMBOS meses por
  // encima de USD 500, no solo el actual) para no listar ruido.
  //
  // Ojo: se usan solo las filas de la sección "GASTOS DIRECTOS" (entre el
  // marcador _kind 'section' con ese nombre y el marcador _kind
  // 'subtotal_dir'), no todo d.annotated. Los "Gastos Indirectos" (y los
  // Impuestos) se reparten entre áreas con un % FIJO por rubro (hoja
  // Matriz, bloque "Cuentas") -- un rubro indirecto que sube/baja en la
  // empresa sube/baja ese mismo % en las 4 áreas a la vez, porque es el
  // mismo número total multiplicado por una proporción constante. Esa
  // variación "aparece" en cada área pero no es específica de ninguna --
  // es un movimiento de la empresa entera, prorrateado. Solo las filas de
  // "GASTOS DIRECTOS" (el costo propio de cada área, no un prorrateo) dan
  // una variación genuinamente distinta por área, que es lo que esta
  // apertura necesita mostrar. Se excluye además el padre de un grupo
  // (_parentId sin _child, ej. "Sueldos y CS Directos", que ya es la suma
  // de "Sueldos y CS Mesa" + "... BC" + "... FAs" + "... BP") para no
  // contar cada rubro agrupado dos veces.
  const RUBRO_AREA_MONTO_MIN = 500;
  function directosLeafRows(mes) {
    const d = ST.mesData[mes];
    if (!d) return [];
    const rows = d.annotated || [];
    const idxDirectos = rows.findIndex(r => r._kind === 'section' && /^GASTOS\s+DIRECTOS$/i.test((r._nom || '').trim()));
    const idxSubtotal = rows.findIndex(r => r._kind === 'subtotal_dir');
    if (idxDirectos < 0 || idxSubtotal < 0) return [];
    return rows.slice(idxDirectos + 1, idxSubtotal).filter(r =>
      (r._kind === 'account' || r._kind === 'subaccount') && (!r._parentId || r._child));
  }
  // Total de gastos DIRECTOS de un área en un mes -- para el reporte por
  // área: un líder de área no controla el prorrateo de indirectos entre las
  // 4 áreas, así que "Resultado" ahí tiene más sentido como Facturación
  // menos SOLO lo que esa área gasta directamente, no Facturación menos
  // Gastos Totales (Directos + Indirectos prorrateados, que es lo que usa
  // kpiForArea).
  // OJO -- NO sumar directosLeafRows(mes) acá (bug real, encontrado en
  // producción vía el chat IA): esa lista excluye cualquier fila "parent"
  // sin hijos desglosados por área ese mes, para no contar doble cuando sí
  // los tiene -- pero si un parent (ej. "Viajes") NO tiene desglose ese
  // mes, el monto vive solo en esa fila y queda afuera de la suma entera.
  // Encontrado en FAs/Mayo: directosLeafRows sumaba USD 272.819,71 mientras
  // que la fila "GASTOS DIRECTOS" de la hoja (mismo criterio que ya usa
  // directosIndirectosPorArea de abajo para el gasto directo "real") dice
  // USD 279.223,19 -- exactamente los USD 6.403,48 del viaje de Facu y
  // Bauti (el mismo de #367) sin desglosar por área ese mes.
  function gastoDirectoPorArea(mes, area) {
    const d = ST.mesData[mes];
    if (!d || !d.directosRow) return 0;
    return getAreaVal(d.directosRow, area);
  }
  // Promedio histórico de un rubro DIRECTO de un área puntual, en los meses
  // previos a mesActual -- mismo criterio que historialRubro() arriba, pero
  // armado desde directosLeafRows (la fuente de rubrosVariacionPorArea) en
  // vez de getClasifRubrosRanking (que es un total de toda la empresa, sin
  // apertura por área). Sirve para el "Análisis del mes" de los reportes
  // por área (build_report_area.py): no solo "qué rubro directo subió más
  // en el área", sino "¿es un salto raro para ESE rubro en ESA área, o ya
  // viene así hace rato?".
  const rankPorMesHistoriaPorArea = {};
  AREAS_.forEach(area => {
    rankPorMesHistoriaPorArea[area] = mesesHistoria.map(m => {
      const porNombre = {};
      directosLeafRows(m).forEach(r => { porNombre[r._nom] = (porNombre[r._nom] || 0) + getAreaVal(r, area); });
      return porNombre;
    });
  });
  function historialRubroArea(area, nombre, actual) {
    const historial = rankPorMesHistoriaPorArea[area];
    if (historial.length < MESES_MIN_HISTORIAL) return {};
    const montos = historial.map(porNombre => porNombre[nombre] || 0);
    const promedio = montos.reduce((s, v) => s + v, 0) / montos.length;
    if (!promedio) return { historicoMesesCount: montos.length };
    const ratio = actual / promedio;
    const esAtipico = Math.abs(ratio - 1) > UMBRAL_DESVIO_HISTORICO;
    return { promedioHistorico: promedio, ratioVsHistorico: ratio, esAtipico, historicoMesesCount: montos.length };
  }

  let rubrosVariacionPorArea = {};
  if (mesAnterior) {
    const leafActual = directosLeafRows(mesActual);
    const leafAnterior = directosLeafRows(mesAnterior);
    AREAS_.forEach(area => {
      const montoActual = {};
      leafActual.forEach(r => { montoActual[r._nom] = (montoActual[r._nom] || 0) + getAreaVal(r, area); });
      const montoAnterior = {};
      leafAnterior.forEach(r => { montoAnterior[r._nom] = (montoAnterior[r._nom] || 0) + getAreaVal(r, area); });
      const nombres = new Set([...Object.keys(montoActual), ...Object.keys(montoAnterior)]);
      const lista = [];
      nombres.forEach(nombre => {
        const anterior = montoAnterior[nombre] || 0;
        const actual = montoActual[nombre] || 0;
        if (anterior > RUBRO_AREA_MONTO_MIN && actual > RUBRO_AREA_MONTO_MIN) {
          // Serie completa (todos los meses de mesesTrend) -- para
          // detectar una racha de VARIOS meses subiendo/bajando seguidos,
          // no solo el último cambio vs. mesAnterior.
          const serie = mesesTrend.map((mes, i) => ({
            mes,
            monto: i < mesesHistoria.length ? (rankPorMesHistoriaPorArea[area][i][nombre] || 0) : actual,
          }));
          // notaEstacionalRango (aguinaldo/bono) primero, NOTAS_CUENTAS
          // (notaParaCuenta) como fallback -- mismo orden y misma fuente
          // que ya usa rubrosVariacion (general) más arriba; antes acá
          // solo se chequeaba la estacional, así que una nota cargada a
          // mano en NOTAS_CUENTAS para un rubro POR ÁREA (ej.
          // "Suscripciones Mesa") no se mostraba nunca en el bullet de
          // "Análisis del mes" ni en el Anexo del reporte de esa área.
          // [mesAnterior, mesActual], NO mesesTrend -- esto compara UN
          // SOLO período (este mes vs. el anterior), no una racha; con
          // mesesTrend cualquier "Sueldos y CS <área>" que fuera el rubro
          // que más subió terminaba con la nota de aguinaldo/bono sin
          // importar el mes real (visto en vivo: "Sueldos y CS FAs" en
          // Octubre con la nota puesta, cuando el SAC no se paga en
          // Octubre). Mismo fix que notaParaCuenta() más arriba.
          const notaEst = notaEstacionalRango(nombre, [mesAnterior, mesActual].filter(Boolean));
          const nota = notaEst ? { texto: notaEst } : notaParaCuenta(nombre);
          // notaManualRacha (mesesTrend completo) -- mismo criterio que la
          // versión general de arriba: rubro_racha() en Python la usa para
          // el bullet de "viene subiendo/bajando varios meses seguidos",
          // donde si la racha atraviesa un mes estacional (aunque
          // mesAnterior/mesActual no lo sean) la nota sigue siendo
          // relevante.
          const notaRacha = notaEstacionalRango(nombre, mesesTrend);
          const conNota = {
            ...(nota ? { notaManual: nota.texto } : {}),
            ...(notaRacha ? { notaManualRacha: notaRacha } : {}),
          };
          lista.push({ nombre, anterior, actual, deltaPct: (actual - anterior) / anterior * 100, ...historialRubroArea(area, nombre, actual), serie, ...conNota });
        }
      });
      lista.sort((a, b) => b.deltaPct - a.deltaPct);
      rubrosVariacionPorArea[area] = lista;
    });
  }

  // "Capital N" -- entidad propia (hoja separada, ST.capnData), distinta de
  // las 4 áreas de staff, para el reporte scripts/reportes/build_report_capn.py.
  // getCapNAgg() ya existe en index.html (pestaña "EERR Capital N") y se
  // reusa tal cual para ingresos/egresos/resultado, sin reimplementar la
  // lógica -- igual que con el resto del dashboard.
  //
  // calcFijosVariablesCapN() (pestaña "Análisis Capital N") NO se reusa acá
  // (se recalcula con capnConceptos, abajo) porque esto corre fuera del
  // navegador -- node vm no comparte nada con el DOM de esa pestaña, no por
  // una diferencia de criterio: las dos excluyen las filas "Aranceles ...
  // /Otros Ar..." (el desglose de FACTURACIÓN BRUTA por bróker -- WSC,
  // Insigneo, IBKR, MS, EM, CP -- que entre todas suman exactamente la
  // Facturación Bruta del mes) desde que se corrigió el bug real de
  // calcFijosVariablesCapN en #389 (antes esas filas de INGRESO cayan en el
  // bucket "variables" como si fueran gasto, inflándolo hasta ~8x -- ej.
  // Enero daba ~160k en vez de los ~21k reales).
  const capnData = ST.capnData;
  const CAPN_MONTO_MIN = 300;
  const CAPN_FIJOS = new Set(['Alquiler', 'Sueldos y CS', 'Contabilidad', 'MTI']);
  const capnMesesCols = (capnData && capnData.headers)
    ? capnData.headers.filter(h => h && h !== '' && !/consolidado/i.test(h) && h !== 'Neix Banca Privada')
    : [];
  function capnConceptos(mes) {
    if (!capnData || !capnData.rows) return {};
    const out = {};
    capnData.rows.forEach(r => {
      const nom = String(r[''] || '').trim();
      if (!nom || /^(FACTURACI|GASTOS|RESULTADO|Aranceles|Otros Ar)/i.test(nom)) return;
      out[nom] = (out[nom] || 0) + APP.parseNum(r[mes] || '');
    });
    return out;
  }
  function capnFijosVariables(mes) {
    const conceptos = capnConceptos(mes);
    let fijos = 0, variables = 0;
    Object.entries(conceptos).forEach(([nombre, v]) => {
      if (CAPN_FIJOS.has(nombre)) fijos += v; else variables += v;
    });
    return { fijos, variables };
  }
  const capnMesesHistoriaFiltrados = mesesHistoria.filter(m => capnMesesCols.includes(m));
  const capnConceptosPorMesHistoria = capnMesesHistoriaFiltrados.map(capnConceptos);
  function historialCapN(nombre, actual) {
    if (capnConceptosPorMesHistoria.length < MESES_MIN_HISTORIAL) return {};
    const montos = capnConceptosPorMesHistoria.map(porNombre => porNombre[nombre] || 0);
    const promedio = montos.reduce((s, v) => s + v, 0) / montos.length;
    if (!promedio) return { historicoMesesCount: montos.length };
    const ratio = actual / promedio;
    const esAtipico = Math.abs(ratio - 1) > UMBRAL_DESVIO_HISTORICO;
    return { promedioHistorico: promedio, ratioVsHistorico: ratio, esAtipico, historicoMesesCount: montos.length };
  }
  let capnRubrosVariacion = [];
  if (mesAnterior && capnMesesCols.includes(mesActual) && capnMesesCols.includes(mesAnterior)) {
    const montoActual = capnConceptos(mesActual);
    const montoAnterior = capnConceptos(mesAnterior);
    const nombres = new Set([...Object.keys(montoActual), ...Object.keys(montoAnterior)]);
    nombres.forEach(nombre => {
      const anterior = montoAnterior[nombre] || 0;
      const actual = montoActual[nombre] || 0;
      if (anterior > CAPN_MONTO_MIN && actual > CAPN_MONTO_MIN) {
        // Serie completa (meses de capnMesesHistoriaFiltrados + el actual)
        // -- para detectar una racha de VARIOS meses subiendo/bajando
        // seguidos, no solo el último cambio vs. mesAnterior.
        const serie = [
          ...capnMesesHistoriaFiltrados.map((mes, i) => ({ mes, monto: capnConceptosPorMesHistoria[i][nombre] || 0 })),
          { mes: mesActual, monto: actual },
        ];
        // notaManual acotado a [mesAnterior, mesActual] -- usado para el
        // bullet de "el rubro que más subió ESTE mes" (y el de atípicos);
        // notaManualRacha con serie completa -- usado por rubro_racha()
        // en build_report_capn.py para el bullet de "viene subiendo/
        // bajando varios meses seguidos", donde si la racha atraviesa un
        // mes estacional la nota sigue siendo relevante aunque
        // mesAnterior/mesActual no lo sean. Mismo criterio que
        // rubrosVariacion/rubrosVariacionPorArea más arriba -- antes esto
        // solo miraba la serie completa, así que un "Sueldos y CS" (ver
        // CAPN_FIJOS) que fuera el que más subió en un mes sin nada que
        // ver con aguinaldo/bono también se llevaba la nota de más.
        const notaEst = notaEstacionalRango(nombre, [mesAnterior, mesActual].filter(Boolean));
        const notaRacha = notaEstacionalRango(nombre, serie.map(s => s.mes));
        const conNota = {
          ...(notaEst ? { notaManual: notaEst } : {}),
          ...(notaRacha ? { notaManualRacha: notaRacha } : {}),
        };
        capnRubrosVariacion.push({ nombre, anterior, actual, deltaPct: (actual - anterior) / anterior * 100, ...historialCapN(nombre, actual), serie, ...conNota });
      }
    });
    capnRubrosVariacion.sort((a, b) => b.deltaPct - a.deltaPct);
  }
  const capn = capnData ? {
    trend: capnMesesCols.length
      ? mesesTrend.filter(m => capnMesesCols.includes(m)).map(m => ({ mes: m, ...APP.getCapNAgg(m) }))
      : [],
    fijosVariablesTrend: mesesTrend.filter(m => capnMesesCols.includes(m)).map(m => ({ mes: m, ...capnFijosVariables(m) })),
    rubrosVariacion: capnRubrosVariacion,
    // Monto por concepto del mes actual (no depende de mesAnterior, a
    // diferencia de rubrosVariacion) -- usado para ratios tipo
    // Sueldos/Facturación en build_report_capn.py.
    conceptosActual: capnMesesCols.includes(mesActual) ? capnConceptos(mesActual) : {},
    // {ingresos,egresos,resultado,gastos_dir,gastos_ind} de mesActual --
    // usado en build_report.py (reporte genérico) para la fila "Banca
    // Privada + Cap N" en Margen por Área: a pedido del usuario, que quiere
    // ver el resultado combinado de Banca Privada + la entidad Capital N
    // (que hoy solo se le muestra al líder de Banca Privada en el dashboard,
    // ver ST.role/ST.area en areaTable()), aparte del de Banca Privada sola.
    actual: capnMesesCols.includes(mesActual) ? APP.getCapNAgg(mesActual) : null,
  } : null;

  // Proveedores (Gastos Fijos Detalle) que más variaron mes contra mes --
  // ordenado por |variación %|, no por monto absoluto, para que salten a la
  // vista los cambios bruscos aunque el proveedor no sea de los más caros.
  // Se filtra a que AMBOS meses superen USD 500 -- no solo el actual: por
  // debajo de eso el % puede ser enorme (ej. Slack de 9 a 24) sin que
  // importe en términos absolutos, y un proveedor con un mes base casi en
  // cero da el mismo % descomunal aunque el monto actual sí sea grande.
  //
  // EXCEPCIÓN a ese piso: un proveedor que tenía gasto real (> el piso) el
  // mes anterior y cayó a CERO este mes -- ej. Refinitiv/Bloomberg/NYSE en
  // Agosto 2026, de ~USD 11-14k/mes a 0 -- es justo el caso contrario al
  // que el piso quiere evitar (no es ruido de una base chica, es una baja
  // real y grande), pero el piso lo tapaba igual porque el monto actual
  // (0) nunca supera USD 500. Sin esta excepción, una cancelación de
  // proveedor queda invisible en esta tabla -- solo se ve, si acaso, muy
  // enterrada en el Anexo (y solo si la cuenta llegó a aparecer en "Top
  // rubros" por otro motivo). Acá el % no se calcula con la fórmula
  // normal (dividir por el anterior) -- es, por definición, -100%.
  const PROVEEDOR_MONTO_MIN = 500;
  let proveedores = [];
  // Detalle COMPLETO por cuenta (sin el piso de USD 500 ni el filtro de
  // "ambos meses > 0" de arriba) -- para el "Anexo" del reporte: cuando un
  // rubro de "Top rubros" (general o por área) coincide por nombre con una
  // cuenta de Gastos Fijos Detalle (ej. "Honorarios Profesionales"), el
  // reporte puede mostrar de qué proveedores/conceptos se compone ese
  // monto, no solo el número agregado -- qué se puede mostrar así depende
  // de qué cuentas tengan desglose por proveedor cargado en el Sheet (no
  // todos los rubros de "Clasificación de gastos" lo tienen: por ejemplo
  // "Honorarios por Servicios" y "Honorarios Profesionales" son cuentas
  // DISTINTAS, y solo la segunda tiene este detalle). Se decide qué cuenta
  // mostrar en build_report.py (ahí vive la lista de qué rubros "llamaron
  // la atención" este mes), no acá -- por eso se exporta todo.
  let gastosFijosDetalleCuentas = {};
  const gfd = ST.gastosFijosDetalle;
  // Total agregado (4 áreas) de una cuenta del EERR general en mesActual --
  // para confirmar si "sin dato" en Gastos Fijos Detalle es de verdad un
  // hueco de carga (el EERR general sí tiene el gasto, PERO desglosado por
  // proveedor falta ese mes) o si, en cambio, el EERR general también da 0
  // (ahí sí es una baja real, no falta de carga). Mismo caso que Alquiler
  // P8 Buenavista en Octubre 2026, ahora generalizado: antes de octubre no
  // había forma de que el reporte distinguiera "sin dato" real de un cero
  // real que coincide con la celda vacía -- a pedido del usuario, que notó
  // que marcarlo SIEMPRE como "sin dato" porque la celda vino "-" era
  // incorrecto si ese mes el gasto fue de verdad cero.
  const totalEnEerr = (nombreCuenta, mes) => {
    const d = ST.mesData[mes];
    if (!d) return null;
    // Muchas cuentas del EERR vienen partidas en "<nombre> Directos" +
    // "<nombre> Indirectos" (o "Directas"/"Indirectas") en vez de una sola
    // fila -- ej. "Servicios Contratados Directos"/"Indirectos", "Sueldos y
    // CS Directos"/"Indirectos". Match EXACTO contra esas variantes (nunca
    // prefix/startsWith): varias cuentas tienen además filas HIJAS por
    // sector con el mismo prefijo largo ("Sueldos y CS Mesa", "Suscripciones
    // FAs", etc. -- a diferencia de "Serv. Contratados Mesa", que usa el
    // prefijo abreviado y por eso no choca), y un match por prefijo las
    // sumaría dos veces (una vez en el subtotal "Directos"/"Indirectos", y
    // otra en cada fila hija).
    const candidatos = new Set([nombreCuenta, `${nombreCuenta} Directos`, `${nombreCuenta} Indirectos`,
      `${nombreCuenta} Directas`, `${nombreCuenta} Indirectas`].map(s => s.toLowerCase()));
    const filas = (d.annotated || []).filter(r =>
      (r._kind === 'account' || r._kind === 'subaccount') && candidatos.has(String(r._nom || '').trim().toLowerCase()));
    if (!filas.length) return null;
    return filas.reduce((s, row) => s + AREAS_.reduce((s2, a) => s2 + getAreaVal(row, a), 0), 0);
  };
  if (gfd && mesAnterior) {
    const idxActual = gfd.valCols.indexOf(mesActual);
    const idxAnterior = gfd.valCols.indexOf(mesAnterior);
    if (idxActual >= 0 && idxAnterior >= 0) {
      gfd.cuentas.forEach(cuenta => {
        const detalle = [];
        cuenta.providers.forEach(p => {
          const anterior = p.vals[idxAnterior];
          const actual = p.vals[idxActual];
          // sinDatoActual: la celda del mes actual vino "-"/vacía (no
          // cargada todavía), no un "$0.00" real -- ver parseGastosFijosDetalle
          // en index.html. Distingue "posible dato faltante" de una baja de
          // verdad más abajo.
          const sinDatoActual = !!(p.sinDato && p.sinDato[idxActual]);
          proveedores.push({ nombre: p.nombre, cuenta: cuenta.nombre, anterior, actual, sinDatoActual });
          if (anterior > 0 || actual > 0) detalle.push({ nombre: p.nombre, anterior, actual });
        });
        gastosFijosDetalleCuentas[cuenta.nombre] = detalle.sort((a, b) => b.actual - a.actual);
      });
      proveedores = proveedores
        .filter(p => (p.anterior > PROVEEDOR_MONTO_MIN && p.actual > PROVEEDOR_MONTO_MIN) ||
                     (p.anterior > PROVEEDOR_MONTO_MIN && p.actual <= 0))
        .map(p => ({
          ...p,
          deltaPct: p.actual > 0 ? (p.actual - p.anterior) / p.anterior * 100 : -100,
          // Una "baja" a 0 con la celda del mes actual sin cargar todavía
          // no es una baja real -- es un hueco de carga en "Gastos Fijos -
          // Proveedor x Mes" (ej. Alquiler P8 Buenavista en Octubre 2026,
          // visto en vivo: el EERR general sí tenía el gasto completo, solo
          // faltaba el desglose por proveedor de ese mes). Se marca para que
          // el reporte lo avise como tal en vez de mostrarlo como una baja --
          // PERO solo si el EERR general confirma que esa cuenta sigue
          // teniendo plata ese mes (si el EERR general también da 0, no es
          // un hueco de carga: es una baja real, y se muestra como tal).
          posibleFaltante: p.actual <= 0 && p.sinDatoActual && totalEnEerr(p.cuenta, mesActual) > 0,
        }))
        // Desempate por monto (p.anterior, lo que se dejó de gastar) --
        // un mes con más de una baja a cero empata todas en -100%, y sin
        // esto el orden entre ellas queda a la suerte de en qué orden
        // aparecen en la hoja (no de cuál achicó más plata). Con el
        // desempate, Bloomberg (USD 14k) sale antes que una donación de
        // USD 658 aunque las dos den el mismo -100%.
        .sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct) || b.anterior - a.anterior)
        .map(p => {
          const nota = notaParaCuenta(p.nombre);
          return nota ? { ...p, notaManual: nota.texto, notaMes: nota.mes } : p;
        });
    }
  }
  // Total agregado del EERR (anterior/actual) para cada cuenta que
  // aparece en "proveedores" -- para que el Anexo pueda avisar si el
  // desglose de un proveedor (Gastos Fijos Detalle o mayor contable) no
  // reconcilia con el total real de la cuenta, igual que ya hace con las
  // cuentas que vienen de "Top rubros" (ver real_totales_por_nombre/
  // anexo_reales en build_report.py). Sin esto, un bug de agrupación en
  // una cuenta que solo aparece acá (no en "Top rubros") no tenía forma
  // de saltar solo -- pasó con "Servicios Contratados" en Octubre 2026
  // (proveedorCanonico() duplicaba "1816 SAS"/"1816 DATA" por no
  // reconocer sus reversas, y nadie lo detectó hasta que el usuario lo
  // notó a mano).
  const cuentasEerrTotales = {};
  if (mesAnterior) {
    [...new Set(proveedores.map(p => p.cuenta))].forEach(cuenta => {
      const anterior = totalEnEerr(cuenta, mesAnterior);
      const actual = totalEnEerr(cuenta, mesActual);
      if (anterior !== null && actual !== null) cuentasEerrTotales[cuenta] = { anterior, actual };
    });
  }

  // Unit economics (cruza la Matriz -- comitentes y empleados por área --
  // con Facturación y Gastos Totales de mesActual). No reimplementa nada
  // que no esté ya en el sheet: solo arma los cocientes. No incluye
  // operaciones/comitente: el dato de "Operaciones promedio" de Mesa en
  // la Matriz no es confiable todavía.
  //
  // Antes "Facturación/comitente" usaba la "Facturación promedio (Ene-Jul)"
  // de la Matriz -- un promedio fijo, no el dato real de mesActual. Eso
  // hacía que, en un mes con facturación negativa (Mesa en Agosto), la
  // tabla siguiera mostrando un número positivo (el promedio histórico),
  // que no refleja lo que pasó ese mes. Ahora usa la facturación real de
  // mesActual por área (mismo dato que "Facturación por área").
  const parseNum = APP.parseNum;
  function matrizAuxRow(labelSubstr) {
    if (!ST.matrizData) return null;
    const needle = labelSubstr.toLowerCase();
    return ST.matrizData.find(r => {
      const nom = String(Object.values(r)[0] || Object.values(r)[1] || '').trim().toLowerCase();
      return nom.startsWith(needle);
    }) || null;
  }
  function matrizAuxVal(row, area) {
    if (!row) return 0;
    const col = area === 'FAs' ? 'FAs + Mza' : area;
    const key = Object.keys(row).find(k => k.trim() === col) || col;
    return parseNum(row[key]);
  }
  // "CUENTAS ABIERTAS" (bloque de la Matriz, debajo de "CÁLCULOS AUX") trae
  // comitentes por MES y por área -- a diferencia de "Comitentes totales"
  // (en CÁLCULOS AUX), que es un único número fijo sin desglose mensual.
  // Se busca la fila de ese mes DESPUÉS del encabezado "CUENTAS ABIERTAS"
  // (no en toda la hoja) para no confundirla con alguna otra fila que por
  // casualidad arranque con el mismo nombre de mes en otro bloque.
  function comitentesPorMes(mes) {
    if (!ST.matrizData) return null;
    const idxHeader = ST.matrizData.findIndex(r => String(Object.values(r)[0] || '').trim() === 'CUENTAS ABIERTAS');
    if (idxHeader < 0) return null;
    for (let i = idxHeader + 1; i < ST.matrizData.length; i++) {
      if (String(Object.values(ST.matrizData[i])[0] || '').trim() === mes) return ST.matrizData[i];
    }
    return null;
  }
  // "Comitentes totales" (CÁLCULOS AUX) queda como respaldo fijo por si
  // "CUENTAS ABIERTAS" todavía no está cargado para ese mes puntual.
  const comitentesFijoRow = matrizAuxRow('comitentes totales');
  const empleadosRow = matrizAuxRow('empleados');
  function unitEconomicsFor(mes) {
    const d = ST.mesData[mes];
    const comitentesRowMes = comitentesPorMes(mes) || comitentesFijoRow;
    if (!d || !comitentesRowMes || !empleadosRow) return null;
    const gastosTotales = d.gastosTotalesRow;
    const ingresosMes = ingresosPorArea(mes) || {};
    // FAs factura bruto, pero una parte de eso (vía "Comisiones
    // Productores", que en el Sheet está cargado como un gasto directo de
    // FAs) se la queda el productor externo, no FAs -- para Unit Economics
    // (facturación "propia" por comitente/empleado) se usa la neta de esa
    // comisión. Solo afecta a FAs: esa cuenta da 0 en las demás áreas.
    const comisionesRow = (d.annotated || []).find(r => r._nom && /^Comisiones\s+Productores$/i.test(r._nom.trim()));
    const comisionesProductoresFAs = comisionesRow ? getAreaVal(comisionesRow, 'FAs') : 0;
    return {
      mes,
      porArea: AREAS_.map(a => ({
        area: a,
        comitentes: matrizAuxVal(comitentesRowMes, a),
        empleados: matrizAuxVal(empleadosRow, a),
        facturacionMes: (ingresosMes[a] || 0) - (a === 'FAs' ? comisionesProductoresFAs : 0),
        // gastoTotal = GASTOS TOTALES del Sheet = Directos + Indirectos
        // prorrateados (no solo el costo directo del área) -- mismo
        // criterio que "Gastos Totales + Impuestos por área".
        gastoTotal: gastosTotales ? getAreaVal(gastosTotales, a) : 0,
      })),
    };
  }
  const unitEconomics = unitEconomicsFor(mesActual);
  // Mismo cálculo mes a mes (Enero..mesActual) para poder comparar la
  // evolución de Unit Economics, igual que ya se hace con Facturación/
  // Gastos/Resultado en "Evolución últimos meses".
  const unitEconomicsTrend = mesesTrend.map(m => unitEconomicsFor(m)).filter(Boolean);

  // Gastos directos vs indirectos por área -- el ratio Gastos/Facturación
  // de "Ratios por área" mezcla costo propio del área (directos) con el
  // prorrateo de la estructura común (indirectos, repartido según la
  // Matriz), y esa mezcla puede ser la mayor parte del ratio en áreas
  // chicas (BC, BP).
  //
  // OJO -- esto NO es d.subtotalRow ("SUBTOTAL DIRECTOS"): esa fila es
  // Facturación Bruta MENOS Gastos Directos (o sea, contribución
  // marginal, no un costo), verificado numéricamente contra las 4 áreas
  // de Agosto. Usarla acá como si fuera "el gasto directo" daba negativo
  // en Mesa (porque su facturación fue negativa ese mes, no por ningún
  // costo) y confundía más de lo que explicaba. El costo directo real es
  // la fila "GASTOS DIRECTOS" (el encabezado de esa sección, _kind
  // 'section' en d.annotated) -- eso sí es un monto de gasto, no un
  // margen, y no debería dar negativo salvo un dato realmente atípico.
  const directosIndirectosPorArea = (mes) => {
    const d = ST.mesData[mes];
    if (!d || !d.indirectosRow) return null;
    const gastosDirectosRow = (d.annotated || []).find(r => r._nom && /^GASTOS\s+DIRECTOS$/i.test(r._nom.trim()));
    if (!gastosDirectosRow) return null;
    return Object.fromEntries(AREAS_.map(a => [a, {
      directos: getAreaVal(gastosDirectosRow, a),
      indirectos: getAreaVal(d.indirectosRow, a),
    }]));
  };
  const directosIndirectosActual = directosIndirectosPorArea(mesActual);

  // Tipo de cambio (MEP) de un mes -- fila "DÓLAR AL <fecha>", que el loader
  // del dashboard corta a propósito (todo lo que sigue a "GASTOS TOTALES"
  // en la hoja es contable/de caja, no entra a ST.mesData). Se vuelve a
  // pedir la hoja cruda de ese mes nomás para sacar ese único valor.
  async function mepDe(mes) {
    const sheetInfo = APP.SHEETS.find(s => s.mes === mes);
    if (!sheetInfo) return null;
    try {
      const res = await fetch(APP.BASE + sheetInfo.gid);
      const text = await res.text();
      const { rows } = APP.parseCSV(text);
      const dolarRow = rows.find(r => /^D[OÓ]LAR/i.test(String(Object.values(r)[0] || '').trim()));
      return dolarRow ? parseNum(Object.values(dolarRow)[1]) : null;
    } catch (e) {
      console.error(`No se pudo obtener el tipo de cambio de ${mes} (no bloqueante):`, e.message);
      return null;
    }
  }
  const dolarMEP = await mepDe(mesActual);

  // Mayor contable detallado (hojas "Gastos MM.26", una por mes -- gid fijo
  // por mes, no cambia) -- fuente más granular que "Gastos Fijos Detalle"
  // (que es una vista curada, por proveedor, de un subconjunto de cuentas
  // "fijas"). Para un rubro que no está en Gastos Fijos Detalle (ej.
  // "Honorarios por Servicios"), este es el único lugar del Sheet donde
  // realmente se puede ver de qué se compone: movimiento por movimiento,
  // con fecha y concepto -- no una tabla de "cuánto es cada mes" (eso ya
  // está en la fila de "Top rubros").
  //
  // Se usa SOLO cuando el nombre de una cuenta del mayor coincide EXACTO
  // (case-insensitive) con un rubro de "Top rubros" -- no se intenta sumar
  // varias cuentas del mayor para "armar" un rubro agregado (ej.
  // "Impuestos" es la suma de varias cuentas del mayor -- Impuesto Ley
  // 25413, IVA No Computable, Impuestos a los Sellos -- adivinar esa
  // agregación acá sería mucho más frágil que simplemente no mostrar
  // nada; igual para rubros con desglose por área en el mayor, ej.
  // "Capacitacion y Cursos" = "Capacit. y Cursos Mesa" + "... BC" + "...
  // Neix", tampoco se agregan). Los montos del mayor están en ARS -- se
  // convierten a USD con el MEP del mes correspondiente; si no se pudo
  // obtener ese tipo de cambio, se omite esta sección para ese mes (no
  // se adivina un monto en USD sin saber el tipo de cambio real). El
  // monto de cada movimiento sale de sumar DEBE+HABER de esa misma fila
  // (ver ledgerDe más abajo) -- NO de la diferencia de SALDO entre filas,
  // que fue el enfoque original acá y resultó ser un bug real (#388): esa
  // columna no trae el acumulado real en cada fila, la mayoría vienen en
  // "-" y solo se completa cada tanto, así que diferenciarla asignaba
  // montos fantasma a filas sueltas.
  //
  // Se trae mesActual Y mesAnterior (antes solo mesActual) -- para que
  // una cuenta "ledger" (sin fila propia en Gastos Fijos Detalle, ej.
  // "Honorarios por Servicios"/"Gastos Bancarios") pueda mostrar la
  // misma comparación de dos meses que ya tienen las cuentas "providers"
  // en el Anexo, en vez de solo el detalle de mesActual sin nada con qué
  // compararlo.
  // Copia propia del GASTOS_LEDGER_GID de index.html (no se importa de
  // ahí -- este script corre fuera del navegador) -- hay que mantenerla a
  // mano en sync con la de index.html cada vez que se agrega un mes
  // nuevo. Se había agregado Octubre allá (PR #411) pero no acá: por eso
  // "Servicios Contratados" (y cualquier otra cuenta de RUBRO_LEDGER_PREFIJOS)
  // venía sin desglose por movimiento real en Octubre, cayendo al
  // desglose más liviano de "Gastos Fijos Detalle" (solo proveedor+monto
  // mensual, sin el detalle línea por línea del mayor contable).
  const GASTOS_LEDGER_GID = {
    Enero: '504407038', Febrero: '1383245355', Marzo: '460907963', Abril: '617795229',
    Mayo: '1112341850', Junio: '1053178830', Julio: '937435377', Agosto: '373585666',
    Septiembre: '1998710674', Octubre: '328576470',
  };
  // Override manual de proveedor para una línea puntual del mayor
  // contable -- proveedorCanonico() (más abajo) asume que el concepto
  // trae un código de comprobante tipo "N-NNNN" después del nombre real
  // del proveedor, pero algunas cuentas usan ese mismo formato para una
  // FECHA ("09-2026", "13-10") en vez de un código -- ahí el nombre que
  // se extrae es genérico ("GASTOS DOLAR VISA", "PAGOS"), no dice de qué
  // proveedor es. Visto en vivo: "Suscripciones Mesa" en Octubre 2026,
  // 4 líneas de tarjeta en dólares que contabilidad confirmó por mail
  // son OpenAI/Anthropic/GitHub -- sin ese mail no hay forma de saber
  // cuál es cuál solo mirando el concepto (dos líneas del mismo asiento
  // comparten el mismo texto de concepto pero son proveedores distintos).
  // Clave: cuenta + mes + monto en ARS exacto de ESA línea (lo que cita
  // contabilidad), no el texto del concepto -- evita reetiquetar de
  // casualidad otra línea de otro mes que comparta concepto.
  const PROVEEDOR_LEDGER_MANUAL = {
    'Suscripciones Mesa|Octubre|1637100': 'OpenAI (ChatGPT) / Anthropic (Claude) -- Nicolás Olivares, Pablo Sánches, Ignacio Mendiberri',
    'Suscripciones Mesa|Octubre|59670': 'GitHub',
    'Suscripciones Mesa|Octubre|1872700': 'OpenAI (ChatGPT, 6 Pro + 1 suscripción)',
    'Suscripciones Mesa|Octubre|135080': 'GitHub',
  };

  async function ledgerDe(mes, mep) {
    const detalle = {};
    if (!mep) return detalle;
    const ledgerGid = GASTOS_LEDGER_GID[mes];
    if (!ledgerGid) return detalle;
    try {
      const res = await fetch(APP.BASE + ledgerGid);
      const text = await res.text();
      const { rows } = APP.parseCSV(text);
      let cuentaActual = null;
      rows.forEach(r => {
        const v = Object.values(r);
        const col0 = String(v[0] || '').trim();
        const concepto = String(v[3] || '').trim();
        const mCta = /^Cta:\s*[\d.]+\s+(.+)$/.exec(col0);
        if (mCta) {
          cuentaActual = mCta[1].trim();
          if (!detalle[cuentaActual]) detalle[cuentaActual] = [];
          return;
        }
        if (!cuentaActual) return;
        if (!concepto || concepto === 'TOTALES DEL PERIODO') {
          cuentaActual = null;
          return;
        }
        // El monto de cada movimiento es DEBE + HABER de esa misma fila
        // (HABER ya viene con su propio signo en la celda) -- NO la
        // diferencia de SALDO entre filas (enfoque viejo de acá, bug real):
        // la columna SALDO de esta hoja no trae el acumulado en cada fila,
        // la mayoría vienen en "-" y solo se completa cada tanto (al cerrar
        // un lote de carga), así que diferenciarla asignaba montos
        // fantasma a filas sueltas -- ej. "Serv. Contratados Mesa" en Julio
        // mostraba un "-USD 56.411" para 1816 DATA que no existe en la
        // hoja real, solo era el efecto de restar un SALDO "-" (0) contra
        // el checkpoint siguiente. Mismo fix ya aplicado en
        // mayorContableChatIA (index.html) para el chat de CELIA -- portado
        // acá para que el Anexo de los reportes PDF use la misma fuente
        // correcta. Verificado contra la hoja real: sumar DEBE+HABER fila
        // por fila reconstruye EXACTO cada checkpoint de SALDO que sí viene
        // completo.
        const debe = parseNum(v[4]);
        const haber = parseNum(v[5]);
        const montoArs = debe + haber;
        if (montoArs !== 0) {
          const nombreManual = PROVEEDOR_LEDGER_MANUAL[`${cuentaActual}|${mes}|${Math.round(montoArs)}`];
          detalle[cuentaActual].push({
            fecha: String(v[1] || '').trim(),
            concepto,
            montoUSD: montoArs / mep,
            ...(nombreManual ? { nombreManual } : {}),
          });
        }
      });
    } catch (e) {
      console.error(`No se pudo obtener el mayor contable de ${mes} (no bloqueante):`, e.message);
    }
    return detalle;
  }
  const gastosLedgerDetalle = await ledgerDe(mesActual, dolarMEP);
  const gastosLedgerDetalleAnterior = mesAnterior ? await ledgerDe(mesAnterior, await mepDe(mesAnterior)) : {};

  // Agrupado por proveedor/concepto -- el mayor contable trae un
  // movimiento por línea (ej. una fila por día para un mismo débito
  // bancario recurrente, cada una con su propio número de comprobante en
  // el CONCEPTO), lo que separaba en decenas de filas algo que es
  // conceptualmente el mismo proveedor pagado varias veces en el mes. Acá
  // se agrupa por un nombre "canónico" (sacando el número de
  // comprobante/factura y cualquier sufijo "TC: NNNN") y se suma el monto
  // de cada mes, para que el Anexo compare "Banco de Valores" (un total
  // por mes) contra sí mismo, igual que ya hace con los proveedores de
  // Gastos Fijos Detalle -- no 15 filas sueltas por 15 días distintos.
  function proveedorCanonico(concepto) {
    let m = /^(COMPRAS|PAGOS)\s+(.+?)\s+\d{1,6}-\d{2,8}\b/i.exec(concepto);
    // "COMPRAS <proveedor> 0" (sin número de comprobante real, solo un "0"
    // suelto) -- es una reversa/corrección de una carga anterior a ese
    // mismo proveedor (ej. Octubre 2026: "COMPRAS 1816 SAS 0" revierte el
    // cargo de "COMPRAS 1816 SAS 2-4820 ..." que se había cargado mal;
    // "COMPRAS TC: 1540 MARINA MULLER 0" revierte un cargo con comprobante
    // mal tipeado, vuelto a cargar bien después). Sin este caso, la
    // reversa no matcheaba el regex de arriba (no tiene "código-código")
    // y quedaba como un "proveedor" aparte -- ej. "COMPRAS 1816 SAS 0" se
    // mostraba como su propia fila en vez de netearse contra el cargo que
    // corrige, duplicando visualmente el gasto de "1816 SAS"/"1816 DATA"
    // en el Anexo (cada uno mostraba el monto SIN su reversa).
    if (!m) m = /^(COMPRAS|PAGOS)\s+(.+?)\s+0$/i.exec(concepto);
    // "TC: NNNN <proveedor>" -- un mismo proveedor puede aparecer varias
    // veces en el mes con un número de comprobante "TC:" distinto cada vez
    // (ej. "COMPRAS TC: 1510 MARINA MULLER 2-71 07-2026", "...TC: 1520...",
    // "...TC: 1530..."). Ese "TC: NNNN" queda DENTRO del nombre que captura
    // el regex de arriba (entre "COMPRAS"/"PAGOS" y el número de
    // comprobante real), así que hay que sacarlo de ahí -- sin esto, cada
    // comprobante quedaba como una fila separada para el mismo proveedor
    // en vez de una sola sumada.
    const nombre = m ? m[2].trim() : (concepto.replace(/\s*TC:\s*\d+.*$/i, '').trim() || concepto);
    const mTC = /^TC:\s*\d+\s+(.+)$/i.exec(nombre);
    return mTC ? mTC[1].trim() : nombre;
  }
  // Texto libre después del número de comprobante (ej. "Video Grego Ferra"
  // en "COMPRAS REPUBLICA COCON 62-26 Video Grego Ferra") -- lo que se
  // cargó a mano sobre esa compra puntual. Se muestra junto al proveedor en
  // el Anexo (ver agruparPorProveedor) para no tener que adivinar de qué
  // se trata un monto grande con solo el nombre del proveedor.
  function detalleDeConcepto(concepto) {
    const m = /^(COMPRAS|PAGOS)\s+.+?\s+\d{1,6}-\d{2,8}\b\s*(.*)$/i.exec(concepto);
    return m ? m[2].trim() : '';
  }
  function agruparPorProveedor(itemsAnterior, itemsActual, keyFn = proveedorCanonico) {
    // it.nombreManual (ver PROVEEDOR_LEDGER_MANUAL) tiene prioridad sobre
    // keyFn(concepto) -- un override cargado a mano para una línea
    // puntual porque el concepto del mayor contable no identifica al
    // proveedor real.
    const resolverKey = it => it.nombreManual || keyFn(it.concepto);
    // La clave de agrupación se normaliza (minúsculas + sin acentos, mismo
    // criterio que normSearch en index.html) -- sin esto, el mismo
    // proveedor con distinto casing en dos líneas del mayor contable (ej.
    // "non purpose loan int" en una línea y "NON PURPOSE LOAN INT" en otra,
    // visto en vivo en Octubre 2026) quedaba partido en dos filas del
    // Anexo en vez de sumarse en una sola. displayNames guarda el PRIMER
    // casing real con el que se vio cada clave, para mostrar un nombre
    // prolijo (no la clave normalizada en minúsculas) en el reporte.
    const normClave = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const displayNames = {};
    const sumar = items => {
      const m = {};
      (items || []).forEach(it => {
        const rawKey = resolverKey(it);
        const key = normClave(rawKey);
        if (!displayNames[key]) displayNames[key] = rawKey;
        m[key] = (m[key] || 0) + it.montoUSD;
      });
      return m;
    };
    const sumAnt = sumar(itemsAnterior);
    const sumAct = sumar(itemsActual);
    // Detalle(s) de mesActual para cada proveedor -- si hubo más de una
    // compra distinta al mismo proveedor este mes, se juntan los 2 textos
    // libres más grandes (de mayor a menor monto), no solo el más grande:
    // un proveedor con dos facturas reales en el mes (ej. Gimenez Ezequiel
    // en Octubre 2026, que pagó el comprobante "09-2026" atrasado junto con
    // el de "10-2026" -- dos líneas de $2.000.000 cada una en el mayor
    // contable) necesita ver las DOS para que la variación se explique sola
    // ("09-2026 y 10-2026"), no solo una de las dos como si la otra no
    // hubiera existido. Tope en 2 (no todas): cuentas con muchos ítems
    // recurrentes chicos en el mes (ej. "Telefonia e Internet", que puede
    // traer 4 líneas sueltas del mismo proveedor) quedaban con un texto
    // larguísimo e ilegible si se juntaban todas -- con 2 alcanza para el
    // caso real que motivó esto (dos facturas comparables) sin volver
    // ilegibles los demás.
    const detalleMax = {};
    (itemsActual || []).forEach(it => {
      const rawKey = resolverKey(it);
      const key = normClave(rawKey);
      if (!displayNames[key]) displayNames[key] = rawKey;
      const detalle = it.nombreManual ? '' : detalleDeConcepto(it.concepto);
      if (!detalle) return;
      const abs = Math.abs(it.montoUSD);
      if (!detalleMax[key]) detalleMax[key] = [];
      detalleMax[key].push({ abs, detalle });
    });
    const claves = new Set([...Object.keys(sumAnt), ...Object.keys(sumAct)]);
    return [...claves]
      .map(key => {
        const detalles = detalleMax[key]
          ? [...new Set(detalleMax[key].sort((a, b) => b.abs - a.abs).map(d => d.detalle))].slice(0, 2)
          : [];
        return {
          nombre: displayNames[key] || key,
          anterior: sumAnt[key] || 0,
          actual: sumAct[key] || 0,
          detalle: detalles.join(' y '),
        };
      })
      .sort((a, b) => Math.abs(b.actual) - Math.abs(a.actual));
  }
  const cuentasLedger = new Set([...Object.keys(gastosLedgerDetalle), ...Object.keys(gastosLedgerDetalleAnterior)]);
  const gastosLedgerAgrupado = {};
  cuentasLedger.forEach(cuenta => {
    gastosLedgerAgrupado[cuenta] = agruparPorProveedor(gastosLedgerDetalleAnterior[cuenta], gastosLedgerDetalle[cuenta]);
  });

  // ── "EERR" simple por área de staff (Back Office, IT, Administración,
  // RRHH -- MKTG y Performance quedan afuera a pedido puntual del usuario,
  // para un reporte impreso de una sola vez) -- gasto por rubro este mes,
  // mes anterior y acumulado del año. Mismo mapeo rubro->cuenta que
  // STAFF_SUFIJO_HIJO/STAFF_AREAS en index.html (ver "Áreas de Staff"),
  // duplicado acá -- mismo criterio que otras constantes ya duplicadas
  // entre extract_data.js e index.html (ej. GASTOS_LEDGER_GID). El
  // desglose por proveedor de cada cuenta ya está en gastosLedgerAgrupado
  // (de arriba), bajo el mismo nombre de cuenta (ej. "Serv. Contratados
  // Back") -- no hace falta volver a calcularlo acá.
  const STAFF_AREAS_REPORTE = ['Back Office', 'IT', 'Administración', 'RRHH'];
  const STAFF_SUFIJO_HIJO_NODE = {
    'Sueldos y CS Indirectos': { 'Back Office': 'Sueldos y CS Back', 'IT': 'Sueldos y CS IT', 'Administración': 'Sueldos y CS Adm', 'RRHH': 'Sueldos y CS RRHH' },
    'Suscripciones Indirectas': { 'Back Office': 'Suscripciones Back', 'IT': 'Suscripciones IT', 'Administración': 'Suscripciones Adm', 'RRHH': 'Suscripciones RRHH' },
    'Gastos de Hardware Indirectos': { 'Back Office': 'Gtos Hardw y Comp Back', 'IT': 'Gtos Hardw y Comp IT', 'Administración': 'Gtos Hardw y Comp Adm', 'RRHH': 'Gtos Hardw y Comp RRHH' },
    'Servicios Contratados Indirectos': { 'Back Office': 'Serv. Contratados Back', 'IT': 'Serv. Contratados IT', 'Administración': 'Serv. Contratados Adm', 'RRHH': 'Serv. Contratados RRHH' },
    'Gastos de Representación Indirectos': { 'Back Office': 'Gastos Representacion Back', 'IT': 'Gastos Representacion IT', 'Administración': 'Gastos Representacion Admin', 'RRHH': 'Gastos Representacion RRHH' },
    'Viaticos y Movilidad': { 'Back Office': 'Viaticos y Mov. Back', 'IT': 'Viaticos y Mov. IT', 'Administración': 'Viaticos y Mov. Adm', 'RRHH': 'Viaticos y Mov. RRHH' },
  };
  const STAFF_RUBRO_LABEL_NODE = {
    'Sueldos y CS Indirectos': 'Sueldos y CS',
    'Suscripciones Indirectas': 'Suscripciones',
    'Gastos de Hardware Indirectos': 'Gastos de Hardware',
    'Servicios Contratados Indirectos': 'Servicios Contratados',
    'Gastos de Representación Indirectos': 'Gastos de Representación',
    'Viaticos y Movilidad': 'Viáticos y Movilidad',
  };
  const staffAreasReporte = {};
  STAFF_AREAS_REPORTE.forEach(area => {
    const rubros = Object.keys(STAFF_SUFIJO_HIJO_NODE).map(rubroKey => {
      const childName = STAFF_SUFIJO_HIJO_NODE[rubroKey][area];
      if (!childName) return null;
      const actual = totalEnEerr(childName, mesActual) || 0;
      const anterior = mesAnterior ? (totalEnEerr(childName, mesAnterior) || 0) : 0;
      const acumulado = mesesTrend.reduce((s, m) => s + (totalEnEerr(childName, m) || 0), 0);
      return {
        nombre: STAFF_RUBRO_LABEL_NODE[rubroKey],
        childName,
        actual,
        anterior,
        deltaPct: anterior ? (actual - anterior) / anterior * 100 : null,
        acumulado,
      };
    }).filter(Boolean);
    staffAreasReporte[area] = {
      rubros,
      totalActual: rubros.reduce((s, r) => s + r.actual, 0),
      totalAnterior: rubros.reduce((s, r) => s + r.anterior, 0),
      totalAcumulado: rubros.reduce((s, r) => s + r.acumulado, 0),
    };
  });

  // Algunos rubros de "Clasificación de gastos" no tienen una cuenta
  // propia en el mayor contable -- están repartidos en una cuenta POR
  // ÁREA, y encima con sufijos que ni siquiera son consistentes de un mes
  // a otro (ej. "Capacit. y Cursos BC" un mes, "Capacit. y Cursos Mesa"
  // otro). Sin esto esos rubros no tenían NINGÚN desglose en el Anexo.
  // Acá se juntan los movimientos de TODAS las cuentas de un mismo rubro
  // (sea cual sea el área/mes) bajo el nombre canónico del rubro, y se
  // agrupan por PROVEEDOR real (mismo criterio que cualquier otra cuenta
  // del Anexo) -- no por área: el Sheet no identifica acá un "proveedor"
  // por área, así que agrupar por a quién se le pagó es lo que explica
  // "en qué se gastó", no solo "en qué área se gastó" (eso ya se ve,
  // aparte, en "Top rubros · por área").
  //
  // "Gastos de Representación" queda afuera a propósito (decisión del
  // usuario): su cuenta "Eventos Empresariales" es demasiado ruidosa para
  // un desglose automático (eventos puntuales, notas truncadas por el
  // Sheet, reversiones/correcciones posteadas con otra nota) -- para ese
  // rubro se muestra solo el total del mes, igual que Impuestos/Sueldos y
  // CS/Comisiones Productores.
  const RUBRO_LEDGER_PREFIJOS = {
    'Capacitacion y Cursos': { re: /^Capacit\.?\s*y\s*Cursos\b/i },
    // Mismo criterio: en el mayor contable no hay una cuenta "Gastos de
    // Hardware" -- está repartida por área ("Gtos Hardw y Comp Mesa"/
    // "...BC"/etc., ver PARENT_CHILDREN en index.html). Sumando TODAS esas
    // cuentas (Directos + Indirectos) el total reconcilia con el de
    // "Clasificación de gastos".
    'Gastos de Hardware': { re: /^Gtos\s+Hardw\s*y\s*Comp\b/i },
    // "Servicios Contratados" -- mismo reparto por área que Hardware
    // ("Serv. Contratados Mesa"/"...BC"/etc.), pero a diferencia de esa,
    // sumando todas sus cuentas el total NO reconcilia con "Clasificación
    // de gastos" (antes de excluir NUBI: USD 79.064 vs. el real USD
    // 56.365 en Septiembre) y trae algunos movimientos sin proveedor real
    // asociado (transferencias bancarias, ajustes impositivos chicos) --
    // se muestra de todos modos, a pedido: son los proveedores/movimientos
    // REALES del mes, y entre ellos sí se ve claro cuál explica una suba
    // grande (ej. Bloomberg nuevo en el mes). build_report.py ya marca en
    // rojo que no reconcilia con el total de arriba. Los movimientos de
    // "Nubi" quedan excluidos (ver `excluir` abajo) -- son sueldos (NUBI
    // es la plataforma de adelanto de sueldo de los empleados), están
    // contabilizados acá por un tema de cuenta contable, pero no son un
    // servicio contratado real -- a pedido del usuario.
    'Servicios Contratados': { re: /^Serv\.?\s*Contratados\b/i, excluir: /nubi/i },
  };
  Object.entries(RUBRO_LEDGER_PREFIJOS).forEach(([canonico, { re, keyFn, excluir }]) => {
    const cuentasMatch = [...cuentasLedger].filter(c => re.test(c));
    if (!cuentasMatch.length) return;
    const sinExcluidos = items => excluir ? (items || []).filter(it => !excluir.test(it.concepto)) : (items || []);
    const itemsAnt = sinExcluidos(cuentasMatch.flatMap(c => gastosLedgerDetalleAnterior[c] || []));
    const itemsAct = sinExcluidos(cuentasMatch.flatMap(c => gastosLedgerDetalle[c] || []));
    if (!itemsAct.length && !itemsAnt.length) return;
    gastosLedgerAgrupado[canonico] = agruparPorProveedor(itemsAnt, itemsAct, keyFn);
    // Solo para que build_report.py detecte que el rubro SÍ tiene Anexo
    // (ver ledger_por_nombre ahí) -- lo que se muestra es lo de arriba.
    gastosLedgerDetalle[canonico] = itemsAct;
  });

  // Excepciones / no recurrentes DEL MES ACTUAL -- la hoja no tiene un flag
  // propio, se infiere de la nota de la cuenta. Solo el mes que se está
  // reportando, no el historial completo (el reporte de Agosto no debería
  // mostrar un viaje de Junio que ya salió en el reporte de Junio). Lista
  // de palabras clave a mano (ver README de este directorio) -- agregar
  // acá cualquier frase nueva que corresponda a un gasto puntual (viajes,
  // trámites puntuales, obras), no estructural.
  const EXCEPCION_KEYWORDS = [/ushuaia/i, /banco santa fe/i, /obra.*mant.*oficina/i, /mant.*oficina.*obra/i];
  const excepciones = [];
  {
    const d = ST.mesData[mesActual];
    (d ? d.annotated : []).forEach(row => {
      if (row._kind !== 'account' && row._kind !== 'subaccount') return;
      const nota = (row._allNotes || row._note || '').trim();
      if (!nota) return;
      if (!EXCEPCION_KEYWORDS.some(re => re.test(nota))) return;
      const monto = AREAS_.reduce((s, a) => s + getAreaVal(row, a), 0);
      if (!monto) return;
      excepciones.push({ mes: mesActual, cuenta: row._nom, nota, monto });
    });
  }

  const out = {
    mesActual,
    mesAnterior,
    mesesTrend,
    kpiActual: kpiFor(mesActual),
    // Para los ratios generales (ver "ANÁLISIS NEIX" en el dashboard, misma
    // cuenta): fijos sale de calcFijosVariables (Clasificación de gastos,
    // ya prorrateado por rol) y sueldosTotal de sueldosTotalDePeriodo (suma
    // de todas las filas "Sueldos y CS*"). El resto de los ratios (Margen
    // neto, Cobertura de fijos, Eficiencia) se calculan directo en
    // build_report.py a partir de esto + kpiActual, sin duplicar lógica acá.
    fijosActual: APP.calcFijosVariables(mesActual).fijos,
    sueldosTotalActual: APP.sueldosTotalDePeriodo(mesActual),
    // Mismo fijos/sueldosTotal pero mes a mes (mesesTrend) -- para la
    // evolución de los ratios generales (Margen neto, Costos Fijos/Fact.,
    // Sueldos/Fact., Cobertura de Fijos, Eficiencia) en vez de solo la foto
    // de mesActual. El resto de cada ratio sale de kpiTrend (ingresos,
    // egresos, resultado), ya extraído más abajo.
    ratiosTrend: mesesTrend.map(m => ({
      mes: m,
      fijos: APP.calcFijosVariables(m).fijos,
      sueldosTotal: APP.sueldosTotalDePeriodo(m),
    })),
    kpiAnterior: mesAnterior ? kpiFor(mesAnterior) : null,
    kpiTrend: mesesTrend.map(m => ({ mes: m, ...kpiFor(m) })),
    // Mismo kpiTrend pero por área -- para los reportes por área (uno por
    // área y por mes, ver build_report_area.py). Clave = nombre del área,
    // lista de {mes, ingresos, egresos, resultado, gastosDirectos,
    // resultadoDirecto}. "egresos"/"resultado" son Gastos Totales (Directos
    // + Indirectos prorrateados, igual que en el resto del dashboard);
    // "gastosDirectos"/"resultadoDirecto" son SOLO lo que esa área gasta
    // directamente (gastoDirectoPorArea), sin el prorrateo de indirectos
    // entre las 4 áreas -- el reporte por área usa esta segunda versión.
    kpiTrendPorArea: Object.fromEntries(AREAS_.map(a => [a, mesesTrend.map(m => {
      const base = kpiForArea(m, a);
      const gastosDirectos = gastoDirectoPorArea(m, a);
      return { mes: m, ...base, gastosDirectos, resultadoDirecto: base.ingresos - gastosDirectos };
    })])),
    // Mismo fijos/sueldosTotal que ratiosTrend, pero SOLO lo que esa área
    // gasta directamente (calcFijosVariables/sueldosTotalDePeriodo con
    // areaOverride, ver index.html) -- sin el prorrateo de indirectos entre
    // las 4 áreas, mismo criterio que kpiTrendPorArea. Alimenta los ratios
    // (Costos Fijos/Fact., Sueldos/Fact., Cobertura de Fijos, Eficiencia) del
    // reporte por área (build_report_area.py).
    // comisiones: Comisiones Productores del área en ese mes -- solo FAs
    // lo usa hoy (build_report_area.py, ratios "Comisiones Productores /
    // Facturación" y "Fijos / Ingresos Netos", mismo cálculo que ya
    // existe en el dashboard para el líder de FAs, ver renderAnalisis()
    // en index.html), pero se calcula para las 4 áreas por consistencia
    // con fijos/sueldosTotal acá arriba (da 0 en las demás).
    ratiosTrendPorArea: Object.fromEntries(AREAS_.map(a => [a, mesesTrend.map(m => ({
      mes: m,
      fijos: APP.calcFijosVariables(m, a).fijos,
      sueldosTotal: APP.sueldosTotalDePeriodo(m, a),
      comisiones: APP.comisionesProductoresDePeriodo(m, a),
    }))])),
    gastosTotalesActual: areaVals(mesActual, 'gastosTotalesRow'),
    gastosTotalesAnterior: mesAnterior ? areaVals(mesAnterior, 'gastosTotalesRow') : null,
    impuestosActual: areaVals(mesActual, 'impuestosRow'),
    ingresosPorAreaActual: ingresosPorArea(mesActual),
    resultadoPorAreaActual: resultadoPorArea(mesActual),
    // Solo para detectar un área que PASA a margen negativo este mes (ver
    // "ALERTAS DEL MES" en build_report.py) -- un área chica como Banca
    // Corporativa o Banca Privada corre con margen negativo casi todos los
    // meses por el prorrateo de indirectos, así que marcar "margen
    // negativo" sin más repetiría lo mismo cada reporte. Comparando contra
    // el mes anterior, la alerta solo dispara cuando es un cambio real.
    ingresosPorAreaAnterior: mesAnterior ? ingresosPorArea(mesAnterior) : null,
    resultadoPorAreaAnterior: mesAnterior ? resultadoPorArea(mesAnterior) : null,
    directosIndirectosActual,
    dolarMEP,
    rubrosVariacion,
    rubrosVariacionPorArea,
    proveedores,
    cuentasEerrTotales,
    gastosFijosDetalleCuentas,
    gastosLedgerDetalle,
    gastosLedgerDetalleAnterior,
    gastosLedgerAgrupado,
    staffAreasReporte,
    unitEconomics,
    unitEconomicsTrend,
    excepciones,
    capn,
  };
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.error(`OK. Mes actual: ${mesActual}${mesAnterior ? ', anterior: ' + mesAnterior : ' (sin mes anterior -- es el primero cargado)'}. Guardado en ${outPath}`);
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
