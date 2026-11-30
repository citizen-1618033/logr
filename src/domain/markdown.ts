/**
 * Flattens a markdown source into a single line of inline markdown: the
 * block markers go, the inline formatting stays.
 *
 * A task card is two lines tall and cuts whatever does not fit, and a line
 * clamp only cuts a flow of inline text — a stack of blocks slips past it.
 * So a card renders the description flattened, and the full source is what the
 * dialog previews and what is stored.
 */
export function flattenMarkdown(source: string): string {
  return source
    .replace(/```[^\n]*\n?/g, "")
    // A table row becomes its cells; the "| - | - |" separator is not content.
    .replace(/^\s*\|.*$/gm, (row) => {
      const cells = row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
      if (cells.every((cell) => /^[:\-\s]*$/.test(cell))) return "";
      return `${cells.map((cell) => cell.trim()).join(" ")} `;
    })
    .replace(/^\s*#{1,6}\s+(.*)$/gm, "**$1**")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}
