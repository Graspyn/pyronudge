import type { ContributeStatus, LibrarySettings } from '@fx/shared';
import { api } from '../api';

/**
 * The one sharing switch: sharing with the asset library and helping improve the tool go on and off together.
 * Switching it on accepts the library's terms and the CC0 dedication shown next to it. Without an upload endpoint the
 * answer is kept and nothing is sent until one is set.
 */
export async function setSharing(on: boolean): Promise<{ library: LibrarySettings; contribute: ContributeStatus }> {
  const library = await api.setLibrarySettings(on ? { contribute: true, acceptTerms: true } : { contribute: false });
  const contribute = await api.setContribute(on ? { consent: true, cc0: true } : { consent: false });
  return { library, contribute };
}

/** Whether the switch shows on: either half is on (an older install may have switched only one). */
export const sharingOn = (l: LibrarySettings | undefined, c: ContributeStatus | undefined) =>
  Boolean(l?.contribute || (c?.consent === 'yes' && c.cc0));
