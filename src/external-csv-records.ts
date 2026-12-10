/** A streaming producer finishes each record with a line ending outside quoted fields. */
export function completeExternalCsvRecords(source: string) {
  let quoted = false;
  let end = 0;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') index++;
      else quoted = !quoted;
    } else if (!quoted && (character === '\n' || character === '\r')) {
      end = index + 1;
    }
  }
  return { text: source.slice(0, end), incomplete: end < source.length };
}
