import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface PdfReportInput {
  project: {
    name: string;
    buildingType?: string;
    location?: string;
    clientName?: string;
    status?: string;
    startDate?: string;
  };
  model?: {
    filename: string;
    schema: string;
    fileSize: string;
    elementCount: number;
    elementsWithGeometry?: number;
    storeys?: string[];
    categorySummary?: Record<string, number>;
    isSample?: boolean;
  } | null;
  clashes: Array<{
    id: string;
    elementAName: string;
    elementACategory: string;
    elementBName: string;
    elementBCategory: string;
    severity: string;
    status: string;
    location: string;
    overlapVolume?: number;
  }>;
  issues: Array<{
    id: string;
    title: string;
    status: string;
    priority: string;
    assignee: string;
  }>;
  generatedBy: string;
}

function sanitizePdfText(text: string): string {
  // Standard Helvetica WinAnsi encoding supports ASCII / Latin-1 cleanly
  return String(text || '')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function generateClashGuardPdf(input: PdfReportInput): Promise<{ bytes: Uint8Array; filename: string }> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(16 / 255, 24 / 255, 39 / 255);
  const blue = rgb(57 / 255, 120 / 255, 246 / 255);
  const cyan = rgb(32 / 255, 200 / 255, 232 / 255);
  const darkText = rgb(27 / 255, 38 / 255, 56 / 255);
  const mutedText = rgb(100 / 255, 116 / 255, 139 / 255);
  const lightBg = rgb(245 / 255, 247 / 255, 251 / 255);
  const borderGray = rgb(226 / 255, 232 / 255, 240 / 255);
  const white = rgb(1, 1, 1);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const margin = 42;
  const contentWidth = pageWidth - margin * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - 40;

  const drawFooter = (p: any, pageNum: number, totalPages: number) => {
    p.drawLine({
      start: { x: margin, y: 42 },
      end: { x: pageWidth - margin, y: 42 },
      thickness: 0.75,
      color: borderGray,
    });
    p.drawText('MEP ClashGuard — Precision Coordination. Smarter Construction.', {
      x: margin,
      y: 26,
      size: 8,
      font: fontRegular,
      color: mutedText,
    });
    p.drawText(`Page ${pageNum} of ${totalPages}`, {
      x: pageWidth - margin - 52,
      y: 26,
      size: 8,
      font: fontRegular,
      color: mutedText,
    });
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < 64) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - 48;
    }
  };

  // Top Header Banner
  page.drawRectangle({
    x: 0,
    y: pageHeight - 92,
    width: pageWidth,
    height: 92,
    color: navy,
  });
  page.drawRectangle({
    x: 0,
    y: pageHeight - 95,
    width: pageWidth,
    height: 3,
    color: cyan,
  });

  page.drawText('MEP ClashGuard', {
    x: margin,
    y: pageHeight - 42,
    size: 20,
    font: fontBold,
    color: white,
  });
  page.drawText('BIM MEP CLASH DETECTION & COORDINATION REPORT', {
    x: margin,
    y: pageHeight - 62,
    size: 9.5,
    font: fontBold,
    color: cyan,
  });
  page.drawText(sanitizePdfText(`Generated: ${new Date().toLocaleString()}`), {
    x: pageWidth - margin - 165,
    y: pageHeight - 42,
    size: 8.5,
    font: fontRegular,
    color: white,
  });
  page.drawText(sanitizePdfText(`Author: ${input.generatedBy}`), {
    x: pageWidth - margin - 165,
    y: pageHeight - 58,
    size: 8.5,
    font: fontRegular,
    color: rgb(203 / 255, 213 / 255, 225 / 255),
  });

  y = pageHeight - 122;

  // Section 1: Project Information
  page.drawText('1. Project Overview', {
    x: margin,
    y,
    size: 13,
    font: fontBold,
    color: darkText,
  });
  y -= 10;

  page.drawRectangle({
    x: margin,
    y: y - 78,
    width: contentWidth,
    height: 78,
    color: lightBg,
    borderColor: borderGray,
    borderWidth: 1,
  });

  const projRows = [
    [`Project Name: ${sanitizePdfText(input.project.name)}`, `Status: ${sanitizePdfText(input.project.status || 'Active')}`],
    [`Building Type: ${sanitizePdfText(input.project.buildingType || 'N/A')}`, `Client / Org: ${sanitizePdfText(input.project.clientName || 'N/A')}`],
    [`Location: ${sanitizePdfText(input.project.location || 'N/A')}`, `Start Date: ${sanitizePdfText(input.project.startDate || 'N/A')}`],
  ];

  let ry = y - 20;
  for (const [left, right] of projRows) {
    page.drawText(left.slice(0, 56), { x: margin + 12, y: ry, size: 9.5, font: fontRegular, color: darkText });
    page.drawText(right.slice(0, 40), { x: margin + 285, y: ry, size: 9.5, font: fontRegular, color: darkText });
    ry -= 22;
  }

  y -= 100;

  // Section 2: IFC Model & Processing Summary
  page.drawText('2. IFC Model & Processing Summary', {
    x: margin,
    y,
    size: 13,
    font: fontBold,
    color: darkText,
  });
  y -= 16;

  if (input.model) {
    const m = input.model;
    const cat = m.categorySummary || {};
    const lines = [
      `Model File: ${sanitizePdfText(m.filename)}${m.isSample ? ' (Sample Demo Model)' : ''}`,
      `IFC Schema: ${sanitizePdfText(m.schema)}   |   File Size: ${sanitizePdfText(m.fileSize)}   |   Storeys: ${(m.storeys || []).length}`,
      `Total Elements Processed: ${m.elementCount}   |   Geometric Elements: ${m.elementsWithGeometry ?? m.elementCount}`,
      `MEP Classification — Mechanical: ${cat.Mechanical || 0}, Electrical: ${cat.Electrical || 0}, Plumbing: ${cat.Plumbing || 0}, Structural: ${cat.Structural || 0}, Unclassified: ${cat.Unclassified || 0}`,
    ];
    for (const line of lines) {
      page.drawText(line.slice(0, 96), { x: margin + 6, y, size: 9.2, font: fontRegular, color: darkText });
      y -= 15;
    }
  } else {
    page.drawText('No processed IFC model attached to this project.', {
      x: margin + 6,
      y,
      size: 9.5,
      font: fontRegular,
      color: mutedText,
    });
    y -= 18;
  }

  y -= 10;

  // Section 3: Clash Detection & Issue Summary
  ensureSpace(120);
  page.drawText('3. Potential Clash Candidates & Issue Summary', {
    x: margin,
    y,
    size: 13,
    font: fontBold,
    color: darkText,
  });
  y -= 18;

  const critCount = input.clashes.filter((c) => c.severity === 'Critical').length;
  const highCount = input.clashes.filter((c) => c.severity === 'High').length;
  const medCount = input.clashes.filter((c) => c.severity === 'Medium').length;
  const lowCount = input.clashes.filter((c) => c.severity === 'Low').length;

  const openIss = input.issues.filter((i) => i.status === 'Open').length;
  const progIss = input.issues.filter((i) => i.status === 'In Progress').length;
  const resIss = input.issues.filter((i) => i.status === 'Resolved').length;

  page.drawText(
    `Total Potential Clash Candidates: ${input.clashes.length}   (Critical: ${critCount} | High: ${highCount} | Medium: ${medCount} | Low: ${lowCount})`,
    { x: margin + 6, y, size: 9.5, font: fontBold, color: darkText }
  );
  y -= 16;
  page.drawText(
    `Coordination Issues: ${input.issues.length} Total   (Open: ${openIss} | In Progress: ${progIss} | Resolved: ${resIss})`,
    { x: margin + 6, y, size: 9.5, font: fontRegular, color: darkText }
  );
  y -= 24;

  // Section 4: Clash Details Table
  ensureSpace(90);
  page.drawText('4. Detected Clash Candidates Table', {
    x: margin,
    y,
    size: 13,
    font: fontBold,
    color: darkText,
  });
  y -= 16;

  // Table header
  const drawTableHeader = () => {
    page.drawRectangle({
      x: margin,
      y: y - 20,
      width: contentWidth,
      height: 20,
      color: blue,
    });
    page.drawText('ID', { x: margin + 6, y: y - 14, size: 8.5, font: fontBold, color: white });
    page.drawText('Element A', { x: margin + 74, y: y - 14, size: 8.5, font: fontBold, color: white });
    page.drawText('Element B', { x: margin + 206, y: y - 14, size: 8.5, font: fontBold, color: white });
    page.drawText('Severity', { x: margin + 338, y: y - 14, size: 8.5, font: fontBold, color: white });
    page.drawText('Status', { x: margin + 394, y: y - 14, size: 8.5, font: fontBold, color: white });
    page.drawText('Location', { x: margin + 448, y: y - 14, size: 8.5, font: fontBold, color: white });
    y -= 22;
  };

  if (input.clashes.length === 0) {
    page.drawText('Zero potential clash candidates detected for the current model.', {
      x: margin + 6,
      y,
      size: 9.5,
      font: fontRegular,
      color: mutedText,
    });
    y -= 24;
  } else {
    drawTableHeader();
    for (let idx = 0; idx < input.clashes.length; idx++) {
      if (y - 24 < 64) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        y = pageHeight - 48;
        drawTableHeader();
      }
      const c = input.clashes[idx];
      if (idx % 2 === 1) {
        page.drawRectangle({
          x: margin,
          y: y - 18,
          width: contentWidth,
          height: 18,
          color: lightBg,
        });
      }
      page.drawText(sanitizePdfText(c.id).slice(0, 12), { x: margin + 6, y: y - 12, size: 7.8, font: fontRegular, color: darkText });
      page.drawText(sanitizePdfText(`${c.elementAName} (${c.elementACategory[0]})`).slice(0, 25), { x: margin + 74, y: y - 12, size: 7.8, font: fontRegular, color: darkText });
      page.drawText(sanitizePdfText(`${c.elementBName} (${c.elementBCategory[0]})`).slice(0, 25), { x: margin + 206, y: y - 12, size: 7.8, font: fontRegular, color: darkText });
      page.drawText(sanitizePdfText(c.severity), { x: margin + 338, y: y - 12, size: 7.8, font: fontBold, color: darkText });
      page.drawText(sanitizePdfText(c.status), { x: margin + 394, y: y - 12, size: 7.8, font: fontRegular, color: darkText });
      page.drawText(sanitizePdfText(c.location).slice(0, 15), { x: margin + 448, y: y - 12, size: 7.8, font: fontRegular, color: darkText });
      y -= 18;
    }
    y -= 16;
  }

  // Section 5: Detection Method & Engineering Limitations
  ensureSpace(96);
  page.drawText('5. Detection Method & Engineering Limitations', {
    x: margin,
    y,
    size: 12,
    font: fontBold,
    color: darkText,
  });
  y -= 14;

  page.drawRectangle({
    x: margin,
    y: y - 62,
    width: contentWidth,
    height: 62,
    color: rgb(254 / 255, 242 / 255, 242 / 255),
    borderColor: rgb(254 / 255, 202 / 255, 202 / 255),
    borderWidth: 1,
  });

  const notes = [
    'IMPORTANT LIMITATION: Clash detection in this prototype uses Axis-Aligned Bounding Box (AABB)',
    'overlap comparison across extracted IFC MEP elements. Results represent approximate potential',
    'clash candidates and are NOT verified exact solid-geometry intersections. Always validate critical',
    'collisions in authoring BIM tools prior to fabrication or construction execution.',
  ];
  let ny = y - 15;
  for (const n of notes) {
    page.drawText(n, { x: margin + 10, y: ny, size: 8.3, font: fontRegular, color: rgb(153 / 255, 27 / 255, 27 / 255) });
    ny -= 12;
  }

  // Stamp page footers
  const pages = pdfDoc.getPages();
  pages.forEach((p, i) => drawFooter(p, i + 1, pages.length));

  const bytes = await pdfDoc.save();
  const safeProjName = input.project.name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `MEP_ClashGuard_Report_${safeProjName}.pdf`;
  return { bytes, filename };
}
