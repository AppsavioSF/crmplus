# Customer documents (Phase 7): what changed and what needs your sign-off

Printed documents (Brokerage Bill, Sales Confirmation letters, quotations, freight invoice) are jsPDF drawings in Helvetica, black on white with a few greys. That already matches Salt and pepper, so the colours were not turned into screen colours.

## Done
- `src/lib/pdfTheme.ts`: pepper `#2B2B2B` for text, `#D4D4D4` for table heading bands, `#B3B3B3` for the watermark.
- The Brokerage Bill (`src/lib/commissionInvoicePdf.ts`) uses those values. Wording, numbers, layout and terms are unchanged.

## Not changed (needs your decision)
Sales Confirmation letters (`scLetterPdf.ts`), the quotation (`LeadQuotation.tsx`) and the freight invoice (`FreightInvoice.tsx`) carry legal wording and layouts people print and sign. Restyling them (a shared header block, a fixed type scale, an optional logo area, consistent table bands) should be agreed on a sample first. Proposal: one shared header (business unit name, PAN, address on the right), a heading band in `#D4D4D4`, 9 pt body, 8 pt table text, amounts right-aligned, a footer with page numbers. Say yes and send a sample of each current PDF you want matched, and it can be applied to all four.

How to check the Brokerage Bill: Commission Invoices > an invoice > Preview, in the local copy or on Testing.
