import Loader from "@/components/loader";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { itemName } from "@/lib/cache";
import {
  FALLBACK_CATEGORY,
  type CategoryCode,
  type ListItem,
} from "@pantry/shared";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useListItems } from "../lists/common/use-lists";
import AddItemsForm from "./add-items-form";
import EditItemDialog from "./edit-item-dialog";
import ItemRow from "./item-row";

type Group = { code: CategoryCode; items: ListItem[] };

/** Items come sorted by aisle, so a group ends where the category changes. */
const groupByCategory = (items: readonly ListItem[]): Group[] => {
  const groups: Group[] = [];
  for (const item of items) {
    const code = item.product?.categoryCode ?? FALLBACK_CATEGORY;
    const last = groups.at(-1);
    if (last?.code === code) last.items.push(item);
    else groups.push({ code, items: [item] });
  }
  return groups;
};

export default function ListItemsEditor({ listId }: { listId: string }) {
  const { t } = useTranslation();
  const items = useListItems(listId);
  const groups = useMemo(() => groupByCategory(items.data ?? []), [items.data]);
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
      ) : groups.length === 0 ? (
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
