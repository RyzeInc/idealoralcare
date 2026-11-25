// @vitest-environment node
import { expect, test } from "vitest";
import { writeFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { generateEssentialsPdfs } from "../generate-essentials-pdf";

test("renders the AssureVantage Rx packet without the Balance for Life appendix", async () => {
  const result = await generateEssentialsPdfs({
    memberName: "Sample Member", memberFirstName: "Sample", memberEmail: "sample@example.com",
    essentialsMemberNumber: "100000001", essentialsGroupNumber: "123456",
    planName: "AssureVantage Rx — Household", effectiveDate: "Jan 1, 2027", program: "rx",
  });
  const packet = await PDFDocument.load(Buffer.from(result.pdf, "base64"));
  // Welcome, programs, card title, card front, card back — no appended BFL letter.
  expect(packet.getPageCount()).toBe(5);
  expect(packet.getTitle()).toBe("AssureVantage Rx Member Welcome Packet");
  expect(packet.getAuthor()).toBe("AssureVantage Rx");
  const agreement = await PDFDocument.load(Buffer.from(result.agreementPdf, "base64"));
  expect(agreement.getPageCount()).toBeGreaterThan(0);
  // Synthetic artifact for review; no member data is used.
  writeFileSync(`${process.env.RX_PACKET_OUT ?? "/tmp"}/assurevantage-rx-sample.pdf`, Buffer.from(result.pdf, "base64"));
}, 20000);
