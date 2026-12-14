import { formReturnState } from "@/hooks/use-leave-form";
import {
  createDataTableColumnHelper,
  useDataTableState,
  type DataTableColumns,
  type DataTableSortField,
} from "@/components/data-table/data-table-core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import useRequireAuth from "@/hooks/use-require-auth";
import { Permission, can, roleOf, type ListSummary } from "@pantry/shared";
import {
  PencilIcon,
  PlusIcon,
  ShoppingCartIcon,
  UsersIcon,
} from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import DeleteListAction from "./delete-list-action";
import { roleLabelKeys } from "../common/role-labels";

const columnHelper = createDataTableColumnHelper<ListSummary>();

export default function useListsTable() {
  const { t } = useTranslation();
  const me = useRequireAuth();
  const table = useDataTableState<ListSummary>();

  const { desktopColumns, mobileColumns } = useMemo<ListsColumns>(() => {
    const name = columnHelper.accessor("name", {
      header: t("feature.lists.column.name"),
      cell: ({ getValue, row }) => {
        const session = row.original.activeSession;
        return (
          <span className="flex max-w-80 flex-wrap items-center gap-2">
            <span className="max-w-64 truncate">{getValue()}</span>
            {session && (
              <Badge variant="outline">
                <ShoppingCartIcon data-icon="inline-start" />
                {t("feature.shopping.badge", {
                  name: session.userDisplayName,
                })}
              </Badge>
            )}
          </span>
        );
      },
    });

    const permissions = columnHelper.accessor("permissions", {
      header: t("feature.lists.column.role"),
      cell: ({ row }) => {
        const role = roleOf(row.original.permissions);
        return role ? (
          <Badge variant="secondary">{t(roleLabelKeys[role])}</Badge>
        ) : null;
      },
    });

    const createdBy = columnHelper.accessor(
      (list) =>
        list.createdBy === me.id
          ? t("feature.lists.index.createdByYou")
          : (list.createdByDisplayName ??
            t("feature.lists.index.createdByUnknown")),
      {
        id: "creatorName",
        header: t("feature.lists.column.createdBy"),
      },
    );

    const actions = columnHelper.display({
      id: "actions",
      header: t("feature.lists.column.actions"),
      meta: { alignEnd: true },
      cell: ({ row }) => {
        const list = row.original;
        const canManage = can(list.permissions, Permission.Manage);
        const membersLabel = t(
          canManage
            ? "feature.lists.action.manageMembers"
            : "feature.lists.action.members",
        );
        const canWrite = can(list.permissions, Permission.Write);
        return (
          <div className="flex items-center justify-end gap-1">
            {canWrite && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("feature.lists.action.addItems")}
                title={t("feature.lists.action.addItems")}
                nativeButton={false}
                render={<Link to={`/list-items/${list.id}`} />}
              >
                <PlusIcon />
              </Button>
            )}
            {canWrite && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("feature.lists.action.edit")}
                title={t("feature.lists.action.edit")}
                nativeButton={false}
                render={
                  <Link to={`/lists/${list.id}/edit`} state={formReturnState} />
                }
              >
                <PencilIcon />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={membersLabel}
              title={membersLabel}
              nativeButton={false}
              render={<Link to={`/lists/${list.id}/members`} />}
            >
              <UsersIcon />
            </Button>
            {canManage && <DeleteListAction list={list} />}
          </div>
        );
      },
    });

    const columns = [name, permissions, createdBy, actions];

    return {
      desktopColumns: columnHelper.columns(columns),
      mobileColumns: columnHelper.columns(columns),
    };
  }, [t, me.id]);

  const sortFields = useMemo<DataTableSortField<ListSummary>[]>(
    () => [
      { columnId: "name", label: t("feature.lists.column.name") },
      { columnId: "permissions", label: t("feature.lists.column.role") },
    ],
    [t],
  );

  return { table, desktopColumns, mobileColumns, sortFields };
}

interface ListsColumns {
  desktopColumns: DataTableColumns<ListSummary>;
  mobileColumns: DataTableColumns<ListSummary>;
}
