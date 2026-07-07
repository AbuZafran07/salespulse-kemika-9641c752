import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, HeadingLevel, AlignmentType, WidthType, BorderStyle } from 'docx';
import type { QuotationTemplate } from '@/hooks/useQuotationTemplate';
import { DEFAULT_TEMPLATE } from '@/hooks/useQuotationTemplate';

export interface QuotationExportItem {
  no: number;
  product_name: string;
  category?: string | null;
  unit: string;
  qty: number;
  price_per_unit: number;
  discount_percent: number;
  line_total: number;
}

export interface QuotationExportData {
  quotation_number: string;
  quotation_date: string;
  valid_until?: string | null;
  title: string;
  account_name: string;
  pic_name?: string | null;
  pic_email?: string | null;
  pic_contact?: string | null;
  sales_name: string;
  items: QuotationExportItem[];
  subtotal: number;
  discount_percent: number;
  discount_amount: number;
  tax_percent: number;
  tax_amount: number;
  total_amount: number;
  notes?: string | null;
  terms_conditions?: string | null;
  status: string;
}

const IDR = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;
const IDN = (n: number) => Math.round(n).toLocaleString('id-ID');
const fmtDate = (s?: string | null) => {
  if (!s) return '-';
  try {
    return new Date(s).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch { return s; }
};

export function exportQuotationPDF(q: QuotationExportData): string {
  return exportQuotationPDFWithTemplate(q, DEFAULT_TEMPLATE);
}

export function exportQuotationPDFWithTemplate(q: QuotationExportData, tpl: QuotationTemplate): string {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;

  // Kop surat
  doc.setFontSize(16).setFont('helvetica', 'bold');
  doc.text(tpl.company_name || 'KEMIKA', margin, 50);
  doc.setFontSize(9).setFont('helvetica', 'normal');
  let hy = 62;
  if (tpl.company_address) {
    const lines = doc.splitTextToSize(tpl.company_address, 280);
    doc.text(lines, margin, hy);
    hy += lines.length * 11;
  }
  const contactBits: string[] = [];
  if (tpl.company_phone) contactBits.push(`Telp: ${tpl.company_phone}`);
  if (tpl.company_email) contactBits.push(tpl.company_email);
  if (tpl.company_website) contactBits.push(tpl.company_website);
  if (contactBits.length) { doc.text(contactBits.join(' • '), margin, hy); hy += 11; }

  // Title & nomor
  doc.setFontSize(14).setFont('helvetica', 'bold');
  doc.text('SURAT PENAWARAN', pageWidth - margin, 50, { align: 'right' });
  doc.setFontSize(9).setFont('helvetica', 'normal');
  doc.text(`No: ${q.quotation_number}`, pageWidth - margin, 66, { align: 'right' });
  doc.text(`Tanggal: ${fmtDate(q.quotation_date)}`, pageWidth - margin, 80, { align: 'right' });
  if (q.valid_until) doc.text(`Berlaku s/d: ${fmtDate(q.valid_until)}`, pageWidth - margin, 94, { align: 'right' });

  const headerBottom = Math.max(hy + 4, 108);
  doc.setLineWidth(0.8);
  doc.line(margin, headerBottom, pageWidth - margin, headerBottom);

  // Customer block
  let y = headerBottom + 20;
  doc.setFontSize(9).setFont('helvetica', 'bold');
  doc.text('Kepada Yth,', margin, y);
  y += 14;
  doc.setFont('helvetica', 'normal').setFontSize(10);
  doc.text(q.account_name, margin, y);
  y += 12;
  doc.setFontSize(9);
  if (q.pic_name) { doc.text(`PIC: ${q.pic_name}`, margin, y); y += 12; }
  if (q.pic_email) { doc.text(`Email: ${q.pic_email}`, margin, y); y += 12; }
  if (q.pic_contact) { doc.text(`Kontak: ${q.pic_contact}`, margin, y); y += 12; }

  y += 6;
  doc.setFont('helvetica', 'normal').setFontSize(9);
  doc.text(`Perihal: ${q.title}`, margin, y);
  y += 14;

  // Items table
  autoTable(doc, {
    startY: y,
    head: [['#', 'Produk', 'Kategori', 'Unit', 'Qty', 'Harga', 'Disc %', 'Subtotal']],
    body: q.items.map(it => [
      it.no,
      it.product_name,
      it.category || '-',
      it.unit,
      IDN(it.qty),
      IDN(it.price_per_unit),
      `${it.discount_percent}%`,
      IDN(it.line_total),
    ]),
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, halign: 'center' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 22 },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right', fontStyle: 'bold' },
    },
    theme: 'striped',
  });

  // Totals
  const finalY = (doc as any).lastAutoTable.finalY + 10;
  const rightX = pageWidth - margin;
  const labelX = rightX - 180;
  doc.setFontSize(9).setFont('helvetica', 'normal');
  let ty = finalY;
  doc.text('Subtotal:', labelX, ty); doc.text(IDR(q.subtotal), rightX, ty, { align: 'right' });
  if (q.discount_amount > 0) { ty += 14; doc.text(`Diskon (${q.discount_percent}%):`, labelX, ty); doc.text(`- ${IDR(q.discount_amount)}`, rightX, ty, { align: 'right' }); }
  if (q.tax_amount > 0) { ty += 14; doc.text(`PPN (${q.tax_percent}%):`, labelX, ty); doc.text(IDR(q.tax_amount), rightX, ty, { align: 'right' }); }
  ty += 16;
  doc.setFont('helvetica', 'bold').setFontSize(11);
  doc.text('TOTAL:', labelX, ty); doc.text(IDR(q.total_amount), rightX, ty, { align: 'right' });

  // Notes & T&C
  ty += 30;
  doc.setFont('helvetica', 'bold').setFontSize(9);
  if (q.notes) {
    doc.text('Catatan:', margin, ty); ty += 12;
    doc.setFont('helvetica', 'normal');
    const lines = doc.splitTextToSize(q.notes, pageWidth - margin * 2);
    doc.text(lines, margin, ty); ty += lines.length * 11 + 8;
  }
  const tc = q.terms_conditions || tpl.default_terms_conditions;
  if (tc) {
    doc.setFont('helvetica', 'bold');
    doc.text('Syarat & Ketentuan:', margin, ty); ty += 12;
    doc.setFont('helvetica', 'normal');
    const lines = doc.splitTextToSize(tc, pageWidth - margin * 2);
    doc.text(lines, margin, ty); ty += lines.length * 11 + 8;
  }
  if (tpl.bank_info) {
    doc.setFont('helvetica', 'bold');
    doc.text('Informasi Pembayaran:', margin, ty); ty += 12;
    doc.setFont('helvetica', 'normal');
    const lines = doc.splitTextToSize(tpl.bank_info, pageWidth - margin * 2);
    doc.text(lines, margin, ty); ty += lines.length * 11 + 8;
  }

  // Signature
  ty += 30;
  if (ty > doc.internal.pageSize.getHeight() - 100) { doc.addPage(); ty = 60; }
  doc.setFont('helvetica', 'normal').setFontSize(9);
  doc.text('Hormat kami,', rightX - 150, ty);
  ty += 60;
  doc.setFont('helvetica', 'bold');
  doc.text(tpl.signature_name || q.sales_name, rightX - 150, ty);
  doc.setFont('helvetica', 'normal').setFontSize(8);
  doc.text(tpl.signature_title || 'Sales Representative', rightX - 150, ty + 12);

  // Footer
  if (tpl.footer_text) {
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'italic').setFontSize(8).setTextColor(120);
    doc.text(tpl.footer_text, pageWidth / 2, pageHeight - 24, { align: 'center' });
    doc.setTextColor(0);
  }

  const filename = `${q.quotation_number.replace(/[/]/g, '-')}.pdf`;
  doc.save(filename);
  return filename;
}

export function exportQuotationXLSX(q: QuotationExportData): string {
  return exportQuotationXLSXWithTemplate(q, DEFAULT_TEMPLATE);
}

export function exportQuotationXLSXWithTemplate(q: QuotationExportData, tpl: QuotationTemplate): string {
  const wb = XLSX.utils.book_new();
  const header = [
    [tpl.company_name || 'KEMIKA'],
    [tpl.company_address || ''],
    [[tpl.company_phone, tpl.company_email, tpl.company_website].filter(Boolean).join(' • ')],
    [],
    ['SURAT PENAWARAN'],
    ['No', q.quotation_number],
    ['Tanggal', fmtDate(q.quotation_date)],
    ['Berlaku s/d', fmtDate(q.valid_until)],
    ['Perihal', q.title],
    [],
    ['Kepada', q.account_name],
    ['PIC', q.pic_name || '-'],
    ['Email', q.pic_email || '-'],
    ['Kontak', q.pic_contact || '-'],
    [],
    ['#', 'Produk', 'Kategori', 'Unit', 'Qty', 'Harga', 'Disc %', 'Subtotal'],
    ...q.items.map(it => [it.no, it.product_name, it.category || '-', it.unit, it.qty, it.price_per_unit, it.discount_percent, it.line_total]),
    [],
    ['', '', '', '', '', '', 'Subtotal', q.subtotal],
    ['', '', '', '', '', '', `Diskon (${q.discount_percent}%)`, q.discount_amount],
    ['', '', '', '', '', '', `PPN (${q.tax_percent}%)`, q.tax_amount],
    ['', '', '', '', '', '', 'TOTAL', q.total_amount],
    [],
    ...(tpl.bank_info ? [['Informasi Pembayaran:'], [tpl.bank_info]] : []),
    ...(tpl.footer_text ? [[], [tpl.footer_text]] : []),
  ];
  const ws = XLSX.utils.aoa_to_sheet(header);
  ws['!cols'] = [{ wch: 6 }, { wch: 30 }, { wch: 20 }, { wch: 8 }, { wch: 8 }, { wch: 14 }, { wch: 10 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Quotation');
  const filename = `${q.quotation_number.replace(/[/]/g, '-')}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}

function docxCell(text: string, opts: { bold?: boolean; align?: any; width?: number; shading?: string } = {}) {
  return new TableCell({
    width: opts.width ? { size: opts.width, type: WidthType.PERCENTAGE } : undefined,
    shading: opts.shading ? { fill: opts.shading } : undefined,
    children: [new Paragraph({
      alignment: opts.align || AlignmentType.LEFT,
      children: [new TextRun({ text, bold: opts.bold, size: 18 })],
    })],
  });
}

export async function exportQuotationDOCX(q: QuotationExportData): Promise<string> {
  return exportQuotationDOCXWithTemplate(q, DEFAULT_TEMPLATE);
}

export async function exportQuotationDOCXWithTemplate(q: QuotationExportData, tpl: QuotationTemplate): Promise<string> {
  const border = { style: BorderStyle.SINGLE, size: 4, color: 'CCCCCC' };
  const itemsTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: [
      new TableRow({
        children: [
          docxCell('#', { bold: true, align: AlignmentType.CENTER, shading: '1E293B' }),
          docxCell('Produk', { bold: true, shading: '1E293B' }),
          docxCell('Kategori', { bold: true, shading: '1E293B' }),
          docxCell('Unit', { bold: true, shading: '1E293B' }),
          docxCell('Qty', { bold: true, align: AlignmentType.RIGHT, shading: '1E293B' }),
          docxCell('Harga', { bold: true, align: AlignmentType.RIGHT, shading: '1E293B' }),
          docxCell('Disc %', { bold: true, align: AlignmentType.RIGHT, shading: '1E293B' }),
          docxCell('Subtotal', { bold: true, align: AlignmentType.RIGHT, shading: '1E293B' }),
        ],
      }),
      ...q.items.map(it => new TableRow({
        children: [
          docxCell(String(it.no), { align: AlignmentType.CENTER }),
          docxCell(it.product_name),
          docxCell(it.category || '-'),
          docxCell(it.unit),
          docxCell(IDN(it.qty), { align: AlignmentType.RIGHT }),
          docxCell(IDN(it.price_per_unit), { align: AlignmentType.RIGHT }),
          docxCell(`${it.discount_percent}%`, { align: AlignmentType.RIGHT }),
          docxCell(IDN(it.line_total), { align: AlignmentType.RIGHT, bold: true }),
        ],
      })),
    ],
  });

  const doc = new Document({
    sections: [{
      children: [
        new Paragraph({ children: [new TextRun({ text: tpl.company_name || 'KEMIKA', bold: true, size: 32 })] }),
        ...(tpl.company_address ? [new Paragraph({ children: [new TextRun({ text: tpl.company_address, size: 18 })] })] : []),
        ...([tpl.company_phone, tpl.company_email, tpl.company_website].filter(Boolean).length
          ? [new Paragraph({ children: [new TextRun({ text: [tpl.company_phone, tpl.company_email, tpl.company_website].filter(Boolean).join(' • '), size: 18 })] })]
          : []),
        new Paragraph({ text: '' }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          heading: HeadingLevel.HEADING_1,
          children: [new TextRun({ text: 'SURAT PENAWARAN', bold: true })],
        }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `No: ${q.quotation_number}`, size: 20 })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `Tanggal: ${fmtDate(q.quotation_date)}${q.valid_until ? '  •  Berlaku s/d: ' + fmtDate(q.valid_until) : ''}`, size: 18 })] }),
        new Paragraph({ text: '' }),
        new Paragraph({ children: [new TextRun({ text: 'Kepada Yth,', bold: true, size: 20 })] }),
        new Paragraph({ children: [new TextRun({ text: q.account_name, size: 22 })] }),
        ...(q.pic_name ? [new Paragraph({ children: [new TextRun({ text: `PIC: ${q.pic_name}`, size: 18 })] })] : []),
        ...(q.pic_email ? [new Paragraph({ children: [new TextRun({ text: `Email: ${q.pic_email}`, size: 18 })] })] : []),
        ...(q.pic_contact ? [new Paragraph({ children: [new TextRun({ text: `Kontak: ${q.pic_contact}`, size: 18 })] })] : []),
        new Paragraph({ text: '' }),
        new Paragraph({ children: [new TextRun({ text: `Perihal: ${q.title}`, size: 20 })] }),
        new Paragraph({ text: '' }),
        itemsTable,
        new Paragraph({ text: '' }),
        new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `Subtotal: ${IDR(q.subtotal)}`, size: 20 })] }),
        ...(q.discount_amount > 0 ? [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `Diskon (${q.discount_percent}%): - ${IDR(q.discount_amount)}`, size: 20 })] })] : []),
        ...(q.tax_amount > 0 ? [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `PPN (${q.tax_percent}%): ${IDR(q.tax_amount)}`, size: 20 })] })] : []),
        new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `TOTAL: ${IDR(q.total_amount)}`, bold: true, size: 24 })] }),
        new Paragraph({ text: '' }),
        ...(q.notes ? [
          new Paragraph({ children: [new TextRun({ text: 'Catatan:', bold: true, size: 20 })] }),
          new Paragraph({ children: [new TextRun({ text: q.notes, size: 18 })] }),
        ] : []),
        ...((q.terms_conditions || tpl.default_terms_conditions) ? [
          new Paragraph({ children: [new TextRun({ text: 'Syarat & Ketentuan:', bold: true, size: 20 })] }),
          new Paragraph({ children: [new TextRun({ text: (q.terms_conditions || tpl.default_terms_conditions)!, size: 18 })] }),
        ] : []),
        ...(tpl.bank_info ? [
          new Paragraph({ text: '' }),
          new Paragraph({ children: [new TextRun({ text: 'Informasi Pembayaran:', bold: true, size: 20 })] }),
          new Paragraph({ children: [new TextRun({ text: tpl.bank_info, size: 18 })] }),
        ] : []),
        new Paragraph({ text: '' }),
        new Paragraph({ text: '' }),
        new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: 'Hormat kami,', size: 20 })] }),
        new Paragraph({ text: '' }),
        new Paragraph({ text: '' }),
        new Paragraph({ text: '' }),
        new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: tpl.signature_name || q.sales_name, bold: true, size: 22 })] }),
        new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: tpl.signature_title || 'Sales Representative', size: 16 })] }),
        ...(tpl.footer_text ? [new Paragraph({ text: '' }), new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: tpl.footer_text, italics: true, size: 16, color: '888888' })] })] : []),
      ],
    }],
  });

  const blob = await Packer.toBlob(doc);
  const filename = `${q.quotation_number.replace(/[/]/g, '-')}.docx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
  return filename;
}