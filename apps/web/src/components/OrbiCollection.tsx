import { RIGHT_HAND_DEFAULT } from "@cyryx-orbit/client/lib/right-hand";
import {
  type AgentOrbi,
  collectionMembers,
  type FullLook,
  Icon,
  type OrbitCollection,
  orbiOwnColor,
  orbitCollection,
  orbitCollections,
  Segmented,
  visibleOrbi,
} from "@cyryx-orbit/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import "./orbi-collection.css";

type Props = {
  look: FullLook;
  onPick: (patch: Partial<FullLook>) => void;
  onPreview?: (patch: Partial<FullLook> | null) => void;
  labelOf: (id: AgentOrbi) => string;
};

const options = orbitCollections.map((value) => ({ value, label: value }));
/** Filtering never touches the draft. All edits still belong to the existing Save/Cancel flow. */
export function OrbiCollection({ look, onPick, onPreview, labelOf }: Props) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<{ family: OrbitCollection; source?: AgentOrbi }>();
  const family = filter && filter.source === look.orbi ? filter.family : orbitCollection(look.orbi);
  if (look.navigator)
    return (
      <div className="orbis-lock">
        <AgentAvatar size="lg" name={RIGHT_HAND_DEFAULT.name} navigator appearance={look} />
        {RIGHT_HAND_DEFAULT.name}
      </div>
    );
  return (
    <div className="orbis-collection">
      <Segmented
        block
        size="sm"
        options={options}
        label={t("look.orbi")}
        value={family}
        onValueChange={(value) => {
          onPreview?.(null);
          setFilter({ family: value, source: look.orbi });
        }}
      />
      <fieldset key={family} className="orbis-selection" aria-label={family}>
        {collectionMembers(family).map((id) => {
          const label = labelOf(id);
          const patch = { portrait: undefined, orbi: id, color: orbiOwnColor(id) };
          const selected = !look.portrait && !!look.orbi && visibleOrbi(look.orbi) === id;
          return (
            <button
              type="button"
              key={id}
              data-orbi={id}
              aria-pressed={selected}
              onClick={() => {
                onPreview?.(null);
                onPick(patch);
              }}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") onPreview?.(patch);
              }}
              onPointerLeave={() => onPreview?.(null)}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible")) onPreview?.(patch);
              }}
              onBlur={() => onPreview?.(null)}
            >
              <AgentAvatar name={label} size="lg" framed={false} appearance={{ ...look, ...patch }} />
              <span>{label}</span>
              {selected && <Icon name="check" size={14} />}
            </button>
          );
        })}
      </fieldset>
    </div>
  );
}
