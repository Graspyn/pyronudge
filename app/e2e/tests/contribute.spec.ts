import { expect, test } from './fixtures';

// spec 94c: this e2e run sets no upload endpoint (CONTRIBUTE_ENDPOINT), which is how every install starts
test('one sharing switch: it goes on without an upload endpoint, nothing is sent, and the details stay hidden', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  // no first-run question: there is nowhere to send to
  await expect(page.getByTestId('consent-step')).toHaveCount(0);

  await page.goto('/settings');
  const section = page.getByTestId('contribute-section');
  const sw = section.getByTestId('contribute-switch');
  await expect(sw).not.toBeChecked();
  await expect(section.getByTestId('contribute-state')).toHaveText('Off');
  // one section, one switch: the old library section is gone
  await expect(page.getByTestId('library-section')).toHaveCount(0);
  await expect(page.getByTestId('library-contribute')).toHaveCount(0);
  // nothing shared or sent yet: no counters, savings, install id or Delete my data
  await expect(section.getByTestId('library-counts')).toHaveCount(0);
  await expect(section.getByTestId('library-savings')).toHaveCount(0);
  await expect(section.getByTestId('contribute-install-id')).toHaveCount(0);
  await expect(section.getByTestId('contribute-delete')).toHaveCount(0);
  // what is sent and what never is, in the app's words, one click away
  await section.getByTestId('sharing-details-toggle').click();
  await expect(section.getByTestId('privacy-notice')).toContainText('What is never sent');
  await expect(section.getByTestId('privacy-notice')).toContainText('Pictures, videos, sounds or files you uploaded.');
  await expect(section.getByTestId('library-terms')).toBeVisible();

  // on without an endpoint: kept, and it says data collection is not enabled yet
  await sw.click();
  await expect(sw).toBeChecked();
  await expect(section.getByTestId('contribute-state')).toHaveText('On: data collection is not enabled yet');
  await expect(section.getByTestId('contribute-no-endpoint')).toBeVisible();
  await page.reload();
  await expect(sw).toBeChecked();

  // Delete my data: off again
  await section.getByTestId('contribute-delete').click();
  await section.getByTestId('contribute-delete-confirm').click();
  await expect(sw).not.toBeChecked();
  await expect(section.getByRole('status')).toContainText('Data collection is not enabled yet');

  // the knowledge pack has no trusted key yet and none was applied: its section is not shown
  await expect(page.getByTestId('knowledge-section')).toHaveCount(0);
});
