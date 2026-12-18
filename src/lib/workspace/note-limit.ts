/**
 * How many characters of `pasted` a text area with `maxLength` drops when it is pasted over the field's
 * selection (the browser cuts it silently). Line breaks count once, as the text area stores them.
 */
export function charactersCutOnPaste(
  field: { value: string; selectionStart: number; selectionEnd: number },
  pasted: string,
  maxLength: number,
): number {
  const kept = field.value.length - Math.abs(field.selectionEnd - field.selectionStart);
  const length = pasted.replace(/\r\n?/g, "\n").length;
  return Math.max(0, kept + length - maxLength);
}
