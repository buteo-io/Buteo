import { useTranslation } from "react-i18next";
import { api, ShareLink } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";

export function useDeleteLink() {
  const { t } = useTranslation();
  const { shareLinks } = useData();
  const { confirm, toast, fail } = useUi();
  return async (l: ShareLink) => {
    if (
      !(await confirm({
        title: t("share.deleteTitle", { name: l.name }),
        text: t("share.deleteText"),
        yes: t("share.delete"),
        danger: true,
      }))
    )
      return false;
    try {
      await api.deleteShareLink(l.id);
      await shareLinks.reload();
      toast(t("share.deleted"));
      return true;
    } catch (e: unknown) {
      fail(e);
      return false;
    }
  };
}
