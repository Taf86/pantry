import type { ShoppingSession } from "@pantry/shared";
import { useTranslation } from "react-i18next";

import { useSeen } from "./use-shopping";

/** "Marco is shopping · seen 3 minutes ago". */
export default function ShopperStatus({
  session,
  className,
}: {
  session: ShoppingSession;
  className?: string;
}) {
  const { t } = useTranslation();
  const seen = useSeen(session);
  return (
    <span className={className}>
      {t("feature.shopping.heldBy", { name: session.userDisplayName, seen })}
    </span>
  );
}
