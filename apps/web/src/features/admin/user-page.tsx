import { FormField } from "@/components/form-field";
import Loader from "@/components/loader";
import ErrorPage from "@/components/errors/error-page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldSeparator,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FeedbackIcon } from "@/components/feedback-icon";
import { toast } from "@/components/ui/toast";
import useErrorMessage from "@/hooks/use-error-message";
import { useFeedback } from "@/hooks/use-feedback";
import { inviteUrl } from "@/lib/invites";
import { keys } from "@/lib/keys";
import { trpc, type ApiError } from "@/lib/trpc";
import { requiredString } from "@/lib/zod";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  MAX_NAME_LENGTH,
  UserRole,
  UserRoles,
  UserStatus,
  UserStatuses,
  userRoleSchema,
  userStatusSchema,
} from "@pantry/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircleIcon, LinkIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import useLeaveForm from "@/hooks/use-leave-form";
import z from "zod";
import { roleLabelKeys, statusLabelKeys } from "../../lib/user/user-labels";
import InviteLinkShare from "./invite-link-share";
import TenantSelect from "./tenants/tenant-select";

const usersPath = "/admin/users";

export default function UserPage() {
  const { t } = useTranslation();
  const leave = useLeaveForm(usersPath);
  const queryClient = useQueryClient();

  const { userId } = useParams<{ userId: string }>();
  const editing = userId !== undefined;

  const apiErrorMessage = (apiError: ApiError) => {
    switch (apiError.data?.code) {
      case "CONFLICT":
        return t("feature.users.form.emailInUse");
      case "BAD_REQUEST":
        return t("feature.users.form.notAllowed");
      default:
        return null;
    }
  };
  const errorMessage = useErrorMessage(apiErrorMessage);

  const [error, setError] = useState<string | null>(null);
  const saveFeedback = useFeedback();

  const user = useQuery({
    queryKey: keys.adminUser(userId ?? ""),
    queryFn: () => trpc.admin.users.get.query({ userId: userId ?? "" }),
    enabled: editing,
    retry: false,
    networkMode: "online",
  });

  const formSchema = z.object({
    displayName: requiredString(t).max(MAX_NAME_LENGTH),
    email: z.string().trim().pipe(z.email()),
    role: userRoleSchema,
    status: userStatusSchema,
    tenantId: z.string().min(1, t("feature.tenants.required")),
  });
  type Values = z.infer<typeof formSchema>;

  const loaded = useMemo<Values | undefined>(
    () =>
      user.data && {
        displayName: user.data.displayName,
        email: user.data.email,
        role: user.data.role,
        status: user.data.status,
        tenantId: user.data.tenant.id,
      },
    [user.data],
  );

  const form = useForm<Values>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      displayName: "",
      email: "",
      role: UserRole.user,
      status: UserStatus.unactivated,
      tenantId: "",
    },
    ...(loaded && { values: loaded }),
  });

  const refreshUsers = async () => {
    await queryClient.invalidateQueries({ queryKey: keys.adminUsers() });
  };

  const create = useMutation({
    mutationFn: (input: Values) =>
      trpc.admin.users.create.mutate({
        displayName: input.displayName,
        email: input.email,
        role: input.role,
        tenantId: input.tenantId,
      }),
    networkMode: "online",
    onSuccess: refreshUsers,
    onError: (cause: unknown) => setError(errorMessage(cause)),
  });

  const edit = useMutation({
    mutationFn: (input: Values) =>
      trpc.admin.users.edit.mutate({
        userId: userId ?? "",
        displayName: input.displayName,
        email: input.email,
        role: input.role,
        status: input.status,
      }),
    networkMode: "online",
    onSuccess: async () => {
      await refreshUsers();
      saveFeedback.show("success");
    },
    onError: (cause: unknown) => setError(errorMessage(cause)),
  });

  const regenerateInvite = useMutation({
    mutationFn: () =>
      trpc.admin.users.regenerateInvite.mutate({ userId: userId ?? "" }),
    networkMode: "online",
    onSuccess: refreshUsers,
    onError: (cause: unknown) =>
      toast.add({ type: "error", description: errorMessage(cause) }),
  });

  const created = create.data;
  const locked = !editing && created !== undefined;
  const invite = created?.invite ?? regenerateInvite.data?.invite;
  const url = invite ? inviteUrl(invite) : "";
  const shown = user.data ?? created?.user;
  const pending = create.isPending || edit.isPending;

  const roleItems = useMemo(
    () => ({
      [UserRole.user]: t(roleLabelKeys[UserRole.user]),
      [UserRole.admin]: t(roleLabelKeys[UserRole.admin]),
    }),
    [t],
  );

  const statusItems = useMemo(
    () => ({
      [UserStatus.unactivated]: t(statusLabelKeys[UserStatus.unactivated]),
      [UserStatus.active]: t(statusLabelKeys[UserStatus.active]),
      [UserStatus.suspended]: t(statusLabelKeys[UserStatus.suspended]),
    }),
    [t],
  );

  const onValid: SubmitHandler<Values, unknown> = (data, event) => {
    event?.preventDefault();
    if (locked) return;
    setError(null);
    if (editing) {
      edit.mutate(data);
    } else {
      create.mutate(data);
    }
  };

  if (editing && user.isPending) return <Loader />;
  if (editing && user.isError) {
    return (
      <ErrorPage
        title={t("feature.users.form.notFoundTitle")}
        description={t("feature.users.form.notFound")}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-heading text-lg font-medium">
        {t(
          editing
            ? "feature.users.form.editTitle"
            : "feature.users.form.createTitle",
        )}
      </h1>

      <form onSubmit={(e) => void form.handleSubmit(onValid)(e)}>
        <FieldGroup>
          <FieldSet className="max-w-md">
            <FieldDescription>
              {t(
                editing
                  ? "feature.users.form.editDescription"
                  : "feature.users.form.createDescription",
              )}
            </FieldDescription>
            <FieldGroup>
              <FormField
                name="displayName"
                control={form.control}
                label={t("feature.users.form.name")}
              >
                {({ field, invalid }) => (
                  <Input
                    {...field}
                    id={field.name}
                    aria-invalid={invalid}
                    autoComplete="off"
                    enterKeyHint="next"
                    disabled={locked}
                  />
                )}
              </FormField>

              <FormField
                name="email"
                control={form.control}
                label={t("feature.users.form.email")}
              >
                {({ field, invalid }) => (
                  <Input
                    {...field}
                    id={field.name}
                    aria-invalid={invalid}
                    type="email"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={locked}
                  />
                )}
              </FormField>

              <FormField
                name="tenantId"
                control={form.control}
                label={t("feature.users.form.tenant")}
              >
                {({ field, invalid }) => (
                  <TenantSelect
                    id={field.name}
                    ref={field.ref}
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    invalid={invalid}
                    disabled={editing || locked}
                    fallbackItems={
                      user.data && {
                        [user.data.tenant.id]: user.data.tenant.name,
                      }
                    }
                  />
                )}
              </FormField>

              <FormField
                name="role"
                control={form.control}
                label={t("feature.users.form.role")}
              >
                {({ field, invalid }) => (
                  <Select
                    items={roleItems}
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={locked}
                  >
                    <SelectTrigger
                      id={field.name}
                      ref={field.ref}
                      onBlur={field.onBlur}
                      aria-invalid={invalid}
                      className="w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {UserRoles.map((role) => (
                        <SelectItem key={role} value={role}>
                          {t(roleLabelKeys[role])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </FormField>

              {editing && (
                <FormField
                  name="status"
                  control={form.control}
                  label={t("feature.users.form.status")}
                >
                  {({ field, invalid }) => (
                    <Select
                      items={statusItems}
                      value={field.value}
                      onValueChange={field.onChange}
                    >
                      <SelectTrigger
                        id={field.name}
                        ref={field.ref}
                        onBlur={field.onBlur}
                        aria-invalid={invalid}
                        className="w-full"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {UserStatuses.map((status) => (
                          <SelectItem key={status} value={status}>
                            {t(statusLabelKeys[status])}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </FormField>
              )}
            </FieldGroup>

            {error !== null && (
              <Alert variant="destructive">
                <AlertCircleIcon />
                <AlertTitle>
                  {t(
                    editing
                      ? "feature.users.form.editFailed"
                      : "feature.users.form.createFailed",
                  )}
                </AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <Field orientation="horizontal">
              <Button type="submit" disabled={pending || locked}>
                <FeedbackIcon
                  status={saveFeedback.status}
                  successLabel={t("feature.users.form.saved")}
                  failureLabel=""
                />
                {t(
                  editing
                    ? "feature.users.form.save"
                    : "feature.users.form.create",
                )}
              </Button>
            </Field>
          </FieldSet>

          <FieldSeparator className="max-w-md" />

          <InviteLinkShare
            className="max-w-md"
            url={url}
            recipient={shown}
            placeholder={t(
              editing
                ? "feature.users.form.linkPendingEdit"
                : "feature.users.form.linkPendingCreate",
            )}
            warningTitle={t(
              editing
                ? "feature.users.form.linkWarningTitleEdit"
                : "feature.users.form.linkWarningTitleCreate",
            )}
          >
            {/* Only editing offers this: creating issues the first link. */}
            {editing && (
              <Button
                type="button"
                disabled={regenerateInvite.isPending}
                onClick={() => regenerateInvite.mutate()}
              >
                <LinkIcon data-icon="inline-start" />
                {t("feature.users.form.generate")}
              </Button>
            )}
          </InviteLinkShare>

          <Field orientation="horizontal">
            <Button type="button" variant="ghost" onClick={() => void leave()}>
              {t(
                editing || locked
                  ? "feature.users.form.close"
                  : "feature.users.form.cancel",
              )}
            </Button>
          </Field>
        </FieldGroup>
      </form>
    </div>
  );
}
