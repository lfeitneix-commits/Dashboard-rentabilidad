// Repartos manuales de proveedor entre áreas de staff, a pedido explícito
// de management (no algo que se pueda inferir del mayor contable).
//
// Separado del resto del dashboard (index.html) a propósito: estas son
// decisiones puntuales de negocio que alguien puede necesitar revisar,
// agregar o corregir sin tener que buscarlas en medio del resto del
// código de la matriz de "Áreas de Staff" -- este archivo es la única
// fuente de verdad de esos repartos.
//
// Formato: {rubro: {nombreProveedor: {area: proporción 0-1, ...}}}.
// - "rubro" es la clave de STAFF_SUFIJO_HIJO (ver index.html), tal cual.
// - "nombreProveedor" es el nombre YA canónico (post proveedorCanonicoChatIA),
//   el mismo que se ve en la columna "Proveedor" de la matriz.
// - Las proporciones de cada proveedor deberían sumar 1 (100%) -- si no,
//   el total mostrado para ese proveedor queda recortado a la suma real
//   (no se "inventa" el resto).
//
// Aplicado en cargarProveedoresStaffRubro (index.html): el total real del
// proveedor se recalcula sobre TODAS las áreas de staff reales
// (STAFF_AREAS_TODAS, no STAFF_AREAS -- que puede estar achicada a una
// sola si quien mira es un líder de staff) y se reparte según estos %,
// mostrando solo las áreas visibles para la sesión actual.
//
// "ESTUDIO GALLO S": está 100% cargado en la cuenta de IT ("Serv.
// Contratados IT"), pero management decidió que el gasto real se reparte
// 50% Back Office / 40% Administración / 10% IT.
const PROVEEDOR_SPLIT_MANUAL={
  'Servicios Contratados Indirectos':{
    'ESTUDIO GALLO S':{'Back Office':0.5,'Administración':0.4,'IT':0.1},
  },
};
