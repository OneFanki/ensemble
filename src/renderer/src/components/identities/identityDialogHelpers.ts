import type { Engine, Identity, IdentityDraft, RoleColor, Site } from "@shared/types";

export interface ReferenceOption {
  id: string;
  name: string;
  username: string;
  siteName: string;
}

/**
 * Whether the account already carries a value that only the fold holds.
 *
 * The fold is where every non-required field lives, so an account that uses one
 * of them opens with the fold down — editing must not start by hiding the
 * engine override or the note it was saved with.
 */
export function usesAdvancedIdentityFields(draft: IdentityDraft): boolean {
  return Boolean(draft.engineId || draft.note || (draft.startPath && draft.startPath !== "/"));
}

export function buildSiteSelectOptions(sites: Site[]) {
  return sites.map((site) => ({
    value: site.id,
    label: site.name,
    hint: site.baseUrl,
  }));
}

/**
 * Candidate sources for a reference: identities on another site that are not
 * themselves references. References are one level deep by design, so offering a
 * reference here would only produce an error on save.
 */
export function buildReferenceOptions(
  identities: Identity[],
  sites: Site[],
  currentId: string | undefined,
  currentSiteId: string,
): ReferenceOption[] {
  const excluded = new Set([currentId]);
  return identities
    .filter(
      (identity) =>
        !excluded.has(identity.id) &&
        identity.siteId !== currentSiteId &&
        identity.passwordMode !== "reference",
    )
    .map((identity) => {
      const site = sites.find((item) => item.id === identity.siteId);
      return {
        id: identity.id,
        name: identity.name,
        username: identity.username,
        siteName: site?.name ?? "",
      };
    });
}

export function buildEngineSelectOptions(
  engines: Engine[],
  labels: { inherit: string; cdp: string; external: string },
) {
  return [
    { value: "__inherit__", label: labels.inherit },
    ...engines.map((engine) => ({
      value: engine.id,
      label: `${engine.brand} ${engine.version ?? ""}`.trim(),
      hint: engine.cdp ? labels.cdp : labels.external,
    })),
  ];
}

export function buildRoleColorLabels(t: (key: string) => string): Record<RoleColor, string> {
  return {
    amber: t("app.colorAmber"),
    teal: t("app.colorTeal"),
    violet: t("app.colorViolet"),
    rose: t("app.colorRose"),
    blue: t("app.colorBlue"),
    slate: t("app.colorSlate"),
  };
}

export function validateIdentityDraft(
  form: IdentityDraft,
  password: string,
): { errorKey: string } | { draft: IdentityDraft } {
  if (!form.siteId) return { errorKey: "app.errIdentitySite" };
  if (form.passwordMode === "reference") {
    if (!form.credentialFrom) return { errorKey: "app.errReferenceSource" };
    return {
      draft: {
        ...form,
        name: form.name.trim(),
        username: form.username.trim(),
        role: form.role.trim() || "member",
        password: undefined,
      },
    };
  }
  if (!form.name.trim()) return { errorKey: "app.errDisplayName" };
  if (!form.username.trim()) return { errorKey: "app.errUsername" };
  return {
    draft: {
      ...form,
      name: form.name.trim(),
      username: form.username.trim(),
      role: form.role.trim() || "member",
      password: password || undefined,
    },
  };
}
