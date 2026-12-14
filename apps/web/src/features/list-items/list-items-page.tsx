import ErrorPage from "@/components/errors/error-page";
import Loader from "@/components/loader";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { formReturnState } from "@/hooks/use-leave-form";
import { Permission, can } from "@pantry/shared";
import { PlusIcon } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useLists } from "../lists/common/use-lists";
import { writableLists } from "../lists/common/writable-lists";
import { meId } from "@/lib/shopping-cache";
import SessionBanner from "../shopping/session-banner";
import ListItemsEditor from "./list-items-editor";
import ListSelect from "./list-select";

/**
 * Adds and edits the items of one list. Without a list in the URL the user
 * picks one among those they can write to; the choice goes into the URL.
 */
export default function ListItemsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { listId } = useParams<{ listId: string }>();
  const client = useQueryClient();

  const lists = useLists();
  const writable = useMemo(() => writableLists(lists.data), [lists.data]);
  const list = lists.data?.find((candidate) => candidate.id === listId);

  if (lists.isPending) return <Loader />;
  if (lists.isError) {
    return (
      <ErrorPage
        title={t("feature.lists.index.loadFailedTitle")}
        description={t("feature.lists.index.loadFailed")}
      />
    );
  }
  if (listId !== undefined && !list) {
    return (
      <ErrorPage
        title={t("feature.lists.form.notFoundTitle")}
        description={t("feature.lists.form.notFound")}
      />
    );
  }
  if (list && !can(list.permissions, Permission.Write)) {
    return (
      <ErrorPage
        title={t("feature.listItems.forbiddenTitle")}
        description={t("feature.listItems.forbidden")}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-heading text-lg font-medium">
        {t("feature.listItems.title")}
      </h1>

      {writable.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t("feature.listItems.noWritableTitle")}</EmptyTitle>
            <EmptyDescription>
              {t("feature.listItems.noWritable")}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              size="sm"
              nativeButton={false}
              render={<Link to="/lists/new" state={formReturnState} />}
            >
              <PlusIcon data-icon="inline-start" />
              {t("feature.lists.action.create")}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <ListSelect
            lists={writable}
            value={list?.id ?? ""}
            onChange={(id) =>
              void navigate(`/list-items/${id}`, { replace: true })
            }
          />
          {list ? (
            <>
              <SessionBanner list={list} me={meId(client)} />
              <ListItemsEditor key={list.id} listId={list.id} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("feature.listItems.chooseList")}
            </p>
          )}
        </>
      )}
    </div>
  );
}
