import { CloudIcon, CloudOffIcon, RefreshCwIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useSyncState } from "./use-shopping";

/** Online, syncing, or offline with the changes waiting (spec §7). */
export default function SyncStatus() {
  const { t } = useTranslation();
  const state = useSyncState();

  const [Icon, text] =
    state.kind === "offline"
      ? [
          CloudOffIcon,
          state.pending > 0
            ? t("feature.sync.pending", { count: state.pending })
            : t("feature.sync.offline"),
        ]
      : state.kind === "syncing"
        ? [RefreshCwIcon, t("feature.sync.syncing")]
        : [CloudIcon, t("feature.sync.online")];

  return (
    <span
      role="status"
      className="flex items-center gap-1.5 text-xs text-muted-foreground"
    >
      <Icon className="size-3.5" aria-hidden />
      {text}
    </span>
  );
}
