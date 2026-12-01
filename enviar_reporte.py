"""
Manda por mail el último Reporte Mensual del Centro de Costos.
Los PDFs ya están en el repo (carpeta reportes/) y la lista está en el HTML
del dashboard (REPORTES_MENSUALES), así que no hace falta abrir el navegador.
"""
import os
import re
import smtplib
from pathlib import Path
from email.message import EmailMessage

from feriados_ar import es_primer_dia_habil_del_mes

REPO = Path(__file__).parent

PARA = ["eg@neix.com.ar,lm@neix.com.ar"]
CC = [x for x in os.environ.get("MAIL_CC", "").split(",") if x]

SMTP_HOST = os.environ.get("SMTP_HOST", "smtp.office365.com")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ["SMTP_USER"]
SMTP_PASS = os.environ["SMTP_PASS"]
MAIL_FROM = os.environ.get("MAIL_FROM", SMTP_USER)

# Firma del mail (igual a la de Outlook). El GIF tiene que estar en el repo como firma.gif
FIRMA_TXT = """Luna Feit
Analista de Proyectos
Tel. 4859-1552
P8 Buenavista - Don Francisco 3345, Piso 5, San Fernando"""

FIRMA_HTML = """
<div style="font-family:'Segoe UI',Calibri,Arial,sans-serif;font-size:11pt;color:#222;line-height:1.35">
  <b>Luna Feit</b><br>
  <b style="color:#AB1930">Analista de Proyectos</b><br>
  Tel. 4859-1552<br>
  P8 Buenavista - Don Francisco 3345, Piso 5, San Fernando
</div>
<img src="cid:firma" width="341" height="125" alt="NEIX" style="display:block;margin-top:6px;border:0">
"""
FIRMA_GIF = REPO / "firma.gif"


def ultimo_reporte():
    """Busca en el HTML del dashboard la lista REPORTES_MENSUALES y devuelve el último."""
    patron = re.compile(r"\{mes:'([^']+)',archivo:'([^']+)'")
    for html in REPO.glob("*.html"):
        texto = html.read_text(encoding="utf-8", errors="ignore")
        if "REPORTES_MENSUALES" in texto:
            bloque = texto.split("REPORTES_MENSUALES", 1)[1].split("];", 1)[0]
            reportes = patron.findall(bloque)
            if reportes:
                mes, archivo = reportes[-1]
                return mes, REPO / archivo
    raise RuntimeError("No encontré REPORTES_MENSUALES en ningún .html del repo")


def armar_mail(mes, pdf):
    msg = EmailMessage()
    msg["From"] = MAIL_FROM
    msg["To"] = ", ".join(PARA)
    if CC:
        msg["Cc"] = ", ".join(CC)
    msg["Subject"] = f"Reporte Mensual Costos - {mes}"
    texto = (f"Hola Peli y Lucas,\n\nAdjunto el reporte mensual de costos "
             f"correspondiente a {mes}.\n\nSaludos,\n\n{FIRMA_TXT}")
    html = f"""<div style="font-family:'Segoe UI',Calibri,Arial,sans-serif;font-size:11pt;color:#222">
<p>Hola Peli y Lucas,</p>
<p>Adjunto el reporte mensual de costos correspondiente a {mes}.</p>
<p>Saludos,</p>
</div>
{FIRMA_HTML}"""
    msg.set_content(texto)
    msg.add_alternative(html, subtype="html")
    if FIRMA_GIF.exists():
        msg.get_payload()[1].add_related(FIRMA_GIF.read_bytes(), maintype="image",
                                         subtype="gif", cid="<firma>")
    msg.add_attachment(pdf.read_bytes(), maintype="application", subtype="pdf",
                       filename=f"Reporte Mensual NEIX · {mes}.pdf")
    return msg


def main():
    # El cron de reporte-cdc.yml dispara todos los días 1-7 de cada mes
    # (no solo el día 1 calendario) porque no hay forma de que un cron
    # "sepa" de feriados -- acá se chequea si HOY es de verdad el primer
    # día hábil del mes en Argentina (fin de semana y feriados de
    # date.nager.at, ver feriados_ar.py) y si no, no se manda nada; el
    # cron vuelve a probar al día siguiente. Un disparo manual
    # (workflow_dispatch, el botón de la pestaña Actions) salta este
    # chequeo -- ahí se quiere mandar YA, sea el día que sea.
    if os.environ.get("GITHUB_EVENT_NAME") == "schedule" and not es_primer_dia_habil_del_mes():
        print("Hoy no es el primer día hábil del mes en Argentina (o no se pudo chequear) -- no se manda nada.")
        return
    mes, pdf = ultimo_reporte()
    print("Reporte encontrado:", mes, "→", pdf.relative_to(REPO))
    msg = armar_mail(mes, pdf)
    with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as smtp:
        smtp.starttls()
        smtp.login(SMTP_USER, SMTP_PASS)
        smtp.send_message(msg)
    print("Enviado a", ", ".join(PARA))


if __name__ == "__main__":
    main()
