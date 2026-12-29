import {
  can,
  MAX_LISTS_PER_CLAIM,
  Permission,
  type ClaimResult,
  type ListItem,
  type ListSummary,
  type ShoppingSession,
} from "@pantry/shared";
import { useQueries } from "@tanstack/react-query";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisVerticalIcon,
  PlusIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import Loader from "@/components/loader";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { useIsOnline } from "@/hooks/use-is-online";
import { itemName, sortItems } from "@/lib/cache";
import AddItemsForm from "../list-items/add-items-form";
import EditItemDialog from "../list-items/edit-item-dialog";
import { groupByCategory, itemCategory } from "../list-items/format";
import ListSelect from "../list-items/list-select";
import { listItemsQuery } from "../lists/common/use-lists";
import ClaimDialog from "./claim-dialog";
import EndDialog from "./end-dialog";
import EndTripButton from "./end-trip-button";
import { claimableLists } from "./shoppable";
import ShoppingItemRow from "./shopping-item-row";
import SyncStatus from "./sync-status";

/**
 * S3: the lists taken on, merged in aisle order (spec §8: no dedup, each row
 * says its list). Works offline on what the claim left on the device.
 */
export default function ShoppingTrip({
  sessions,
  lists,
  me,
  onClaimed,
}: {
  sessions: readonly ShoppingSession[];
  lists: readonly ListSummary[];
  me: string | null;
  onClaimed: (results: ClaimResult[]) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const online = useIsOnline();

  const summaryOf = useMemo(
    () => new Map(lists.map((list) => [list.id, list])),
    [lists],
  );
  const names = useMemo(
    () =>
      new Map(
        sessions.map((s) => [s.listId, summaryOf.get(s.listId)?.name ?? ""]),
      ),
    [sessions, summaryOf],
  );
  const sessionOf = new Map(sessions.map((s) => [s.listId, s]));
  const several = sessions.length > 1;

  const queries = useQueries({
    queries: sessions.map((session) => listItemsQuery(session.listId)),
  });
  const loading = queries.some((query) => query.isPending);
  const itemsByList = new Map<string, readonly ListItem[]>(
    sessions.map((session, at) => [session.listId, queries[at]?.data ?? []]),
  );
  const all = sortItems([...itemsByList.values()].flat());
  const toBuy = all.filter((item) => item.checkedAt === null);
  const cart = all.filter((item) => item.checkedAt !== null);
  const groups = groupByCategory(toBuy, itemCategory);

  const writable = sessions
    .map((s) => summaryOf.get(s.listId))
    .filter(
      (list): list is ListSummary =>
        !!list && can(list.permissions, Permission.Write),
    );
  const [target, setTarget] = useState<string | null>(null);
  const addTo =
    writable.find((list) => list.id === target) ?? writable[0] ?? null;
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = addTo
    ? itemsByList.get(addTo.id)?.find((item) => item.id === editingId)
    : undefined;

  const [cartOpen, setCartOpen] = useState(true);
  const [ending, setEnding] = useState<ShoppingSession | null>(null);
  const [adding, setAdding] = useState(false);
  // The trip is over: on to what was bought.
  const leave = () => void navigate("/shopping", { replace: true });

  const taken = new Set(sessions.map((s) => s.listId));
  const addable = claimableLists(lists, me, taken);
  const room = MAX_LISTS_PER_CLAIM - sessions.length;

  return (
    <div className="flex flex-col gap-4 pb-28">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-heading mr-auto text-lg font-medium">
          {t("feature.shopping.tripTitle")}
        </h1>
        <Button
          variant="outline"
          size="sm"
          disabled={!online || room <= 0}
          onClick={() => setAdding(true)}
        >
          <PlusIcon data-icon="inline-start" />
          {t("feature.shopping.addList")}
        </Button>
      </div>

      <ul className="flex flex-wrap gap-2">
        {sessions.map((session) => {
          const name = names.get(session.listId) ?? "";
          const summary = summaryOf.get(session.listId);
          return (
            <li
              key={session.id}
              className="flex items-center border bg-card pl-2.5 text-sm"
            >
              <span className="max-w-40 truncate">{name}</span>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("feature.shopping.listMenu", { name })}
                      title={t("feature.shopping.listMenu", { name })}
                    />
                  }
                >
                  <EllipsisVerticalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {summary && can(summary.permissions, Permission.Write) && (
                    <DropdownMenuItem
                      onClick={() =>
                        void navigate(`/list-items/${session.listId}`)
                      }
                    >
                      {t("feature.shopping.openList")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => setEnding(session)}>
                    {t("feature.shopping.endThis")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
      </ul>

      {addTo && (
        <div className="flex flex-col gap-3">
          {writable.length > 1 && (
            <ListSelect
              id="shopping-add-to"
              label={t("feature.shopping.addTo")}
              lists={writable}
              value={addTo.id}
              onChange={setTarget}
            />
          )}
          <AddItemsForm
            key={addTo.id}
            listId={addTo.id}
            onEditItem={setEditingId}
          />
        </div>
      )}

      {loading && all.length === 0 ? (
        <Loader />
      ) : all.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t("feature.shopping.emptyTitle")}</EmptyTitle>
            <EmptyDescription>{t("feature.shopping.empty")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {toBuy.length === 0 && (
            <p className="text-sm font-medium">
              {t("feature.shopping.allDone")}
            </p>
          )}
          {groups.map((group) => (
            <section
              key={group.code}
              aria-labelledby={`shopping-category-${group.code}`}
            >
              <h2
                id={`shopping-category-${group.code}`}
                className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground"
              >
                {t(`category.${group.code}`)}
              </h2>
              <ul className="divide-y border-y">
                {group.items.map((item) => (
                  <ShoppingItemRow
                    key={item.id}
                    item={item}
                    sessionId={sessionOf.get(item.listId)?.id ?? ""}
                    listName={several ? names.get(item.listId) : undefined}
                  />
                ))}
              </ul>
            </section>
          ))}

          {cart.length > 0 && (
            <section aria-labelledby="shopping-cart">
              <h2 id="shopping-cart">
                <button
                  type="button"
                  aria-expanded={cartOpen}
                  onClick={() => setCartOpen((open) => !open)}
                  className="mb-1 flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-muted-foreground"
                >
                  {cartOpen ? (
                    <ChevronDownIcon className="size-3.5" />
                  ) : (
                    <ChevronRightIcon className="size-3.5" />
                  )}
                  {t("feature.shopping.cart", { count: cart.length })}
                </button>
              </h2>
              {cartOpen && (
                <ul className="divide-y border-y">
                  {cart.map((item) => (
                    <ShoppingItemRow
                      key={item.id}
                      item={item}
                      sessionId={sessionOf.get(item.listId)?.id ?? ""}
                      listName={several ? names.get(item.listId) : undefined}
                    />
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}

      <div className="bg-background/95 supports-backdrop-filter:bg-background/80 fixed inset-x-0 bottom-0 z-40 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4 py-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <SyncStatus />
            <span className="text-sm font-medium">
              {t("feature.shopping.inCart", { count: cart.length })}
            </span>
          </div>
          <EndTripButton
            sessions={sessions}
            variant={
              toBuy.length === 0 && cart.length > 0 ? "default" : "outline"
            }
            onEnded={leave}
          />
        </div>
      </div>

      <EndDialog
        open={ending !== null}
        onOpenChange={(open) => {
          if (!open) setEnding(null);
        }}
        sessions={ending ? [ending] : []}
        onEnded={() => {
          if (!several) leave();
        }}
      />

      <ClaimDialog
        open={adding}
        onOpenChange={setAdding}
        lists={addable}
        mode="add"
        room={room}
        onClaimed={onClaimed}
      />

      {editing && (
        <EditItemDialog
          key={editing.id}
          item={editing}
          title={itemName(editing)}
          onClose={() => setEditingId(null)}
        />
      )}
    </div>
  );
}
