import Loader from "@/components/loader";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { itemName } from "@/lib/cache";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useListItems } from "../lists/common/use-lists";
import AddItemsForm from "./add-items-form";
import EditItemDialog from "./edit-item-dialog";
import { groupByCategory, itemCategory } from "./format";
import ItemRow from "./item-row";

export default function ListItemsEditor({ listId }: { listId: string }) {
  const { t } = useTranslation();
  const items = useListItems(listId);
  // Checked items are in the cart of the list's shopping session: shown
  // apart, as they will be gone when it ends.
  const toBuy = useMemo(
    () => (items.data ?? []).filter((item) => item.checkedAt === null),
    [items.data],
  );
  const cart = useMemo(
    () => (items.data ?? []).filter((item) => item.checkedAt !== null),
    [items.data],
  );
  const groups = useMemo(() => groupByCategory(toBuy, itemCategory), [toBuy]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = items.data?.find((item) => item.id === editingId);

  return (
    <div className="flex flex-col gap-6">
      <AddItemsForm listId={listId} onEditItem={setEditingId} />

      {items.isPending ? (
        <Loader />
      ) : items.isError ? (
        <p className="text-sm text-destructive">
          {t("feature.listItems.loadFailed")}
        </p>
      ) : groups.length === 0 && cart.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t("feature.listItems.emptyTitle")}</EmptyTitle>
            <EmptyDescription>{t("feature.listItems.empty")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <section
              key={group.code}
              aria-labelledby={`category-${group.code}`}
            >
              <h2
                id={`category-${group.code}`}
                className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground"
              >
                {t(`category.${group.code}`)}
              </h2>
              <ul className="divide-y border-y">
                {group.items.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    onEdit={() => setEditingId(item.id)}
                  />
                ))}
              </ul>
            </section>
          ))}
          {cart.length > 0 && (
            <section aria-labelledby="category-cart">
              <h2
                id="category-cart"
                className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground"
              >
                {t("feature.shopping.cartReadOnly")}
              </h2>
              <ul className="divide-y border-y">
                {cart.map((item) => (
                  <li
                    key={item.id}
                    className="py-1.5 text-sm text-muted-foreground line-through"
                  >
                    {itemName(item)}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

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
