import type { PurchasedItem, RecentSessionDetail } from "@pantry/shared";
import { ArrowLeftIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";

import Loader from "@/components/loader";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { isApiError } from "@/lib/trpc";
import { groupByCategory, useFormatMeasure } from "../../list-items/format";
import SessionCaption from "./session-caption";
import { useSessionPurchases } from "./use-recent-sessions";

/** What one session bought, read-only. */
export default function SessionDetailPage() {
  const { t } = useTranslation();
  const { sessionId = "" } = useParams<{ sessionId: string }>();

  return (
    <div className="flex flex-col gap-4">
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        nativeButton={false}
        render={<Link to="/shopping" />}
      >
        <ArrowLeftIcon data-icon="inline-start" />
        {t("feature.shopping.history.title")}
      </Button>
      <Detail key={sessionId} sessionId={sessionId} />
    </div>
  );
}

function Detail({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation();
  const detail = useSessionPurchases(sessionId);

  // Refused by the server: not shown, even if an older copy is at hand.
  if (isApiError(detail.error) && detail.error.data?.code === "NOT_FOUND") {
    return (
      <Message
        title={t("feature.shopping.history.notFoundTitle")}
        description={t("feature.shopping.history.notFound")}
      />
    );
  }
  if (detail.data) return <Purchases session={detail.data} />;
  if (detail.fetchStatus === "fetching") return <Loader />;
  return (
    <Message
      title={t("feature.shopping.history.loadFailedTitle")}
      description={t("feature.shopping.history.loadFailed")}
    />
  );
}

const Message = ({
  title,
  description,
}: {
  title: string;
  description: string;
}) => (
  <Empty>
    <EmptyHeader>
      <EmptyTitle>{title}</EmptyTitle>
      <EmptyDescription>{description}</EmptyDescription>
    </EmptyHeader>
  </Empty>
);

const purchaseCategory = (item: PurchasedItem) => item.categoryCode;

function Purchases({ session }: { session: RecentSessionDetail }) {
  const { t } = useTranslation();
  const formatMeasure = useFormatMeasure();

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-lg font-medium">{session.listName}</h1>
        <SessionCaption session={session} />
      </div>
      {groupByCategory(session.items, purchaseCategory).map((group) => (
        <section
          key={group.code}
          aria-labelledby={`purchases-category-${group.code}`}
        >
          <h2
            id={`purchases-category-${group.code}`}
            className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground"
          >
            {t(`category.${group.code}`)}
          </h2>
          <ul className="divide-y border-y">
            {group.items.map((item) => (
              <li key={item.id} className="flex flex-col py-2">
                <span className="flex max-w-full items-center gap-1.5">
                  <span className="truncate">{item.name}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {formatMeasure(item.quantity, item.unitCode)}
                  </span>
                </span>
                {item.note && (
                  <span className="text-xs text-muted-foreground">
                    {item.note}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
