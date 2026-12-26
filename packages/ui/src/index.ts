/**
 * @cyryx-orbit/ui — the Orbit design system in React.
 * Visuals come from `styles.css` (tokens + `ac-*` classes, ported from
 * docs/design); keyboard, focus and screen-reader mechanics from Radix
 * primitives. Components take every user-facing string as a prop: the app
 * translates them with `t()`.
 */

export {
  type AccentPalette,
  type AccentTokens,
  accentPalette,
  accentSky,
  contrastRatio,
  DEFAULT_ACCENT,
  isAccentHex,
} from "@cyryx-orbit/tokens/accent";
export {
  ACCESSORIES,
  ACCESSORY_REACH,
  AGENT_GRADIENTS,
  AGENT_WORLDS,
  accessoryTop,
  BODY_CUT,
  BODY_RADIUS,
  bodyPath,
  bodySvg,
  bodyTones,
  colorKey,
  drawAccessory,
  drawAgent,
  drawEyes,
  drawnKey,
  EXPRESSIONS,
  type Expression,
  EYE_STYLES,
  eyeShapes,
  gradientOf,
  hexToHsv,
  hsvToHex,
  idlePose,
  isHexColor,
  type Pose,
  planetKind,
  spriteGrid,
} from "./agent/engine.js";
export {
  type AgentReaction,
  addLiveAgent,
  agentMoodKey,
  agentReactionOf,
  getGaze,
  playAgentMood,
  playAgentReaction,
  REACTION_LENGTH,
  REACTION_SECONDS,
  reactionPose,
  setGaze,
} from "./agent/live";
export {
  activeOrbis,
  collectionMembers,
  type OrbitCollection,
  orbitCollection,
  orbitCollections,
  visibleOrbi,
} from "./agent/orbit-collection";
export { addLiveSticker, liveStickerCount } from "./agent/sticker-live";
export {
  drawSticker,
  STICKER_MOODS,
  STICKER_STILL_T,
  type StickerLook,
  type StickerMood,
  stickerSeed,
  WAVE_SECONDS,
} from "./agent/stickers";
export { BoundedMap } from "./bounded-map";
export {
  BRAIN_GRID,
  BRAIN_KINDS,
  BRAIN_STATES,
  type BrainAgentLook,
  drawBrain,
} from "./brain/portrait.js";
export { productNames } from "./brand/product-names";
export { channelQuery, insertChannelRef } from "./channel-refs";
export {
  type AccessBase,
  AccessDialog,
  type AccessDialogLabels,
  type AccessDialogProps,
  type AccessLevel,
  type AccessSubject,
} from "./components/AccessDialog";
export {
  AGENT_ACCESSORIES,
  AGENT_COLORS,
  AGENT_EYES,
  AGENT_ORBIS,
  type AgentAccessory,
  type AgentAppearance,
  type AgentColor,
  type AgentEyes,
  type AgentOrbi,
  type AgentWorld,
  agentGradient,
  appearanceStyle,
  type FullLook,
  normalizeAppearance,
  orbiOwnColor,
  randomAppearance,
} from "./components/AgentLook";
export { AgentSticker, type AgentStickerProps } from "./components/AgentSticker";
export { AppMark } from "./components/AppMark";
export { ApprovalCard, type ApprovalCardProps, type ApprovalStatus } from "./components/ApprovalCard";
export { type AutonomyKind, AutonomyPixels, drawAutonomy } from "./components/AutonomyPixels";
export {
  type AgentState,
  Avatar,
  type AvatarKind,
  type AvatarProps,
  AvatarStack,
  OrbitBodies,
} from "./components/Avatar";
export {
  BRAIN_ICONS,
  BrainIcon,
  BrainLogo,
  BrainPortrait,
  type BrainPortraitKind,
  type BrainPortraitProps,
  type BrainPortraitState,
} from "./components/Brain";
export { Button, type ButtonProps, type ButtonVariant, SwapLabel } from "./components/Button";
export { CardHorizon, horizonCrest, horizonHeight, horizonTones } from "./components/CardHorizon";
export { type CardCut, CardMore, useCardCut } from "./components/CardMore";
export { Carousel, type CarouselProps } from "./components/Carousel";
export { CHAT_GIF_MAX, ChatGif, type ChatGifProps } from "./components/ChatGif";
export {
  Checkbox,
  CheckboxPill,
  type CheckboxProps,
  Radio,
  RadioCard,
  RadioGroup,
  Switch,
} from "./components/Checkbox";
export {
  AttentionNote,
  Chip,
  ChipButton,
  type ChipProps,
  type ChipTone,
  CountBadge,
  CountChip,
} from "./components/Chip";
export { ChipField, type ChipFieldOption, type ChipFieldProps, type ChipFieldToken } from "./components/ChipField";
export { CodeInput, type CodeInputProps } from "./components/CodeInput";
export { codeAndBold } from "./components/CodeWords";
export { ColorDot, dotTone } from "./components/ColorDot";
export { ColorPicker, type ColorPickerLabels } from "./components/ColorPicker";
export { CommandPalette, filterPalette, type PaletteItem } from "./components/CommandPalette";
export {
  Composer,
  type ComposerCommand,
  type ComposerCommands,
  ComposerFile,
  type ComposerFormatLabels,
  type ComposerMentions,
  type ComposerProps,
  type ComposerSuggestion,
  type ComposerVoice,
  type ComposerWorking,
  linkQuery,
  mentionQuery,
} from "./components/Composer";
export {
  ComputerIcon,
  type ComputerKind,
  ComputerPortrait,
  type ComputerPortraitProps,
  type ComputerState,
  type PhoneKind,
  type PortraitKind,
} from "./components/Computer";
export { DatePicker, type DatePickerProps, monthGrid, parseYmd, ymd } from "./components/DatePicker";
export {
  DetailsDialog,
  type DetailsDialogPageLink,
  type DetailsDialogProps,
  DetailsSection,
} from "./components/DetailsDialog";
export {
  Dialog,
  DialogBody,
  DialogFooter,
  type DialogProps,
  DialogSearchList,
  useUnsavedInDialog,
} from "./components/Dialog";
export { Diff, type DiffBlock, type DiffKind, type DiffLine, diffBlocks, diffLines } from "./components/Diff";
export { Disclosure } from "./components/Disclosure";
export { drawEffort, EffortPixels, type EffortStep } from "./components/EffortPixels";
export {
  EMOJI_COLUMNS,
  EmojiPicker,
  type EmojiPickerLabels,
  EmojiPickerPopover,
  type PickerTab,
  readRecentEmoji,
  rememberEmoji,
} from "./components/EmojiPicker";
export {
  EventPill,
  EventPillAction,
  type EventPillActionProps,
  EventPillMore,
  type EventPillProps,
} from "./components/EventPill";
export { FactLine, type LineFact, type LineFactTone } from "./components/FactLine";
export { type Fact, FactStrip, type FactTone } from "./components/FactStrip";
export {
  AffixInput,
  Field,
  type FieldProps,
  FormActions,
  FormStack,
  Input,
  LimitLine,
  Locked,
  limitShown,
  overLimit,
  PickerHeading,
  SearchInput,
  Textarea,
  type TextLimit,
  useAutoGrow,
  useFieldControl,
  useLocked,
} from "./components/Field";
export {
  FILTER_SEARCH_AFTER,
  FilterBar,
  FilterChip,
  type FilterChipProps,
  type FilterOption,
} from "./components/FilterChip";
export { FilterMenu, type FilterMenuChip } from "./components/FilterMenu";
export { FoldRow } from "./components/FoldRow";
export { FoundingMark } from "./components/FoundingMark";
export { GroupHeading } from "./components/GroupHeading";
export { type Hosting, HostingScene, type Place, PlaceScene } from "./components/HostingScene";
export { HintLine, type HintLineProps, InfoHint, type InfoHintProps } from "./components/InfoHint";
export { InlineName, type InlineNameProps } from "./components/InlineName";
export { type Journey, JourneyScene } from "./components/JourneyScene";
export { isApple, Kbd, modKey, shortcut } from "./components/Kbd";
export { Logo, LogoMark, type LogoProps } from "./components/Logo";
export {
  GifPicker,
  type GifPickerLabels,
  masonryColumns,
  type PickerAgent,
  type PickerGif,
  StickerPicker,
  type StickerPickerLabels,
  stickerMoodsFor,
} from "./components/MediaPicker";
export { Mention } from "./components/Mention";
export {
  Menu,
  MenuAt,
  MenuCheckboxItem,
  MenuFace,
  MenuHeading,
  MenuItem,
  MenuNote,
  MenuRadioGroup,
  MenuReactions,
  MenuSeparator,
  MenuSub,
} from "./components/Menu";
export {
  MenuOverlay,
  MenuOverlayGroup,
  MenuOverlayItem,
  MenuOverlaySeparator,
} from "./components/MenuOverlay";
export {
  DayDivider,
  Message,
  type MessageLook,
  MessageLookContext,
  type MessageProps,
  MessageText,
} from "./components/Message";
export { stopPlayback } from "./components/media-playback";
export {
  type OptionLinkItem,
  OptionLinks,
  OptionList,
  type OptionListItem,
  type OptionListProps,
} from "./components/OptionList";
export { OrbitGlyph } from "./components/OrbitGlyph";
export { PageHeader, type PageHeaderProps } from "./components/PageHeader";
export {
  PixelDone,
  type PixelDoneProps,
  PixelFail,
  PixelStop,
  type PixelStopProps,
  pixelCell,
} from "./components/PixelMarks";
export { glowOptions, PixelSky, SkyGlow } from "./components/PixelSky";
export {
  ORBIT_TURN_MS,
  orbitPoint,
  PixelSpinner,
  type PixelSpinnerProps,
  type PixelSpinnerSize,
} from "./components/PixelSpinner";
export {
  limitOffers,
  type OfferAccount,
  PLAN_ALMOST,
  PLAN_CRITICAL,
  PLAN_TONE,
  type PlanLevel,
  PlanMeter,
  type PlanMeterText,
  type PlanMeterUsage,
  type PlanMeterWindow,
  type PlanState,
  planAgeShown,
  planAttention,
  planLevel,
  planLine,
  planState,
  planWindows,
  windowAmount,
} from "./components/PlanMeter";
export { Popover } from "./components/Popover";
export { type BadgePresence, PresenceBadge, type PresenceBadgeProps } from "./components/PresenceBadge";
export {
  ProviderLogo,
  type ProviderLogoProps,
  ProviderStack,
  type ProviderStackProps,
} from "./components/ProviderLogo";
export { QrCode } from "./components/QrCode";
export {
  modeOf,
  monthlyKindOf,
  type RecurrenceLabels,
  type RecurrenceMode,
  RecurrencePicker,
  type RecurrencePickerProps,
} from "./components/RecurrencePicker";
export { RoleMark } from "./components/RoleMark";
export {
  BrowserMark,
  type BrowserPixelKind,
  BrowserStrip,
  CriteriaPixels,
  ExpiryFuse,
  type MonthDay,
  MonthRuns,
  PageSilhouette,
  PlanStrip,
  type PlanStripCell,
  planCellPixel,
  type RunBar,
  RunKey,
  RunLane,
  RunMark,
  type RunPixel,
  type RunPixelStatus,
  RunStrip,
  SkyStrip,
  STRIP_CELL,
  WorkSweep,
} from "./components/RunPixels";
export { SavedNote } from "./components/SavedNote";
export { ScrollArea, type ScrollAreaProps } from "./components/ScrollArea";
export { AgentSearching } from "./components/SearchPixels";
export { SearchSelect, type SearchSelectLabels, type SearchSelectProps } from "./components/SearchSelect";
export { Segmented, type SegmentedOption, SplitButton } from "./components/Segmented";
export { ChosenValue, Select, type SelectOption, type SelectProps } from "./components/Select";
export { SettingNote, SettingRow, SettingsMore, SettingsSection } from "./components/Settings";
export { SettingsPath } from "./components/SettingsPath";
export {
  Refreshing,
  SKELETON_DELAY_MS,
  Skeleton,
  SkeletonCard,
  SkeletonConversation,
  SkeletonConversationRows,
  SkeletonGroup,
  SkeletonList,
  SkeletonMessage,
  type SkeletonProps,
  SkeletonRow,
  Spinner,
  skeletonOnScreen,
  useDelayed,
  useWaitingSince,
} from "./components/Skeleton";
export { SLOW_LOAD_MS, SlowLoadNotice, STUCK_LOAD_MS, slowLoadStage } from "./components/SlowLoadNotice";
export { SpaceSky } from "./components/SpaceSky";
export { PlanetOrbit, type Star, Starfield, type StarfieldProps, starRandom, starsOf } from "./components/Starfield";
export { StepTrack, type StepTrackState, type StepTrackStep } from "./components/StepTrack";
export {
  Alert,
  Card,
  CardFooter,
  CardHeader,
  EmptyState,
  type EmptyStateProps,
  List,
  ListRow,
  type ListRowProps,
  Meter,
  OptionCard,
  Steps,
  settleOnNextFrame,
} from "./components/Surfaces";
export { type TabItem, TabPanel, Tabs } from "./components/Tabs";
export { normalizeTime, TimeSelect, type TimeSelectProps, timeOptions } from "./components/TimeSelect";
export { TimezoneSelect, type TimezoneSelectLabels, type TimezoneSelectProps } from "./components/TimezoneSelect";
export { TIP_HOLD_MS, Tip, type TipProps } from "./components/Tip";
export { Token, TokenList, type TokenProps } from "./components/Token";
export {
  ToolBlock,
  type ToolBlockHead,
  type ToolBlockItem,
  type ToolBlockLine,
  type ToolBlockState,
  ToolLink,
} from "./components/ToolBlock";
export {
  FilterToggle,
  type FilterToggleProps,
  SearchField,
  type SearchFieldProps,
  Toolbar,
} from "./components/Toolbar";
export {
  AskPixels,
  HappyAgent,
  SuggestSpark,
  TOOL_LEVEL_ORDER,
  ToolLevelBar,
  type ToolLevelKind,
  ToolLevelStrip,
  ToolLevelSwatch,
  toolLevelTones,
} from "./components/ToolPixels";
export { type UsageDay, type UsageDayPart, UsageDays, UsageSwatch } from "./components/UsageDays";
export { VideoPlayer, type VideoPlayerLabels, type VideoPlayerProps } from "./components/VideoPlayer";
export {
  stopVoicePlayback,
  VoicePlayer,
  type VoicePlayerLabels,
  type VoicePlayerProps,
} from "./components/VoicePlayer";
export {
  recordingVoice,
  type VoiceNotice,
  type VoiceTake,
  voiceRecordingSupported,
} from "./components/voice-recorder";
export { Reaction, Reactions, type WorkStep, WorkSummary } from "./components/Work";
export { WorkLine, WorkLineAction, type WorkLineTone, WorkPlan } from "./components/WorkLine";
export { COMPUTER_GRID, COMPUTER_KINDS, COMPUTER_STATES, drawComputer, PHONE_KINDS } from "./computer/portrait.js";
export { cx } from "./cx";
export {
  composes,
  focusAtEnd,
  focusIdle,
  hoverPointer,
  mayTakeFocus,
  movesByKeys,
  OPEN_LAYER,
  onScreenKeyboard,
  onScreenNow,
  trackInput,
  typingInField,
} from "./device";
export {
  EMOJI_CATEGORIES,
  EMOJIS,
  type EmojiCategoryId,
  type EmojiEntry,
  emojiEntry,
  searchEmoji,
} from "./emoji-data";
export { placeList } from "./floating";
export {
  applyFormat,
  codeBlock,
  FORMAT_KINDS,
  type FormatKind,
  formatShortcut,
  formatShortcutHint,
  insertText,
  linkSelection,
  pasteLink,
  prefixLines,
  type TextEdit,
  wrapSelection,
} from "./format";
export { useDarkTheme } from "./hooks/useDarkTheme";
export { DAWN_MS, useDawn } from "./hooks/useDawn";
export { useDragScroll } from "./hooks/useDragScroll";
export {
  HOVER_CLOSE_MS,
  HOVER_SWITCH_MS,
  type HoverCard,
  type HoverCardOpen,
  useHoverCard,
} from "./hooks/useHoverCard";
export { HOVERLESS, matchesNow, TOUCH, useMatchMedia } from "./hooks/useMatchMedia";
export { useNow } from "./hooks/useNow";
export { useScrollEdges } from "./hooks/useScrollEdges";
export { type ScrollSides, useScrollSides } from "./hooks/useScrollSides";
export { Icon, type IconName, type IconProps, iconNames, icons } from "./icons/Icon";
export { arriveAfter, crossFade, glideHeight, MorphRoom, useMorph } from "./motion";
export { driveFolder, initialsOf, isIdHandle } from "./names";
export { PersonPortrait } from "./person/PersonPortrait";
export {
  cleanStar as cleanRecipe,
  decodeStar as decodeRecipe,
  encodeStar as encodeRecipe,
  paintStar,
  randomStar as randomPerson,
  renderStar as renderPerson,
  STAR_DEFAULT as PERSON_DEFAULT,
  STAR_FIELDS as PERSON_FIELDS,
  STAR_LIGHTS,
  STAR_MARK as PORTRAIT_MARK,
  type StarField as PersonField,
  type StarRecipe as PersonRecipe,
  starCropFor as personCropFor,
  starOfUrl as recipeOfUrl,
  starSwatchOf as personSwatchOf,
} from "./person/star.js";
export {
  BUSINESS_DAYS,
  nextOccurrences,
  type RecurrenceFreq,
  type RecurrenceRule,
  ruleFor,
  WEEKDAYS,
  type Weekday,
  weekdayOf,
  weekdayOfYmd,
  weekdayPosition,
  zonedInstant,
} from "./recurrence";
export { fold, matchesWords } from "./search";
export { IDLE_MS, lastInputAt, onSight, type Sight, sight, watchSight } from "./sight";
export { workspaceSky } from "./sky/accent";
export { pixelBurst, pixelConfetti, pixelVeil } from "./sky/burst";
export { ditherCells, ditherSvg, ditherTones, ditherUrl } from "./sky/dither";
export {
  drawSprite,
  holdSkies,
  prefersReducedMotion,
  redrawSkies,
  type SkyBlob,
  type SkyFrame,
  type SkyOptions,
  SPRITE,
  skiesHeld,
  startSky,
} from "./sky/engine";
export { FORMING_LOOP_S, formingField } from "./sky/forming";
export { selectionSkyUrl } from "./sky/selection";
export { createSpaceBand, SPACE_SCENES, type SpaceBand, type SpaceScene, sceneOrder, scenesAt } from "./sky/space-band";
export { teamSky } from "./sky/team";
export {
  agentTones,
  EYE,
  glowTones,
  mix,
  parseColor,
  pixelOf,
  SKY_TONES,
  softTones,
  spriteTone,
  TEAM_NIGHT,
} from "./sky/tones";
export {
  HEADER_AREA,
  headerField,
  isDarkSurface,
  type SkyHour,
  STAR_SHARE,
  skyHourOf,
  starAt,
  workspaceInk,
  workspaceTones,
} from "./sky/workspace";
export {
  ACCENT_ATTR,
  onThemeChange,
  PAINT_ATTRS,
  switchTheme,
  THEME_SWITCHING_ATTR,
  type Theme,
} from "./theme";
export {
  allZones,
  cityOf,
  FALLBACK_ZONES,
  filterZones,
  isEuropeanTimeZone,
  offsetLabel,
  offsetMinutes,
  parseOffsetQuery,
  regionOf,
  type ZoneOption,
  type ZoneRegion,
  zoneOption,
  zoneOptions,
} from "./timezones";
export { installTitleTips, TITLE_TIP_GRACE_MS, TITLE_TIP_ID, TITLE_TIP_OPEN_MS } from "./title-tips";
export { dragsFiles, pastedFiles, transferFiles } from "./transfer";
export {
  ChartTip,
  type ChartTipAt,
  DitherLine,
  fillEnds,
  paintBar,
  paintCells,
  paintLineArea,
  paintRing,
  pointCanvas,
  useChartCursor,
  useElementWidth,
} from "./widgets/ChartPieces";
export { formatWidgetNumber, formatWithUnit, seriesTip, useCountUp, widgetDigits } from "./widgets/format";
export { ditherTile, fillWash, WIDGET_CELL, widgetTileVars, widgetTones } from "./widgets/tiles";
export { BuildingDither, WidgetBody, type WidgetBodyProps } from "./widgets/WidgetBody";
export {
  type CardBoardLabels,
  WidgetBleed,
  WidgetCard,
  type WidgetCardProps,
  type WidgetOrganize,
} from "./widgets/WidgetCard";
export { WidgetGlyph } from "./widgets/WidgetGlyph";
