import { useTranslation } from "react-i18next";
import { useData } from "../data";
import { navigate } from "../lib/router";
import { useUi } from "../ui";

export function useSignOut() {
  const { t } = useTranslation();
  const { logout } = useData();
  const { confirm } = useUi();
  return async () => {
    if (
      await confirm({
        title: t("me.signOutTitle"),
        text: t("me.signOutText"),
        yes: t("me.signOut"),
      })
    ) {
      await logout();
      navigate("/", true);
    }
  };
}
