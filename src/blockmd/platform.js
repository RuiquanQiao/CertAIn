/** What the editor needs from the app around it. A note has no folder of its own,
 *  so pictures and media are shown from the web only. */
import { openExternal as open } from '@/lib/openExternal';

export const imageUrl = async (src) => {
  if (!/^(https?:|data:image\/|blob:)/i.test(src ?? '')) throw new Error('not reachable');
  return src;
};
export const openExternal = open;
