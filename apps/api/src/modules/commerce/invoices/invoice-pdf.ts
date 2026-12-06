import fs from "node:fs";
import { fileURLToPath } from "node:url";
import type { Invoice, PlatformInvoiceSettings } from "@veolms/contracts";
import * as fontkit from "fontkit";
import PDFDocument from "pdfkit";
import { isDrawableLogo } from "../../academy/academy-logo.ts";
import { minorUnitsPerMajor } from "../shared/currency.ts";
import { INVOICE_TIME_ZONE } from "./invoice.repository.ts";

type Doc = PDFKit.PDFDocument;

const A4_WIDTH = 595.28;
const MARGIN = 44;
const CONTENT_WIDTH = A4_WIDTH - MARGIN * 2; // 507.28
const FOOTER_RULE_Y = 790;
const BODY_MAX_Y = 762;
const TABLE_HEADER_HEIGHT = 26;

const TEXT = "#111827";
const MUTED = "#6B7280";
const BODY_MUTED = "#4B5563";
const RULE = "#D1D5DB";

const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
};

type FontKey = "Body" | "Med" | "Bold";

const FONT_FILES: Record<FontKey, string> = {
  Body: "Arimo-400.ttf",
  Med: "Montserrat-500.ttf",
  Bold: "Montserrat-600.ttf",
};

interface LoadedFonts {
  buffers: Record<FontKey, Buffer>;
  glyphs: Record<FontKey, fontkit.Font>;
}

let cachedFonts: LoadedFonts | null = null;

function fontPath(file: string): string {
  return fileURLToPath(new URL(`./fonts/${file}`, import.meta.url));
}

/** Loads the bundled TrueType fonts once per API process. */
function loadFonts(): LoadedFonts {
  if (cachedFonts) return cachedFonts;
  const buffers = {} as Record<FontKey, Buffer>;
  const glyphs = {} as Record<FontKey, fontkit.Font>;
  for (const key of Object.keys(FONT_FILES) as FontKey[]) {
    const data = fs.readFileSync(fontPath(FONT_FILES[key]));
    buffers[key] = data;
    glyphs[key] = fontkit.create(data) as fontkit.Font;
  }
  cachedFonts = { buffers, glyphs };
  return cachedFonts;
}

const THEME = {
  accentColor: "#1D63D8",
  accentDark: "#1E3A8A",
  discountColor: "#0284C7",
  tableFill: "#1D63D8",
  tableRadius: 4,
  highlightBg: "#EFF6FF",
} as const;
type InvoiceTheme = typeof THEME;

// Characters outside Latin-1 that the PDF built-in fonts (WinAnsi) can draw.
const WIN_ANSI_EXTRAS = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ".split(""));

/**
 * Text built-in WinAnsi PDF fonts can draw cleanly (kept exported for
 * WinAnsi-safe fallback and compatibility).
 */
export function pdfText(value: string): string {
  return Array.from(value.replace(/₹/g, "Rs."))
    .map((char) => {
      const code = char.codePointAt(0)!;
      if (char === "\n") return char;
      if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
        return char;
      }
      return WIN_ANSI_EXTRAS.has(char) ? char : "?";
    })
    .join("");
}

/**
 * Sanitizes text against the glyphs available in the bundled invoice font
 * so missing scripts become "?" instead of tofu or blank output.
 */
function drawableText(
  value: string,
  font: fontkit.Font,
  normalizeNewlines = false,
): string {
  const normalized = normalizeNewlines
    ? value.replace(/\s*\n\s*/g, ", ")
    : value;
  return Array.from(normalized)
    .map((char) => {
      if (char === "\n") return char;
      const code = char.codePointAt(0)!;
      if (code < 0x20) return "";
      return font.hasGlyphForCodePoint(code) ? char : "?";
    })
    .join("");
}

function minorDecimalPlaces(currency: string): number {
  const perMajor = minorUnitsPerMajor(currency);
  return Math.max(0, Math.round(Math.log10(perMajor)));
}

function formatAmountNumber(amountMinor: number, currency: string): string {
  const code = currency.toUpperCase();
  const perMajor = minorUnitsPerMajor(code);
  const value = amountMinor / perMajor;
  const decimals = minorDecimalPlaces(code);
  return new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

function formatMoney(amountMinor: number, currency: string): string {
  const code = currency.toUpperCase();
  const symbol = CURRENCY_SYMBOLS[code];
  const prefix = symbol ? symbol : `${code} `;
  return `${prefix}${formatAmountNumber(amountMinor, code)}`;
}

/** 06/12/2026 in academy timezone. */
function invoiceDate(value: string | Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: INVOICE_TIME_ZONE,
  }).format(new Date(value));
}

function drawHeaderDecoration(doc: Doc, theme: InvoiceTheme): void {
  for (let i = 0; i < 6; i++) {
    const barWidth = 38 - i * 4.5;
    doc
      .roundedRect(A4_WIDTH - barWidth - 18, 16 + i * 7, barWidth, 3.5, 1.5)
      .fillOpacity(0.2 - i * 0.025)
      .fill(theme.accentColor);
  }
  doc.fillOpacity(1);
}

function drawPageFooter(doc: Doc, pageNumber: number): void {
  doc
    .moveTo(MARGIN, FOOTER_RULE_Y)
    .lineTo(MARGIN + CONTENT_WIDTH, FOOTER_RULE_Y)
    .lineWidth(0.5)
    .stroke("#E5E7EB");
  doc
    .font("Body")
    .fontSize(7.5)
    .fillColor("#9CA3AF")
    .text("E. & O.E", MARGIN, FOOTER_RULE_Y + 10);
  doc
    .font("Body")
    .fontSize(7.5)
    .fillColor("#9CA3AF")
    .text(String(pageNumber), MARGIN + CONTENT_WIDTH - 40, FOOTER_RULE_Y + 10, {
      width: 40,
      align: "right",
    });
}

function advancePage(
  doc: Doc,
  state: { pageNumber: number },
  _theme: InvoiceTheme,
): number {
  drawPageFooter(doc, state.pageNumber);
  doc.addPage();
  state.pageNumber += 1;
  return MARGIN;
}

function drawSellerAndHero(
  doc: Doc,
  fonts: LoadedFonts,
  invoice: Invoice,
  settings: PlatformInvoiceSettings,
  logo: Buffer | null,
  theme: InvoiceTheme,
): number {
  const safe = (val: string, key: FontKey, flat = false) =>
    drawableText(val, fonts.glyphs[key], flat);
  const seller = invoice.seller;
  const currency = invoice.currency.toUpperCase();

  let leftY = 40;
  if (logo && isDrawableLogo(logo)) {
    try {
      doc.image(logo, MARGIN, leftY, { fit: [150, 26] });
      leftY += 34;
    } catch {
      // Invalid or unsupported image leaves the invoice without a logo.
    }
  }

  const sellerName = safe(seller.name, "Bold");
  doc
    .font("Bold")
    .fontSize(9.5)
    .fillColor("#1F2937")
    .text(sellerName, MARGIN, leftY, { width: 250 });
  leftY = doc.y + 4;

  if (seller.address) {
    const addr = safe(seller.address, "Body", true);
    doc
      .font("Body")
      .fontSize(7.9)
      .fillColor(BODY_MUTED)
      .text(addr, MARGIN, leftY, { width: 250, lineGap: 2 });
    leftY = doc.y + 4;
  }

  const activeGstin = settings.gstEnabled
    ? seller.gstin || settings.gstin || null
    : null;
  const extraLines = [
    activeGstin ? `GSTIN: ${activeGstin}` : null,
    [seller.customDomain, seller.email, seller.phone]
      .filter(Boolean)
      .join("  |  ") || null,
  ].filter((line): line is string => Boolean(line));

  for (const extra of extraLines) {
    doc
      .font("Body")
      .fontSize(7.9)
      .fillColor("#374151")
      .text(safe(extra, "Body"), MARGIN, leftY, { width: 250 });
    leftY = doc.y + 2;
  }

  // Right hero: "INVOICE" + Amount Paid
  doc
    .font("Med")
    .fontSize(26)
    .fillColor(theme.accentColor)
    .text("INVOICE", 300, 40, {
      width: A4_WIDTH - MARGIN - 300,
      align: "right",
    });

  const amountText = safe(formatMoney(invoice.totalAmount, currency), "Bold");
  doc
    .font("Body")
    .fontSize(7.8)
    .fillColor(MUTED)
    .text("Amount Paid", 300, 80, {
      width: A4_WIDTH - MARGIN - 300,
      align: "right",
    });
  doc
    .font("Bold")
    .fontSize(13.5)
    .fillColor(TEXT)
    .text(amountText, 300, 92, {
      width: A4_WIDTH - MARGIN - 300,
      align: "right",
    });
  const rightHeroBottom = 112;

  // Open Middle Section: Bill To (left) + Invoice Metadata Colons (right)
  const midY = Math.max(leftY, rightHeroBottom) + 20;

  let billY = midY + 4;
  doc
    .font("Body")
    .fontSize(8.5)
    .fillColor(MUTED)
    .text("Bill To", MARGIN, billY);
  billY += 13;
  doc
    .font("Bold")
    .fontSize(10)
    .fillColor(TEXT)
    .text(safe(invoice.buyer.name, "Bold"), MARGIN, billY, { width: 255 });
  billY = doc.y + 3;
  if (invoice.buyer.email) {
    doc
      .font("Body")
      .fontSize(8.2)
      .fillColor(BODY_MUTED)
      .text(safe(invoice.buyer.email, "Body"), MARGIN, billY, { width: 255 });
    billY = doc.y + 2;
  }
  if (invoice.buyer.phone) {
    doc
      .font("Body")
      .fontSize(8.2)
      .fillColor(BODY_MUTED)
      .text(safe(invoice.buyer.phone, "Body"), MARGIN, billY, { width: 255 });
    billY = doc.y + 2;
  }

  const metaRows: [string, string][] = [
    ["Invoice No :", invoice.invoiceNumber],
    ["Invoice Date :", invoiceDate(invoice.paidAt ?? invoice.createdAt)],
    ["Order ID :", invoice.orderNumber],
  ];
  if (invoice.paymentReference && invoice.paymentReference !== "N/A") {
    metaRows.push(["Payment Ref :", invoice.paymentReference]);
  }
  metaRows.push(["Status :", "PAID"]);

  let metaY = midY;
  for (const [label, value] of metaRows) {
    const isStatus = label === "Status :";
    const isStrong = isStatus || label === "Invoice No :";
    doc
      .font("Body")
      .fontSize(8.4)
      .fillColor(MUTED)
      .text(label, MARGIN + CONTENT_WIDTH - 220, metaY, {
        width: 100,
        align: "right",
      });
    doc
      .font(isStrong ? "Bold" : "Body")
      .fontSize(8.4)
      .fillColor(isStatus ? theme.accentColor : TEXT)
      .text(
        safe(value, isStrong ? "Bold" : "Body"),
        MARGIN + CONTENT_WIDTH - 114,
        metaY,
        {
          width: 114,
          align: "right",
        },
      );
    metaY += 15.5;
  }

  return Math.max(billY, metaY) + 18;
}

interface TableCol {
  key: "index" | "title" | "qty" | "rate" | "gst" | "discount" | "amount";
  label: string;
  width: number;
  align: "left" | "right";
}

const TABLE_COLS_WITH_GST: TableCol[] = [
  { key: "index", label: "#", width: 28, align: "left" },
  { key: "title", label: "Item & Description", width: 215, align: "left" },
  { key: "qty", label: "Qty", width: 40, align: "right" },
  { key: "rate", label: "Rate", width: 66, align: "right" },
  { key: "gst", label: "GST", width: 38, align: "right" },
  { key: "discount", label: "Discount", width: 58, align: "right" },
  { key: "amount", label: "Amount", width: 62.28, align: "right" },
];

const TABLE_COLS_NO_GST: TableCol[] = [
  { key: "index", label: "#", width: 28, align: "left" },
  { key: "title", label: "Item & Description", width: 243, align: "left" },
  { key: "qty", label: "Qty", width: 42, align: "right" },
  { key: "rate", label: "Rate", width: 68, align: "right" },
  { key: "discount", label: "Discount", width: 62, align: "right" },
  { key: "amount", label: "Amount", width: 64.28, align: "right" },
];

function drawTableHeaderBar(
  doc: Doc,
  y: number,
  cols: TableCol[],
  theme: InvoiceTheme,
): number {
  const padX = 10;
  doc
    .roundedRect(
      MARGIN,
      y,
      CONTENT_WIDTH,
      TABLE_HEADER_HEIGHT,
      theme.tableRadius,
    )
    .fill(theme.tableFill);

  let cx = MARGIN;
  doc.font("Med").fontSize(8.2).fillColor("#FFFFFF");
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i]!;
    const lp = i === 0 ? padX : 4;
    const rp = i === cols.length - 1 ? padX : 4;
    doc.text(col.label, cx + lp, y + 8, {
      width: col.width - lp - rp,
      align: col.align,
    });
    cx += col.width;
  }

  return y + TABLE_HEADER_HEIGHT;
}

function drawItemsSection(
  doc: Doc,
  fonts: LoadedFonts,
  invoice: Invoice,
  settings: PlatformInvoiceSettings,
  startY: number,
  state: { pageNumber: number },
  theme: InvoiceTheme,
): number {
  const safe = (val: string, key: FontKey) =>
    drawableText(val, fonts.glyphs[key]);
  const currency = invoice.currency.toUpperCase();
  const cols = settings.gstEnabled ? TABLE_COLS_WITH_GST : TABLE_COLS_NO_GST;
  const titleCol = cols.find((col) => col.key === "title")!;
  const padX = 10;

  let y = drawTableHeaderBar(doc, startY, cols, theme) + 12;
  const minSparseBottomY = y + 44;

  invoice.items.forEach((item, index) => {
    const title = safe(item.title, "Bold");
    const titleWidth = titleCol.width - 8;
    const titleHeight = doc
      .font("Bold")
      .fontSize(9)
      .heightOfString(title || " ", { width: titleWidth });
    const rowHeight = Math.max(titleHeight + 12, 24);

    if (y + rowHeight > BODY_MAX_Y) {
      const nextY = advancePage(doc, state, theme);
      y = drawTableHeaderBar(doc, nextY, cols, theme) + 12;
    }

    const effectiveRate =
      item.taxRatePercent > 0 ? item.taxRatePercent : settings.gstRatePercent;
    const lineGross = item.unitPrice * item.quantity;
    const cellValueByKey: Record<TableCol["key"], string> = {
      index: String(index + 1),
      title,
      qty: item.quantity.toFixed(2),
      rate: formatAmountNumber(lineGross, currency),
      gst: effectiveRate > 0 ? `${Number(effectiveRate.toFixed(2))}%` : "0%",
      discount: formatAmountNumber(item.discountAmount, currency),
      amount: formatAmountNumber(item.finalAmount, currency),
    };

    let cx = MARGIN;
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i]!;
      const lp = i === 0 ? padX : 4;
      const rp = i === cols.length - 1 ? padX : 4;
      const isTitle = col.key === "title";
      const fontKey: FontKey = isTitle ? "Bold" : "Body";
      const color =
        col.key === "index" || col.key === "discount"
          ? "#374151"
          : col.key === "gst"
            ? BODY_MUTED
            : TEXT;

      doc
        .font(fontKey)
        .fontSize(isTitle ? 9 : 8.8)
        .fillColor(color)
        .text(safe(cellValueByKey[col.key], fontKey), cx + lp, y, {
          width: col.width - lp - rp,
          align: col.align,
        });
      cx += col.width;
    }

    y += rowHeight;
  });

  const closeY =
    state.pageNumber === 1 ? Math.max(y + 10, minSparseBottomY) : y + 10;
  doc
    .moveTo(MARGIN, closeY)
    .lineTo(MARGIN + CONTENT_WIDTH, closeY)
    .lineWidth(0.75)
    .stroke(RULE);

  return closeY;
}

function resolveGstTotals(
  invoice: Invoice,
  settings: PlatformInvoiceSettings,
): { taxableValue: number; gstTotal: number; rateLabel: string } | null {
  if (!settings.gstEnabled) return null;

  const rates = Array.from(
    new Set(
      invoice.items
        .map((it) =>
          it.taxRatePercent > 0 ? it.taxRatePercent : settings.gstRatePercent,
        )
        .filter((rate) => rate >= 0),
    ),
  );
  const rateLabel =
    rates.length === 1 ? `${Number(rates[0]!.toFixed(2))}%` : "GST";

  // Tax-exclusive order where subtotal - discount + tax = total.
  if (
    invoice.taxAmount > 0 &&
    invoice.subtotalAmount - invoice.discountAmount + invoice.taxAmount ===
      invoice.totalAmount
  ) {
    return {
      taxableValue: Math.max(
        0,
        invoice.subtotalAmount - invoice.discountAmount,
      ),
      gstTotal: invoice.taxAmount,
      rateLabel,
    };
  }

  // Inclusive order where totalAmount already includes GST.
  if (invoice.taxAmount > 0 && invoice.taxAmount < invoice.totalAmount) {
    return {
      taxableValue: invoice.totalAmount - invoice.taxAmount,
      gstTotal: invoice.taxAmount,
      rateLabel,
    };
  }

  const computedGst = invoice.items.reduce((sum, item) => {
    const rate =
      item.taxRatePercent > 0 ? item.taxRatePercent : settings.gstRatePercent;
    if (rate <= 0 || item.finalAmount <= 0) return sum;
    const taxable = Math.round((item.finalAmount * 100) / (100 + rate));
    return sum + (item.finalAmount - taxable);
  }, 0);

  return {
    taxableValue: Math.max(0, invoice.totalAmount - computedGst),
    gstTotal: computedGst,
    rateLabel,
  };
}

function drawTotalsSection(
  doc: Doc,
  fonts: LoadedFonts,
  invoice: Invoice,
  settings: PlatformInvoiceSettings,
  startY: number,
  state: { pageNumber: number },
  theme: InvoiceTheme,
): number {
  const safe = (val: string, key: FontKey) =>
    drawableText(val, fonts.glyphs[key]);
  const currency = invoice.currency.toUpperCase();

  const gstTotals = resolveGstTotals(invoice, settings);
  const showDiscountRow = invoice.discountAmount > 0;

  const words = safe(invoice.totalInWords, "Bold");
  const wordsHeight = doc
    .font("Bold")
    .fontSize(8.4)
    .heightOfString(words || " ", { width: 182, lineGap: 2 });

  const preTotalRows = 1 + (showDiscountRow ? 1 : 0) + (gstTotals ? 2 : 0);
  const estimatedHeight = 14 + preTotalRows * 21 + 18 + 38 + wordsHeight + 8;

  let y = startY + 14;
  if (y + estimatedHeight > BODY_MAX_Y) {
    y = advancePage(doc, state, theme) + 14;
  }

  const labelX = MARGIN + CONTENT_WIDTH - 255;
  const labelW = 145;
  const valX = labelX + labelW;
  const valW = 110;
  const padRight = 10;

  // Sub Total
  doc
    .font("Body")
    .fontSize(8.8)
    .fillColor(BODY_MUTED)
    .text("Sub Total", labelX, y, { width: labelW, align: "right" });
  doc
    .font("Body")
    .fontSize(8.8)
    .fillColor(TEXT)
    .text(formatAmountNumber(invoice.subtotalAmount, currency), valX, y, {
      width: valW - padRight,
      align: "right",
    });
  y += 21;

  if (showDiscountRow) {
    doc
      .font("Body")
      .fontSize(8.8)
      .fillColor(BODY_MUTED)
      .text("Discount (Coupon)", labelX, y, { width: labelW, align: "right" });
    doc
      .font("Body")
      .fontSize(8.8)
      .fillColor(theme.discountColor)
      .text(
        `(-) ${formatAmountNumber(invoice.discountAmount, currency)}`,
        valX,
        y,
        { width: valW - padRight, align: "right" },
      );
    y += 21;
  }

  if (gstTotals) {
    doc
      .font("Body")
      .fontSize(8.6)
      .fillColor(BODY_MUTED)
      .text("Taxable Value", labelX, y, { width: labelW, align: "right" });
    doc
      .font("Body")
      .fontSize(8.6)
      .fillColor(TEXT)
      .text(formatAmountNumber(gstTotals.taxableValue, currency), valX, y, {
        width: valW - padRight,
        align: "right",
      });
    y += 21;

    const gstHeading =
      gstTotals.rateLabel === "GST" ? "GST" : `GST (${gstTotals.rateLabel})`;
    doc
      .font("Body")
      .fontSize(8.6)
      .fillColor(BODY_MUTED)
      .text(gstHeading, labelX, y, { width: labelW, align: "right" });
    doc
      .font("Body")
      .fontSize(8.6)
      .fillColor(TEXT)
      .text(formatAmountNumber(gstTotals.gstTotal, currency), valX, y, {
        width: valW - padRight,
        align: "right",
      });
    y += 21;
  }

  // Total
  doc
    .font("Bold")
    .fontSize(9.2)
    .fillColor(TEXT)
    .text("Total", labelX, y, { width: labelW, align: "right" });
  doc
    .font("Bold")
    .fontSize(9.5)
    .fillColor(TEXT)
    .text(safe(formatMoney(invoice.totalAmount, currency), "Bold"), valX, y, {
      width: valW - padRight,
      align: "right",
    });
  y += 18;

  // Shaded Amount Paid final bar
  const boxX = MARGIN + CONTENT_WIDTH - 260;
  doc.roundedRect(boxX, y, 260, 27, 3).fill(theme.highlightBg);
  doc
    .font("Bold")
    .fontSize(9.2)
    .fillColor(theme.accentDark)
    .text("Amount Paid", labelX, y + 8, { width: labelW, align: "right" });
  doc
    .font("Bold")
    .fontSize(9.8)
    .fillColor(theme.accentDark)
    .text(
      safe(formatMoney(invoice.totalAmount, currency), "Bold"),
      valX,
      y + 7.5,
      { width: valW - padRight, align: "right" },
    );
  y += 38;

  doc
    .font("Body")
    .fontSize(8.2)
    .fillColor(MUTED)
    .text("Total In Words:", MARGIN + CONTENT_WIDTH - 300, y, {
      width: 102,
      align: "right",
    });
  doc
    .font("Bold")
    .fontSize(8.4)
    .fillColor("#1F2937")
    .text(words, MARGIN + CONTENT_WIDTH - 192, y, {
      width: 192 - padRight,
      align: "right",
      lineGap: 2,
    });

  return Math.max(doc.y, y + wordsHeight);
}

function drawNotesAndSignatory(
  doc: Doc,
  fonts: LoadedFonts,
  invoice: Invoice,
  settings: PlatformInvoiceSettings,
  afterTotalsY: number,
  state: { pageNumber: number },
  theme: InvoiceTheme,
): void {
  const safe = (val: string, key: FontKey) =>
    drawableText(val, fonts.glyphs[key]);

  let y = afterTotalsY + 24;
  if (settings.footerNote) {
    const noteText = safe(settings.footerNote, "Body");
    const noteHeight =
      16 +
      doc
        .font("Body")
        .fontSize(8)
        .heightOfString(noteText, { width: 295, lineGap: 2.5 });
    if (y + noteHeight > BODY_MAX_Y) {
      y = advancePage(doc, state, theme);
    }
    doc.font("Med").fontSize(9.2).fillColor("#374151").text("Notes", MARGIN, y);
    doc
      .font("Body")
      .fontSize(8)
      .fillColor(BODY_MUTED)
      .text(noteText, MARGIN, y + 15, { width: 295, lineGap: 2.5 });
    y = doc.y + 22;
  }

  const sigNeeded = 42;
  let sigY = Math.max(y, 706);
  if (sigY + sigNeeded > FOOTER_RULE_Y - 12) {
    const nextY = advancePage(doc, state, theme);
    sigY = nextY + 20;
  }

  doc
    .moveTo(MARGIN, sigY)
    .lineTo(MARGIN + 190, sigY)
    .lineWidth(1)
    .stroke(theme.accentColor);
  doc
    .moveTo(MARGIN, sigY + 2.5)
    .lineTo(MARGIN + 190, sigY + 2.5)
    .lineWidth(0.5)
    .stroke(theme.accentColor);
  doc
    .font("Bold")
    .fontSize(9.2)
    .fillColor("#1F2937")
    .text(safe(`For ${invoice.seller.name}`, "Bold"), MARGIN, sigY + 11, {
      width: 260,
    });
  if (settings.signatoryLabel) {
    doc
      .font("Body")
      .fontSize(8.2)
      .fillColor(BODY_MUTED)
      .text(safe(settings.signatoryLabel, "Body"), MARGIN, sigY + 26, {
        width: 260,
      });
  }
}

/**
 * Renders the invoice as an A4 PDF using the academy's static invoice design,
 * adapting GST details cleanly when GST is enabled vs disabled.
 */
export async function renderInvoicePdf(
  invoice: Invoice,
  settings: PlatformInvoiceSettings,
  logo: Buffer | null,
): Promise<Buffer> {
  const fonts = loadFonts();
  const theme = THEME;

  const doc = new PDFDocument({
    size: "A4",
    margin: 0,
    info: {
      Title: pdfText(`Invoice ${invoice.invoiceNumber}`),
      Author: pdfText(invoice.seller.name),
    },
  });

  doc.registerFont("Body", fonts.buffers.Body);
  doc.registerFont("Med", fonts.buffers.Med);
  doc.registerFont("Bold", fonts.buffers.Bold);

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const state = { pageNumber: 1 };
  drawHeaderDecoration(doc, theme);
  const tableTop = drawSellerAndHero(
    doc,
    fonts,
    invoice,
    settings,
    logo,
    theme,
  );
  const tableBottom = drawItemsSection(
    doc,
    fonts,
    invoice,
    settings,
    tableTop,
    state,
    theme,
  );
  const totalsBottom = drawTotalsSection(
    doc,
    fonts,
    invoice,
    settings,
    tableBottom,
    state,
    theme,
  );
  drawNotesAndSignatory(
    doc,
    fonts,
    invoice,
    settings,
    totalsBottom,
    state,
    theme,
  );
  drawPageFooter(doc, state.pageNumber);

  doc.end();
  return await done;
}
