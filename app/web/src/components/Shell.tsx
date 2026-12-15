import type { MouseEvent, ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api';
import { GearIcon, LogoMark } from '../icons';
import { PRODUCT_NAME, USER_GUIDE_URL } from '../product';
import { RowMenu, type MenuItem } from './Menu';
import { useShortcutsSheet } from './Shortcuts';
import css from './Shell.module.css';

export type Crumb = { label: string; to?: string };

/**
 * The top bar (product name and breadcrumb; a page may add its own controls on the right; the update note and the
 * Help menu sit at the far right) and the page below it.
 * `onLeave` sees every click on a link in the bar, so a page with unsaved changes can ask first.
 * `helpItems` go on top of the Help menu (the studio's "Take the tour").
 */
export function Shell({
  crumbs,
  children,
  barExtra,
  onLeave,
  helpItems = [],
}: {
  crumbs: Crumb[];
  children: ReactNode;
  barExtra?: ReactNode;
  onLeave?: (e: MouseEvent<HTMLAnchorElement>, to: string) => void;
  helpItems?: MenuItem[];
}) {
  const shortcuts = useShortcutsSheet();
  // asked once per page load; the server asks GitHub at most twice a day and is quiet offline
  const version = useQuery({ queryKey: ['app-version'], queryFn: api.appVersion, staleTime: Infinity, retry: false });
  const v = version.data;
  return (
    <>
      <div className={css.app}>
        <header className={css.bar}>
          <Link to="/" className={css.brand} onClick={onLeave && ((e) => onLeave(e, '/'))}>
            <LogoMark />
            <span>{PRODUCT_NAME}</span>
          </Link>
          {crumbs.length > 0 && (
            <nav aria-label="Location" className={css.crumbs}>
              <ol>
                {crumbs.map((c, i) => (
                  <li key={i}>
                    {c.to && i < crumbs.length - 1 ? (
                      <Link to={c.to} onClick={onLeave && ((e) => onLeave(e, c.to!))}>
                        {c.label}
                      </Link>
                    ) : (
                      <span aria-current="page">{c.label}</span>
                    )}
                  </li>
                ))}
              </ol>
            </nav>
          )}
          {barExtra}
          <div className={css.right}>
            {v?.updateAvailable && (
              <a className={css.update} href={v.releaseUrl} target="_blank" rel="noreferrer" data-testid="update-note"
                title={`You have ${v.version}. Open the release page for what is new and how to update.`}>
                Update {v.latest} available
              </a>
            )}
            <Link
              to="/settings"
              className={css.settingsLink}
              aria-label="Settings"
              title="Settings: keys, MCP connection, privacy"
              data-testid="settings-link"
              onClick={onLeave && ((e) => onLeave(e, '/settings'))}
            >
              <GearIcon />
            </Link>
            <RowMenu
              label="Help"
              testId="help-menu"
              trigger={<span className={css.helpMark} aria-hidden>?</span>}
              items={[
                ...helpItems,
                { label: 'Keyboard shortcuts  (?)', onSelect: shortcuts.open },
                { label: 'User guide', onSelect: () => window.open(USER_GUIDE_URL, '_blank', 'noreferrer') },
              ]}
            />
          </div>
        </header>
        <main className={css.main}>{children}</main>
      </div>
      <div className={css.small} role="note">
        <LogoMark size={24} />
        <strong>{PRODUCT_NAME} needs a larger screen.</strong>
        <span>Open it in a browser window at least 900 px wide.</span>
      </div>
    </>
  );
}
