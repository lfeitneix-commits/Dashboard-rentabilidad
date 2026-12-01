"""
Feriados de Argentina (API pública date.nager.at) + chequeo de "primer día
hábil del mes" -- usado por enviar_reporte.py / enviar_reportes_areas.py
para no mandar el mail el día 1 calendario si cae sábado, domingo o
feriado (fin de semana largo, feriado puente, etc.), sino el primer día
hábil real.

Solo stdlib (sin "requests") para no agregar una dependencia nueva a algo
que ya corre con python -- mismo criterio que el resto de estos scripts.
"""
import datetime
import json
import urllib.error
import urllib.request

PAIS = "AR"
API_URL = "https://date.nager.at/api/v3/PublicHolidays/{year}/" + PAIS


def feriados_ar(year):
    """{date(...), ...} con los feriados de Argentina para ese año, según
    date.nager.at. Devuelve None (no {}) si la API falla -- {} significaría
    "no hay feriados este año", que es distinto de "no se pudo chequear".
    """
    url = API_URL.format(year=year)
    try:
        with urllib.request.urlopen(url, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        print(f"No se pudo obtener los feriados de {year} ({e}) -- se trata como chequeo fallido.")
        return None
    return {datetime.date.fromisoformat(d["date"]) for d in data}


def es_dia_habil(dia, feriados):
    return dia.weekday() < 5 and dia not in feriados  # weekday(): 0=lunes .. 6=domingo


def es_primer_dia_habil_del_mes(hoy=None):
    """True solo si `hoy` (por defecto, la fecha de hoy) es el primer día
    hábil del mes en Argentina -- ni sábado/domingo, ni feriado, Y ningún
    día anterior de ESTE mismo mes fue ya un día hábil. False también si
    no se pudo chequear el feriado (falla la API) -- más vale no mandar
    un día que mandarlo en la fecha equivocada; el cron vuelve a intentar
    al día siguiente dentro de la ventana (ver reporte-cdc.yml/reporte-
    areas.yml).
    """
    hoy = hoy or datetime.date.today()
    feriados = feriados_ar(hoy.year)
    if feriados is None:
        return False
    if not es_dia_habil(hoy, feriados):
        return False
    dia = hoy.replace(day=1)
    while dia < hoy:
        if es_dia_habil(dia, feriados):
            return False  # ya hubo un día hábil antes este mes -- hoy no es el primero
        dia += datetime.timedelta(days=1)
    return True
