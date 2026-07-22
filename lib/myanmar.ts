import isZawgyi from "is-zawgyi";
import Rabbit from "rabbit-node";

/**
 * Burmese text hygiene applied to every segment a provider returns:
 * NFC normalization, whitespace collapse, and Zawgyi→Unicode conversion
 * when the text is detected as Zawgyi-encoded.
 *
 * Detection uses `is-zawgyi`; conversion uses Rabbit (`rabbit-node`).
 * (Google's `myanmar-tools` npm package ships unbuilt source and cannot be
 * required, so it is not used here.)
 */
export function normalizeMyanmarText(input: string): string {
  let text = input.normalize("NFC").replace(/\s+/g, " ").trim();
  if (text && isZawgyi(text)) {
    text = Rabbit.zg2uni(text);
  }
  return text;
}

/** Manual conversion for the segment editor's Zawgyi↔Unicode toggle. */
export function convertMyanmar(text: string, direction: "zg2uni" | "uni2zg"): string {
  return direction === "zg2uni" ? Rabbit.zg2uni(text) : Rabbit.uni2zg(text);
}
