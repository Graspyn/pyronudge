import { Link } from 'react-router';
import { Shell } from '../components/Shell';
import ui from '../components/ui.module.css';

export function NotFoundPage({ what = 'page' }: { what?: string }) {
  return (
    <Shell crumbs={[{ label: 'Projects', to: '/' }]}>
      <div className={ui.empty}>
        <p>This {what} does not exist or was removed.</p>
        <Link to="/" className={ui.button}>
          Back to projects
        </Link>
      </div>
    </Shell>
  );
}
