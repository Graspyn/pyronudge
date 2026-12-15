import css from './MiddleText.module.css';

/** Characters kept at the end: a file's ending ("-final-v12.png") stays readable when the middle is cut. */
const KEEP = 12;

/** A line of text that is cut with an ellipsis in the middle, so the ending stays readable. */
export function MiddleText({ text, className = '' }: { text: string; className?: string }) {
  const cut = Math.max(1, text.length - KEEP);
  return (
    <span className={`${css.mid} ${className}`} title={text}>
      <span className={css.head}>{text.slice(0, cut)}</span>
      <span className={css.tail}>{text.slice(cut)}</span>
    </span>
  );
}
