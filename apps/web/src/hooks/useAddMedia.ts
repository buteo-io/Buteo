import { useTranslation } from "react-i18next";
import { Media } from "../api";
import { pickFiles } from "../lib/files";
import { errorMessage } from "../lib/format";
import { useUi } from "../ui";

/** Uploads picked files one by one to a Place or an Overnight spot. */
export function useAddMedia(
  upload: (file: File) => Promise<Media>,
  after: (added: Media[]) => void,
) {
  const { t } = useTranslation();
  const { toast, fail } = useUi();
  return async () => {
    const files = await pickFiles("image/*,video/*", true);
    const added: Media[] = [];
    for (const [i, f] of files.entries()) {
      toast(t("media.uploading", { n: i + 1, m: files.length }));
      try {
        added.push(await upload(f));
      } catch (e: unknown) {
        fail(`${f.name}: ${errorMessage(e)}`);
      }
    }
    if (added.length) {
      after(added);
      toast(t("media.added", { count: added.length }));
    }
  };
}
