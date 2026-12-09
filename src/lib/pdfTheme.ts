/** The Salt and pepper palette for printed documents (RGB for jsPDF). Printed pages stay black on white, the way
 *  letters and bills are expected to be; the greys only shade table headings and a watermark. */
export const PDF = {
  /** body text and rules: pepper #2B2B2B */
  ink: [43, 43, 43] as const,
  /** table heading band: light grey #D4D4D4 */
  band: [212, 212, 212] as const,
  /** watermark and quiet text: mid grey #B3B3B3 */
  quiet: [179, 179, 179] as const,
  paper: [255, 255, 255] as const,
}
