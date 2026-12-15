import { CONTRIB_TEXT } from '@fx/shared';
import css from './contribute.module.css';

/** What is sent and what never is (spec 94c), in the words docs/privacy.md uses too. */
export function PrivacyNotice() {
  return (
    <div className={css.notice} data-testid="privacy-notice">
      <section className={css.yes}>
        <h3>What is sent, after you say yes</h3>
        <ul>
          {CONTRIB_TEXT.collects.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>
      <section className={css.no}>
        <h3>What is never sent</h3>
        <ul>
          {CONTRIB_TEXT.never.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
