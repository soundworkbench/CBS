import { createHash } from 'node:crypto';
import {
  concatTransformationMatrix,
  PDFDocument,
  type PDFFont,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import {
  STAGE_STAMP_LABELS,
  STAGE_STAMPS,
  type StageStamp,
} from '../../shared/drawing-pkg/index.js';

export const STAMP_METADATA_MARKER = 'soundworkbench-STAMP';
export const MAX_PDF_BYTES = 200 * 1024 * 1024; // 200 MiB DoS cap
export const MAX_PDF_PAGES = 500;

const MM_TO_PT = 72 / 25.4;
const A4_AREA_MM2 = 210 * 297;
const CRIMSON_RED = rgb(0.79, 0.11, 0.14);
const CRIMSON_TINT = rgb(0.86, 0.18, 0.2);

// Standard 5-point star SVG path centered inside a 10x10 unit box
const STAR_SVG_PATH =
  'M 5 0 L 6.45 3.25 L 10 3.65 L 7.3 6.05 L 8.05 9.55 L 5 7.75 L 1.95 9.55 L 2.7 6.05 L 0 3.65 L 3.55 3.25 Z';

export interface ControlledStampDescriptor {
  stage: StageStamp;
  zhLabel: string;
  asciiHeader: string;
  asciiSealTitle: string;
  asciiSubnote: string;
}

export const CONTROLLED_STAMP_DESCRIPTORS: Record<StageStamp, ControlledStampDescriptor> = {
  sample: {
    stage: 'sample',
    zhLabel: STAGE_STAMP_LABELS.sample,
    asciiHeader: 'soundworkbench PLM CONTROLLED',
    asciiSealTitle: 'SAMPLE CONTROLLED',
    asciiSubnote: 'PROTOTYPE ONLY - DO NOT MASS PRODUCE',
  },
  trial: {
    stage: 'trial',
    zhLabel: STAGE_STAMP_LABELS.trial,
    asciiHeader: 'soundworkbench PLM CONTROLLED',
    asciiSealTitle: 'TRIAL CONTROLLED',
    asciiSubnote: 'PILOT PRODUCTION CONTROLLED COPY',
  },
  formal: {
    stage: 'formal',
    zhLabel: STAGE_STAMP_LABELS.formal,
    asciiHeader: 'soundworkbench PLM CONTROLLED',
    asciiSealTitle: 'FORMAL CONTROLLED',
    asciiSubnote: 'MASS PRODUCTION RELEASED COPY',
  },
};

export interface RedStampOptions {
  stageStamp: StageStamp;
  packageCode: string;
  version: string;
  productCode?: string;
  stampedDate?: string;
  /** Override DoS cap for tests (defaults to MAX_PDF_BYTES = 200 MiB) */
  maxBytes?: number;
  /** Override page cap for tests (defaults to MAX_PDF_PAGES = 500) */
  maxPages?: number;
}

export interface RedStampResult {
  bytes: Uint8Array;
  sha256: string;
  sourceSha256: string;
  pageCount: number;
  scale: number;
  stageStamp: StageStamp;
  stampLabel: string;
  stampedDate: string;
  alreadyStamped: boolean;
}

export class PdfRedStampError extends Error {
  code: string;
  status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'PdfRedStampError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Strip non-WinAnsi characters so pdf-lib StandardFonts never throws
 * missing-glyph or WinAnsi encoding errors on any viewer or platform.
 */
export function toWinAnsiSafe(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Parse PDF keyword tokens strictly (exact token equality; never prefix/substring match).
 */
export function extractExactKeywordTokens(rawKeywords: string): string[] {
  return rawKeywords
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export function hasExactStampMarker(
  rawKeywords: string,
  stageStamp: StageStamp,
  packageCode: string,
): boolean {
  const expected = `${STAMP_METADATA_MARKER}:${stageStamp}:${toWinAnsiSafe(packageCode)}`;
  return extractExactKeywordTokens(rawKeywords).includes(expected);
}

function computePageScale(widthPt: number, heightPt: number): number {
  const widthMm = widthPt / MM_TO_PT;
  const heightMm = heightPt / MM_TO_PT;
  const scale = Math.sqrt((widthMm * heightMm) / A4_AREA_MM2);
  return Math.min(3.0, Math.max(0.65, scale));
}

function formatDateIso(dateInput?: string): string {
  if (dateInput && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

function drawCenteredText(
  page: PDFPage,
  text: string,
  font: PDFFont,
  size: number,
  centerX: number,
  y: number,
  maxWidth: number,
  color = CRIMSON_RED,
): void {
  const safe = toWinAnsiSafe(text);
  if (!safe) return;
  let adjustedSize = size;
  let width = font.widthOfTextAtSize(safe, adjustedSize);
  while (width > maxWidth && adjustedSize > 4.5) {
    adjustedSize -= 0.4;
    width = font.widthOfTextAtSize(safe, adjustedSize);
  }
  page.drawText(safe, {
    x: centerX - width / 2,
    y,
    size: adjustedSize,
    font,
    color,
    opacity: 0.92,
  });
}

function resolveVisiblePageBox(page: PDFPage): { x: number; y: number; width: number; height: number } {
  try {
    const crop = page.getCropBox();
    if (crop && crop.width > 0 && crop.height > 0) {
      return crop;
    }
  } catch {
    // fall back to media box
  }
  return page.getMediaBox();
}

function drawVectorRedSealOnPage(
  page: PDFPage,
  descriptor: ControlledStampDescriptor,
  meta: { packageCode: string; version: string; productCode?: string; stampedDate: string },
  boldFont: PDFFont,
  regularFont: PDFFont,
): number {
  const visibleBox = resolveVisiblePageBox(page);
  const pw = visibleBox.width;
  const ph = visibleBox.height;
  const rotRaw = ((page.getRotation().angle % 360) + 360) % 360;
  const rot = rotRaw === 90 || rotRaw === 180 || rotRaw === 270 ? rotRaw : 0;

  const displayWidth = rot === 90 || rot === 270 ? ph : pw;
  const displayHeight = rot === 90 || rot === 270 ? pw : ph;
  const scale = computePageScale(displayWidth, displayHeight);

  // Stamp geometry in unscaled points (~58mm x 26mm on A4)
  const stampW = 58 * MM_TO_PT;
  const stampH = 26 * MM_TO_PT;

  // Anchor inside visible CropBox near bottom-right above engineering title block
  const anchorRightPt = Math.min(displayWidth * 0.32, 46 * MM_TO_PT * scale);
  const anchorBottomPt = Math.min(displayHeight * 0.28, 52 * MM_TO_PT * scale);

  const cxDisplay = Math.max(stampW * scale * 0.55, displayWidth - anchorRightPt);
  const cyDisplay = Math.max(stampH * scale * 0.55, displayHeight - anchorBottomPt);

  // Convert display (top-left origin) to unrotated PDF user space (bottom-left origin)
  let cx = cxDisplay;
  let cy = ph - cyDisplay;
  if (rot === 90) {
    cx = cyDisplay;
    cy = cxDisplay;
  } else if (rot === 180) {
    cx = pw - cxDisplay;
    cy = cyDisplay;
  } else if (rot === 270) {
    cx = pw - cyDisplay;
    cy = ph - cxDisplay;
  }

  // Slight industrial clockwise tilt (-12 deg) compensated for page rotation
  const tiltDeg = -12 + rot;
  const theta = (tiltDeg * Math.PI) / 180;
  const cos = Math.cos(theta) * scale;
  const sin = Math.sin(theta) * scale;

  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(cos, sin, -sin, cos, cx + visibleBox.x, cy + visibleBox.y),
  );

  const x0 = -stampW / 2;
  const y0 = -stampH / 2;
  const inset = 2.6;

  // Outer crimson rectangle border
  page.drawRectangle({
    x: x0,
    y: y0,
    width: stampW,
    height: stampH,
    borderColor: CRIMSON_RED,
    borderWidth: 1.75,
    borderOpacity: 0.92,
  });

  // Inner fine border
  page.drawRectangle({
    x: x0 + inset,
    y: y0 + inset,
    width: stampW - inset * 2,
    height: stampH - inset * 2,
    borderColor: CRIMSON_TINT,
    borderWidth: 0.65,
    borderOpacity: 0.85,
  });

  // Top and bottom vector divider rules
  const topBandY = y0 + stampH - 17;
  const bottomBandY = y0 + 18;
  page.drawLine({
    start: { x: x0 + inset, y: topBandY },
    end: { x: x0 + stampW - inset, y: topBandY },
    thickness: 0.65,
    color: CRIMSON_RED,
    opacity: 0.85,
  });
  page.drawLine({
    start: { x: x0 + inset, y: bottomBandY },
    end: { x: x0 + stampW - inset, y: bottomBandY },
    thickness: 0.65,
    color: CRIMSON_RED,
    opacity: 0.85,
  });

  // Left & right vector star emblems in header band
  page.drawSvgPath(STAR_SVG_PATH, {
    x: x0 + 7,
    y: topBandY + 11.5,
    scale: 0.85,
    color: CRIMSON_RED,
    opacity: 0.9,
  });
  page.drawSvgPath(STAR_SVG_PATH, {
    x: x0 + stampW - 15.5,
    y: topBandY + 11.5,
    scale: 0.85,
    color: CRIMSON_RED,
    opacity: 0.9,
  });

  drawCenteredText(
    page,
    descriptor.asciiHeader,
    boldFont,
    7.2,
    0,
    topBandY + 4.8,
    stampW - 36,
  );
  drawCenteredText(
    page,
    descriptor.asciiSealTitle,
    boldFont,
    12.5,
    0,
    bottomBandY + 16.5,
    stampW - 14,
  );
  drawCenteredText(
    page,
    descriptor.asciiSubnote,
    regularFont,
    5.8,
    0,
    bottomBandY + 5.5,
    stampW - 14,
  );

  const footerParts = [
    toWinAnsiSafe(meta.packageCode),
    toWinAnsiSafe(meta.version),
    toWinAnsiSafe(meta.stampedDate),
  ].filter(Boolean);
  drawCenteredText(
    page,
    footerParts.join(' | '),
    boldFont,
    6.4,
    0,
    y0 + 6.8,
    stampW - 12,
  );

  page.pushOperators(popGraphicsState());
  return scale;
}

/**
 * Draw crisp vector controlled red stamps onto every page of an unstamped PDF buffer
 * using bundled `pdf-lib`.
 *
 * Security invariants:
 * - Validates `stageStamp` explicitly up front (400 INVALID_STAGE_STAMP).
 * - Enforces byte-size (413 PDF_TOO_LARGE) and page-count (413 PDF_TOO_MANY_PAGES) bounds.
 * - Rejects encrypted PDFs fail-closed (422 PDF_ENCRYPTED).
 * - NEVER skips stamping based on untrusted client PDF metadata keywords; callers track
 *   idempotent stamp receipts server-side by `(file_id, stage_stamp, source_sha256)`.
 */
export async function stampDrawingPdf(
  sourceBuffer: Uint8Array | Buffer,
  options: RedStampOptions,
): Promise<RedStampResult> {
  if (!STAGE_STAMPS.includes(options.stageStamp)) {
    throw new PdfRedStampError(
      'INVALID_STAGE_STAMP',
      400,
      `无效的受控红章类型：${String(options.stageStamp)}`,
    );
  }

  const inputBytes =
    sourceBuffer instanceof Uint8Array
      ? sourceBuffer
      : new Uint8Array(sourceBuffer);

  if (inputBytes.byteLength === 0) {
    throw new PdfRedStampError('INVALID_PDF_BINARY', 422, 'PDF 文件内容为空，无法加盖受控红章');
  }

  const maxBytes = options.maxBytes ?? MAX_PDF_BYTES;
  if (inputBytes.byteLength > maxBytes) {
    throw new PdfRedStampError(
      'PDF_TOO_LARGE',
      413,
      `PDF 文件体积超出受控盖章上限（${inputBytes.byteLength} B > ${maxBytes} B）`,
    );
  }

  const maxPages = options.maxPages ?? MAX_PDF_PAGES;
  const descriptor = CONTROLLED_STAMP_DESCRIPTORS[options.stageStamp];
  const stampedDate = formatDateIso(options.stampedDate);
  const sourceSha256 = sha256Hex(inputBytes);
  const markerToken = `${STAMP_METADATA_MARKER}:${options.stageStamp}:${toWinAnsiSafe(options.packageCode)}`;

  try {
    let pdfDoc: PDFDocument;
    try {
      pdfDoc = await PDFDocument.load(inputBytes, {
        ignoreEncryption: false,
        updateMetadata: false,
      });
    } catch (loadErr) {
      const msg = loadErr instanceof Error ? loadErr.message : String(loadErr);
      if (/encrypt/i.test(msg)) {
        throw new PdfRedStampError(
          'PDF_ENCRYPTED',
          422,
          '加密 PDF 不支持自动受控红章签发，请先解除密码保护后重新上传',
        );
      }
      throw loadErr;
    }

    if (pdfDoc.isEncrypted) {
      throw new PdfRedStampError(
        'PDF_ENCRYPTED',
        422,
        '加密 PDF 不支持自动受控红章签发，请先解除密码保护后重新上传',
      );
    }

    const pages = pdfDoc.getPages();
    if (pages.length === 0) {
      throw new PdfRedStampError('INVALID_PDF_BINARY', 422, 'PDF 文档不包含有效页面');
    }
    if (pages.length > maxPages) {
      throw new PdfRedStampError(
        'PDF_TOO_MANY_PAGES',
        413,
        `PDF 页数超出受控盖章上限（${pages.length} > ${maxPages}）`,
      );
    }

    const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

    let firstScale = 1;
    pages.forEach((page, index) => {
      const s = drawVectorRedSealOnPage(
        page,
        descriptor,
        {
          packageCode: options.packageCode,
          version: options.version,
          productCode: options.productCode,
          stampedDate,
        },
        boldFont,
        regularFont,
      );
      if (index === 0) firstScale = s;
    });

    pdfDoc.setProducer('soundworkbench PLM Drawing Package Stamp Engine');
    pdfDoc.setCreator('soundworkbench PLM');
    pdfDoc.setSubject(
      `${descriptor.zhLabel} | ${options.packageCode} | ${options.version} | ${stampedDate}`,
    );

    const existingTokens = extractExactKeywordTokens(pdfDoc.getKeywords() ?? '');
    const mergedKeywords = Array.from(
      new Set([
        ...existingTokens,
        markerToken,
        `${STAMP_METADATA_MARKER}-DATE:${stampedDate}`,
        descriptor.zhLabel,
        options.packageCode,
        options.version,
        options.productCode ?? '',
      ].filter(Boolean)),
    );
    pdfDoc.setKeywords(mergedKeywords);

    const outBytes = await pdfDoc.save();
    return {
      bytes: outBytes,
      sha256: sha256Hex(outBytes),
      sourceSha256,
      pageCount: pages.length,
      scale: Number(firstScale.toFixed(3)),
      stageStamp: options.stageStamp,
      stampLabel: descriptor.zhLabel,
      stampedDate,
      alreadyStamped: false,
    };
  } catch (err) {
    if (err instanceof PdfRedStampError) throw err;
    throw new PdfRedStampError(
      'INVALID_PDF_BINARY',
      422,
      `受控图纸 PDF 解析或矢量盖章失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * @internal Test/preview helper ONLY — never called during production release.
 */
export async function createSampleDrawingPdf(meta: {
  packageCode: string;
  drawingNo: string;
  version: string;
  title?: string;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([841.89, 595.28]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  page.drawRectangle({
    x: 24,
    y: 24,
    width: 793.89,
    height: 547.28,
    borderColor: rgb(0.18, 0.22, 0.28),
    borderWidth: 1.2,
  });
  page.drawRectangle({
    x: 560,
    y: 24,
    width: 257.89,
    height: 84,
    borderColor: rgb(0.18, 0.22, 0.28),
    borderWidth: 1.0,
  });

  page.drawText(toWinAnsiSafe(meta.title ?? 'soundworkbench STRUCTURAL ENGINEERING DRAWING'), {
    x: 42,
    y: 536,
    size: 14,
    font: bold,
    color: rgb(0.12, 0.16, 0.24),
  });
  page.drawText(`PKG: ${toWinAnsiSafe(meta.packageCode)}`, {
    x: 572,
    y: 86,
    size: 10,
    font: bold,
    color: rgb(0.15, 0.18, 0.24),
  });
  page.drawText(`DWG NO: ${toWinAnsiSafe(meta.drawingNo)}`, {
    x: 572,
    y: 66,
    size: 10,
    font: regular,
    color: rgb(0.25, 0.3, 0.36),
  });
  page.drawText(`REV: ${toWinAnsiSafe(meta.version)}`, {
    x: 572,
    y: 46,
    size: 10,
    font: regular,
    color: rgb(0.25, 0.3, 0.36),
  });

  return doc.save();
}
