import type { RecentSession } from "@pantry/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { formatDateTime } from "@/lib/dates";
import { meId } from "@/lib/shopping-cache";

/** When it ended, who bought, how many: "28 dic 2026, 18:40 · Tu · 3 prodotti". */
export default function SessionCaption({
  session,
}: {
  session: RecentSession;
}) {
  const { t, i18n } = useTranslation();
  const me = meId(useQueryClient());
  return (
    <span className="text-xs text-muted-foreground">
      {[
        formatDateTime(session.endedAt, i18n.language),
        session.userId === me
          ? t("feature.shopping.history.you")
          : session.userDisplayName,
        t("feature.shopping.history.items", { count: session.itemCount }),
      ].join(" · ")}
    </span>
  );
}
