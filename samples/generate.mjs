// Generates fake-but-realistic sample documents and form data for the demo cases.
// Run: npm run samples:generate   (writes into samples/<case>/)
//
// Every document is described once as a simple "spec" (title, key/value fields, paragraphs, table)
// and rendered two ways:
//   - text PDF via pdfkit (has a real text layer, like a digitally issued certificate)
//   - "phone scan": the spec drawn as SVG, rasterised by sharp, then rotated, noised, blurred and
//     saved as JPG (and the JPG wrapped in a PDF), so it looks like a photo of a paper document.
// All names, numbers and organisations are fictional.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import sharp from "sharp";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const W = 1240; // A4 at 150 dpi
const H = 1754;

// ---------------------------------------------------------------------------------------------
// Document specs
// ---------------------------------------------------------------------------------------------

function gstCertificate({ legalName, gstin, address, date }) {
  return {
    issuer: "Government of India",
    issuerSub: "Goods and Services Tax Network (fictional sample)",
    title: "Registration Certificate",
    subtitle: "Form GST REG-06  ·  [See Rule 10(1)]",
    fields: [
      ["Registration Number (GSTIN)", gstin],
      ["Legal Name", legalName],
      ["Trade Name, if any", legalName],
      ["Constitution of Business", "Private Limited Company"],
      ["Address of Principal Place of Business", address],
      ["Date of Liability", date],
      ["Period of Validity", `From ${date}  To  Not Applicable`],
      ["Type of Registration", "Regular"],
    ],
    paragraphs: [
      "This is a system generated digitally signed Registration Certificate issued based on the approval of application granted on " +
        date +
        " by the jurisdictional authority.",
    ],
    footer: "Approving Authority: Superintendent, Range-III  ·  Signature valid (sample)",
  };
}

function ukVatCertificate({ legalName, vat, address, date }) {
  return {
    issuer: "HM Revenue & Customs",
    issuerSub: "VAT Registration Service (fictional sample)",
    title: "Certificate of Registration for VAT",
    subtitle: "Value Added Tax Act 1994",
    fields: [
      ["VAT Registration Number", vat],
      ["Name of Business", legalName],
      ["Trading Address", address],
      ["Effective Date of Registration", date],
      ["Date of Issue", date],
      ["Return Periods", "Quarterly"],
    ],
    paragraphs: ["Please keep this certificate safe. You must show your VAT registration number on all VAT invoices you issue."],
    footer: "HMRC · This certificate is a fictional sample for testing.",
  };
}

function bankLetter({ bank, branch, holder, account, ifsc, country, date }) {
  return {
    issuer: bank,
    issuerSub: `${branch}`,
    title: "Bank Account Confirmation Letter",
    subtitle: `Date: ${date}`,
    paragraphs: [
      "To Whomsoever It May Concern,",
      "This is to confirm that the following current account is maintained with our branch and is in active standing as on the date of this letter.",
    ],
    fields: [
      ["Account Holder Name", holder],
      ["Account Number", account],
      ["Account Type", "Current Account"],
      [country === "India" ? "IFSC Code" : "Sort Code", ifsc],
      ["Branch", branch],
      ["Country", country],
    ],
    paragraphs2: ["This letter is issued at the request of the account holder without any risk or responsibility on the part of the bank."],
    footer: `For ${bank}  ·  Authorised Signatory  ·  Branch Manager`,
  };
}

function invoice({ seller, buyer, number, date }) {
  return {
    issuer: seller,
    issuerSub: "Unit 4, Industrial Estate, Peenya, Bengaluru 560058, India",
    title: "TAX INVOICE",
    subtitle: `Invoice No: ${number}   ·   Date: ${date}`,
    fields: [
      ["Bill To", buyer],
      ["Place of Supply", "Karnataka (29)"],
      ["Payment Terms", "Net 30"],
    ],
    table: {
      head: ["Item", "Qty", "Rate (INR)", "Amount (INR)"],
      rows: [
        ["Precision connector assembly PC-220", "400", "185.00", "74,000.00"],
        ["Copper busbar 40mm", "120", "410.00", "49,200.00"],
        ["Installation & testing", "1", "12,500.00", "12,500.00"],
        ["IGST @ 18%", "", "", "24,426.00"],
        ["Total", "", "", "1,60,126.00"],
      ],
    },
    paragraphs: ["Thank you for your business. Please quote the invoice number with your payment."],
    footer: "This is a computer generated invoice.",
  };
}

// ---------------------------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------------------------

function renderPdf(spec, file) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: "A4", margin: 56 });
    const out = fs.createWriteStream(file);
    doc.pipe(out);
    const left = 56;
    const width = doc.page.width - 112;

    doc.font("Helvetica-Bold").fontSize(16).fillColor("#1e3a8a").text(spec.issuer, left, 56);
    doc.font("Helvetica").fontSize(9).fillColor("#475569").text(spec.issuerSub);
    doc.moveTo(left, doc.y + 8).lineTo(left + width, doc.y + 8).strokeColor("#1e3a8a").lineWidth(1.5).stroke();
    doc.moveDown(2);
    doc.font("Helvetica-Bold").fontSize(20).fillColor("#0f172a").text(spec.title, { align: "center" });
    doc.font("Helvetica").fontSize(10).fillColor("#475569").text(spec.subtitle, { align: "center" });
    doc.moveDown(1.5);

    const para = (p) => doc.font("Helvetica").fontSize(10.5).fillColor("#1f2937").text(p, left, doc.y, { width }).moveDown(0.8);
    (spec.paragraphs ?? []).forEach(para);

    for (const [label, value] of spec.fields ?? []) {
      const y = doc.y;
      doc.font("Helvetica").fontSize(10).fillColor("#64748b").text(label, left, y, { width: 200 });
      doc.font("Helvetica-Bold").fontSize(10.5).fillColor("#0f172a").text(value, left + 210, y, { width: width - 210 });
      doc.y = Math.max(doc.y, y + 14) + 8;
    }

    if (spec.table) {
      doc.moveDown(1);
      const cols = [width * 0.5, width * 0.12, width * 0.18, width * 0.2];
      const row = (cells, bold) => {
        const y = doc.y;
        let x = left;
        cells.forEach((c, i) => {
          doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).fillColor("#0f172a").text(c, x + 4, y + 4, { width: cols[i] - 8, align: i === 0 ? "left" : "right" });
          x += cols[i];
        });
        doc.y = y + 22;
        doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor("#cbd5e1").lineWidth(0.5).stroke();
      };
      row(spec.table.head, true);
      spec.table.rows.forEach((r, i) => row(r, i === spec.table.rows.length - 1));
      doc.moveDown(1);
    }

    doc.moveDown(0.5);
    (spec.paragraphs2 ?? []).forEach(para);
    doc.font("Helvetica-Oblique").fontSize(9).fillColor("#64748b").text(spec.footer, left, doc.page.height - 110, { width, align: "center" });
    doc.end();
    out.on("finish", resolve);
  });
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Very small word-wrapper for SVG text. */
function wrap(text, maxChars) {
  const words = String(text).split(" ");
  const lines = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > maxChars) {
      lines.push(line.trim());
      line = w;
    } else line += " " + w;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

function renderSvg(spec) {
  const parts = [];
  let y = 110;
  const left = 110;
  const text = (x, yy, s, size, opts = "") =>
    parts.push(`<text x="${x}" y="${yy}" font-family="Helvetica, Arial, sans-serif" font-size="${size}" ${opts}>${esc(s)}</text>`);

  text(left, y, spec.issuer, 34, 'font-weight="bold" fill="#1e3a8a"');
  y += 34;
  text(left, y, spec.issuerSub, 19, 'fill="#475569"');
  y += 22;
  parts.push(`<rect x="${left}" y="${y}" width="${W - 2 * left}" height="3" fill="#1e3a8a"/>`);
  y += 90;
  text(W / 2, y, spec.title, 44, 'font-weight="bold" fill="#0f172a" text-anchor="middle"');
  y += 40;
  text(W / 2, y, spec.subtitle, 21, 'fill="#475569" text-anchor="middle"');
  y += 70;

  const paragraph = (p) => {
    for (const line of wrap(p, 85)) {
      text(left, y, line, 22, 'fill="#1f2937"');
      y += 32;
    }
    y += 16;
  };
  (spec.paragraphs ?? []).forEach(paragraph);

  for (const [label, value] of spec.fields ?? []) {
    const labelLines = wrap(label, 26);
    const valueLines = wrap(value, 44);
    labelLines.forEach((l, i) => text(left, y + i * 28, l, 21, 'fill="#64748b"'));
    valueLines.forEach((l, i) => text(left + 420, y + i * 30, l, 23, 'font-weight="bold" fill="#0f172a"'));
    y += Math.max(labelLines.length * 28, valueLines.length * 30) + 22;
  }
  y += 10;
  (spec.paragraphs2 ?? []).forEach(paragraph);

  // round "seal" for flavour
  parts.push(`<circle cx="${W - 260}" cy="${H - 330}" r="95" fill="none" stroke="#1e3a8a" stroke-width="4" opacity="0.55"/>`);
  text(W - 260, H - 322, "VERIFIED", 26, 'font-weight="bold" fill="#1e3a8a" text-anchor="middle" opacity="0.55"');
  text(W / 2, H - 140, spec.footer, 19, 'font-style="italic" fill="#64748b" text-anchor="middle"');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#ffffff"/>${parts.join("")}</svg>`;
}

function chequeSvg({ bank, branch, holder, account, ifsc }) {
  const w = 1500;
  const h = 680;
  const t = (x, y, s, size, opts = "", family = "Helvetica, Arial, sans-serif") =>
    `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" ${opts}>${esc(s)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="100%" height="100%" fill="#eef6f1"/>
    <rect x="12" y="12" width="${w - 24}" height="${h - 24}" fill="none" stroke="#3f7d5c" stroke-width="3"/>
    ${t(50, 80, bank, 40, 'font-weight="bold" fill="#14532d"')}
    ${t(50, 115, branch + "  ·  IFSC: " + ifsc, 22, 'fill="#14532d"')}
    ${t(1200, 80, "Date  __ __ / __ __ / __ __ __ __", 22, 'fill="#14532d"')}
    ${t(50, 200, "Pay ______________________________________________________________ or Bearer", 26, 'fill="#14532d"')}
    ${t(50, 270, "Rupees ___________________________________________________", 26, 'fill="#14532d"')}
    <rect x="1130" y="235" width="320" height="60" fill="#ffffff" stroke="#3f7d5c" stroke-width="2"/>
    ${t(1145, 275, "₹", 30, 'fill="#14532d"')}
    ${t(50, 360, "A/c No.  " + account, 32, 'font-weight="bold" fill="#0f172a"')}
    ${t(50, 400, "Current Account", 22, 'fill="#14532d"')}
    ${t(1000, 470, "For " + holder, 26, 'font-weight="bold" fill="#0f172a"')}
    ${t(1000, 540, "Authorised Signatory", 20, 'fill="#14532d"')}
    ${t(260, 640, `⑈${account.slice(-6)}⑈ ${ifsc}⑆ ${account}⑈ 29`, 30, 'fill="#0f172a"', "Courier")}
    <g transform="rotate(-14 750 330)">
      <rect x="430" y="270" width="640" height="110" fill="none" stroke="#dc2626" stroke-width="7" opacity="0.8"/>
      ${t(750, 352, "CANCELLED", 82, 'font-weight="bold" fill="#dc2626" text-anchor="middle" opacity="0.8"')}
    </g>
  </svg>`;
}

/** Turns a clean SVG into something that looks like a phone photo of paper. */
async function scanFromSvg(svg, { rotate = 1.4, blur = 0.9, darken = 0.93, noise = 22, crop = null, quality = 72 } = {}) {
  let img = sharp(Buffer.from(svg)).flatten({ background: "#ffffff" });
  const meta = await sharp(Buffer.from(svg)).metadata();
  const width = meta.width;
  const height = meta.height;

  // Noise layer: random grey speckle, multiplied onto the page.
  const noiseRaw = Buffer.alloc(width * height);
  for (let i = 0; i < noiseRaw.length; i++) noiseRaw[i] = 255 - Math.floor(Math.random() * noise);
  const noisePng = await sharp(noiseRaw, { raw: { width, height, channels: 1 } }).toColourspace("srgb").png().toBuffer();

  let buf = await img.composite([{ input: noisePng, blend: "multiply" }]).png().toBuffer();
  buf = await sharp(buf)
    .rotate(rotate, { background: "#d6d3cc" }) // paper on a desk
    .blur(blur)
    .modulate({ brightness: darken, saturation: 0.85 })
    .tint({ r: 250, g: 245, b: 232 }) // warm indoor light
    .png()
    .toBuffer();
  if (crop) {
    const m = await sharp(buf).metadata();
    buf = await sharp(buf)
      .extract({ left: 0, top: 0, width: Math.floor(m.width * crop.w), height: Math.floor(m.height * crop.h) })
      .png()
      .toBuffer();
  }
  return sharp(buf).jpeg({ quality }).toBuffer();
}

/** Wraps a JPG in a single-page PDF (a "scanned PDF" with no text layer). */
function jpgToPdf(jpg, file) {
  return new Promise(async (resolve) => {
    const meta = await sharp(jpg).metadata();
    const doc = new PDFDocument({ size: [meta.width * 0.48, meta.height * 0.48], margin: 0 });
    const out = fs.createWriteStream(file);
    doc.pipe(out);
    doc.image(jpg, 0, 0, { width: meta.width * 0.48 });
    doc.end();
    out.on("finish", resolve);
  });
}

// ---------------------------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------------------------

function caseDir(name) {
  const dir = path.join(ROOT, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function writeCase(name, data) {
  fs.writeFileSync(path.join(caseDir(name), "form.json"), JSON.stringify(data, null, 2) + "\n");
}

async function main() {
  // 1. happy_path ------------------------------------------------------------------------------
  {
    const dir = caseDir("happy_path");
    const cert = gstCertificate({
      legalName: "ACME PRIVATE LIMITED",
      gstin: "27AAPCA1234B1Z5",
      address: "Plot 14, MIDC Andheri East, Mumbai, Maharashtra 400093",
      date: "12/04/2021",
    });
    const scan = await scanFromSvg(renderSvg(cert), { rotate: 1.6, blur: 0.8 });
    fs.writeFileSync(path.join(dir, "tax_certificate_scan.jpg"), scan);
    await jpgToPdf(scan, path.join(dir, "tax_certificate_scan.pdf"));
    await renderPdf(
      bankLetter({
        bank: "Harbourline Bank Ltd",
        branch: "Andheri East Branch, Mumbai",
        holder: "ACME PVT LTD - OPERATIONS",
        account: "91820012345678",
        ifsc: "HRBL0001234",
        country: "India",
        date: "03 November 2026",
      }),
      path.join(dir, "bank_letter.pdf"),
    );
    writeCase("happy_path", {
      title: "Happy path",
      description:
        "Indian vendor with a valid GSTIN. The scanned tax certificate says 'ACME PRIVATE LIMITED' while the form says 'Acme Pvt Ltd' (matches after legal-suffix normalisation). The bank account is named 'ACME PVT LTD - OPERATIONS', a near-match that is soft-flagged.",
      expected_status: "approved",
      form: {
        company_name: "Acme Pvt Ltd",
        country: "India",
        tax_id: "27AAPCA1234B1Z5",
        contact_email: "accounts@acme.example",
        bank_name: "Harbourline Bank Ltd",
        bank_account_holder: "Acme Pvt Ltd",
        bank_account_number: "91820012345678",
      },
      files: { tax_certificate: "tax_certificate_scan.jpg", bank_proof: "bank_letter.pdf" },
    });
  }

  // 2. wrong_document --------------------------------------------------------------------------
  {
    const dir = caseDir("wrong_document");
    await renderPdf(
      invoice({ seller: "BRIGHTLINE COMPONENTS PVT LTD", buyer: "Orion Retail Pvt Ltd, Bengaluru", number: "BLC/2026/0917", date: "18 October 2026" }),
      path.join(dir, "invoice.pdf"),
    );
    await renderPdf(
      bankLetter({
        bank: "Harbourline Bank Ltd",
        branch: "Peenya Branch, Bengaluru",
        holder: "BRIGHTLINE COMPONENTS PVT LTD",
        account: "60224455667788",
        ifsc: "HRBL0005678",
        country: "India",
        date: "21 October 2026",
      }),
      path.join(dir, "bank_letter.pdf"),
    );
    writeCase("wrong_document", {
      title: "Wrong document",
      description: "The vendor uploaded an INVOICE in the tax certificate slot. Expect pending, with the email naming the document received vs needed.",
      expected_status: "pending",
      form: {
        company_name: "Brightline Components Pvt Ltd",
        country: "India",
        tax_id: "29AAHCB4321L1Z8",
        contact_email: "finance@brightline.example",
        bank_name: "Harbourline Bank Ltd",
        bank_account_holder: "Brightline Components Pvt Ltd",
        bank_account_number: "60224455667788",
      },
      files: { tax_certificate: "invoice.pdf", bank_proof: "bank_letter.pdf" },
    });
  }

  // 3. poor_scan -------------------------------------------------------------------------------
  {
    const dir = caseDir("poor_scan");
    await renderPdf(
      ukVatCertificate({ legalName: "CRESCENT FOODS LTD", vat: "GB987654321", address: "22 Wharf Road, Bristol BS1 4RN, United Kingdom", date: "1 March 2022" }),
      path.join(dir, "vat_certificate.pdf"),
    );
    const letter = bankLetter({
      bank: "Albion Commercial Bank plc",
      branch: "Bristol Harbourside",
      holder: "CRESCENT FOODS LTD",
      account: "31926457",
      ifsc: "20-45-77",
      country: "United Kingdom",
      date: "2 November 2026",
    });
    const awful = await scanFromSvg(renderSvg(letter), { rotate: 7, blur: 11, darken: 0.42, noise: 120, crop: { w: 0.62, h: 0.55 }, quality: 25 });
    fs.writeFileSync(path.join(dir, "bank_proof_blurry.jpg"), awful);
    writeCase("poor_scan", {
      title: "Poor scan",
      description: "UK vendor whose bank proof is a heavily blurred, dark, cropped phone photo. Expect low confidence -> pending, asking for a clearer copy.",
      expected_status: "pending",
      form: {
        company_name: "Crescent Foods Ltd",
        country: "United Kingdom",
        tax_id: "GB987654321",
        contact_email: "ap@crescentfoods.example",
        bank_name: "Albion Commercial Bank plc",
        bank_account_holder: "Crescent Foods Ltd",
        bank_account_number: "31926457",
      },
      files: { tax_certificate: "vat_certificate.pdf", bank_proof: "bank_proof_blurry.jpg" },
    });
  }

  // 4. bank_collision --------------------------------------------------------------------------
  {
    const dir = caseDir("bank_collision");
    await renderPdf(
      gstCertificate({ legalName: "ZENITH TRADERS PRIVATE LIMITED", gstin: "07AABCZ7788Q1Z3", address: "B-41, Okhla Industrial Area Phase II, New Delhi 110020", date: "05/08/2023" }),
      path.join(dir, "tax_certificate.pdf"),
    );
    const cheque = chequeSvg({
      bank: "Harbourline Bank Ltd",
      branch: "Okhla Branch, New Delhi",
      holder: "ZENITH TRADERS PVT LTD",
      account: "50100234567890",
      ifsc: "HRBL0002468",
    });
    const chequeJpg = await scanFromSvg(cheque, { rotate: -1.2, blur: 0.6, darken: 0.96, noise: 18 });
    fs.writeFileSync(path.join(dir, "cancelled_cheque.jpg"), chequeJpg);
    writeCase("bank_collision", {
      title: "Bank account collision",
      description:
        "New vendor 'Zenith Traders' submits bank account 50100234567890, which already belongs to existing vendor 'Northwind Supplies'. Expect REJECTED (payment-fraud risk).",
      expected_status: "rejected",
      form: {
        company_name: "Zenith Traders Pvt Ltd",
        country: "India",
        tax_id: "07AABCZ7788Q1Z3",
        contact_email: "owner@zenith-traders.example",
        bank_name: "Harbourline Bank Ltd",
        bank_account_holder: "Zenith Traders Pvt Ltd",
        bank_account_number: "50100234567890",
      },
      files: { tax_certificate: "tax_certificate.pdf", bank_proof: "cancelled_cheque.jpg" },
    });
  }

  // 5. resubmission (v1 pending) + resubmission_fixed (v2 approved) -----------------------------
  {
    const certSpec = gstCertificate({ legalName: "ORBIT ANALYTICS PRIVATE LIMITED", gstin: "27AAFCO5566R1Z9", address: "Level 6, Baner Road, Pune, Maharashtra 411045", date: "20/01/2024" });
    const bankSpec = bankLetter({
      bank: "Harbourline Bank Ltd",
      branch: "Baner Branch, Pune",
      holder: "ORBIT ANALYTICS PRIVATE LIMITED",
      account: "33445566778899",
      ifsc: "HRBL0003344",
      country: "India",
      date: "28 October 2026",
    });
    for (const name of ["resubmission", "resubmission_fixed"]) {
      const dir = caseDir(name);
      await renderPdf(certSpec, path.join(dir, "tax_certificate.pdf"));
      await renderPdf(bankSpec, path.join(dir, "bank_letter.pdf"));
    }
    const form = {
      company_name: "Orbit Analytics Pvt Ltd",
      country: "India",
      contact_email: "vendors@orbitanalytics.example",
      bank_name: "Harbourline Bank Ltd",
      bank_account_holder: "Orbit Analytics Private Limited",
      bank_account_number: "33445566778899",
    };
    writeCase("resubmission", {
      title: "Resubmission (first attempt)",
      description: "The GSTIN on the form is missing its last character (14 instead of 15). Expect pending.",
      expected_status: "pending",
      form: { ...form, tax_id: "27AAFCO5566R1Z" },
      files: { tax_certificate: "tax_certificate.pdf", bank_proof: "bank_letter.pdf" },
    });
    writeCase("resubmission_fixed", {
      title: "Resubmission (corrected)",
      description: "The same vendor resubmits with the corrected GSTIN, linked to the previous submission. Expect approved, with a diff showing the resolved reasons.",
      expected_status: "approved",
      parent_sample: "resubmission",
      form: { ...form, tax_id: "27AAFCO5566R1Z9" },
      files: { tax_certificate: "tax_certificate.pdf", bank_proof: "bank_letter.pdf" },
    });
  }

  // Bulk CSV example (data-only checks, max 5 rows).
  fs.writeFileSync(
    path.join(ROOT, "bulk_example.csv"),
    [
      "company_name,country,tax_id,contact_email,bank_name,bank_account_holder,bank_account_number",
      "Kestrel Instruments Inc,United States,47-1234567,ap@kestrel.example,First Prairie Bank,Kestrel Instruments Inc,4410022233",
      "Lindenhof Logistik GmbH,Germany,DE29912345,finance@lindenhof.example,Rheinische Kreditbank,Lindenhof Logistik GmbH,DE44500105175407324931",
      "Copperleaf Studio Ltd,United Kingdom,GB246813579,hello@copperleaf.example,Albion Commercial Bank plc,Copperleaf Studio Ltd,55667788",
      "Quickfix Trading,India,27AAACN1234F1Z5,qf@quickfix.example,Harbourline Bank Ltd,Northwind Supplies Pvt Ltd,50100234567890",
    ].join("\n") + "\n",
  );

  console.log("Samples written to", ROOT);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
