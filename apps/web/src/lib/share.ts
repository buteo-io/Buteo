// Share link URL and the wizard's hand-over to the "new link" screen.
import type { ShareLinkBody } from "../api";

export const shareUrl = (token: string) =>
  `${window.location.origin}/share/${token}`;

// shortcut: the wizard hands its answers over in memory, so a reload of the
// "new link" screen starts from defaults; move into the URL if that bites.
let draft: Partial<ShareLinkBody> | null = null;
export function setShareDraft(d: Partial<ShareLinkBody>) {
  draft = d;
}
/** The wizard's answers, once: the next read starts from defaults. */
export function takeShareDraft() {
  const d = draft;
  draft = null;
  return d;
}
