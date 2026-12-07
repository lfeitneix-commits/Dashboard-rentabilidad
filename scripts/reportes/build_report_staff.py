"""Arma el PDF de "Reporte de Gastos" para un área de STAFF (Back Office,
IT, Administración, RRHH) a partir de real_data.json (generado por
extract_data.js, campo staffAreasReporte) -- MKTG y Performance quedan
afuera a pedido puntual del usuario.

Pedido puntual para imprimir, no pensado (por ahora) para quedar en el
pipeline mensual automático de build_report_area.py/enviar_reportes_areas.py
-- se corre a mano cuando hace falta.

Uso:
    python3 build_report_staff.py --data real_data.json --area "Back Office" \
        --out reporte_back_office.pdf --mes-label "Octubre 2026"

Las áreas de staff no facturan -- son centros de costo puros (lo que para
el resto del dashboard es "Gastos Indirectos", prorrateado entre las 4
áreas de negocio vía la Matriz de gastos), así que el reporte es más chico
que el de un área de negocio: un "EERR" simple (gasto por rubro, variación
vs mes anterior, acumulado del año -- mismos 6 rubros que ya se ven en la
pestaña "Áreas de Staff" del dashboard) + el Anexo de detalle por
proveedor, mismo mecanismo y mismo criterio visual (Paragraph-wrapped,
tope de 10 filas + resto resumido) que build_report.py/build_report_area.py.
"""
import argparse
import json

from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Paragraph, Table, TableStyle, Spacer, PageBreak
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_CENTER
from reportlab.graphics import renderPDF

from build_report import (
    num, usd,
    GRAFITO, BORDEAUX, MUTED, CREMA, BORDER,
    VERDE_TINT, BORDEAUX_TINT, MUTED_TINT,
    PAGE_W, PAGE_H, HEADER_H, MARGIN, CONTENT_W, logo, logo_target_h,
    Anchor, cuenta_slug,
)


def build_staff(data, area, mes_label, out_path):
    story = []
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle('KpiLabel', fontName='DMSans-Bold', fontSize=8, textColor=GRAFITO, alignment=TA_CENTER))
    styles.add(ParagraphStyle('VarCell', fontName='DMMono-Medium', fontSize=9.5, alignment=TA_CENTER))
    styles.add(ParagraphStyle('NotaChica', fontName='DMSans', fontSize=8, textColor=MUTED, leftIndent=0))
    styles.add(ParagraphStyle('H2White', fontName='DMSans-Bold', fontSize=11.5, textColor=colors.white))
    styles.add(ParagraphStyle('AnexoCuenta', fontName='DMSans-Bold', fontSize=11.5, textColor=GRAFITO))

    area_color = BORDEAUX

    def draw_header(canvas, _doc):
        canvas.saveState()
        canvas.setFillColor(GRAFITO)
        canvas.rect(0, PAGE_H - HEADER_H, PAGE_W, HEADER_H, stroke=0, fill=1)
        canvas.setFillColor(area_color)
        p = canvas.beginPath()
        p.moveTo(PAGE_W * 0.56, PAGE_H - HEADER_H)
        p.lineTo(PAGE_W * 0.66, PAGE_H - HEADER_H)
        p.lineTo(PAGE_W * 0.60, PAGE_H)
        p.lineTo(PAGE_W * 0.50, PAGE_H)
        p.close()
        canvas.drawPath(p, stroke=0, fill=1)
        canvas.setFillColor(colors.HexColor('#2A2A2A'))
        canvas.rect(0, PAGE_H - HEADER_H - 2.2 * mm, PAGE_W, 2.2 * mm, stroke=0, fill=1)
        canvas.setFillColor(area_color)
        canvas.rect(0, PAGE_H - HEADER_H - 2.2 * mm, PAGE_W * 0.35, 2.2 * mm, stroke=0, fill=1)
        renderPDF.draw(logo, canvas, MARGIN, PAGE_H - HEADER_H + (HEADER_H - logo_target_h) / 2 + 1 * mm)
        canvas.setFillColor(colors.white)
        canvas.setFont('DMSans-Bold', 15)
        canvas.drawRightString(PAGE_W - MARGIN, PAGE_H - HEADER_H / 2 - 1, f"Reporte de Gastos · {area}")
        canvas.setFont('DMSans', 9)
        canvas.setFillColor(colors.HexColor('#C9C2B8'))
        canvas.drawRightString(PAGE_W - MARGIN, PAGE_H - HEADER_H / 2 + 11, f"{mes_label.upper()}  ·  NEIX")
        canvas.setFillColor(MUTED)
        canvas.setFont('DMSans', 7.5)
        canvas.drawString(MARGIN, 10 * mm, "Generado automáticamente a partir del Dashboard de Rentabilidad")
        canvas.drawRightString(PAGE_W - MARGIN, 10 * mm, f"Página {canvas.getPageNumber()}")
        canvas.setStrokeColor(BORDER)
        canvas.setLineWidth(0.6)
        canvas.line(MARGIN, 13 * mm, PAGE_W - MARGIN, 13 * mm)
        canvas.restoreState()

    # Para un centro de costo (a diferencia de un ratio de facturación), que
    # el gasto SUBA es la mala noticia -- bordeaux arriba, verde abajo, al
    # revés que var_cell() del reporte de área de negocio (ahí subir
    # facturación es bueno).
    def var_cell(pct):
        if pct is None:
            return Paragraph('<font color="#9A8E7D">—</font>', styles['VarCell']), MUTED_TINT
        if pct == 0:
            return Paragraph('<font color="#9A8E7D">0,0%</font>', styles['VarCell']), MUTED_TINT
        if pct > 0:
            return Paragraph(f'<font color="#AB1930">+{pct:.1f}%</font>', styles['VarCell']), BORDEAUX_TINT
        return Paragraph(f'<font color="#004836">{pct:.1f}%</font>', styles['VarCell']), VERDE_TINT

    def section_title(title):
        story.append(Spacer(1, 16))
        t = Table([[Paragraph(title, styles['H2White'])]], colWidths=[CONTENT_W], rowHeights=[8 * mm])
        t.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), GRAFITO),
            ('LINEBEFORE', (0, 0), (0, 0), 3.5, area_color),
            ('LEFTPADDING', (0, 0), (0, 0), 10),
            ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ]))
        story.append(t)
        story.append(Spacer(1, 6))

    def kpi_card(label, value_str, sub_para=None):
        content = [[Paragraph(label.upper(), styles['KpiLabel'])],
                   [Paragraph(value_str, ParagraphStyle('kpiv', fontName='DMMono-Medium', fontSize=16, textColor=GRAFITO, alignment=TA_CENTER))]]
        if sub_para:
            content.append([sub_para])
        cell = Table(content, colWidths=[CONTENT_W / 2])
        style_cmds = [
            ('BACKGROUND', (0, 0), (-1, -1), CREMA),
            ('BOX', (0, 0), (-1, -1), 0.75, BORDER),
            ('LINEABOVE', (0, 0), (-1, 0), 3, area_color),
            ('TOPPADDING', (0, 0), (0, 0), 12),
            ('BOTTOMPADDING', (-1, -1), (-1, -1), 12),
            ('TOPPADDING', (0, 1), (0, 1), 3),
        ]
        if sub_para:
            style_cmds.append(('TOPPADDING', (0, 2), (0, 2), 3))
        cell.setStyle(TableStyle(style_cmds))
        return cell

    def data_table(header_row, rows, col_widths, var_colidx):
        table_data = [header_row] + [[c[0] if isinstance(c, tuple) else c for c in row] for row in rows]
        t = Table(table_data, colWidths=col_widths)
        style_cmds = [
            ('FONTNAME', (0, 0), (-1, -1), 'DMSans'),
            ('FONTNAME', (1, 1), (var_colidx - 1, -1), 'DMMono'),
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EDEAE4')),
            ('FONTNAME', (0, 0), (-1, 0), 'DMSans-Bold'),
            ('FONTSIZE', (0, 0), (-1, -1), 9.5),
            ('ALIGN', (1, 0), (-1, -1), 'RIGHT'),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, CREMA]),
            ('TOPPADDING', (0, 0), (-1, -1), 5.5),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 5.5),
            ('LINEBELOW', (0, -1), (-1, -1), 0.6, BORDER),
            ('BOX', (0, 0), (-1, -1), 0.6, BORDER),
            ('FONTNAME', (var_colidx, 1), (var_colidx, -1), 'DMMono-Medium'),
            ('ALIGN', (var_colidx, 0), (var_colidx, 0), 'CENTER'),
        ]
        for i, row in enumerate(rows, start=1):
            cell = row[var_colidx]
            if isinstance(cell, tuple):
                style_cmds.append(('BACKGROUND', (var_colidx, i), (var_colidx, i), cell[1]))
                style_cmds.append(('ALIGN', (var_colidx, i), (var_colidx, i), 'CENTER'))
        t.setStyle(TableStyle(style_cmds))
        story.append(t)
        story.append(Spacer(1, 4))

    def plain_table(header_row, rows, col_widths):
        table_data = [header_row] + rows
        t = Table(table_data, colWidths=col_widths)
        t.setStyle(TableStyle([
            ('FONTNAME', (0, 0), (-1, -1), 'DMSans'),
            ('FONTNAME', (1, 1), (-1, -1), 'DMMono-Medium'),
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EDEAE4')),
            ('FONTNAME', (0, 0), (-1, 0), 'DMSans-Bold'),
            ('FONTSIZE', (0, 0), (-1, -1), 9.5),
            ('ALIGN', (1, 0), (-1, -1), 'RIGHT'),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, CREMA]),
            ('TOPPADDING', (0, 0), (-1, -1), 5.5),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 5.5),
            ('LINEBELOW', (0, -1), (-1, -1), 0.6, BORDER),
            ('BOX', (0, 0), (-1, -1), 0.6, BORDER),
        ]))
        story.append(t)
        story.append(Spacer(1, 4))

    # ============================================================
    # Contenido
    # ============================================================
    rep = (data.get('staffAreasReporte') or {}).get(area)
    if not rep:
        raise ValueError(f'No hay datos de "{area}" en staffAreasReporte -- revisar real_data.json')

    mes_ant_label = data.get('mesAnterior') or '—'
    mes_act_label = data.get('mesActual')

    total_delta_pct = ((rep['totalActual'] - rep['totalAnterior']) / rep['totalAnterior'] * 100
                        if rep['totalAnterior'] else None)
    total_para, _tint = var_cell(total_delta_pct)
    total_para.style = ParagraphStyle('kpivar', fontName='DMMono-Medium', fontSize=10, alignment=TA_CENTER)
    sub_label = Paragraph(f"vs. {mes_ant_label}", ParagraphStyle('kpisub', fontName='DMSans', fontSize=7, textColor=MUTED, alignment=TA_CENTER))
    kpis = Table(
        [[kpi_card("Gastos del mes", usd(rep['totalActual']), total_para),
          kpi_card(f"Acumulado Enero–{mes_act_label}", usd(rep['totalAcumulado']))]],
        colWidths=[CONTENT_W / 2] * 2,
    )
    kpis.setStyle(TableStyle([
        ('LEFTPADDING', (0, 0), (-1, -1), 3), ('RIGHTPADDING', (0, 0), (-1, -1), 3), ('VALIGN', (0, 0), (-1, -1), 'TOP'),
    ]))
    story.append(kpis)
    story.append(Spacer(1, 2))
    story.append(Paragraph(
        "Gastos indirectos de esta área (Sueldos y CS, Suscripciones, Gastos de Hardware, Servicios Contratados, "
        "Gastos de Representación, Viáticos y Movilidad), antes del prorrateo entre las 4 áreas de negocio.",
        styles['NotaChica'],
    ))

    section_title("EERR · GASTOS POR RUBRO")
    rows = []
    for r in rep['rubros']:
        rows.append([r['nombre'], num(r['anterior']), num(r['actual']), var_cell(r['deltaPct'])])
    rows.append(["TOTAL", num(rep['totalAnterior']), num(rep['totalActual']), var_cell(total_delta_pct)])
    data_table(["Rubro", mes_ant_label, mes_act_label, "Variación"], rows,
               [CONTENT_W - 40 * mm - 32 * mm - 32 * mm, 40 * mm, 32 * mm, 32 * mm], var_colidx=3)

    # ── Anexo: detalle por proveedor de cada rubro con movimiento --
    # mismo mecanismo (Paragraph-wrapped, tope de 10 filas + resto resumido
    # en una fila, chequeo de reconciliación) que build_report.py /
    # build_report_area.py -- el desglose ya viene armado en
    # gastosLedgerAgrupado (extract_data.js), bajo el nombre exacto de la
    # cuenta de esta área (ej. "Serv. Contratados Back"), no hace falta
    # volver a calcularlo acá. ──
    ledger_agrupado = data.get('gastosLedgerAgrupado') or {}
    nombre_style = ParagraphStyle('rubroNombreStaff', fontName='DMSans', fontSize=9.5, textColor=GRAFITO)
    MAX_FILAS_ANEXO = 10

    def filas_a_mostrar(detalle_list):
        ordenado = sorted(detalle_list, key=lambda p: abs(p['actual'] - p['anterior']), reverse=True)
        if len(ordenado) <= MAX_FILAS_ANEXO:
            return ordenado, None
        resto = ordenado[MAX_FILAS_ANEXO:]
        resto_resumen = (len(resto), sum(p['anterior'] for p in resto), sum(p['actual'] for p in resto))
        return ordenado[:MAX_FILAS_ANEXO], resto_resumen

    def nombre_con_detalle(p):
        texto = f"{p['nombre']} - {p['detalle']}" if p.get('detalle') else p['nombre']
        return Paragraph(texto, nombre_style)

    rubros_con_anexo = [r for r in rep['rubros'] if ledger_agrupado.get(r['childName'])]
    if rubros_con_anexo:
        story.append(PageBreak())
        section_title("ANEXO · DETALLE POR PROVEEDOR")
        story.append(Paragraph(
            "De qué proveedores/conceptos se compone cada rubro de arriba, agrupados por proveedor real "
            "(convertidos de ARS a USD con el tipo de cambio de cada mes).",
            styles['NotaChica'],
        ))
        story.append(Spacer(1, 4))
        for r in rubros_con_anexo:
            detalle_list = ledger_agrupado[r['childName']]
            story.append(Spacer(1, 10))
            story.append(Anchor(cuenta_slug(r['childName'])))
            cuenta_t = Table([[Paragraph(r['nombre'], styles['AnexoCuenta'])]], colWidths=[CONTENT_W], rowHeights=[7 * mm])
            cuenta_t.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, -1), CREMA),
                ('LINEBEFORE', (0, 0), (0, 0), 3, area_color),
                ('LINEBELOW', (0, 0), (-1, 0), 0.6, BORDER),
                ('LEFTPADDING', (0, 0), (0, 0), 10),
                ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
            ]))
            story.append(cuenta_t)
            story.append(Spacer(1, 4))
            principales, resto_resumen = filas_a_mostrar(detalle_list)
            rows = [[nombre_con_detalle(p), num(p['anterior']), num(p['actual'])] for p in principales]
            if resto_resumen:
                n_resto, resto_ant, resto_act = resto_resumen
                rows.append([Paragraph(f"+ {n_resto} proveedor{'' if n_resto == 1 else 'es'} más (menor variación)", nombre_style), num(resto_ant), num(resto_act)])
            plain_table(["Proveedor / Concepto", mes_ant_label, mes_act_label], rows,
                        [CONTENT_W - 64 * mm, 32 * mm, 32 * mm])
            sum_ant = sum(p['anterior'] for p in detalle_list)
            sum_act = sum(p['actual'] for p in detalle_list)
            tol_ant = max(1.0, abs(r['anterior']) * 0.02)
            tol_act = max(1.0, abs(r['actual']) * 0.02)
            if abs(r['anterior'] - sum_ant) > tol_ant or abs(r['actual'] - sum_act) > tol_act:
                story.append(Paragraph(
                    f"Atención: este desglose es parcial, no reconcilia con el total real de la cuenta "
                    f"({mes_ant_label} {usd(r['anterior'])} / {mes_act_label} {usd(r['actual'])}, según el EERR general).",
                    ParagraphStyle('anexoWarning', fontName='DMSans-Bold', fontSize=8, textColor=BORDEAUX),
                ))

    doc = SimpleDocTemplate(
        out_path, pagesize=(PAGE_W, PAGE_H),
        leftMargin=MARGIN, rightMargin=MARGIN, topMargin=HEADER_H + 6 * mm, bottomMargin=16 * mm,
        title=f"Reporte de Gastos NEIX · {area} · {mes_label}", author="NEIX",
    )
    doc.build(story, onFirstPage=draw_header, onLaterPages=draw_header)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', default='real_data.json')
    ap.add_argument('--area', required=True, choices=['Back Office', 'IT', 'Administración', 'RRHH'])
    ap.add_argument('--out', required=True)
    ap.add_argument('--mes-label', required=True)
    args = ap.parse_args()

    with open(args.data, encoding='utf-8') as f:
        data = json.load(f)

    build_staff(data, args.area, args.mes_label, args.out)
    print(f"OK: {args.out}")
