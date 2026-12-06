import { keys } from "@cyryx-orbit/client";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  encodeRecipe,
  Locked,
  PERSON_DEFAULT,
  PERSON_FIELDS,
  type PersonField,
  PersonPortrait,
  type PersonRecipe,
  personSwatchOf,
  randomPerson,
  recipeOfUrl,
  renderPerson,
} from "@cyryx-orbit/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { useOrg } from "@/components/org-context";
import { ProfilePhotoDialog } from "@/components/ProfilePhoto";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";

/** The side of the image kept as the person's photo, in pixels. */
export const PORTRAIT_PX = 512;

/** The fields whose options have a name under their tile (`portrait.options.<field>.<value>`); colors have none. */
export const NAMED_FIELDS = ["shine", "eyes", "mouth", "cheeks", "extra"] as const satisfies readonly PersonField[];

/** The portrait as the PNG to store (base64), or null where there is no canvas to draw it on. */
export function portraitPng(recipe: PersonRecipe): string | null {
  try {
    const canvas = document.createElement("canvas");
    if (!renderPerson(canvas, recipe, { crop: "full", px: PORTRAIT_PX })) return null;
    const url = canvas.toDataURL("image/png");
    return url.startsWith("data:image/png") ? url.slice(url.indexOf(",") + 1) : null;
  } catch {
    return null;
  }
}

/**
 * "Trocar foto" as Editar perfil's button and the account menu's face open it: the star studio, with a photo one
 * button away. `onClose` as soon as the studio closes or hands over to the photo: the photo's dialog stays on its own.
 */
export function ChangeAvatarDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [photo, setPhoto] = useState(false);
  return (
    <>
      <AvatarBuilderDialog
        open={open}
        onClose={onClose}
        onUploadPhoto={() => {
          onClose();
          setPhoto(true);
        }}
      />
      <ProfilePhotoDialog open={photo} onClose={() => setPhoto(false)} />
    </>
  );
}

const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The parts of a star, in the order the studio lists them: each a row of round options. */
const PARTS = ["light", "shine", "eyes", "mouth", "cheeks", "extra", "bg"] as const satisfies readonly PersonField[];

/** Where the three small stars ride the orbit around the large one, as a share of the sky's side, and their sizes. */
const MOONS = [
  { x: 0.93, y: 0.66, px: 40 },
  { x: 0.1, y: 0.8, px: 28 },
  { x: 0.24, y: 0.2, px: 20 },
] as const;

/**
 * "Your star" (ADR 0166 §3): the person's star in a round sky with its orbit, the small sizes riding it as moons;
 * beside it every part of the star as a row of round options, each the person's own star wearing it, pointing at one
 * trying it on the large one. "Surprise me" draws a new star; a photo is one button away.
 */
export function AvatarBuilderDialog({
  open,
  onClose,
  onUploadPhoto,
}: {
  open: boolean;
  onClose: () => void;
  onUploadPhoto: () => void;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const mine = useDirectory(org.id).memberById.get(me.user.id)?.image ?? me.user.image;
  const [draft, setDraft] = useState<PersonRecipe>(PERSON_DEFAULT);
  /** The option under the pointer, tried on the large star. */
  const [trying, setTrying] = useState<Partial<PersonRecipe> | null>(null);
  const [pop, setPop] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // Opens on the star the person has now, else on the plain start.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, as it opens
  useEffect(() => {
    if (!open) return;
    setDraft(recipeOfUrl(mine) ?? PERSON_DEFAULT);
    setTrying(null);
  }, [open]);
  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  const wear = (next: PersonRecipe) => {
    // A pick during a surprise wins: its last star would replace it.
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setDraft(next);
    setTrying(null);
    setPop((n) => n + 1);
  };
  const set = (field: PersonField, value: string) => wear({ ...draft, [field]: value });
  const surprise = () => {
    const end = randomPerson();
    if (timer.current) clearInterval(timer.current);
    if (calm()) return wear(end);
    let n = 0;
    timer.current = setInterval(() => {
      n += 1;
      if (n < 7) return setTrying(randomPerson());
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
      wear(end);
    }, 55);
  };

  const save = useMutation({
    mutationFn: async () => {
      const png = portraitPng(draft);
      if (!png) throw new Error("no canvas");
      await api.orgs.setAvatar(org.id, { imageBase64: png, contentType: "image/png", portrait: encodeRecipe(draft) });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.members(org.id) });
      void qc.invalidateQueries({ queryKey: keys.people(org.id) });
      toast.show(t("portrait.saved"));
      onClose();
    },
    onError: () => toast.show(t("portrait.failed")),
  });

  const shown = trying ? { ...draft, ...trying } : draft;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t("portrait.title")}
      closeLabel={t("common.close")}
      width={880}
    >
      <Locked when={save.isPending}>
        <DialogBody>
          <StarStudio draft={draft} shown={shown} pop={pop} onWear={set} onTry={setTrying} onSurprise={surprise} />
        </DialogBody>
      </Locked>
      <DialogFooter
        note={
          <Button variant="ghost" icon="image" onClick={onUploadPhoto}>
            {t("portrait.photoUpload")}
          </Button>
        }
      >
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" loading={save.isPending} disabled={save.isPending} onClick={() => save.mutate()}>
          {t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** The studio's body: the sky with the star and its moons, and the parts as rows of round options. */
export function StarStudio({
  draft,
  shown,
  pop,
  onWear,
  onTry,
  onSurprise,
}: {
  draft: PersonRecipe;
  /** What the large star shows: the draft, or an option tried on it. */
  shown: PersonRecipe;
  /** Counts the picks, so the large star pops on each. */
  pop: number;
  onWear: (field: PersonField, value: string) => void;
  onTry: (option: Partial<PersonRecipe> | null) => void;
  onSurprise: () => void;
}) {
  const { t } = useTranslation();
  const named = (field: PersonField): field is (typeof NAMED_FIELDS)[number] =>
    (NAMED_FIELDS as readonly string[]).includes(field);
  /** An option's name: its own for named parts, else the part and its place ("Light 3"). */
  const nameOf = (field: PersonField, value: string) =>
    named(field)
      ? t(`portrait.options.${field}.${value}` as never)
      : t("portrait.swatch", {
          group: t(`portrait.sections.${field}`),
          n: (PERSON_FIELDS[field] as readonly string[]).indexOf(value) + 1,
        });

  const row = (field: PersonField) => {
    const dots = field === "light";
    return (
      <section key={field} className="star-studio__part">
        <h3 className="star-studio__label">
          {t(`portrait.sections.${field}`)}
          {named(field) && <span className="star-studio__value">{nameOf(field, draft[field])}</span>}
        </h3>
        {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset */}
        <div className="star-studio__options" role="group" aria-label={t(`portrait.sections.${field}`)}>
          {PERSON_FIELDS[field].map((value) => (
            <button
              key={value}
              type="button"
              className={dots ? "star-studio__dot" : "star-studio__option"}
              style={dots ? { background: personSwatchOf(field, value) ?? undefined } : undefined}
              aria-pressed={draft[field] === value}
              aria-label={nameOf(field, value)}
              onClick={() => onWear(field, value)}
              onPointerEnter={() => onTry({ [field]: value })}
              onPointerLeave={() => onTry(null)}
            >
              {!dots && <PersonPortrait recipe={{ ...draft, [field]: value }} />}
            </button>
          ))}
        </div>
      </section>
    );
  };

  return (
    <div className="star-studio">
      <div className="star-studio__sky">
        <div className="star-studio__space">
          <svg className="star-studio__orbit" viewBox="0 0 100 100" aria-hidden="true">
            <ellipse cx="50" cy="50" rx="47" ry="24" transform="rotate(-18 50 50)" />
          </svg>
          <div
            className="star-studio__stage"
            key={pop}
            data-pop={pop > 0 || undefined}
            role="img"
            aria-label={t("portrait.preview")}
          >
            <PersonPortrait recipe={shown} crop="full" />
          </div>
          {MOONS.map((m) => (
            <span
              key={m.px}
              className="star-studio__moon"
              aria-hidden="true"
              style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: m.px, height: m.px }}
            >
              <PersonPortrait recipe={shown} />
            </span>
          ))}
        </div>
        <Button icon="sparkle" onClick={onSurprise}>
          {t("portrait.shuffle")}
        </Button>
      </div>
      <div className="star-studio__parts">{PARTS.map(row)}</div>
    </div>
  );
}
